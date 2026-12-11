import { useState } from 'react';
import { useApi, type Overview as OverviewData, type Recurring, type TxPage } from '../api';
import { Donut, MonthBars, sliceColor } from '../charts';
import { brl, dayMonth, monthName, shiftMonth, timeAgo } from '../format';
import { Empty, Panel, TxRow } from '../ui';

export function Overview({ goSettings }: { goSettings: () => void }) {
  const [month, setMonth] = useState<string | null>(null);
  const { data, error, loading } = useApi<OverviewData>(`/overview${month ? `?month=${month}` : ''}`);
  const m = data?.month ?? month;
  const recent = useApi<TxPage>(data ? `/transactions?from=${data.month}-01&to=${data.today}&limit=8` : null);
  const recurring = useApi<Recurring>('/recurring');

  if (error && !data) return <div className="notice danger">Não foi possível carregar: {error}</div>;
  if (!data) return <div className="muted pad">Carregando…</div>;

  const hasData = data.coverage.transactionCount > 0;
  const isCurrent = data.month === data.today.slice(0, 7);
  const delta = data.expensesDeltaPercent;
  const sync = data.sync.last;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Visão geral</h1>
          <div className="month-nav">
            <button aria-label="Mês anterior" onClick={() => setMonth(shiftMonth(data.month, -1))}>‹</button>
            <span>{monthName(data.month)}</span>
            <button aria-label="Próximo mês" disabled={isCurrent} onClick={() => setMonth(shiftMonth(data.month, 1))}>›</button>
          </div>
        </div>
        <button className={`pill ${sync?.ok ? 'ok' : 'warn'}`} onClick={goSettings}>
          <i /> {sync ? (sync.ok ? `Atualizado ${timeAgo(sync.at)}` : 'Erro na sincronização') : data.sync.configured ? 'Aguardando 1ª sincronização' : 'Pluggy não configurada'}
        </button>
      </header>

      {!hasData && (
        <div className="notice">
          <strong>Ainda não há transações.</strong>{' '}
          {data.sync.configured
            ? 'Abra Ajustes e toque em “Sincronizar agora” para importar os dados do banco.'
            : 'Configure as credenciais da Pluggy nas variáveis de ambiente do servidor e sincronize em Ajustes.'}
          <button className="link" onClick={goSettings}>Ir para Ajustes</button>
        </div>
      )}
      {sync && !sync.ok && <div className="notice danger">Última sincronização falhou: {sync.error}</div>}

      <section className="kpis" aria-busy={loading}>
        <div className="kpi"><span>Receitas</span><b className="pos">{brl(data.income)}</b><small>{data.previous.income ? `mês anterior ${brl(data.previous.income)}` : 'no mês'}</small></div>
        <div className="kpi">
          <span>Gastos</span><b>{brl(data.expenses)}</b>
          <small className={delta != null && delta > 0 ? 'neg' : 'pos'}>
            {delta == null ? 'sem mês anterior' : `${delta > 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(0)}% vs mês anterior`}
          </small>
        </div>
        <div className="kpi"><span>Saldo do mês</span><b className={data.balance < 0 ? 'neg' : 'pos'}>{brl(data.balance)}</b><small>receitas − gastos</small></div>
        <div className="kpi"><span>{isCurrent ? 'A vencer no mês' : 'Média por dia'}</span><b>{brl(isCurrent ? data.upcoming : data.averagePerDay)}</b>
          <small>{isCurrent ? `previsto ${brl(data.projectedExpenses)}` : `${data.transactionCount} lançamentos`}</small></div>
      </section>

      <div className="grid2">
        <Panel title="Para onde vai o dinheiro" sub={`Gastos por categoria · ${monthName(data.month)}`}>
          {data.categories.length === 0 ? <Empty>Sem gastos neste período.</Empty> : (
            <div className="cat-wrap">
              <Donut data={data.categories.map((c) => ({ label: c.category, value: c.total }))} total={data.expenses} />
              <ul className="legend">
                {data.categories.slice(0, 7).map((c, i) => (
                  <li key={c.category}>
                    <i style={{ background: sliceColor(i) }} /><span>{c.category}</span>
                    <b>{brl(c.total)}</b><em>{c.percent.toFixed(0)}%</em>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>

        <Panel title="Receitas × gastos" sub="Últimos 6 meses">
          <MonthBars data={data.series} selected={data.month} />
          <div className="key"><span><i style={{ background: 'var(--accent)' }} /> Receitas</span><span><i style={{ background: 'var(--danger)' }} /> Gastos</span></div>
        </Panel>

        <Panel title="Maiores gastos" sub="Por estabelecimento">
          {data.topMerchants.length === 0 ? <Empty>Sem dados.</Empty> : (
            <ul className="ranked">
              {data.topMerchants.map((t) => (
                <li key={t.name}>
                  <div><span>{t.name}</span><b>{brl(t.total)}</b></div>
                  <div className="bar"><i style={{ width: `${(t.total / data.topMerchants[0].total) * 100}%` }} /></div>
                  <small>{t.count} {t.count === 1 ? 'compra' : 'compras'}</small>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Contas e cartões" sub="Posição atual">
          <div className="duo">
            <div><span className="muted">Saldo em conta</span><b>{brl(data.accounts.bankBalance)}</b></div>
            <div><span className="muted">Limite usado nos cartões</span><b>{brl(data.accounts.creditUsed)}</b></div>
          </div>
          {data.investments > 0 && <p className="muted small">Aplicado em investimentos no mês: {brl(data.investments)} (fora dos gastos).</p>}
          <ul className="plain">
            {data.accounts.accounts.map((a) => (
              <li key={a.id}><span>{a.name}</span><b>{a.type === 'CREDIT' ? 'cartão' : brl(a.balance)}</b></li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="Lançamentos recentes" sub={m ? monthName(m) : ''}>
        {recent.data?.items.length ? (
          <div className="tx-list">{recent.data.items.map((t) => <TxRow key={t.id} t={t} today={data.today} showDate />)}</div>
        ) : <Empty>Nenhum lançamento até hoje neste mês.</Empty>}
      </Panel>

      <Panel title="Assinaturas e gastos fixos" sub="Detectados automaticamente (3+ meses, valor parecido)">
        {recurring.data?.items.length ? (
          <>
            <ul className="plain">
              {recurring.data.items.slice(0, 6).map((r) => (
                <li key={r.name}><span>{r.name}<small className="muted"> · último {dayMonth(r.lastDate)}</small></span><b>{brl(r.averageValue)}</b></li>
              ))}
            </ul>
            <p className="muted small">Total estimado por mês: <b>{brl(recurring.data.monthlyTotal)}</b></p>
          </>
        ) : <Empty>Ainda não há histórico suficiente.</Empty>}
      </Panel>
    </>
  );
}
