import { useApi, type Card, type Installments } from '../api';
import { brl, dayMonth, fullDate, monthName } from '../format';
import { Empty, Panel } from '../ui';

export function Cards() {
  const { data, error } = useApi<{ cards: Card[]; installments: Installments }>('/cards');
  if (error) return <div className="notice danger">{error}</div>;
  if (!data) return <div className="muted pad">Carregando…</div>;
  const { cards, installments } = data;

  return (
    <>
      <header className="page-head"><div><h1>Cartões</h1><p className="muted">Limite, faturas e compras parceladas</p></div></header>
      {cards.length === 0 && <div className="notice">Nenhum cartão sincronizado ainda. Sincronize em Ajustes.</div>}

      {cards.map((c) => (
        <section key={c.id} className="panel">
          <div className="credit-card">
            <div className="cc-top"><strong>{c.name}</strong><span>{c.number ? `•••• ${c.number.slice(-4)}` : ''}</span></div>
            <div className="cc-limit">
              <div className="meter" role="progressbar" aria-valuenow={c.usedPercent ?? 0} aria-valuemin={0} aria-valuemax={100}>
                <i style={{ width: `${Math.min(c.usedPercent ?? 0, 100)}%`, background: (c.usedPercent ?? 0) > 80 ? 'var(--danger)' : 'var(--accent)' }} />
              </div>
              <div className="cc-nums"><span>{brl(c.used)} usado</span><span>{c.usedPercent != null ? `${c.usedPercent.toFixed(0)}%` : ''}</span></div>
            </div>
          </div>
          <div className="duo">
            <div><span className="muted">Limite total</span><b>{brl(c.limit)}</b></div>
            <div><span className="muted">Disponível</span><b className="pos">{brl(c.available)}</b></div>
            <div><span className="muted">Vencimento</span><b>{fullDate(c.dueDate)}</b></div>
            <div><span className="muted">Fechamento</span><b>{fullDate(c.closeDate)}</b></div>
          </div>
          <h3>Faturas por mês <small className="muted">estimativa pelos lançamentos</small></h3>
          {c.bills.length === 0 ? <Empty>Sem lançamentos de fatura.</Empty> : (
            <ul className="plain">
              {c.bills.map((b) => (
                <li key={b.month}>
                  <span>{monthName(b.month)} <small className={`tag ${b.status}`}>{b.status}</small></span>
                  <b>{brl(b.total)}</b>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}

      <Panel title="Compras parceladas" sub={`${brl(installments.monthlyCommitment)} por mês · ${brl(installments.totalRemaining)} a pagar (estimado)`}>
        {installments.items.length === 0 ? <Empty>Nenhuma parcela em aberto.</Empty> : (
          <ul className="ranked">
            {installments.items.map((i, idx) => (
              <li key={`${i.description}-${idx}`}>
                <div><span>{i.description}</span><b>{brl(i.remainingAmount)}</b></div>
                <div className="bar"><i style={{ width: `${(i.paidInstallments / i.totalInstallments) * 100}%` }} /></div>
                <small>{i.paidInstallments}/{i.totalInstallments} pagas · {brl(i.installmentValue)} por parcela{i.nextDate ? ` · próxima ${dayMonth(i.nextDate)}` : ''}</small>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
