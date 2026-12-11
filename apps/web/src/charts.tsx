import { brl, compact, monthShort, PALETTE } from './format';

interface Slice { label: string; value: number }

/** Rosca de categorias: até 6 fatias + "Outras". Os rótulos ficam na lista ao lado (acessível), não no gráfico. */
export function Donut({ data, total }: { data: Slice[]; total: number }) {
  const top = data.slice(0, 6);
  const rest = data.slice(6).reduce((s, d) => s + d.value, 0);
  const slices = rest > 0 ? [...top, { label: 'Outras', value: rest }] : top;
  const sum = slices.reduce((s, d) => s + d.value, 0) || 1;
  const r = 52, c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg viewBox="0 0 140 140" className="donut" role="img" aria-label={`Gastos por categoria, total ${brl(total)}`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="var(--surface2)" strokeWidth="18" />
      {slices.map((s, i) => {
        const len = (s.value / sum) * c;
        const el = (
          <circle key={s.label} cx="70" cy="70" r={r} fill="none" stroke={PALETTE[i % PALETTE.length]} strokeWidth="18"
            strokeDasharray={`${Math.max(len - 1.5, 0)} ${c}`} strokeDashoffset={-offset} transform="rotate(-90 70 70)">
            <title>{`${s.label}: ${brl(s.value)}`}</title>
          </circle>
        );
        offset += len;
        return el;
      })}
      <text x="70" y="66" textAnchor="middle" className="donut-label">gastos</text>
      <text x="70" y="86" textAnchor="middle" className="donut-value">{compact(total)}</text>
    </svg>
  );
}

export const sliceColor = (i: number) => PALETTE[i % PALETTE.length];

/** Barras agrupadas receita × gasto por mês. */
export function MonthBars({ data, selected }: { data: { month: string; income: number; expenses: number }[]; selected: string }) {
  const W = 320, H = 150, pad = 22;
  const max = Math.max(1, ...data.flatMap((d) => [d.income, d.expenses]));
  const slot = (W - pad) / data.length;
  const bw = Math.min(14, slot / 2.6);
  const y = (v: number) => H - pad - (v / max) * (H - pad - 14);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="bars" role="img" aria-label="Receitas e gastos dos últimos meses">
      {[0.5, 1].map((t) => (
        <line key={t} x1={pad - 6} x2={W} y1={y(max * t)} y2={y(max * t)} stroke="var(--border)" strokeDasharray="2 4" />
      ))}
      {data.map((d, i) => {
        const cx = pad + slot * i + slot / 2;
        const active = d.month === selected;
        return (
          <g key={d.month} opacity={active ? 1 : 0.6}>
            <rect x={cx - bw - 1} y={y(d.income)} width={bw} height={H - pad - y(d.income)} rx="3" fill="var(--accent)">
              <title>{`${monthShort(d.month)} — receitas ${brl(d.income)}`}</title>
            </rect>
            <rect x={cx + 1} y={y(d.expenses)} width={bw} height={H - pad - y(d.expenses)} rx="3" fill="var(--danger)">
              <title>{`${monthShort(d.month)} — gastos ${brl(d.expenses)}`}</title>
            </rect>
            <text x={cx} y={H - 6} textAnchor="middle" className={active ? 'axis active' : 'axis'}>{monthShort(d.month)}</text>
          </g>
        );
      })}
    </svg>
  );
}
