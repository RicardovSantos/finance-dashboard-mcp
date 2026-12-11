import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

// A configuração é lida na importação: define o ambiente antes de carregar os módulos.
const pluggy = http.createServer((req, res) => handlePluggy(req, res));
await new Promise<void>((r) => pluggy.listen(0, '127.0.0.1', r));
const pluggyUrl = `http://127.0.0.1:${(pluggy.address() as AddressInfo).port}`;

Object.assign(process.env, {
  PLUGGY_BASE_URL: pluggyUrl,
  PLUGGY_CLIENT_ID: 'id',
  PLUGGY_CLIENT_SECRET: 'secret',
  PLUGGY_ITEM_ID: 'item-1',
  APP_PASSWORD: 'senha-de-teste-123',
  MCP_SECRET: 'segredo-mcp-de-teste-com-mais-de-24-chars',
  SESSION_SECRET: 'sessao-de-teste-1234567890',
  MCP_HOST: 'mcp.exemplo.test',
  DATA_DIR: '/tmp/fincontrol-test-unused',
});

const { openDb } = await import('../src/db.js');
const { createApp } = await import('../src/app.js');
const { runSync, reclassifyAll } = await import('../src/sync.js');
const q = await import('../src/queries.js');

const today = q.today();
const month = today.slice(0, 7);
const prevMonth = q.shiftMonth(month, -1);
const d = (m: string, day: string) => `${m}-${day}T00:00:00.000Z`;

let pendingIds = ['pend-1'];
const txs = () => [
  { id: 'sal', accountId: 'bank', date: d(month, '01'), description: 'Salário Empresa', amount: 5000, type: 'CREDIT', status: 'POSTED', category: 'Salary' },
  { id: 'mkt', accountId: 'bank', date: d(month, '02'), description: 'Supermercado X', amount: -300.5, type: 'DEBIT', status: 'POSTED', category: 'Groceries' },
  { id: 'pay', accountId: 'bank', date: d(month, '03'), description: 'Pagamento de fatura', amount: -900, type: 'DEBIT', status: 'POSTED', category: 'Credit card payment' },
  { id: 'inv', accountId: 'bank', date: d(month, '04'), description: 'Aplicação RDB', amount: -1000, type: 'DEBIT', status: 'POSTED', category: 'Fixed income investment' },
  { id: 'old', accountId: 'bank', date: d(prevMonth, '10'), description: 'Supermercado X', amount: -100, type: 'DEBIT', status: 'POSTED', category: 'Groceries' },
  {
    id: 'cc1', accountId: 'card', date: d(month, '05'), description: 'Loja Parcelada 2/4', amount: 250, type: 'DEBIT', status: 'POSTED', category: 'Shopping',
    creditCardMetadata: { installmentNumber: 2, totalInstallments: 4, purchaseDate: d(prevMonth, '05'), billForecastDate: month },
  },
  { id: 'netflix1', accountId: 'card', date: d(q.shiftMonth(month, -2), '08'), description: 'NETFLIX', amount: 39.9, type: 'DEBIT', status: 'POSTED', category: 'Video streaming', merchant: { name: 'Netflix' } },
  { id: 'netflix2', accountId: 'card', date: d(prevMonth, '08'), description: 'NETFLIX', amount: 39.9, type: 'DEBIT', status: 'POSTED', category: 'Video streaming', merchant: { name: 'Netflix' } },
  { id: 'netflix3', accountId: 'card', date: d(month, '01'), description: 'NETFLIX', amount: 39.9, type: 'DEBIT', status: 'POSTED', category: 'Video streaming', merchant: { name: 'Netflix' } },
  ...pendingIds.map((id) => ({ id, accountId: 'card', date: d(q.shiftMonth(month, 1), '05'), description: 'Loja Parcelada 3/4', amount: 250, type: 'DEBIT', status: 'PENDING', category: 'Shopping',
    creditCardMetadata: { installmentNumber: 3, totalInstallments: 4, purchaseDate: d(prevMonth, '05'), billForecastDate: q.shiftMonth(month, 1) } })),
];

function handlePluggy(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url!, 'http://x');
  const send = (body: unknown, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/auth') return send({ apiKey: 'key' });
  if (req.headers['x-api-key'] !== 'key') return send({}, 403);
  if (url.pathname === '/items/item-1') return send({ id: 'item-1', status: 'UPDATED', lastUpdatedAt: '2026-10-19T10:00:00Z', consentExpiresAt: '2027-10-19T00:00:00Z' });
  if (url.pathname === '/accounts') return send({ results: [
    { id: 'bank', type: 'BANK', subtype: 'CHECKING_ACCOUNT', name: 'Conta', balance: 1234.56 },
    { id: 'card', type: 'CREDIT', subtype: 'CREDIT_CARD', name: 'Cartão Demo', balance: 800, creditData: { creditLimit: 5000, availableCreditLimit: 4000, balanceDueDate: '2026-11-10T00:00:00Z' } },
  ] });
  if (url.pathname === '/v2/transactions') {
    const accountId = url.searchParams.get('accountId');
    const all = txs().filter((t) => t.accountId === accountId);
    // duas páginas para exercitar o cursor
    if (!url.searchParams.get('after')) {
      const half = Math.ceil(all.length / 2);
      return send({ results: all.slice(0, half), next: `?accountId=${accountId}&after=p2` });
    }
    return send({ results: all.slice(Math.ceil(all.length / 2)), next: null });
  }
  send({}, 404);
}

describe('FinControl', () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  let base = '';
  let server: http.Server;
  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => { server.close(); pluggy.close(); });

  let cookie = '';

  it('bloqueia a API sem login e rejeita senha errada', async () => {
    assert.equal((await fetch(`${base}/api/overview`)).status, 401);
    const bad = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'errada' }) });
    assert.equal(bad.status, 401);
    const ok = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'senha-de-teste-123' }) });
    assert.equal(ok.status, 200);
    cookie = ok.headers.get('set-cookie')!.split(';')[0];
    assert.match(ok.headers.get('set-cookie')!, /HttpOnly/);
    assert.match(ok.headers.get('set-cookie')!, /SameSite=Strict/);
  });

  it('sincroniza contas e transações com paginação por cursor, sem duplicar', async () => {
    const r1 = await runSync(db);
    assert.equal(r1.ok, true, r1.error);
    assert.equal(r1.accounts, 2);
    assert.equal(r1.transactions, txs().length);
    assert.equal(r1.inserted, txs().length);
    const r2 = await runSync(db);
    assert.equal(r2.inserted, 0);
    assert.equal(r2.updated, txs().length);
    const n = (db.prepare('SELECT COUNT(*) AS n FROM transactions').get() as { n: number }).n;
    assert.equal(n, txs().length);
  });

  it('remove pendente que sumiu da Pluggy (virou lançamento postado)', async () => {
    pendingIds = ['posted-1'];
    const r = await runSync(db);
    assert.equal(r.removedPending, 1);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE id='pend-1'").get() as { n: number }).n, 0);
  });

  it('não conta fatura paga, investimento nem transferência como gasto ou renda', () => {
    const o = q.overview(db, month);
    assert.equal(o.income, 5000);
    // mercado 300,50 + parcela 250 + netflix 39,90 (hoje >= dia 5? só conta o que já ocorreu)
    const expected = 300.5 + 39.9 + (today >= `${month}-05` ? 250 : 0);
    assert.equal(o.expenses, Math.round(expected * 100) / 100);
    assert.equal(o.investments, today >= `${month}-04` ? 1000 : 0);
    assert.ok(o.categories.find((c) => c.category === 'Mercado'));
  });

  it('detecta parcelas em aberto e gasto recorrente', () => {
    const inst = q.installments(db);
    assert.equal(inst.items.length, 1);
    assert.equal(inst.items[0].installmentValue, 250);
    assert.equal(inst.items[0].remainingInstallments > 0, true);
    const rec = q.recurring(db);
    assert.equal(rec.items.some((i) => i.name === 'Netflix'), true);
  });

  it('cartão: limite, usado e faturas estimadas', () => {
    const [card] = q.cards(db);
    assert.equal(card.limit, 5000);
    assert.equal(card.used, 1000);
    assert.equal(card.usedPercent, 20);
    assert.equal(card.dueDate, '2026-11-10');
    assert.ok(card.bills.length >= 1);
  });

  it('busca com caracteres especiais não quebra e filtra por categoria em português', () => {
    assert.equal(q.listTransactions(db, { q: "100%_'" }).total, 0);
    const r = q.listTransactions(db, { category: 'Mercado' });
    assert.equal(r.total, 2);
    assert.equal(r.items[0].categoryLabel, 'Mercado');
  });

  it('reclassifyAll é idempotente', () => {
    reclassifyAll(db);
    assert.equal(q.overview(db, month).income, 5000);
  });

  it('CRUD de dívidas com validação', async () => {
    const h = { 'Content-Type': 'application/json', cookie };
    const bad = await fetch(`${base}/api/debts`, { method: 'POST', headers: h, body: JSON.stringify({ name: '', remaining: -1 }) });
    assert.equal(bad.status, 400);
    const created = await fetch(`${base}/api/debts`, { method: 'POST', headers: h, body: JSON.stringify({ name: 'Empréstimo', remaining: 1000, monthly_payment: 100, due_day: 10 }) });
    assert.equal(created.status, 201);
    const { id } = await created.json() as { id: number };
    const list = await (await fetch(`${base}/api/debts`, { headers: { cookie } })).json() as any;
    assert.equal(list.totalRemaining, 1000);
    assert.equal((await fetch(`${base}/api/debts/${id}`, { method: 'DELETE', headers: { cookie } })).status, 200);
    assert.equal(((await (await fetch(`${base}/api/debts`, { headers: { cookie } })).json()) as any).items.length, 0);
  });

  it('API autenticada devolve overview completo', async () => {
    const r = await fetch(`${base}/api/overview`, { headers: { cookie } });
    assert.equal(r.status, 200);
    const body = await r.json() as any;
    assert.equal(body.series.length, 6);
    assert.equal(body.accounts.bankBalance, 1234.56);
    assert.equal(body.sync.last.ok, true);
  });

  it('domínio do MCP só serve /mcp e /health (o painel e a API não)', async () => {
    const get = (path: string, host: string) => new Promise<number>((resolve, reject) => {
      const u = new URL(base);
      http.get({ host: u.hostname, port: u.port, path, headers: { host } }, (r) => { r.resume(); resolve(r.statusCode!); }).on('error', reject);
    });
    assert.equal(await get('/health', 'mcp.exemplo.test'), 200);
    assert.equal(await get('/api/session', 'mcp.exemplo.test'), 404);
    assert.equal(await get('/', 'mcp.exemplo.test'), 404);
    assert.equal(await get('/api/session', 'painel.exemplo.test'), 200);
  });

  describe('MCP', () => {
    const secret = process.env.MCP_SECRET!;
    const rpc = (url: string, body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });

    it('esconde o endpoint sem segredo correto', async () => {
      assert.equal((await rpc(`${base}/mcp/errado`, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 404);
      assert.equal((await rpc(`${base}/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 404);
    });

    it('lista as ferramentas, todas somente leitura', async () => {
      const r = await rpc(`${base}/mcp/${secret}`, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      assert.equal(r.status, 200);
      const { result } = await r.json() as any;
      const names = result.tools.map((t: any) => t.name);
      for (const n of ['resumo_financeiro', 'listar_transacoes', 'cartoes', 'parcelas_abertas', 'dividas', 'status_sincronizacao']) assert.ok(names.includes(n), n);
      assert.ok(result.tools.every((t: any) => t.annotations?.readOnlyHint === true));
    });

    it('aceita Bearer e executa uma ferramenta', async () => {
      const r = await rpc(`${base}/mcp`, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'resumo_financeiro', arguments: { mes: month } } }, { Authorization: `Bearer ${secret}` });
      assert.equal(r.status, 200);
      const { result } = await r.json() as any;
      const data = JSON.parse(result.content[0].text);
      assert.equal(data.income, 5000);
    });

    it('valida parâmetros', async () => {
      const r = await rpc(`${base}/mcp/${secret}`, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'resumo_financeiro', arguments: { mes: '2026-13' } } });
      const body = await r.json() as any;
      assert.ok(body.error || body.result?.isError);
    });
  });
});
