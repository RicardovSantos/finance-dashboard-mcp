import { categoryLabel } from './classify.js';
import { config } from './config.js';
import { all, one, type Db } from './db.js';

const round2 = (n: number) => Math.round((n ?? 0) * 100) / 100;

export const today = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone }).format(new Date());

export const currentMonth = () => today().slice(0, 7);

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const daysInMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

export const monthRange = (month: string) => ({ from: `${month}-01`, to: `${month}-31` });

export const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

interface Sum { total: number | null }
const sumOf = (db: Db, direction: 'in' | 'out', from: string, to: string, extra = '', ...p: (string | number)[]) =>
  round2(
    one<Sum>(
      db,
      `SELECT SUM(value) AS total FROM transactions WHERE kind='normal' AND direction=? AND date>=? AND date<=? ${extra}`,
      direction, from, to, ...p,
    )?.total ?? 0,
  );

function mergeByLabel<T extends { category: string | null; total: number; count: number }>(rows: T[]) {
  const map = new Map<string, { category: string; total: number; count: number }>();
  for (const r of rows) {
    const label = categoryLabel(r.category);
    const cur = map.get(label) ?? { category: label, total: 0, count: 0 };
    cur.total += r.total;
    cur.count += r.count;
    map.set(label, cur);
  }
  return [...map.values()].map((r) => ({ ...r, total: round2(r.total) })).sort((a, b) => b.total - a.total);
}

export function categoryBreakdown(db: Db, from: string, to: string, direction: 'out' | 'in' = 'out') {
  const rows = all<{ category: string | null; total: number; count: number }>(
    db,
    `SELECT category, SUM(value) AS total, COUNT(*) AS count FROM transactions
     WHERE kind='normal' AND direction=? AND date>=? AND date<=? GROUP BY category`,
    direction, from, to,
  );
  const merged = mergeByLabel(rows);
  const sum = merged.reduce((s, r) => s + r.total, 0) || 1;
  return merged.map((r) => ({ ...r, percent: round2((r.total / sum) * 100) }));
}

export function topMerchants(db: Db, from: string, to: string, limit = 8) {
  return all<{ name: string; total: number; count: number }>(
    db,
    `SELECT COALESCE(merchant, description) AS name, SUM(value) AS total, COUNT(*) AS count FROM transactions
     WHERE kind='normal' AND direction='out' AND date>=? AND date<=? GROUP BY name ORDER BY total DESC LIMIT ?`,
    from, to, limit,
  ).map((r) => ({ ...r, total: round2(r.total) }));
}

export function monthlySeries(db: Db, months = 6, end = currentMonth()) {
  const out = [];
  for (let i = months - 1; i >= 0; i--) {
    const month = shiftMonth(end, -i);
    const { from, to } = monthRange(month);
    const income = sumOf(db, 'in', from, to);
    const expenses = sumOf(db, 'out', from, to);
    out.push({ month, income, expenses, balance: round2(income - expenses) });
  }
  return out;
}

export function overview(db: Db, month = currentMonth()) {
  const t = today();
  const { from, to } = monthRange(month);
  const realizedTo = to < t ? to : t; // gastos realizados: até hoje
  const prev = monthRange(shiftMonth(month, -1));

  const income = sumOf(db, 'in', from, realizedTo);
  const expenses = sumOf(db, 'out', from, realizedTo);
  const upcoming = to > t ? sumOf(db, 'out', t < from ? from : nextDay(t), to) : 0;
  const prevExpenses = sumOf(db, 'out', prev.from, prev.to);
  const prevIncome = sumOf(db, 'in', prev.from, prev.to);

  const dayOfMonth = month === currentMonth() ? Number(t.slice(8, 10)) : daysInMonth(month);
  // gasto até hoje + o que já está agendado (parcelas e fatura aberta com data futura); não extrapola o ritmo
  const projection = round2(expenses + upcoming);

  const investments = round2(
    one<Sum>(db, `SELECT SUM(value) AS total FROM transactions WHERE kind='investment' AND direction='out' AND date>=? AND date<=?`, from, realizedTo)?.total ?? 0,
  );
  const txCount = one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM transactions WHERE date>=? AND date<=?', from, to)?.n ?? 0;

  return {
    month,
    today: t,
    income,
    expenses,
    balance: round2(income - expenses),
    upcoming,
    projectedExpenses: projection,
    averagePerDay: round2(expenses / Math.max(dayOfMonth, 1)),
    investments,
    previous: { income: prevIncome, expenses: prevExpenses },
    expensesDeltaPercent: prevExpenses ? round2(((expenses - prevExpenses) / prevExpenses) * 100) : null,
    categories: categoryBreakdown(db, from, realizedTo),
    topMerchants: topMerchants(db, from, realizedTo),
    transactionCount: txCount,
  };
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export interface TxFilter {
  from?: string;
  to?: string;
  q?: string;
  category?: string; // rótulo em português ou original
  direction?: 'in' | 'out';
  accountId?: string;
  kind?: string;
  min?: number;
  max?: number;
  order?: 'date' | 'value';
  limit?: number;
  offset?: number;
}

export function listTransactions(db: Db, f: TxFilter) {
  const where: string[] = [];
  const p: (string | number)[] = [];
  if (f.from) { where.push('t.date>=?'); p.push(f.from); }
  if (f.to) { where.push('t.date<=?'); p.push(f.to); }
  if (f.direction) { where.push('t.direction=?'); p.push(f.direction); }
  if (f.accountId) { where.push('t.account_id=?'); p.push(f.accountId); }
  if (f.kind === 'all') { /* sem filtro */ } else { where.push('t.kind=?'); p.push(f.kind ?? 'normal'); }
  if (f.min != null) { where.push('t.value>=?'); p.push(f.min); }
  if (f.max != null) { where.push('t.value<=?'); p.push(f.max); }
  if (f.q) {
    where.push("(t.description LIKE ? ESCAPE '\\' OR t.merchant LIKE ? ESCAPE '\\')");
    const like = `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    p.push(like, like);
  }
  if (f.category) {
    // o filtro vem em português; aceita o rótulo traduzido comparando no resultado
    const labels = all<{ category: string | null }>(db, 'SELECT DISTINCT category FROM transactions')
      .map((r) => r.category)
      .filter((c) => categoryLabel(c).toLowerCase() === f.category!.toLowerCase() || (c ?? '').toLowerCase() === f.category!.toLowerCase());
    if (!labels.length) return { total: 0, sumOut: 0, sumIn: 0, items: [] };
    const nulls = labels.includes(null);
    const names = labels.filter((c): c is string => c !== null);
    const parts: string[] = [];
    if (names.length) { parts.push(`t.category IN (${names.map(() => '?').join(',')})`); p.push(...names); }
    if (nulls) parts.push('t.category IS NULL');
    where.push(`(${parts.join(' OR ')})`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 200);
  const offset = Math.max(f.offset ?? 0, 0);
  const order = f.order === 'value' ? 't.value DESC, t.date DESC' : 't.date DESC, t.rowid DESC';

  const agg = one<{ n: number; out: number | null; inn: number | null }>(
    db,
    `SELECT COUNT(*) AS n, SUM(CASE WHEN t.direction='out' THEN t.value END) AS out, SUM(CASE WHEN t.direction='in' THEN t.value END) AS inn
     FROM transactions t ${clause}`,
    ...p,
  );
  const rows = all<Record<string, unknown>>(
    db,
    `SELECT t.id, t.date, t.description, t.merchant, t.value, t.direction, t.category, t.kind, t.status,
            t.installment_number, t.total_installments, a.name AS account, a.type AS account_type
     FROM transactions t LEFT JOIN accounts a ON a.id=t.account_id ${clause} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...p, limit, offset,
  );
  return {
    total: agg?.n ?? 0,
    sumOut: round2(agg?.out ?? 0),
    sumIn: round2(agg?.inn ?? 0),
    items: rows.map((r) => ({ ...r, categoryLabel: categoryLabel(r.category as string | null) })),
  };
}

export function listCategories(db: Db): string[] {
  const rows = all<{ category: string | null }>(db, "SELECT DISTINCT category FROM transactions WHERE kind='normal'");
  return [...new Set(rows.map((r) => categoryLabel(r.category)))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

export function accountsOverview(db: Db) {
  const accounts = all<Record<string, any>>(db, 'SELECT * FROM accounts ORDER BY type, name');
  const bank = accounts.filter((a) => a.type === 'BANK');
  const credit = accounts.filter((a) => a.type === 'CREDIT');
  return {
    accounts: accounts.map((a) => ({
      id: a.id, name: a.name, type: a.type, subtype: a.subtype, number: a.number, balance: a.balance,
      creditLimit: a.credit_limit, availableCredit: a.available_credit, updatedAt: a.updated_at,
    })),
    bankBalance: round2(bank.reduce((s, a) => s + (a.balance ?? 0), 0)),
    creditUsed: round2(credit.reduce((s, a) => s + Math.max((a.credit_limit ?? 0) - (a.available_credit ?? 0), 0), 0)),
  };
}

export function cards(db: Db) {
  const t = today();
  const accounts = all<Record<string, any>>(db, "SELECT * FROM accounts WHERE type='CREDIT' ORDER BY name");
  return accounts.map((a) => {
    const bills = all<{ month: string; total: number; count: number }>(
      db,
      `SELECT bill_month AS month,
              SUM(CASE WHEN direction='out' THEN value ELSE -value END) AS total, COUNT(*) AS count
       FROM transactions WHERE account_id=? AND bill_month IS NOT NULL AND kind IN ('normal','investment')
       GROUP BY bill_month ORDER BY bill_month DESC LIMIT 8`,
      a.id,
    ).map((b) => ({
      month: b.month,
      total: round2(b.total),
      count: b.count,
      status: b.month > t.slice(0, 7) ? 'futura' : b.month === t.slice(0, 7) ? 'atual' : 'anterior',
    }));
    const limit = a.credit_limit ?? null;
    const available = a.available_credit ?? null;
    return {
      id: a.id,
      name: a.name,
      number: a.number,
      limit,
      available,
      used: limit != null && available != null ? round2(limit - available) : null,
      usedPercent: limit ? round2(((limit - (available ?? limit)) / limit) * 100) : null,
      dueDate: a.due_date,
      closeDate: a.close_date,
      bills, // estimativa montada a partir dos lançamentos, não é o valor oficial da fatura
    };
  });
}

export function installments(db: Db) {
  const t = today();
  const rows = all<{
    account_id: string; description: string; value: number; date: string;
    installment_number: number | null; total_installments: number; purchase_date: string | null;
  }>(
    db,
    `SELECT account_id, description, value, date, installment_number, total_installments, purchase_date
     FROM transactions WHERE direction='out' AND total_installments>1`,
  );
  // A descrição traz o número da parcela ("Loja 2/4", "Loja 3/4"): ele sai da chave para juntar a mesma compra.
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = [r.account_id, r.description.replace(/\d+\s*\/\s*\d+/g, '').replace(/\s+/g, ' ').trim().toLowerCase(), r.total_installments, r.purchase_date].join('|');
    const g = groups.get(key);
    g ? g.push(r) : groups.set(key, [r]);
  }
  const list = [...groups.values()]
    .map((g) => {
      const total = g[0].total_installments;
      const paid = Math.max(0, ...g.filter((r) => r.date <= t).map((r) => r.installment_number ?? 0));
      const remaining = Math.max(total - paid, 0);
      const value = g.reduce((s, r) => s + r.value, 0) / g.length;
      const next = g.filter((r) => r.date > t).map((r) => r.date).sort()[0] ?? null;
      return {
        description: g[0].description.replace(/\s*\d+\s*\/\s*\d+\s*/g, ' ').replace(/\s+/g, ' ').trim() || g[0].description,
        installmentValue: round2(value),
        totalInstallments: total,
        paidInstallments: paid,
        remainingInstallments: remaining,
        remainingAmount: round2(remaining * value),
        nextDate: next,
        purchaseDate: g[0].purchase_date,
      };
    })
    .filter((r) => r.remainingInstallments > 0)
    .sort((a, b) => b.remainingAmount - a.remainingAmount);
  return {
    items: list,
    totalRemaining: round2(list.reduce((s, r) => s + r.remainingAmount, 0)),
    monthlyCommitment: round2(list.reduce((s, r) => s + r.installmentValue, 0)),
  };
}

const normalizeName = (s: string) =>
  s.toLowerCase().replace(/\d+\/\d+/g, '').replace(/[^a-zà-ú ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Gastos que aparecem em 3+ meses distintos com valor parecido: assinaturas e contas fixas. */
export function recurring(db: Db, months = 6) {
  const since = `${shiftMonth(currentMonth(), -(months - 1))}-01`;
  const rows = all<{ name: string; date: string; value: number }>(
    db,
    `SELECT COALESCE(merchant, description) AS name, date, value FROM transactions
     WHERE kind='normal' AND direction='out' AND date>=? AND (total_installments IS NULL OR total_installments<=1)`,
    since,
  );
  const groups = new Map<string, { name: string; items: { date: string; value: number }[] }>();
  for (const r of rows) {
    const key = normalizeName(r.name);
    if (!key) continue;
    const g = groups.get(key) ?? { name: r.name, items: [] };
    g.items.push({ date: r.date, value: r.value });
    groups.set(key, g);
  }
  const out = [];
  for (const g of groups.values()) {
    const monthsSeen = new Set(g.items.map((i) => i.date.slice(0, 7)));
    if (monthsSeen.size < 3) continue;
    const values = g.items.map((i) => i.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    if (min <= 0 || max / min > 1.25) continue;
    const last = g.items.reduce((a, b) => (a.date > b.date ? a : b));
    out.push({
      name: g.name,
      averageValue: round2(values.reduce((s, v) => s + v, 0) / values.length),
      monthsSeen: monthsSeen.size,
      lastDate: last.date,
    });
  }
  out.sort((a, b) => b.averageValue - a.averageValue);
  return { items: out, monthlyTotal: round2(out.reduce((s, r) => s + r.averageValue, 0)) };
}

export interface DebtInput {
  name: string;
  creditor?: string | null;
  total?: number;
  remaining?: number;
  monthly_payment?: number;
  due_day?: number | null;
  interest_rate?: number | null;
  notes?: string | null;
}

export function listDebts(db: Db) {
  const items = all<Record<string, any>>(db, 'SELECT * FROM debts WHERE archived=0 ORDER BY remaining DESC, name');
  return {
    items,
    totalRemaining: round2(items.reduce((s, d) => s + d.remaining, 0)),
    monthlyPayments: round2(items.reduce((s, d) => s + d.monthly_payment, 0)),
  };
}

export function saveDebt(db: Db, input: DebtInput, id?: number): number {
  const vals = [
    input.name, input.creditor ?? null, input.total ?? 0, input.remaining ?? 0, input.monthly_payment ?? 0,
    input.due_day ?? null, input.interest_rate ?? null, input.notes ?? null,
  ] as (string | number | null)[];
  if (id) {
    db.prepare('UPDATE debts SET name=?,creditor=?,total=?,remaining=?,monthly_payment=?,due_day=?,interest_rate=?,notes=? WHERE id=? AND archived=0')
      .run(...vals, id);
    return id;
  }
  const r = db
    .prepare('INSERT INTO debts(name,creditor,total,remaining,monthly_payment,due_day,interest_rate,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(...vals, new Date().toISOString());
  return Number(r.lastInsertRowid);
}

export function archiveDebt(db: Db, id: number): boolean {
  return Number(db.prepare('UPDATE debts SET archived=1 WHERE id=? AND archived=0').run(id).changes) > 0;
}

export function dataCoverage(db: Db) {
  const r = one<{ first: string | null; last: string | null; n: number }>(
    db, 'SELECT MIN(date) AS first, MAX(date) AS last, COUNT(*) AS n FROM transactions');
  return { firstDate: r?.first ?? null, lastDate: r?.last ?? null, transactionCount: r?.n ?? 0 };
}
