import type { ReactNode } from 'react';
import type { Tx } from './api';
import { brl, colorFor, dayLabel } from './format';

export const Panel = ({ title, sub, children, action }: { title: string; sub?: string; children: ReactNode; action?: ReactNode }) => (
  <section className="panel">
    <div className="panel-head">
      <div><h2>{title}</h2>{sub && <p className="muted">{sub}</p>}</div>
      {action}
    </div>
    {children}
  </section>
);

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

export function TxRow({ t, today, showDate }: { t: Tx; today: string; showDate?: boolean }) {
  const name = t.merchant || t.description;
  const sign = t.direction === 'in' ? '+' : '−';
  const notes = [
    t.categoryLabel,
    t.total_installments && t.total_installments > 1 ? `parcela ${t.installment_number ?? '?'}/${t.total_installments}` : null,
    t.account,
    t.status === 'PENDING' ? 'pendente' : null,
    t.kind !== 'normal' ? ({ card_payment: 'pagamento de fatura', internal_transfer: 'entre contas', investment: 'investimento' } as Record<string, string>)[t.kind] : null,
    showDate ? dayLabel(t.date, today) : null,
  ].filter(Boolean);
  return (
    <div className="tx">
      <span className="avatar" style={{ background: `${colorFor(t.categoryLabel)}22`, color: colorFor(t.categoryLabel) }}>{name.trim().charAt(0).toUpperCase()}</span>
      <div className="tx-main"><b>{name}</b><small>{notes.join(' · ')}</small></div>
      <span className={`amount ${t.direction === 'in' ? 'pos' : ''} ${t.kind !== 'normal' ? 'dim' : ''}`}>{sign} {brl(t.value)}</span>
    </div>
  );
}
