import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

Object.assign(process.env, { APP_PASSWORD: 'senha-de-teste-123', SESSION_SECRET: 'sessao-de-teste-1234567890', DATA_DIR: '/tmp/fincontrol-test-unused' });

const { pluggyBaseUrl } = await import('../src/config.js');
const { openDb } = await import('../src/db.js');
const { seedDemo } = await import('../src/demo.js');
const b = await import('../src/budget.js');
const q = await import('../src/queries.js');

describe('PLUGGY_BASE_URL (para onde as credenciais são enviadas)', () => {
  it('aceita o padrão, HTTPS e HTTP só em loopback', () => {
    assert.equal(pluggyBaseUrl(undefined), 'https://api.pluggy.ai');
    assert.equal(pluggyBaseUrl('https://api.exemplo.test/'), 'https://api.exemplo.test');
    assert.equal(pluggyBaseUrl('http://127.0.0.1:4000'), 'http://127.0.0.1:4000');
    assert.equal(pluggyBaseUrl('http://localhost:4000'), 'http://localhost:4000');
  });
  it('recusa HTTP remoto, credenciais na URL, esquemas estranhos e lixo', () => {
    for (const bad of ['http://api.exemplo.test', 'https://user:pass@api.exemplo.test', 'ftp://api.exemplo.test', 'javascript:alert(1)', 'nao-e-url', 'http://127.0.0.1.evil.test']) {
      assert.throws(() => pluggyBaseUrl(bad), undefined, bad);
    }
  });
});

describe('modo demonstração', () => {
  it('cria só dados fictícios e o orçamento calcula sem erro', () => {
    const db = openDb(':memory:');
    const r = seedDemo(db);
    assert.ok(r.transactions > 10);
    const names = (db.prepare('SELECT description FROM transactions').all() as { description: string }[]).map((x) => x.description).join('|');
    assert.match(names, /Demo|Exemplo/);
    const o = q.overview(db, q.currentMonth());
    assert.ok(o.income > 0);
    const bud = b.budget(db, q.currentMonth());
    assert.ok(bud.income.items.length >= 1);
    assert.equal(typeof bud.totals.net, 'number');
  });
});
