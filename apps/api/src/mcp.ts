import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { safeEqual } from './auth.js';
import * as b from './budget.js';
import { config, mcpEnabled } from './config.js';
import type { Db } from './db.js';
import * as q from './queries.js';
import { lastSync } from './sync.js';

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use AAAA-MM').describe('Mês no formato AAAA-MM');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');

const text = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export function buildMcpServer(db: Db): McpServer {
  const server = new McpServer({ name: 'fincontrol', version: '1.0.0' }, {
    instructions:
      'Finanças pessoais do dono da instância (bancos conectados via Pluggy). Somente leitura. Valores em R$, datas no fuso de Brasília. ' +
      'Receitas e gastos ignoram pagamento de fatura, transferência entre contas próprias e investimentos para não contar em dobro. ' +
      'Comece por resumo_financeiro. Se status_sincronizacao mostrar dados antigos ou erro, avise antes de concluir. ' +
      'Não existe dado de cartão (número completo/CVV) aqui. Nunca invente valores: se a ferramenta não trouxe, diga. ' +
      "Para 'quanto sobra do meu pagamento' ou 'quanto estou devendo', use orcamento_mes.",
  });

  server.registerTool('resumo_financeiro', {
    title: 'Resumo do mês',
    description: 'Receitas, gastos, saldo do mês, comparação com o mês anterior, gastos por categoria e maiores estabelecimentos. Padrão: mês atual.',
    inputSchema: { mes: month.optional() },
    annotations: READ_ONLY,
  }, async ({ mes }) => text(q.overview(db, mes)));

  server.registerTool('listar_transacoes', {
    title: 'Listar transações',
    description: 'Lista lançamentos com filtros. Retorna também total de saídas/entradas do filtro inteiro (não só da página). Por padrão só consumo e renda reais; use tipo="todos" para incluir pagamento de fatura, transferências próprias e investimentos.',
    inputSchema: {
      de: date.optional(),
      ate: date.optional(),
      busca: z.string().max(80).optional().describe('Texto no nome do estabelecimento/descrição'),
      categoria: z.string().max(60).optional().describe('Categoria em português (ex.: Mercado) ou original'),
      direcao: z.enum(['saida', 'entrada']).optional(),
      conta_id: z.string().max(64).optional(),
      valor_min: z.number().nonnegative().optional(),
      valor_max: z.number().nonnegative().optional(),
      tipo: z.enum(['normal', 'todos', 'card_payment', 'internal_transfer', 'investment']).optional(),
      ordenar: z.enum(['data', 'valor']).optional(),
      limite: z.number().int().min(1).max(200).optional(),
      deslocamento: z.number().int().min(0).optional(),
    },
    annotations: READ_ONLY,
  }, async (a) => text(q.listTransactions(db, {
    from: a.de, to: a.ate, q: a.busca, category: a.categoria, accountId: a.conta_id,
    direction: a.direcao === 'saida' ? 'out' : a.direcao === 'entrada' ? 'in' : undefined,
    min: a.valor_min, max: a.valor_max,
    kind: a.tipo === 'todos' ? 'all' : a.tipo,
    order: a.ordenar === 'valor' ? 'value' : 'date',
    limit: a.limite ?? 50, offset: a.deslocamento,
  })));

  server.registerTool('gastos_por_categoria', {
    title: 'Gastos por categoria',
    description: 'Total e percentual por categoria em um período (padrão: mês atual até hoje).',
    inputSchema: { de: date.optional(), ate: date.optional(), direcao: z.enum(['saida', 'entrada']).optional() },
    annotations: READ_ONLY,
  }, async ({ de, ate, direcao }) => {
    const r = q.monthRange(q.currentMonth());
    const from = de ?? r.from;
    const to = ate ?? q.today();
    return text({ de: from, ate: to, categorias: q.categoryBreakdown(db, from, to, direcao === 'entrada' ? 'in' : 'out') });
  });

  server.registerTool('evolucao_mensal', {
    title: 'Evolução mensal',
    description: 'Receitas, gastos e saldo mês a mês (padrão: últimos 6 meses).',
    inputSchema: { meses: z.number().int().min(2).max(24).optional() },
    annotations: READ_ONLY,
  }, async ({ meses }) => text(q.monthlySeries(db, meses ?? 6)));

  server.registerTool('cartoes', {
    title: 'Cartões de crédito',
    description: 'Limite, usado, disponível, vencimento e estimativa das faturas por mês (montada a partir dos lançamentos; não é o valor oficial da fatura).',
    inputSchema: {},
    annotations: READ_ONLY,
  }, async () => text(q.cards(db)));

  server.registerTool('parcelas_abertas', {
    title: 'Compras parceladas em aberto',
    description: 'Compras parceladas com parcelas restantes, valor da parcela, saldo restante estimado e comprometimento mensal.',
    inputSchema: {},
    annotations: READ_ONLY,
  }, async () => text(q.installments(db)));

  server.registerTool('gastos_recorrentes', {
    title: 'Gastos recorrentes',
    description: 'Assinaturas e contas fixas detectadas (mesmo estabelecimento em 3+ meses com valor parecido nos últimos 6 meses).',
    inputSchema: {},
    annotations: READ_ONLY,
  }, async () => text(q.recurring(db)));

  server.registerTool('contas_e_saldos', {
    title: 'Contas e saldos',
    description: 'Contas e cartões sincronizados, saldo bancário somado e crédito utilizado.',
    inputSchema: {},
    annotations: READ_ONLY,
  }, async () => text(q.accountsOverview(db)));

  server.registerTool('dividas', {
    title: 'Dívidas',
    description: 'Dívidas cadastradas manualmente (saldo devedor, parcela mensal, juros, vencimento) e totais.',
    inputSchema: {},
    annotations: READ_ONLY,
  }, async () => text(q.listDebts(db)));

  server.registerTool('orcamento_mes', {
    title: 'Orçamento do mês',
    description: 'Orçamento do mês no estilo de planilha mensal: entradas, fatura do cartão que vence no mês (com parcelas futuras projetadas e compras divididas), contas fixas, dívidas de fora, o que já foi pago, a sobra do pagamento (totals.net), o gasto pessoal real (totals.personalSpend), o total devido (owed) e a projeção dos próximos 6 meses. Padrão: mês atual.',
    inputSchema: { mes: month.optional() },
    annotations: READ_ONLY,
  }, async ({ mes }) => text(b.budget(db, mes ?? q.currentMonth())));

  server.registerTool('status_sincronizacao', {
    title: 'Status da sincronização',
    description: 'Quando os dados foram atualizados pela última vez, se deu erro e a cobertura de datas. Consulte antes de afirmar algo sobre "hoje".',
    inputSchema: {},
    annotations: READ_ONLY,
  }, async () => {
    const s = lastSync(db);
    return text({ ultimaSincronizacao: s ? { ...s, diagnostics: undefined } : null, cobertura: q.dataCoverage(db), hoje: q.today() });
  });

  return server;
}

/** Aceita o segredo no caminho (/mcp/<segredo>, padrão dos outros MCPs) ou como Bearer token. */
export function authorizedMcp(req: Request): boolean {
  if (!mcpEnabled()) return false;
  const pathSecret = typeof req.params.secret === 'string' ? req.params.secret : '';
  const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
  return (pathSecret !== '' && safeEqual(pathSecret, config.mcpSecret)) || (bearer !== '' && safeEqual(bearer, config.mcpSecret));
}

export function mcpHandler(db: Db) {
  return async (req: Request, res: Response) => {
    if (!authorizedMcp(req)) return res.status(404).end(); // 404 em vez de 401: não revela que o endpoint existe
    if (req.method !== 'POST') {
      return res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Use POST' }, id: null });
    }
    // modo stateless: servidor e transporte novos por requisição
    const server = buildMcpServer(db);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Erro interno' }, id: null });
    }
  };
}
