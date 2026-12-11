import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, describe, it } from 'node:test';

// A configuração é lida na importação: o login do teste HTTP precisa destas variáveis antes de carregar os módulos.
Object.assign(process.env, {
  APP_PASSWORD: 'senha-de-teste-123',
  SESSION_SECRET: 'sessao-de-teste-1234567890',
  DATA_DIR: '/tmp/fincontrol-test-unused',
});

const { openDb } = await import('../src/db.js');
const { createApp } = await import('../src/app.js');
const b = await import('../src/budget.js');
const q = await import('../src/queries.js');

const M = q.currentMonth();
const next = (n: number) => q.shiftMonth(M, n);

type Db = ReturnType<typeof openDb>;
let seq = 0;

function account(db: Db, id: string, type: 'BANK' | 'CREDIT', extra: { close?: string; due?: string; balance?: number } = {}) {
  db.prepare('INSERT INTO accounts(id,type,name,balance,due_date,close_date,updated_at) VALUES(?,?,?,?,?,?,?)')
    .run(id, type, id, extra.balance ?? 0, extra.due ?? null, extra.close ?? null, 'now');
}

function tx(db: Db, t: {
  account: string; date: string; description: string; value: number; direction?: 'in' | 'out'; kind?: string;
  n?: number; total?: number; purchase?: string; bill?: string | null; id?: string;
}) {
  const id = t.id ?? `t${++seq}`;
  db.prepare(
    `INSERT INTO transactions(id,account_id,date,description,value,direction,kind,installment_number,total_installments,purchase_date,bill_month,synced_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, t.account, t.date, t.description, t.value, t.direction ?? 'out', t.kind ?? 'normal', t.n ?? null, t.total ?? null, t.purchase ?? null, t.bill ?? null, 'now');
  return id;
}

const item = (db: Db, over: Record<string, unknown>) => {
  const p = b.parseBudgetItem({ kind: 'fixed', name: 'Conta', amount: 100, start_month: M, ...over });
  assert.ok(p.ok, p.ok ? '' : p.error);
  return b.saveBudgetItem(db, p.value)!;
};

describe('Orçamento', () => {
  it('fatura do mês usa bill_month e, sem ele, o dia de fechamento do cartão', () => {
    const db = openDb(':memory:');
    account(db, 'nu', 'CREDIT', { close: '2026-01-10' }); // fecha dia 10
    account(db, 'um', 'CREDIT'); // sem close_date: padrão dia 1
    const a = tx(db, { account: 'nu', date: `${M}-12`, description: 'Depois do fechamento', value: 100 }); // -> M+1
    const c = tx(db, { account: 'nu', date: `${M}-05`, description: 'Antes do fechamento', value: 50 }); // -> M
    const d = tx(db, { account: 'nu', date: `${M}-20`, description: 'Com bill_month', value: 30, bill: M }); // -> M
    const e = tx(db, { account: 'um', date: `${M}-05`, description: 'Padrão dia 1', value: 70 }); // -> M+1
    tx(db, { account: 'nu', date: `${M}-06`, description: 'Estorno', value: 10, direction: 'in' }); // -> M, subtrai
    tx(db, { account: 'nu', date: `${M}-07`, description: 'Pagamento', value: 999, kind: 'card_payment' }); // nunca entra
    const cur = b.budget(db, M).card;
    assert.deepEqual(cur.items.map((i) => i.id).sort(), [c, d, cur.items.find((i) => i.description === 'Estorno')!.id].sort());
    assert.equal(cur.total, 70); // 50 + 30 - 10
    const nx = b.budget(db, next(1)).card;
    assert.deepEqual(nx.items.map((i) => i.id).sort(), [a, e].sort());
    assert.equal(nx.total, 170);
  });

  it('parcela 4/6 projeta 5/6 e 6/6 nas próximas faturas e para depois da última', () => {
    const db = openDb(':memory:');
    account(db, 'nu', 'CREDIT');
    tx(db, { account: 'nu', date: `${M}-03`, description: 'Loja Exemplo 4/6', value: 400, n: 4, total: 6, purchase: next(-4) + '-03', bill: M });
    const m1 = b.budget(db, next(1)).card.items;
    assert.equal(m1.length, 1);
    assert.equal(m1[0].installmentNumber, 5);
    assert.equal(m1[0].projected, true);
    assert.equal(m1[0].id, null);
    assert.equal(m1[0].value, 400);
    const m2 = b.budget(db, next(2)).card.items;
    assert.equal(m2[0].installmentNumber, 6);
    assert.equal(m2[0].projected, true);
    assert.equal(b.budget(db, next(3)).card.items.length, 0);
    assert.equal(b.budget(db, M).card.items.length, 1);
    assert.equal(b.budget(db, M).card.items[0].projected, false);
  });

  it('não duplica parcela que já existe como lançamento real', () => {
    const db = openDb(':memory:');
    account(db, 'nu', 'CREDIT');
    const purchase = `${next(-3)}-03`;
    tx(db, { account: 'nu', date: `${M}-03`, description: 'Loja 4/6', value: 200, n: 4, total: 6, purchase, bill: M });
    tx(db, { account: 'nu', date: `${next(1)}-03`, description: 'Loja 5/6', value: 200, n: 5, total: 6, purchase, bill: next(1) });
    const m1 = b.budget(db, next(1)).card.items;
    assert.equal(m1.length, 1);
    assert.equal(m1[0].projected, false);
    const m2 = b.budget(db, next(2)).card.items;
    assert.equal(m2.length, 1);
    assert.equal(m2[0].installmentNumber, 6);
    assert.equal(m2[0].projected, true);
  });

  it('divisão de 50% vale para todas as parcelas e o reembolso é detectado pela transferência', () => {
    const db = openDb(':memory:');
    account(db, 'nu', 'CREDIT');
    account(db, 'bank', 'BANK');
    const purchase = `${next(-3)}-03`;
    tx(db, { account: 'nu', date: `${M}-03`, description: 'Loja Exemplo 4/6', value: 400, n: 4, total: 6, purchase, bill: M });
    const key = ['nu', 'loja exemplo', 6, purchase].join('|');
    b.saveSplit(db, { group_key: key, person: 'Pessoa A', share_percent: 50, share_amount: null });

    let r = b.budget(db, M);
    assert.equal(r.card.total, 400);
    assert.equal(r.card.othersOwe, 200);
    assert.equal(r.card.personal, 200);
    assert.equal(r.card.items[0].owed, 200);
    assert.equal(r.card.items[0].groupKey, key);
    assert.equal(r.reimbursements.length, 1);
    assert.deepEqual([r.reimbursements[0].person, r.reimbursements[0].amount, r.reimbursements[0].paid], ['Pessoa A', 200, false]);
    // parcela projetada também é dividida
    assert.equal(b.budget(db, next(1)).card.items[0].owed, 200);

    tx(db, { account: 'bank', date: `${M}-15`, description: 'Pix recebido PESSOA A', value: 200, direction: 'in' });
    r = b.budget(db, M);
    assert.equal(r.reimbursements[0].paid, true);
    assert.equal(r.reimbursements[0].paidSource, 'auto');

    b.setBudgetStatus(db, M, 'reimb:pessoa a', 'unpaid');
    r = b.budget(db, M);
    assert.deepEqual([r.reimbursements[0].paid, r.reimbursements[0].paidSource], [false, 'manual']);

    // valor fixo por parcela
    b.saveSplit(db, { group_key: key, person: 'Pessoa A', share_percent: null, share_amount: 150 });
    assert.equal(b.budget(db, M).card.othersOwe, 150);
    b.deleteSplit(db, key);
    assert.equal(b.budget(db, M).card.othersOwe, 0);
  });

  it('dívida de 3 parcelas aparece nos meses 1..3, com saldo restante, e some no 4º', () => {
    const db = openDb(':memory:');
    item(db, { kind: 'debt', name: 'Acordo', amount: 100, installments: 3 });
    const at = (n: number) => b.budget(db, next(n)).debts;
    assert.deepEqual(at(0).items.map((d) => [d.installment, d.totalInstallments, d.remainingAfter]), [[1, 3, 200]]);
    assert.deepEqual(at(1).items.map((d) => [d.installment, d.remainingAfter]), [[2, 100]]);
    assert.deepEqual(at(2).items.map((d) => [d.installment, d.remainingAfter]), [[3, 0]]);
    assert.equal(at(3).items.length, 0);
    assert.equal(at(3).total, 0);
    assert.equal(b.budget(db, next(-1)).debts.items.length, 0); // antes do início
    // devendo: 3 parcelas, a de M ainda não paga
    assert.equal(b.budget(db, M).owed.debts, 300);
    b.setBudgetStatus(db, M, `item:${at(0).items[0].id}`, 'paid');
    assert.equal(b.budget(db, M).owed.debts, 200);
  });

  it('conta fixa é paga por match_text (sem acento/maiúscula) e o status manual vence', () => {
    const db = openDb(':memory:');
    account(db, 'bank', 'BANK');
    const id = item(db, { name: 'Luz', amount: 180, match_text: 'ENERGIA|LUZ-DEMO' });
    const other = item(db, { name: 'Internet', amount: 100, match_text: 'OperadoraX' });
    assert.equal(b.budget(db, M).fixed.items.find((i) => i.id === id)!.paid, false);

    tx(db, { account: 'bank', date: `${M}-08`, description: 'Pagamento Energia Fatura', value: 181.2 });
    let line = b.budget(db, M).fixed.items.find((i) => i.id === id)!;
    assert.deepEqual([line.paid, line.paidSource], [true, 'auto']);
    assert.equal(line.matched?.value, 181.2);
    assert.equal(line.matched?.date, `${M}-08`);
    assert.equal(b.budget(db, M).fixed.items.find((i) => i.id === other)!.paid, false);

    b.setBudgetStatus(db, M, `item:${id}`, 'unpaid');
    line = b.budget(db, M).fixed.items.find((i) => i.id === id)!;
    assert.deepEqual([line.paid, line.paidSource], [false, 'manual']);
    b.setBudgetStatus(db, M, `item:${id}`, null);
    assert.equal(b.budget(db, M).fixed.items.find((i) => i.id === id)!.paidSource, 'auto');

    // acento no termo também casa
    const acc = item(db, { name: 'Cabelo', amount: 50, match_text: 'Salão Demo' });
    tx(db, { account: 'bank', date: `${M}-09`, description: 'SALAO DEMO', value: 50 });
    assert.equal(b.budget(db, M).fixed.items.find((i) => i.id === acc)!.paid, true);
  });

  it('renda é recebida quando entra lançamento que casa', () => {
    const db = openDb(':memory:');
    account(db, 'bank', 'BANK');
    const id = item(db, { kind: 'income', name: 'Salário', amount: 3000, match_text: 'Albatroz' });
    tx(db, { account: 'bank', date: `${M}-05`, description: 'Albatroz seguranca', value: 3000, direction: 'out' }); // saída não conta
    assert.equal(b.budget(db, M).income.items[0].paid, false);
    tx(db, { account: 'bank', date: `${M}-05`, description: 'Albatroz seguranca', value: 3000, direction: 'in' });
    const r = b.budget(db, M);
    assert.equal(r.income.items.find((i) => i.id === id)!.paidSource, 'auto');
    assert.equal(r.totals.receivedIn, 3000);
    assert.equal(r.totals.pendingIn, 0);
  });

  it('fatura é paga por card_payment do banco e o manual vence', () => {
    const db = openDb(':memory:');
    account(db, 'nu', 'CREDIT');
    account(db, 'bank', 'BANK');
    tx(db, { account: 'nu', date: `${M}-02`, description: 'Compra', value: 300, bill: M });
    assert.equal(b.budget(db, M).card.paid, false);
    tx(db, { account: 'bank', date: `${M}-10`, description: 'Pagamento de fatura', value: 100, kind: 'card_payment' });
    assert.equal(b.budget(db, M).card.paid, false); // só parte do total
    tx(db, { account: 'bank', date: `${M}-11`, description: 'Pagamento de fatura', value: 200, kind: 'card_payment' });
    let c = b.budget(db, M).card;
    assert.deepEqual([c.paid, c.paidSource], [true, 'auto']);
    b.setBudgetStatus(db, M, 'card', 'unpaid');
    c = b.budget(db, M).card;
    assert.deepEqual([c.paid, c.paidSource], [false, 'manual']);
    // mês passado com qualquer pagamento no mês conta como paga
    tx(db, { account: 'nu', date: `${next(-2)}-02`, description: 'Compra velha', value: 900, bill: next(-1) });
    tx(db, { account: 'bank', date: `${next(-1)}-10`, description: 'Pagamento de fatura', value: 10, kind: 'card_payment' });
    assert.equal(b.budget(db, next(-1)).card.paid, true);
  });

  it('totais: sobra, gasto pessoal, devendo, pago/pendente e saldo em conta', () => {
    const db = openDb(':memory:');
    account(db, 'nu', 'CREDIT', { due: '2026-01-20' });
    account(db, 'bank', 'BANK', { balance: 777.77 });
    const purchase = `${next(-3)}-03`;
    tx(db, { account: 'nu', date: `${M}-03`, description: 'Loja Exemplo 4/6', value: 400, n: 4, total: 6, purchase, bill: M });
    b.saveSplit(db, { group_key: ['nu', 'loja exemplo', 6, purchase].join('|'), person: 'Pessoa A', share_percent: 50, share_amount: null });
    item(db, { kind: 'income', name: 'Salário', amount: 5000 });
    const luz = item(db, { name: 'Luz', amount: 1000, match_text: 'energia' });
    item(db, { kind: 'debt', name: 'Acordo', amount: 200, installments: 3 });
    tx(db, { account: 'bank', date: `${M}-04`, description: 'ENERGIA SP', value: 1000 });

    const r = b.budget(db, M);
    assert.equal(r.totals.income, 5000);
    assert.equal(r.totals.reimbursements, 200);
    assert.equal(r.totals.outflow, 1600); // 400 + 1000 + 200
    assert.equal(r.totals.net, 3600); // 5000 + 200 - 1600
    assert.equal(r.totals.personalSpend, 1400); // 200 + 1000 + 200
    assert.equal(r.totals.paidOut, 1000);
    assert.equal(r.totals.pendingOut, 600);
    assert.equal(r.totals.receivedIn, 0);
    assert.equal(r.totals.pendingIn, 5200);
    assert.equal(r.fixed.items.find((i) => i.id === luz)!.paid, true);
    assert.equal(r.bankBalance, 777.77);
    assert.equal(r.card.dueDate, `${M}-20`);
    // devendo: fatura M (400) + 5/6 e 6/6 projetadas (800) = 1200; dívida: 200 restantes + 200 da parcela de M
    assert.equal(r.owed.card, 1200);
    assert.equal(r.owed.debts, 600);
    assert.equal(r.owed.total, 1800);

    // projeção: 6 meses, começando em M
    assert.equal(r.projection.length, 6);
    assert.equal(r.projection[0].month, M);
    assert.equal(r.projection[0].net, 3600);
    assert.equal(r.projection[1].card, 400);
    assert.equal(r.projection[1].reimbursements, 200);
    assert.equal(r.projection[3].card, 0);
    // fatura aberta atual = billMonthOf(hoje); nunca há estimativa nela nem antes
    assert.equal(r.projection[0].cardRecurringEstimate, 0);
  });

  it('estimativa de assinaturas só entra em faturas depois da fatura aberta', () => {
    const db = openDb(':memory:');
    account(db, 'nu', 'CREDIT');
    for (const n of [-3, -2, -1]) tx(db, { account: 'nu', date: `${q.shiftMonth(q.currentMonth(), n)}-08`, description: 'NETFLIX', value: 40, bill: next(n + 1) });
    const open = b.billMonthOf({ date: q.today(), bill_month: null });
    const proj = b.budget(db, open).projection;
    assert.equal(proj[0].cardRecurringEstimate, 0);
    assert.equal(proj[1].cardRecurringEstimate, 40);
    assert.equal(proj[1].net, -40);
  });

  describe('HTTP', () => {
    const db = openDb(':memory:');
    const app = createApp(db);
    const server = http.createServer(app);
    let base = '';
    let cookie = '';
    after(() => { server.close(); });
    const h = () => ({ 'Content-Type': 'application/json', cookie });
    const call = (method: string, path: string, body?: unknown) =>
      fetch(`${base}/api${path}`, { method, headers: h(), body: body === undefined ? undefined : JSON.stringify(body) });

    it('exige sessão em todas as rotas', async () => {
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      for (const [m, p] of [['GET', '/budget'], ['GET', '/budget/items'], ['POST', '/budget/items'], ['PUT', '/budget/items/1'],
        ['DELETE', '/budget/items/1'], ['PUT', '/budget/status'], ['PUT', '/budget/splits'], ['DELETE', '/budget/splits']]) {
        assert.equal((await call(m, p, m === 'GET' ? undefined : {})).status, 401, `${m} ${p}`);
      }
      const ok = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'senha-de-teste-123' }) });
      assert.equal(ok.status, 200);
      cookie = ok.headers.get('set-cookie')!.split(';')[0];
    });

    it('valida o corpo e devolve 400 em português', async () => {
      const bad = async (m: string, p: string, body: unknown) => {
        const r = await call(m, p, body);
        assert.equal(r.status, 400, `${m} ${p} ${JSON.stringify(body)}`);
        assert.equal(typeof ((await r.json()) as any).error, 'string');
      };
      await bad('POST', '/budget/items', { kind: 'outro', name: 'x', amount: 1 });
      await bad('POST', '/budget/items', { kind: 'fixed', name: '', amount: 1 });
      await bad('POST', '/budget/items', { kind: 'fixed', name: 'x', amount: 0 });
      await bad('POST', '/budget/items', { kind: 'fixed', name: 'x', amount: 5, installments: 0 });
      await bad('POST', '/budget/items', { kind: 'fixed', name: 'x', amount: 5, due_day: 32 });
      await bad('POST', '/budget/items', { kind: 'fixed', name: 'x', amount: 5, start_month: '2026-13' });
      await bad('POST', '/budget/items', { kind: 'fixed', name: 'x'.repeat(81), amount: 5 });
      await bad('PUT', '/budget/status', { month: 'abc', ref: 'card', status: 'paid' });
      await bad('PUT', '/budget/status', { month: M, ref: 'qualquer', status: 'paid' });
      await bad('PUT', '/budget/status', { month: M, ref: 'item:abc', status: 'paid' });
      await bad('PUT', '/budget/status', { month: M, ref: 'card', status: 'talvez' });
      await bad('PUT', '/budget/splits', { person: 'A' });
      await bad('PUT', '/budget/splits', { group_key: 'k', person: 'A', share_percent: 150 });
      await bad('PUT', '/budget/splits', { group_key: 'k', person: 'A', share_percent: 50, share_amount: 10 });
      await bad('DELETE', '/budget/splits', {});
    });

    it('CRUD de itens, status e divisões; month inválido cai no mês atual', async () => {
      const created = await call('POST', '/budget/items', { kind: 'income', name: 'Salário', amount: 3500, due_day: 5 });
      assert.equal(created.status, 201);
      const { id } = (await created.json()) as { id: number };
      const list = (await (await call('GET', '/budget/items')).json()) as any;
      assert.equal(list.items.length, 1);
      assert.equal(list.items[0].start_month, M); // padrão = mês atual

      assert.equal((await call('PUT', `/budget/items/${id}`, { kind: 'income', name: 'Salário CLT', amount: 3600 })).status, 200);
      assert.equal((await call('PUT', '/budget/items/9999', { kind: 'income', name: 'x', amount: 1 })).status, 404);

      const month = (await (await call('GET', '/budget?month=lixo')).json()) as any;
      assert.equal(month.month, M);
      assert.equal(month.income.items[0].name, 'Salário CLT');
      assert.equal(month.totals.income, 3600);

      assert.equal((await call('PUT', '/budget/status', { month: M, ref: `item:${id}`, status: 'paid' })).status, 200);
      const paid = (await (await call('GET', `/budget?month=${M}`)).json()) as any;
      assert.deepEqual([paid.income.items[0].paid, paid.income.items[0].paidSource], [true, 'manual']);
      assert.equal((await call('PUT', '/budget/status', { month: M, ref: `item:${id}`, status: null })).status, 200);

      assert.equal((await call('PUT', '/budget/splits', { group_key: 'tx:1', person: 'Pessoa A' })).status, 200);
      assert.equal((db.prepare('SELECT share_percent AS p FROM card_splits').get() as any).p, 50);
      assert.equal((await call('DELETE', '/budget/splits', { group_key: 'tx:1' })).status, 200);

      assert.equal((await call('DELETE', `/budget/items/${id}`)).status, 200);
      assert.equal((await call('DELETE', `/budget/items/${id}`)).status, 404);
      assert.equal(((await (await call('GET', '/budget/items')).json()) as any).items.length, 0);
    });
  });
});
