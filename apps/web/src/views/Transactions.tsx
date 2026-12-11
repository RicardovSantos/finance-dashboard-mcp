import { useEffect, useMemo, useState } from 'react';
import { api, useApi, type Tx, type TxPage } from '../api';
import { brl, dayLabel, monthName, shiftMonth } from '../format';
import { Empty, TxRow } from '../ui';

const PAGE = 50;

export function Transactions() {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const current = today.slice(0, 7);
  const [month, setMonth] = useState(current);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [category, setCategory] = useState('');
  const [direction, setDirection] = useState<'' | 'in' | 'out'>('');
  const [showAll, setShowAll] = useState(false);
  const [extra, setExtra] = useState<Tx[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const categories = useApi<string[]>('/categories');
  const query = useMemo(() => {
    const p = new URLSearchParams({ limit: String(PAGE) });
    if (month) { p.set('from', `${month}-01`); p.set('to', `${month}-31`); }
    if (debounced) p.set('q', debounced);
    if (category) p.set('category', category);
    if (direction) p.set('direction', direction);
    if (showAll) p.set('kind', 'all');
    return p;
  }, [month, debounced, category, direction, showAll]);

  const page = useApi<TxPage>(`/transactions?${query}`);
  useEffect(() => setExtra([]), [query]);

  const items = [...(page.data?.items ?? []), ...extra];
  const loadMore = async () => {
    setBusy(true);
    try {
      const p = new URLSearchParams(query);
      p.set('offset', String(items.length));
      const more = await api<TxPage>(`/transactions?${p}`);
      setExtra((e) => [...e, ...more.items]);
    } finally { setBusy(false); }
  };

  const groups = useMemo(() => {
    const map = new Map<string, Tx[]>();
    for (const t of items) map.set(t.date, [...(map.get(t.date) ?? []), t]);
    return [...map.entries()];
  }, [items]);

  return (
    <>
      <header className="page-head"><div><h1>Transações</h1>
        <div className="month-nav">
          <button aria-label="Mês anterior" disabled={!month} onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <span>{month ? monthName(month) : 'Todo o período'}</span>
          <button aria-label="Próximo mês" disabled={!month || month >= current} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
          <button className="link" onClick={() => setMonth(month ? '' : current)}>{month ? 'ver tudo' : 'voltar ao mês'}</button>
        </div></div></header>

      <div className="filters">
        <input type="search" placeholder="Buscar estabelecimento…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" />
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria">
          <option value="">Todas as categorias</option>
          {categories.data?.map((c) => <option key={c}>{c}</option>)}
        </select>
        <div className="seg" role="group" aria-label="Tipo">
          {([['', 'Tudo'], ['out', 'Saídas'], ['in', 'Entradas']] as const).map(([v, l]) => (
            <button key={v} className={direction === v ? 'on' : ''} onClick={() => setDirection(v)}>{l}</button>
          ))}
        </div>
        <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> incluir faturas, investimentos e transferências</label>
      </div>

      {page.data && (
        <p className="muted summary">
          {page.data.total} {page.data.total === 1 ? 'lançamento' : 'lançamentos'} · saídas <b>{brl(page.data.sumOut)}</b> · entradas <b className="pos">{brl(page.data.sumIn)}</b>
        </p>
      )}
      {page.error && <div className="notice danger">{page.error}</div>}

      {groups.length === 0 && !page.loading ? <Empty>Nenhum lançamento com esses filtros.</Empty> : (
        <div className="panel flush">
          {groups.map(([date, list]) => (
            <div key={date}>
              <div className="day">{dayLabel(date, today)}</div>
              <div className="tx-list">{list.map((t) => <TxRow key={t.id} t={t} today={today} />)}</div>
            </div>
          ))}
        </div>
      )}
      {page.data && items.length < page.data.total && (
        <button className="btn block" disabled={busy} onClick={loadMore}>{busy ? 'Carregando…' : `Carregar mais (${page.data.total - items.length})`}</button>
      )}
    </>
  );
}
