import { all, one, type Db } from './db.js';
import { accountsOverview, currentMonth, isMonth, recurring, shiftMonth, today } from './queries.js';

const round2 = (n: number) => Math.round((n ?? 0) * 100) / 100;

// ---------- utilitários de data e texto ----------

const monthsBetween = (a: string, b: string) => {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
};

const daysInMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Move uma data AAAA-MM-DD alguns meses para frente, ajustando o dia ao tamanho do mês. */
function shiftDate(date: string, delta: number): string {
  const month = shiftMonth(date.slice(0, 7), delta);
  const day = Math.min(Number(date.slice(8, 10)) || 1, daysInMonth(month));
  return `${month}-${String(day).padStart(2, '0')}`;
}

/** Minúsculas e sem acento, para comparar textos de extrato. */
export const normalize = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const rangeOf = (from: string, to: string = from) => ({ from: `${from}-01`, to: `${to}-31` });

// ---------- tipos ----------

export type BudgetKind = 'income' | 'fixed' | 'debt';

export interface BudgetItemRow {
  id: number;
  kind: BudgetKind;
  name: string;
  amount: number;
  start_month: string;
  installments: number | null;
  due_day: number | null;
  match_text: string | null;
  notes: string | null;
  archived: number;
  created_at: string;
}

export interface BudgetItemInput {
  kind: BudgetKind;
  name: string;
  amount: number;
  start_month: string;
  installments: number | null;
  due_day: number | null;
  match_text: string | null;
  notes: string | null;
}

export interface SplitInput {
  group_key: string;
  person: string;
  share_percent: number | null;
  share_amount: number | null;
}

interface SplitRow extends SplitInput { created_at: string }

interface Matched { date: string; description: string; value: number }
type PaidSource = 'manual' | 'auto' | null;

// ---------- validação ----------

const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

const optInt = (v: unknown): number | null =>
  v === null || v === undefined || v === '' ? null : Number(v);

/** Valida o corpo de POST/PUT /budget/items. */
export function parseBudgetItem(body: any): { ok: true; value: BudgetItemInput } | { ok: false; error: string } {
  const kind = body?.kind;
  if (kind !== 'income' && kind !== 'fixed' && kind !== 'debt') return { ok: false, error: 'Tipo inválido (use income, fixed ou debt)' };
  const name = text(body?.name, 80);
  if (!name || (typeof body.name === 'string' && body.name.trim().length > 80)) {
    return { ok: false, error: 'Informe o nome (até 80 caracteres)' };
  }
  const amount = Number(body.amount);
  if (body.amount === null || body.amount === undefined || body.amount === '' || !Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'O valor deve ser maior que zero' };
  }
  const startMonth = body.start_month === undefined || body.start_month === null || body.start_month === '' ? currentMonth() : body.start_month;
  if (!isMonth(startMonth)) return { ok: false, error: 'Mês inicial inválido (use AAAA-MM)' };
  const installments = optInt(body.installments);
  if (installments !== null && (!Number.isInteger(installments) || installments < 1 || installments > 600)) {
    return { ok: false, error: 'Número de parcelas inválido (1 a 600)' };
  }
  const dueDay = optInt(body.due_day);
  if (dueDay !== null && (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31)) return { ok: false, error: 'Dia de vencimento inválido' };
  if (typeof body.match_text === 'string' && body.match_text.trim().length > 120) return { ok: false, error: 'Texto de busca muito longo (máx. 120)' };
  if (typeof body.notes === 'string' && body.notes.trim().length > 500) return { ok: false, error: 'Observação muito longa (máx. 500)' };
  return {
    ok: true,
    value: {
      kind, name, amount: round2(amount), start_month: startMonth, installments, due_day: dueDay,
      match_text: text(body.match_text, 120), notes: text(body.notes, 500),
    },
  };
}

/** Valida o corpo de PUT /budget/splits. Sem percentual nem valor, assume 50%. */
export function parseSplit(body: any): { ok: true; value: SplitInput } | { ok: false; error: string } {
  const key = text(body?.group_key, 400);
  if (!key) return { ok: false, error: 'Informe a compra (group_key)' };
  const person = text(body?.person, 60);
  if (!person) return { ok: false, error: 'Informe quem divide a compra' };
  const hasP = body.share_percent !== undefined && body.share_percent !== null && body.share_percent !== '';
  const hasA = body.share_amount !== undefined && body.share_amount !== null && body.share_amount !== '';
  if (hasP && hasA) return { ok: false, error: 'Use percentual ou valor fixo, não os dois' };
  if (hasA) {
    const a = Number(body.share_amount);
    if (!Number.isFinite(a) || a <= 0) return { ok: false, error: 'Valor da divisão deve ser maior que zero' };
    return { ok: true, value: { group_key: key, person, share_percent: null, share_amount: round2(a) } };
  }
  const p = hasP ? Number(body.share_percent) : 50;
  if (!Number.isFinite(p) || p <= 0 || p > 100) return { ok: false, error: 'Percentual deve ficar entre 0 e 100' };
  return { ok: true, value: { group_key: key, person, share_percent: p, share_amount: null } };
}

// ---------- CRUD ----------

export function listBudgetItems(db: Db): BudgetItemRow[] {
  return all<BudgetItemRow>(db, 'SELECT * FROM budget_items WHERE archived=0 ORDER BY kind, start_month, name');
}

/** Cria (sem id) ou atualiza (com id). Devolve null se o id não existir. */
export function saveBudgetItem(db: Db, input: BudgetItemInput, id?: number): number | null {
  const vals = [input.kind, input.name, input.amount, input.start_month, input.installments, input.due_day, input.match_text, input.notes] as (string | number | null)[];
  if (id !== undefined) {
    const r = db.prepare('UPDATE budget_items SET kind=?,name=?,amount=?,start_month=?,installments=?,due_day=?,match_text=?,notes=? WHERE id=? AND archived=0').run(...vals, id);
    return Number(r.changes) > 0 ? id : null;
  }
  const r = db
    .prepare('INSERT INTO budget_items(kind,name,amount,start_month,installments,due_day,match_text,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(...vals, new Date().toISOString());
  return Number(r.lastInsertRowid);
}

export function archiveBudgetItem(db: Db, id: number): boolean {
  return Number(db.prepare('UPDATE budget_items SET archived=1 WHERE id=? AND archived=0').run(id).changes) > 0;
}

/** status null apaga a marcação manual e devolve o item à detecção automática. */
export function setBudgetStatus(db: Db, month: string, ref: string, status: 'paid' | 'unpaid' | null): void {
  if (status === null) {
    db.prepare('DELETE FROM budget_status WHERE month=? AND ref=?').run(month, ref);
    return;
  }
  db.prepare('INSERT INTO budget_status(month,ref,status,updated_at) VALUES(?,?,?,?) ON CONFLICT(month,ref) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at')
    .run(month, ref, status, new Date().toISOString());
}

export function saveSplit(db: Db, s: SplitInput): void {
  db.prepare(
    `INSERT INTO card_splits(group_key,person,share_percent,share_amount,created_at) VALUES(?,?,?,?,?)
     ON CONFLICT(group_key) DO UPDATE SET person=excluded.person, share_percent=excluded.share_percent, share_amount=excluded.share_amount`,
  ).run(s.group_key, s.person, s.share_percent, s.share_amount, new Date().toISOString());
}

export function deleteSplit(db: Db, groupKey: string): void {
  db.prepare('DELETE FROM card_splits WHERE group_key=?').run(groupKey);
}

// ---------- fatura do cartão ----------

interface CardTx {
  id: string; account_id: string; date: string; description: string; value: number; direction: 'in' | 'out';
  installment_number: number | null; total_installments: number | null; purchase_date: string | null; bill_month: string | null;
}

interface BillItem {
  id: string | null;
  groupKey: string;
  date: string;
  description: string;
  value: number; // estorno vem negativo
  installmentNumber: number | null;
  totalInstallments: number | null;
  projected: boolean;
  billMonth: string;
}

/** Dia de fechamento por conta de cartão (padrão 1, como em vários bancos). */
function closeDays(db: Db): Map<string, number> {
  const map = new Map<string, number>();
  for (const a of all<{ id: string; close_date: string | null }>(db, "SELECT id, close_date FROM accounts WHERE type='CREDIT'")) {
    const d = Number((a.close_date ?? '').slice(8, 10));
    map.set(a.id, Number.isInteger(d) && d >= 1 && d <= 31 ? d : 1);
  }
  return map;
}

/** Mês da fatura (vencimento) em que a compra entra. */
export function billMonthOf(tx: { date: string; bill_month: string | null }, closeDay = 1): string {
  if (tx.bill_month) return tx.bill_month;
  const month = tx.date.slice(0, 7);
  return Number(tx.date.slice(8, 10)) >= closeDay ? shiftMonth(month, 1) : month;
}

/** Mesma chave de installments(): a descrição perde o "n/N" para juntar as parcelas da compra. */
function groupKeyOf(t: CardTx): string {
  if (t.direction === 'out' && (t.total_installments ?? 0) > 1) {
    const desc = t.description.replace(/\d+\s*\/\s*\d+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    return [t.account_id, desc, t.total_installments, t.purchase_date].join('|');
  }
  return `tx:${t.id}`;
}

/** Parcelas futuras de cada compra parcelada, a partir da maior parcela já lançada. */
function projectInstallments(real: BillItem[], txs: CardTx[], keys: Map<string, string>): BillItem[] {
  const groups = new Map<string, { tx: CardTx; bill: string }[]>();
  txs.forEach((t, i) => {
    if (t.direction !== 'out' || (t.total_installments ?? 0) <= 1) return;
    const key = keys.get(t.id)!;
    const list = groups.get(key) ?? [];
    list.push({ tx: t, bill: real[i].billMonth });
    groups.set(key, list);
  });
  const out: BillItem[] = [];
  for (const [key, list] of groups) {
    const numbers = new Set(list.map((g) => g.tx.installment_number).filter((n): n is number => n != null));
    if (!numbers.size) continue;
    const k = Math.max(...numbers);
    const last = list.filter((g) => g.tx.installment_number === k).sort((a, b) => b.tx.date.localeCompare(a.tx.date))[0];
    const total = last.tx.total_installments!;
    const avg = round2(list.reduce((s, g) => s + g.tx.value, 0) / list.length);
    for (let i = k + 1; i <= total; i++) {
      if (numbers.has(i)) continue; // já existe como lançamento real
      out.push({
        id: null, groupKey: key, date: shiftDate(last.tx.date, i - k), description: baseDescription(last.tx.description),
        value: avg, installmentNumber: i, totalInstallments: total, projected: true, billMonth: shiftMonth(last.bill, i - k),
      });
    }
  }
  return out;
}

/** Todos os itens de fatura (reais + projetados), de todos os meses. */
function allBillItems(db: Db): BillItem[] {
  const closes = closeDays(db);
  const txs = all<CardTx>(
    db,
    `SELECT t.id, t.account_id, t.date, t.description, t.value, t.direction, t.installment_number,
            t.total_installments, t.purchase_date, t.bill_month
     FROM transactions t JOIN accounts a ON a.id=t.account_id
     WHERE a.type='CREDIT' AND t.kind IN ('normal','investment') ORDER BY t.date, t.rowid`,
  );
  const keys = new Map(txs.map((t) => [t.id, groupKeyOf(t)]));
  const real: BillItem[] = txs.map((t) => ({
    id: t.id, groupKey: keys.get(t.id)!, date: t.date, description: t.description,
    value: round2(t.direction === 'out' ? t.value : -t.value),
    installmentNumber: t.installment_number, totalInstallments: t.total_installments,
    projected: false, billMonth: billMonthOf(t, closes.get(t.account_id) ?? 1),
  }));
  return [...real, ...projectInstallments(real, txs, keys)];
}

function loadSplits(db: Db): Map<string, SplitRow> {
  return new Map(all<SplitRow>(db, 'SELECT * FROM card_splits').map((s) => [s.group_key, s]));
}

/** Quanto da compra a outra pessoa deve devolver. */
function owedOf(value: number, split: SplitRow | undefined): number {
  if (!split || value <= 0) return 0;
  const owed = split.share_percent != null ? (value * split.share_percent) / 100 : Math.min(split.share_amount ?? 0, value);
  return round2(owed);
}

function cardItems(items: BillItem[], splits: Map<string, SplitRow>, month: string) {
  return items
    .filter((i) => i.billMonth === month)
    .sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description))
    .map((i) => {
      const s = splits.get(i.groupKey);
      return {
        id: i.id, groupKey: i.groupKey, date: i.date, description: i.description, value: i.value,
        installmentNumber: i.installmentNumber, totalInstallments: i.totalInstallments, projected: i.projected,
        split: s ? { person: s.person, sharePercent: s.share_percent, shareAmount: s.share_amount } : null,
        owed: owedOf(i.value, s),
      };
    });
}

const sumBy = <T>(list: T[], f: (x: T) => number) => round2(list.reduce((s, x) => s + f(x), 0));

// ---------- itens manuais ----------

function loadStatus(db: Db, month: string): Map<string, string> {
  return new Map(all<{ ref: string; status: string }>(db, 'SELECT ref, status FROM budget_status WHERE month=?', month).map((r) => [r.ref, r.status]));
}

/** Itens do tipo que valem no mês, com o número da parcela daquele mês. */
function occurrences(items: BudgetItemRow[], kind: BudgetKind, month: string) {
  return items
    .filter((i) => i.kind === kind)
    .map((item) => ({ item, parcel: monthsBetween(item.start_month, month) + 1 }))
    .filter((o) => o.parcel >= 1 && (o.item.installments == null || o.parcel <= o.item.installments));
}

interface MonthTx { date: string; description: string; merchant: string | null; value: number; direction: 'in' | 'out'; kind: string; nDesc: string; nMerch: string }

function loadMonthTxs(db: Db, month: string): MonthTx[] {
  const { from, to } = rangeOf(month);
  return all<Omit<MonthTx, 'nDesc' | 'nMerch'>>(
    db, `SELECT t.date, t.description, t.merchant, t.value, t.direction, t.kind FROM transactions t
     LEFT JOIN accounts a ON a.id=t.account_id
     WHERE t.date>=? AND t.date<=? AND COALESCE(a.type,'BANK')<>'CREDIT' ORDER BY t.date, t.rowid`, from, to,
  ).map((t) => ({ ...t, nDesc: normalize(t.description), nMerch: normalize(t.merchant) }));
}

/** Nome da compra sem o "4/6" / "Parcela 4/6" (a parcela projetada mostra o número à parte). */
function baseDescription(desc: string): string {
  return desc.replace(/\s*[-–]?\s*(parcela\s*)?\d+\s*\/\s*\d+\s*/gi, ' ').replace(/\s+/g, ' ').trim() || desc;
}

/** Procura no extrato do mês um lançamento que contenha algum termo de match_text ('A|B'). */
function findMatch(matchText: string | null, txs: MonthTx[], direction: 'in' | 'out'): Matched | null {
  const terms = (matchText ?? '').split('|').map(normalize).filter(Boolean);
  if (!terms.length) return null;
  const hit = txs.find(
    (t) => t.direction === direction && t.kind !== 'card_payment' && terms.some((term) => t.nDesc.includes(term) || t.nMerch.includes(term)),
  );
  return hit ? { date: hit.date, description: hit.description, value: round2(hit.value) } : null;
}

/** Status manual vence; sem ele vale a detecção automática. */
function resolvePaid(manual: string | undefined, auto: boolean): { paid: boolean; paidSource: PaidSource } {
  if (manual === 'paid') return { paid: true, paidSource: 'manual' };
  if (manual === 'unpaid') return { paid: false, paidSource: 'manual' };
  return auto ? { paid: true, paidSource: 'auto' } : { paid: false, paidSource: null };
}

function buildLine(o: { item: BudgetItemRow; parcel: number }, txs: MonthTx[], status: Map<string, string>) {
  const { item } = o;
  const matched = findMatch(item.match_text, txs, item.kind === 'income' ? 'in' : 'out');
  return {
    id: item.id, name: item.name, amount: round2(item.amount), dueDay: item.due_day, matchText: item.match_text,
    notes: item.notes, ...resolvePaid(status.get(`item:${item.id}`), matched !== null), matched,
  };
}

function debtLine(o: { item: BudgetItemRow; parcel: number }, txs: MonthTx[], status: Map<string, string>) {
  const n = o.item.installments;
  return {
    ...buildLine(o, txs, status),
    installment: n != null ? o.parcel : null,
    totalInstallments: n,
    remainingAfter: n != null ? round2((n - o.parcel) * o.item.amount) : 0,
  };
}

// ---------- pagamentos automáticos do cartão e reembolsos ----------

function cardPaid(db: Db, month: string, total: number): boolean {
  const { from, to } = rangeOf(month);
  const bank = one<{ s: number | null }>(
    db,
    `SELECT SUM(t.value) AS s FROM transactions t JOIN accounts a ON a.id=t.account_id
     WHERE t.kind='card_payment' AND t.direction='out' AND a.type='BANK' AND t.date>=? AND t.date<=?`,
    from, to,
  )?.s ?? 0;
  if (bank >= total - 1) return true;
  const any = one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM transactions WHERE kind='card_payment' AND date>=? AND date<=?", from, to)?.n ?? 0;
  return month < currentMonth() && any > 0;
}

function reimbursements(db: Db, month: string, items: ReturnType<typeof cardItems>, status: Map<string, string>) {
  const byPerson = new Map<string, { person: string; amount: number; items: string[] }>();
  for (const i of items) {
    if (!i.split || i.owed <= 0) continue;
    const key = i.split.person.trim().toLowerCase();
    const cur = byPerson.get(key) ?? { person: i.split.person, amount: 0, items: [] };
    cur.amount += i.owed;
    cur.items.push(i.description);
    byPerson.set(key, cur);
  }
  const { from, to } = rangeOf(month, shiftMonth(month, 1));
  const incoming = all<{ description: string; value: number }>(db, "SELECT description, value FROM transactions WHERE direction='in' AND date>=? AND date<=?", from, to)
    .map((t) => ({ nDesc: normalize(t.description), value: t.value }));
  return [...byPerson.entries()].map(([key, r]) => {
    const amount = round2(r.amount);
    const name = normalize(r.person);
    const got = incoming.filter((t) => t.nDesc.includes(name)).reduce((s, t) => s + t.value, 0);
    return { person: r.person, amount, ...resolvePaid(status.get(`reimb:${key}`), got >= amount - 0.01), items: r.items };
  });
}

// ---------- projeção ----------

function projection(items: BudgetItemRow[], bills: BillItem[], splits: Map<string, SplitRow>, from: string, estimate: number, openBill: string) {
  return Array.from({ length: 6 }, (_, n) => {
    const month = shiftMonth(from, n);
    const lines = cardItems(bills, splits, month);
    const income = sumBy(occurrences(items, 'income', month), (o) => o.item.amount);
    const fixed = sumBy(occurrences(items, 'fixed', month), (o) => o.item.amount);
    const debts = sumBy(occurrences(items, 'debt', month), (o) => o.item.amount);
    const card = sumBy(lines, (l) => l.value);
    const reimb = sumBy(lines, (l) => l.owed);
    const cardRecurringEstimate = month > openBill ? estimate : 0;
    return { month, income, card, cardRecurringEstimate, fixed, debts, reimbursements: reimb, net: round2(income + reimb - card - cardRecurringEstimate - fixed - debts) };
  });
}

/** Quanto ainda se deve a partir do mês: fatura do mês (se aberta) + faturas futuras + parcelas de dívida. */
function owedFrom(month: string, bills: BillItem[], cardPaidNow: boolean, items: BudgetItemRow[], debtsNow: ReturnType<typeof debtLine>[]) {
  const totals = new Map<string, number>();
  for (const b of bills) totals.set(b.billMonth, (totals.get(b.billMonth) ?? 0) + b.value);
  let card = cardPaidNow ? 0 : totals.get(month) ?? 0;
  for (const [m, v] of totals) if (m > month) card += v;
  // dívidas: o que sobra depois da parcela do mês + a do mês se não paga + dívidas que ainda vão começar
  let debts = 0;
  for (const d of debtsNow.filter((x) => x.totalInstallments != null)) debts += d.remainingAfter + (d.paid ? 0 : d.amount);
  for (const i of items) {
    if (i.kind === 'debt' && i.installments != null && i.start_month > month) debts += i.installments * i.amount;
  }
  card = round2(card);
  debts = round2(debts);
  return { card, debts, total: round2(card + debts) };
}

// ---------- orçamento do mês ----------

export function budget(db: Db, month: string = currentMonth()) {
  const t = today();
  const items = all<BudgetItemRow>(db, 'SELECT * FROM budget_items WHERE archived=0 ORDER BY id');
  const status = loadStatus(db, month);
  const txs = loadMonthTxs(db, month);
  const splits = loadSplits(db);
  const bills = allBillItems(db);

  const incomeLines = occurrences(items, 'income', month).map((o) => buildLine(o, txs, status));
  const fixedLines = occurrences(items, 'fixed', month).map((o) => buildLine(o, txs, status));
  const debtLines = occurrences(items, 'debt', month).map((o) => debtLine(o, txs, status));

  const lines = cardItems(bills, splits, month);
  const cardTotal = sumBy(lines, (l) => l.value);
  const othersOwe = sumBy(lines, (l) => l.owed);
  const cardState = resolvePaid(status.get('card'), cardPaid(db, month, cardTotal));
  const reimb = reimbursements(db, month, lines, status);
  const dueDay = Number(one<{ due_date: string | null }>(db, "SELECT due_date FROM accounts WHERE type='CREDIT' AND due_date IS NOT NULL ORDER BY name LIMIT 1")?.due_date?.slice(8, 10));
  const dueDate = Number.isInteger(dueDay) && dueDay >= 1 ? `${month}-${String(Math.min(dueDay, daysInMonth(month))).padStart(2, '0')}` : null;

  const incomeTotal = sumBy(incomeLines, (l) => l.amount);
  const fixedTotal = sumBy(fixedLines, (l) => l.amount);
  const debtsTotal = sumBy(debtLines, (l) => l.amount);
  const outflow = round2(cardTotal + fixedTotal + debtsTotal);
  const paidOut = round2((cardState.paid ? cardTotal : 0) + sumBy(fixedLines.filter((l) => l.paid), (l) => l.amount) + sumBy(debtLines.filter((l) => l.paid), (l) => l.amount));
  const receivedIn = round2(sumBy(incomeLines.filter((l) => l.paid), (l) => l.amount) + sumBy(reimb.filter((r) => r.paid), (r) => r.amount));

  const closes = [...closeDays(db).values()];
  const openBill = billMonthOf({ date: t, bill_month: null }, closes[0] ?? 1);
  const estimate = recurring(db).monthlyTotal;

  return {
    month,
    today: t,
    income: { items: incomeLines, total: incomeTotal },
    fixed: { items: fixedLines, total: fixedTotal },
    debts: { items: debtLines, total: debtsTotal },
    card: {
      billMonth: month, total: cardTotal, othersOwe, personal: round2(cardTotal - othersOwe),
      paid: cardState.paid, paidSource: cardState.paidSource, dueDate, items: lines,
    },
    reimbursements: reimb,
    totals: {
      income: incomeTotal,
      reimbursements: othersOwe,
      outflow,
      net: round2(incomeTotal + othersOwe - outflow),
      personalSpend: round2(cardTotal - othersOwe + fixedTotal + debtsTotal),
      paidOut,
      pendingOut: round2(outflow - paidOut),
      receivedIn,
      pendingIn: round2(incomeTotal + othersOwe - receivedIn),
    },
    owed: owedFrom(month, bills, cardState.paid, items, debtLines),
    projection: projection(items, bills, splits, month, estimate, openBill),
    bankBalance: accountsOverview(db).bankBalance,
  };
}
