import { classify } from './classify.js';
import type { Db } from './db.js';
import { currentMonth, shiftMonth } from './queries.js';

/**
 * Dados 100% fictícios para conhecer o painel sem conectar banco nenhum.
 * Estabelecimentos, valores e pessoas são inventados; nada aqui vem de uma conta real.
 */
export function seedDemo(db: Db): { transactions: number } {
  const now = new Date().toISOString();
  const month = currentMonth();
  const at = (offset: number, day: number) => `${shiftMonth(month, offset)}-${String(day).padStart(2, '0')}`;

  const acc = db.prepare(
    'INSERT OR REPLACE INTO accounts(id,item_id,type,subtype,name,balance,currency,credit_limit,available_credit,due_date,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
  );
  acc.run('demo-bank', 'demo', 'BANK', 'CHECKING_ACCOUNT', 'Conta Demo', 2350.4, 'BRL', null, null, null, now);
  acc.run('demo-card', 'demo', 'CREDIT', 'CREDIT_CARD', 'Cartão Demo', 910, 'BRL', 6000, 5090, at(1, 10), now);

  type Tx = { id: string; account: string; date: string; description: string; value: number; dir: 'in' | 'out'; category: string;
    n?: number; total?: number; purchase?: string; bill?: string };
  const txs: Tx[] = [];
  const add = (t: Tx) => txs.push(t);
  for (const off of [-2, -1, 0]) {
    add({ id: `sal${off}`, account: 'demo-bank', date: at(off, 5), description: 'Salário Empresa Demo', value: 3000, dir: 'in', category: 'Salary' });
    add({ id: `mkt${off}a`, account: 'demo-bank', date: at(off, 8), description: 'Mercado Exemplo', value: 280 + off * 10, dir: 'out', category: 'Groceries' });
    add({ id: `mkt${off}b`, account: 'demo-bank', date: at(off, 20), description: 'Mercado Exemplo', value: 190, dir: 'out', category: 'Groceries' });
    add({ id: `pay${off}`, account: 'demo-bank', date: at(off, 10), description: 'Pagamento de fatura', value: 700, dir: 'out', category: 'Credit card payment' });
    add({ id: `str${off}`, account: 'demo-card', date: at(off, 3), description: 'Streaming Demo', value: 39.9, dir: 'out', category: 'Video streaming', bill: at(off + 1, 10).slice(0, 7) });
    add({ id: `fuel${off}`, account: 'demo-card', date: at(off, 12), description: 'Posto Exemplo', value: 160, dir: 'out', category: 'Gas stations', bill: at(off + 1, 10).slice(0, 7) });
    add({ id: `eat${off}`, account: 'demo-card', date: at(off, 15), description: 'Restaurante Demo', value: 85.5, dir: 'out', category: 'Eating out', bill: at(off + 1, 10).slice(0, 7) });
  }
  add({ id: 'inv0', account: 'demo-bank', date: at(0, 6), description: 'Aplicação renda fixa demo', value: 500, dir: 'out', category: 'Fixed income investment' });
  for (const [i, off] of [-1, 0].entries()) {
    add({ id: `eletro${off}`, account: 'demo-card', date: at(off, 2), description: 'Loja Eletro Demo 0' + (i + 2) + '/04', value: 250, dir: 'out', category: 'Electronics',
      n: i + 2, total: 4, purchase: at(-2, 2), bill: at(off + 1, 10).slice(0, 7) });
  }

  const ins = db.prepare(
    `INSERT OR REPLACE INTO transactions(id,account_id,date,description,merchant,value,direction,category,kind,status,currency,
      installment_number,total_installments,purchase_date,bill_month,synced_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const today = new Date().toISOString().slice(0, 10);
  let count = 0;
  for (const t of txs) {
    if (t.date > today) continue; // sem lançamentos no futuro
    ins.run(`demo-${t.id}`, t.account, t.date, t.description, null, t.value, t.dir, t.category, classify(t.category, t.description), 'POSTED', 'BRL',
      t.n ?? null, t.total ?? null, t.purchase ?? null, t.bill ?? null, now);
    count++;
  }

  const item = db.prepare('INSERT INTO budget_items(kind,name,amount,start_month,installments,due_day,match_text,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?)');
  item.run('income', 'Salário', 3000, shiftMonth(month, -2), null, 5, 'Salário', null, now);
  item.run('fixed', 'Aluguel', 1200, shiftMonth(month, -2), null, 7, null, null, now);
  item.run('fixed', 'Internet', 100, shiftMonth(month, -2), null, 15, 'INTERNET', null, now);
  item.run('debt', 'Empréstimo exemplo', 450, shiftMonth(month, -1), 10, 20, null, null, now);

  db.prepare('INSERT INTO debts(name,creditor,total,remaining,monthly_payment,due_day,interest_rate,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run('Empréstimo exemplo', 'Banco Fictício', 4500, 4050, 450, 20, 2.1, 'Dado de demonstração', now);
  db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)').run('demo', JSON.stringify({ seededAt: now }));
  return { transactions: count };
}
