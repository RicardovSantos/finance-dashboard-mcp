import { classify } from './classify.js';
import { config, pluggyConfigured } from './config.js';
import { all, getMeta, setMeta, type Db } from './db.js';
import { PluggyClient, PluggyError, type PluggyAccount, type PluggyItemInfo, type PluggyTransaction } from './pluggy.js';

export interface SyncResult {
  at: string;
  ok: boolean;
  error?: string;
  accounts: number;
  transactions: number;
  inserted: number;
  updated: number;
  removedPending: number;
  items: { id: string; status?: string; lastUpdatedAt?: string | null; consentExpiresAt?: string | null }[];
  /** Contagem por conta/tipo/sinal, sem valores: serve para validar a convenção de sinais da Pluggy. */
  diagnostics: Record<string, number>;
}

const day = (iso?: string | null) => (iso ? iso.slice(0, 10) : null);
const round2 = (n: number) => Math.round(n * 100) / 100;

export function toRow(tx: PluggyTransaction, now: string) {
  const meta = tx.creditCardMetadata ?? null;
  // Direção pelo campo `type` (DEBIT = saída), nunca pelo sinal do valor: o sinal varia entre conta e cartão.
  const direction = tx.type === 'CREDIT' ? 'in' : 'out';
  const value = round2(Math.abs(tx.amountInAccountCurrency ?? tx.amount));
  const description = (tx.description || tx.descriptionRaw || '').trim() || 'Sem descrição';
  const billMonth = meta?.billForecastDate?.slice(0, 7) ?? meta?.billPostDate?.slice(0, 7) ?? null;
  return {
    id: tx.id,
    account_id: tx.accountId,
    date: tx.date.slice(0, 10),
    description,
    merchant: tx.merchant?.name ?? null,
    value,
    direction,
    category: tx.category ?? null,
    kind: classify(tx.category ?? null, description),
    status: tx.status ?? null,
    currency: tx.currencyCode ?? 'BRL',
    installment_number: meta?.installmentNumber ?? null,
    total_installments: meta?.totalInstallments ?? null,
    purchase_date: day(meta?.purchaseDate),
    bill_month: billMonth,
    synced_at: now,
  };
}

function upsertAccount(db: Db, itemId: string, a: PluggyAccount, now: string) {
  const credit = a.creditData ?? null;
  db.prepare(
    `INSERT INTO accounts(id,item_id,type,subtype,name,number,balance,currency,credit_limit,available_credit,due_date,close_date,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET item_id=excluded.item_id,type=excluded.type,subtype=excluded.subtype,name=excluded.name,
       number=excluded.number,balance=excluded.balance,currency=excluded.currency,credit_limit=excluded.credit_limit,
       available_credit=excluded.available_credit,due_date=excluded.due_date,close_date=excluded.close_date,updated_at=excluded.updated_at`,
  ).run(
    a.id,
    itemId,
    a.type,
    a.subtype ?? null,
    a.marketingName || a.name || 'Conta',
    a.number ?? null,
    a.balance ?? null,
    a.currencyCode ?? 'BRL',
    credit?.creditLimit ?? null,
    credit?.availableCreditLimit ?? null,
    day(credit?.balanceDueDate),
    day(credit?.balanceCloseDate),
    now,
  );
}

const UPSERT_TX = `INSERT INTO transactions(id,account_id,date,description,merchant,value,direction,category,kind,status,currency,
    installment_number,total_installments,purchase_date,bill_month,synced_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET account_id=excluded.account_id,date=excluded.date,description=excluded.description,
    merchant=excluded.merchant,value=excluded.value,direction=excluded.direction,category=excluded.category,kind=excluded.kind,
    status=excluded.status,currency=excluded.currency,installment_number=excluded.installment_number,
    total_installments=excluded.total_installments,purchase_date=excluded.purchase_date,bill_month=excluded.bill_month,
    synced_at=excluded.synced_at`;

let running: Promise<SyncResult> | null = null;

/** Uma sincronização por vez: chamadas simultâneas (botão + agendador) compartilham a mesma execução. */
export function runSync(db: Db, client = new PluggyClient()): Promise<SyncResult> {
  if (!running) running = doSync(db, client).finally(() => (running = null));
  return running;
}

async function doSync(db: Db, client: PluggyClient): Promise<SyncResult> {
  const now = new Date().toISOString();
  const result: SyncResult = {
    at: now,
    ok: false,
    accounts: 0,
    transactions: 0,
    inserted: 0,
    updated: 0,
    removedPending: 0,
    items: [],
    diagnostics: {},
  };
  if (!pluggyConfigured()) {
    result.error = 'Pluggy não configurada: defina PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_ID.';
    setMeta(db, 'last_sync', result);
    return result;
  }
  try {
    for (const itemId of config.pluggy.itemIds) {
      let info: PluggyItemInfo | null = null;
      try {
        info = await client.item(itemId);
      } catch {
        /* status do item é informativo; a sincronização segue sem ele */
      }
      result.items.push({
        id: itemId.slice(0, 8),
        status: info?.status,
        lastUpdatedAt: info?.lastUpdatedAt ?? null,
        consentExpiresAt: info?.consentExpiresAt ?? null,
      });

      const accounts = await client.accounts(itemId);
      for (const account of accounts) {
        upsertAccount(db, itemId, account, now);
        result.accounts++;
        const txs = await client.transactions(account.id);

        const known = new Set(all<{ id: string }>(db, 'SELECT id FROM transactions WHERE account_id=?', account.id).map((r) => r.id));
        db.exec('BEGIN');
        try {
          const stmt = db.prepare(UPSERT_TX);
          for (const tx of txs) {
            const r = toRow(tx, now);
            stmt.run(
              r.id, r.account_id, r.date, r.description, r.merchant, r.value, r.direction, r.category, r.kind, r.status,
              r.currency, r.installment_number, r.total_installments, r.purchase_date, r.bill_month, r.synced_at,
            );
            known.has(r.id) ? result.updated++ : result.inserted++;
            const key = `${account.type}/${tx.type}/${tx.amount < 0 ? 'neg' : 'pos'}`;
            result.diagnostics[key] = (result.diagnostics[key] ?? 0) + 1;
          }
          // Pendentes que sumiram da Pluggy (viraram lançamento postado com outro id) não podem ficar duplicados.
          const removed = db
            .prepare("DELETE FROM transactions WHERE account_id=? AND status='PENDING' AND synced_at<?")
            .run(account.id, now);
          result.removedPending += Number(removed.changes);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        result.transactions += txs.length;
      }
    }
    result.ok = true;
  } catch (err) {
    result.error = err instanceof PluggyError ? err.message : 'Erro inesperado na sincronização';
    if (err instanceof PluggyError && (err.status === 401 || err.status === 403) && result.accounts === 0) {
      result.error += ' (confira PLUGGY_CLIENT_ID/SECRET e se o item pertence a essa aplicação)';
    }
  }
  setMeta(db, 'last_sync', result);
  return result;
}

export const lastSync = (db: Db) => getMeta<SyncResult>(db, 'last_sync');

/** Reaplica as regras de classificação a tudo que já está no banco (as regras podem melhorar sem novo sync). */
export function reclassifyAll(db: Db): void {
  const rows = all<{ id: string; category: string | null; description: string; kind: string }>(
    db, 'SELECT id,category,description,kind FROM transactions');
  const stmt = db.prepare('UPDATE transactions SET kind=? WHERE id=?');
  db.exec('BEGIN');
  for (const r of rows) {
    const kind = classify(r.category, r.description);
    if (kind !== r.kind) stmt.run(kind, r.id);
  }
  db.exec('COMMIT');
}

export function startScheduler(db: Db): void {
  if (!pluggyConfigured() || config.syncIntervalHours <= 0) return;
  const tick = () => void runSync(db).catch(() => undefined);
  setTimeout(tick, 20_000);
  setInterval(tick, config.syncIntervalHours * 3_600_000).unref();
}
