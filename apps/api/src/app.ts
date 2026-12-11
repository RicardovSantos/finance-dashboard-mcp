import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkPassword, clearSessionCookie, isAuthenticated, loginLimiter, requireSession, setSessionCookie,
} from './auth.js';
import { config, loginEnabled, mcpEnabled, pluggyConfigured } from './config.js';
import type { Db } from './db.js';
import { mcpHandler } from './mcp.js';
import * as b from './budget.js';
import * as q from './queries.js';
import { lastSync, runSync } from './sync.js';

const num = (v: unknown): number | undefined => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const str = (v: unknown, max = 120): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

function parseDebt(body: any): { ok: true; value: q.DebtInput } | { ok: false; error: string } {
  const name = str(body?.name, 80);
  if (!name) return { ok: false, error: 'Informe o nome da dívida' };
  const money = (v: unknown) => (v === undefined || v === null || v === '' ? 0 : Number(v));
  const total = money(body.total), remaining = money(body.remaining), monthly = money(body.monthly_payment);
  if ([total, remaining, monthly].some((n) => !Number.isFinite(n) || n < 0)) return { ok: false, error: 'Valores devem ser números positivos' };
  const dueDay = body.due_day === null || body.due_day === undefined || body.due_day === '' ? null : Number(body.due_day);
  if (dueDay !== null && (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31)) return { ok: false, error: 'Dia de vencimento inválido' };
  const rate = body.interest_rate === null || body.interest_rate === undefined || body.interest_rate === '' ? null : Number(body.interest_rate);
  if (rate !== null && (!Number.isFinite(rate) || rate < 0)) return { ok: false, error: 'Juros inválidos' };
  return {
    ok: true,
    value: {
      name, creditor: str(body.creditor, 80) ?? null, total, remaining, monthly_payment: monthly,
      due_day: dueDay, interest_rate: rate, notes: str(body.notes, 500) ?? null,
    },
  };
}

export function createApp(db: Db, webDist?: string) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    next();
  });

  if (config.mcpHost) {
    app.use((req, res, next) => {
      if (req.hostname.toLowerCase() !== config.mcpHost) return next();
      if (req.path === '/health' || req.path === '/mcp' || req.path.startsWith('/mcp/')) return next();
      res.status(404).end();
    });
  }

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  // MCP antes do parser global: usa o próprio parser com limite pequeno
  const mcp = mcpHandler(db);
  app.all(['/mcp', '/mcp/:secret'], express.json({ limit: '256kb' }), mcp);

  const api = express.Router();
  api.use(express.json({ limit: '32kb' }));
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  api.get('/session', (req, res) =>
    res.json({ authenticated: isAuthenticated(req), loginEnabled: loginEnabled() }));

  api.post('/login', loginLimiter, (req, res) => {
    if (!loginEnabled()) return res.status(503).json({ error: 'Login desativado: defina APP_PASSWORD (mín. 10 caracteres) no servidor.' });
    if (!checkPassword(req.body?.password)) return res.status(401).json({ error: 'Senha incorreta' });
    setSessionCookie(req, res);
    res.json({ authenticated: true });
  });

  api.post('/logout', (_req, res) => {
    clearSessionCookie(res);
    res.json({ authenticated: false });
  });

  api.use(requireSession);

  api.get('/overview', (req, res) => {
    const month = q.isMonth(req.query.month) ? req.query.month : q.currentMonth();
    res.json({
      ...q.overview(db, month),
      series: q.monthlySeries(db, 6, month),
      accounts: q.accountsOverview(db),
      coverage: q.dataCoverage(db),
      sync: syncSummary(),
    });
  });

  api.get('/transactions', (req, res) => {
    const d = req.query.direction;
    res.json(q.listTransactions(db, {
      from: q.isDate(req.query.from) ? req.query.from : undefined,
      to: q.isDate(req.query.to) ? req.query.to : undefined,
      q: str(req.query.q, 80),
      category: str(req.query.category, 60),
      direction: d === 'in' || d === 'out' ? d : undefined,
      accountId: str(req.query.accountId, 64),
      kind: str(req.query.kind, 20),
      min: num(req.query.min),
      max: num(req.query.max),
      order: req.query.order === 'value' ? 'value' : 'date',
      limit: num(req.query.limit),
      offset: num(req.query.offset),
    }));
  });

  api.get('/categories', (_req, res) => res.json(q.listCategories(db)));
  api.get('/cards', (_req, res) => res.json({ cards: q.cards(db), installments: q.installments(db) }));
  api.get('/recurring', (_req, res) => res.json(q.recurring(db)));

  api.get('/debts', (_req, res) => res.json(q.listDebts(db)));
  api.post('/debts', (req, res) => {
    const p = parseDebt(req.body);
    if (!p.ok) return res.status(400).json({ error: p.error });
    res.status(201).json({ id: q.saveDebt(db, p.value) });
  });
  api.put('/debts/:id', (req, res) => {
    const id = Number(req.params.id);
    const p = parseDebt(req.body);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'id inválido' });
    if (!p.ok) return res.status(400).json({ error: p.error });
    q.saveDebt(db, p.value, id);
    res.json({ id });
  });
  api.delete('/debts/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || !q.archiveDebt(db, id)) return res.status(404).json({ error: 'Dívida não encontrada' });
    res.json({ ok: true });
  });

  // ----- Orçamento mensal -----
  api.get('/budget', (req, res) => {
    const month = q.isMonth(req.query.month) ? req.query.month : q.currentMonth();
    res.json(b.budget(db, month));
  });
  api.get('/budget/items', (_req, res) => res.json({ items: b.listBudgetItems(db) }));
  api.post('/budget/items', (req, res) => {
    const p = b.parseBudgetItem(req.body);
    if (!p.ok) return res.status(400).json({ error: p.error });
    res.status(201).json({ id: b.saveBudgetItem(db, p.value) });
  });
  api.put('/budget/items/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'id inválido' });
    const p = b.parseBudgetItem(req.body);
    if (!p.ok) return res.status(400).json({ error: p.error });
    if (b.saveBudgetItem(db, p.value, id) === null) return res.status(404).json({ error: 'Item não encontrado' });
    res.json({ id });
  });
  api.delete('/budget/items/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || !b.archiveBudgetItem(db, id)) return res.status(404).json({ error: 'Item não encontrado' });
    res.json({ ok: true });
  });
  api.put('/budget/status', (req, res) => {
    const { month, ref, status } = req.body ?? {};
    if (!q.isMonth(month)) return res.status(400).json({ error: 'Mês inválido (use AAAA-MM)' });
    if (typeof ref !== 'string' || !/^(item:\d+|card|reimb:.{1,60})$/.test(ref)) return res.status(400).json({ error: 'Referência inválida' });
    if (status !== null && status !== 'paid' && status !== 'unpaid') return res.status(400).json({ error: 'Status inválido (paid, unpaid ou null)' });
    b.setBudgetStatus(db, month, ref, status);
    res.json({ ok: true });
  });
  api.put('/budget/splits', (req, res) => {
    const p = b.parseSplit(req.body);
    if (!p.ok) return res.status(400).json({ error: p.error });
    b.saveSplit(db, p.value);
    res.json({ ok: true });
  });
  api.delete('/budget/splits', (req, res) => {
    const key = str(req.body?.group_key, 400);
    if (!key) return res.status(400).json({ error: 'Informe a compra (group_key)' });
    b.deleteSplit(db, key);
    res.json({ ok: true });
  });

  const syncSummary = () => {
    const s = lastSync(db);
    return {
      configured: pluggyConfigured(),
      last: s ? { at: s.at, ok: s.ok, error: s.error ?? null, accounts: s.accounts, transactions: s.transactions, inserted: s.inserted, updated: s.updated, items: s.items, diagnostics: s.diagnostics } : null,
    };
  };
  api.get('/sync', (_req, res) => res.json(syncSummary()));
  api.post('/sync', async (_req, res) => {
    await runSync(db);
    res.json(syncSummary());
  });

  api.get('/settings', (_req, res) =>
    res.json({
      pluggyConfigured: pluggyConfigured(),
      mcpEnabled: mcpEnabled(),
      syncIntervalHours: config.syncIntervalHours,
      mcpPathHint: '/mcp/<MCP_SECRET>',
    }));

  app.use('/api', api);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Não encontrado' }));

  if (webDist && fs.existsSync(path.join(webDist, 'index.html'))) {
    app.get('/sw.js', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Service-Worker-Allowed', '/');
      res.sendFile(path.join(webDist, 'sw.js'));
    });
    app.use(express.static(webDist, { maxAge: '1h', index: false }));
    app.get('*', (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (!res.headersSent) res.status(400).json({ error: 'Requisição inválida' });
    void err;
  });
  return app;
}

export const defaultWebDist = () =>
  process.env.WEB_DIST || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
