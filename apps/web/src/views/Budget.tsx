import { useState, type FormEvent, type ReactNode } from 'react';
import { api, useApi, type Budget as BudgetData, type BudgetCardItem, type BudgetItem, type BudgetKind } from '../api';
import { brl, dayMonth, monthName, monthShort, shiftMonth } from '../format';
import { Empty, Panel } from '../ui';

const KIND_LABEL: Record<BudgetKind, string> = { income: 'Entrada', fixed: 'Conta fixa', debt: 'Dívida' };
const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));
const intOrNull = (s: string) => { const n = num(s); return n == null || Number.isNaN(n) ? null : Math.trunc(n); };

type Source = 'manual' | 'auto' | null;
interface Row {
  key: string; ref: string; name: string; sub: string; amount: number; paid: boolean; source: Source;
  matched: string | null; itemId: number | null; kind: 'card' | BudgetKind;
}

type ItemForm = {
  kind: BudgetKind; name: string; amount: string; recurring: boolean; installments: string; paidCount: string;
  startMonth: string; dueDay: string; matchText: string; notes: string;
};
type SplitForm = { item: BudgetCardItem; person: string; mode: 'percent' | 'amount'; value: string };

const blankForm = (month: string, kind: BudgetKind = 'fixed'): ItemForm => ({
  kind, name: '', amount: '', recurring: kind !== 'debt', installments: '', paidCount: '0', startMonth: month, dueDay: '', matchText: '', notes: '',
});
const formFromItem = (i: BudgetItem): ItemForm => ({
  kind: i.kind, name: i.name, amount: String(i.amount), recurring: i.installments == null,
  installments: i.installments != null ? String(i.installments) : '', paidCount: '0', startMonth: i.start_month,
  dueDay: i.due_day != null ? String(i.due_day) : '', matchText: i.match_text ?? '', notes: i.notes ?? '',
});

const STARTER = [
  { kind: 'income', name: 'Salário', amount: 3000 },
  { kind: 'fixed', name: 'Aluguel', amount: 1200 },
  { kind: 'fixed', name: 'Internet', amount: 100, match_text: 'INTERNET' },
  { kind: 'fixed', name: 'Luz', amount: 150, match_text: 'ENERGIA' },
] as const;

export function Budget() {
  const [month, setMonth] = useState<string | null>(null);
  const { data, error, loading, reload } = useApi<BudgetData>(`/budget${month ? `?month=${month}` : ''}`);
  const items = useApi<{ items: BudgetItem[] }>('/budget/items');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [form, setForm] = useState<{ id?: number; form: ItemForm } | null>(null);
  const [split, setSplit] = useState<SplitForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (error && !data) return <div className="notice danger">Não foi possível carregar: {error}</div>;
  if (!data) return <div className="muted pad">Carregando…</div>;

  const currentMonth = data.today.slice(0, 7);
  const maxMonth = shiftMonth(currentMonth, 12);
  const refreshAll = () => { reload(); items.reload(); };

  /** Executa uma escrita desabilitando os botões e recarregando depois. */
  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    setActionError(null);
    try { await fn(); refreshAll(); } catch (e) { setActionError((e as Error).message); } finally { setBusy(null); }
  };

  const setStatus = (ref: string, status: 'paid' | 'unpaid' | null) =>
    run(`st:${ref}`, () => api('/budget/status', { method: 'PUT', body: { month: data.month, ref, status } }));

  const toggle = (ref: string, paid: boolean) => setStatus(ref, paid ? 'unpaid' : 'paid');

  const hasItems = data.income.items.length + data.fixed.items.length + data.debts.items.length > 0
    || (items.data?.items.length ?? 0) > 0;

  // ----- linhas do checklist de saídas
  const matchedText = (m: { date: string; description: string; value: number } | null) =>
    m ? `${dayMonth(m.date)} · ${m.description} · ${brl(m.value)}` : null;
  const outRows: Row[] = [];
  if (data.card.total > 0 || data.card.items.length > 0) {
    outRows.push({
      key: 'card', ref: 'card', name: 'Fatura do cartão', sub: data.card.dueDate ? `vence ${dayMonth(data.card.dueDate)}` : `fatura de ${monthName(data.card.billMonth)}`,
      amount: data.card.total, paid: data.card.paid, source: data.card.paidSource, matched: null, itemId: null, kind: 'card',
    });
  }
  for (const l of data.fixed.items) {
    outRows.push({ key: `f${l.id}`, ref: `item:${l.id}`, name: l.name, sub: l.dueDay ? `vence dia ${l.dueDay}` : 'conta fixa', amount: l.amount, paid: l.paid, source: l.paidSource, matched: matchedText(l.matched), itemId: l.id, kind: 'fixed' });
  }
  for (const l of data.debts.items) {
    const part = l.installment && l.totalInstallments ? ` · parcela ${l.installment}/${l.totalInstallments}` : '';
    outRows.push({ key: `d${l.id}`, ref: `item:${l.id}`, name: `${l.name}${part}`, sub: [l.dueDay ? `vence dia ${l.dueDay}` : null, l.remainingAfter > 0 ? `depois dela restam ${brl(l.remainingAfter)}` : 'última parcela'].filter(Boolean).join(' · '), amount: l.amount, paid: l.paid, source: l.paidSource, matched: matchedText(l.matched), itemId: l.id, kind: 'debt' });
  }
  const pending = outRows.filter((r) => !r.paid);
  const done = outRows.filter((r) => r.paid);

  const inRows: Row[] = [
    ...data.income.items.map<Row>((l) => ({ key: `i${l.id}`, ref: `item:${l.id}`, name: l.name, sub: l.dueDay ? `dia ${l.dueDay}` : 'entrada', amount: l.amount, paid: l.paid, source: l.paidSource, matched: matchedText(l.matched), itemId: l.id, kind: 'income' })),
    ...data.reimbursements.map<Row>((r) => ({
      key: `r${r.person}`, ref: `reimb:${r.person.toLowerCase()}`, name: `${r.person} te deve`,
      sub: r.items.length ? r.items.join(', ') : 'compras divididas no cartão', amount: r.amount, paid: r.paid, source: r.paidSource, matched: null, itemId: null, kind: 'income',
    })),
  ];

  // ----- ações
  const openNew = () => { setFormError(null); setForm({ form: blankForm(currentMonth) }); };
  const openEdit = (id: number) => {
    const it = items.data?.items.find((i) => i.id === id);
    if (!it) { setActionError('Item não encontrado, recarregue a página.'); return; }
    setFormError(null);
    setForm({ id, form: formFromItem(it) });
  };
  const removeItem = async (r: Row) => {
    if (r.itemId == null || !window.confirm(`Remover “${r.name}” do orçamento?`)) return;
    await run(`rm:${r.itemId}`, () => api(`/budget/items/${r.itemId}`, { method: 'DELETE' }));
  };

  const saveItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const f = form.form;
    setSaving(true);
    setFormError(null);
    try {
      const body = {
        kind: f.kind, name: f.name.trim(), amount: num(f.amount), start_month: f.startMonth || currentMonth,
        installments: f.recurring ? null : intOrNull(f.installments), due_day: intOrNull(f.dueDay),
        match_text: f.matchText.trim() || null, notes: f.notes.trim() || null,
      };
      await api(form.id ? `/budget/items/${form.id}` : '/budget/items', { method: form.id ? 'PUT' : 'POST', body });
      setForm(null);
      refreshAll();
    } catch (err) { setFormError((err as Error).message); } finally { setSaving(false); }
  };

  const seed = async () => {
    setBusy('seed');
    setActionError(null);
    try {
      for (const it of STARTER) await api('/budget/items', { method: 'POST', body: { ...it, start_month: currentMonth, installments: null } });
      refreshAll();
    } catch (e) { setActionError((e as Error).message); refreshAll(); } finally { setBusy(null); }
  };

  const openSplit = (item: BudgetCardItem) => {
    setFormError(null);
    const s = item.split;
    setSplit({
      item, person: s?.person ?? '',
      mode: s && s.shareAmount != null ? 'amount' : 'percent',
      value: s ? String(s.shareAmount ?? s.sharePercent ?? 50) : '50',
    });
  };
  const saveSplit = async (e: FormEvent) => {
    e.preventDefault();
    if (!split) return;
    const v = num(split.value);
    if (!split.person.trim()) { setFormError('Informe o nome da pessoa.'); return; }
    if (v == null || Number.isNaN(v) || v <= 0) { setFormError('Informe um valor maior que zero.'); return; }
    setSaving(true);
    setFormError(null);
    try {
      await api('/budget/splits', { method: 'PUT', body: { group_key: split.item.groupKey, person: split.person.trim(), ...(split.mode === 'percent' ? { share_percent: v } : { share_amount: v }) } });
      setSplit(null);
      refreshAll();
    } catch (err) { setFormError((err as Error).message); } finally { setSaving(false); }
  };
  const removeSplit = (item: BudgetCardItem) =>
    run(`sp:${item.groupKey}`, () => api('/budget/splits', { method: 'DELETE', body: { group_key: item.groupKey } }));

  const setF = (k: keyof ItemForm) => (e: { target: { value: string } }) =>
    setForm((cur) => (cur ? { ...cur, form: { ...cur.form, [k]: e.target.value } } : cur));

  const t = data.totals;
  const dueLabel = (r: Row) => (r.paid ? null : r.sub);

  const renderRow = (r: Row, allowEdit: boolean): ReactNode => {
    const rowBusy = busy === `st:${r.ref}` || busy === `rm:${r.itemId}`;
    return (
      <div key={r.key} className={`check-row ${r.paid ? 'done' : ''}`}>
        <input type="checkbox" checked={r.paid} disabled={rowBusy} onChange={() => toggle(r.ref, r.paid)} aria-label={`${r.paid ? 'Desmarcar' : 'Marcar como pago'}: ${r.name}`} />
        <div className="check-main">
          <b>{r.name}{r.source === 'auto' && <span className="tag auto" title={r.matched ?? 'detectado pelo extrato'}>automático</span>}{r.source === 'manual' && <span className="tag">manual</span>}</b>
          <small>{r.source === 'auto' && r.matched ? r.matched : (dueLabel(r) ?? r.sub)}</small>
        </div>
        <div className="check-side">
          <span className={`amount ${r.kind === 'income' ? 'pos' : ''}`}>{brl(r.amount)}</span>
          {r.source === 'manual' && <button className="link" disabled={rowBusy} onClick={() => setStatus(r.ref, null)}>voltar ao automático</button>}
          {allowEdit && r.itemId != null && (
            <span>
              <button className="link" onClick={() => openEdit(r.itemId!)}>editar</button>
              <button className="link danger" disabled={rowBusy} onClick={() => removeItem(r)}>remover</button>
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Orçamento</h1>
          <div className="month-nav">
            <button aria-label="Mês anterior" onClick={() => setMonth(shiftMonth(data.month, -1))}>‹</button>
            <span>{monthName(data.month)}</span>
            <button aria-label="Próximo mês" disabled={data.month >= maxMonth} onClick={() => setMonth(shiftMonth(data.month, 1))}>›</button>
            {data.month !== currentMonth && <button className="link" onClick={() => setMonth(null)}>hoje</button>}
          </div>
        </div>
        <button className="btn primary" onClick={openNew}>+ Novo item</button>
      </header>

      {actionError && <div className="notice danger">{actionError}</div>}

      {!hasItems ? (
        <div className="panel">
          <h2>Vamos montar seu orçamento</h2>
          <p className="muted" style={{ margin: '6px 0 14px' }}>
            Aqui você vê quanto sobra do pagamento depois da fatura do cartão, das contas fixas e das dívidas de fora. Cadastre o salário e as contas do mês;
            parcelas do cartão entram sozinhas nos meses seguintes e o que já saiu no extrato é marcado como pago.
          </p>
          <div className="actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={busy === 'seed'} onClick={seed}>{busy === 'seed' ? 'Criando…' : 'Começar com os itens da planilha'}</button>
            <button className="btn" onClick={openNew}>Adicionar manualmente</button>
          </div>
        </div>
      ) : null}

      <section className="hero" aria-busy={loading}>
        <span>Sobra do pagamento</span>
        <b className={t.net < 0 ? 'neg' : 'pos'}>{brl(t.net)}</b>
        <small>falta pagar {brl(t.pendingOut)} · já pago {brl(t.paidOut)}</small>
      </section>

      <section className="kpis">
        <div className="kpi"><span>Entradas</span><b className="pos">{brl(t.income + t.reimbursements)}</b><small>{t.reimbursements > 0 ? `salário ${brl(t.income)} + devoluções ${brl(t.reimbursements)}` : 'recebido ' + brl(t.receivedIn)}</small></div>
        <div className="kpi"><span>Fatura do cartão</span><b>{brl(data.card.total)}</b><small>seu: {brl(data.card.personal)}</small></div>
        <div className="kpi"><span>Gasto pessoal real</span><b>{brl(t.personalSpend)}</b><small>já sem a parte dos outros</small></div>
        <div className="kpi"><span>Total devendo</span><b className={data.owed.total > 0 ? 'neg' : ''}>{brl(data.owed.total)}</b><small>cartão {brl(data.owed.card)} · dívidas {brl(data.owed.debts)}</small></div>
      </section>

      <Panel title="A pagar neste mês" sub={pending.length ? `${pending.length} pendente${pending.length > 1 ? 's' : ''} · ${brl(t.pendingOut)}` : undefined}>
        {outRows.length === 0 ? <Empty>Nada para pagar neste mês.</Empty> : (
          <>
            {pending.length === 0 ? <Empty>Tudo pago por aqui.</Empty> : pending.map((r) => renderRow(r, true))}
            {done.length > 0 && (
              <details className="group">
                <summary>Pagas ({done.length}) · {brl(t.paidOut)}</summary>
                {done.map((r) => renderRow(r, true))}
              </details>
            )}
          </>
        )}
      </Panel>

      <Panel title="Entradas" sub={`recebido ${brl(t.receivedIn)} · falta receber ${brl(t.pendingIn)}`}>
        {inRows.length === 0 ? <Empty>Nenhuma entrada neste mês.</Empty> : inRows.map((r) => renderRow(r, true))}
      </Panel>

      <Panel title={`Fatura do cartão (vence em ${monthName(data.card.billMonth).split(' de ')[0]})`}
        sub={`total ${brl(data.card.total)} · outros te devem ${brl(data.card.othersOwe)} · seu ${brl(data.card.personal)}`}>
        {data.card.items.length === 0 ? <Empty>Sem compras nesta fatura.</Empty> : data.card.items.map((c) => {
          const sp = c.split;
          const rowBusy = busy === `sp:${c.groupKey}`;
          return (
            <div className="check-row" key={`${c.groupKey}|${c.installmentNumber}|${c.id ?? 'p'}`}>
              <div className="check-main">
                <b>{c.description}
                  {c.totalInstallments && c.totalInstallments > 1 && <span className="tag">parcela {c.installmentNumber ?? '?'}/{c.totalInstallments}</span>}
                  {c.projected && <span className="tag proj" title="ainda não lançada, calculada pelas parcelas">previsto</span>}
                </b>
                <small>{c.projected ? 'projetada' : dayMonth(c.date)}</small>
                {sp && <span className="split-badge">÷ {sp.person} {sp.shareAmount != null ? brl(sp.shareAmount) : `${sp.sharePercent}%`} → você {brl(c.value - c.owed)}</span>}
              </div>
              <div className="check-side">
                <span className="amount">{brl(c.value)}</span>
                <span>
                  <button className="link" disabled={rowBusy} onClick={() => openSplit(c)}>{sp ? 'editar divisão' : 'dividir'}</button>
                  {sp && <button className="link danger" disabled={rowBusy} onClick={() => removeSplit(c)}>remover divisão</button>}
                </span>
              </div>
            </div>
          );
        })}
      </Panel>

      <Panel title="Próximos meses" sub="Projeção com parcelas do cartão e dívidas já cadastradas">
        <div className="proj-wrap">
          <table className="proj">
            <thead><tr><th>Mês</th><th>Entradas</th><th>Cartão</th><th>Fixas</th><th>Dívidas</th><th>Sobra</th></tr></thead>
            <tbody>
              {data.projection.map((p) => (
                <tr key={p.month}>
                  <td>{monthShort(p.month)}/{p.month.slice(2, 4)}</td>
                  <td>{brl(p.income + p.reimbursements)}</td>
                  <td>{brl(p.card + p.cardRecurringEstimate)}{p.cardRecurringEstimate > 0 && <> <em>est. {brl(p.cardRecurringEstimate)}</em></>}</td>
                  <td>{brl(p.fixed)}</td>
                  <td>{brl(p.debts)}</td>
                  <td className={p.net < 0 ? 'neg' : 'pos'}><b>{brl(p.net)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {form && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Item do orçamento" onClick={(e) => e.target === e.currentTarget && setForm(null)}>
          <form className="sheet" onSubmit={saveItem}>
            <h2>{form.id ? 'Editar item' : 'Novo item'}</h2>
            <div className="seg" role="group" aria-label="Tipo">
              {(['income', 'fixed', 'debt'] as BudgetKind[]).map((k) => (
                <button type="button" key={k} className={form.form.kind === k ? 'on' : ''} onClick={() => setForm((c) => c && { ...c, form: { ...c.form, kind: k, recurring: k === 'debt' ? false : c.form.recurring } })}>{KIND_LABEL[k]}</button>
              ))}
            </div>
            <label>Nome<input required maxLength={80} value={form.form.name} onChange={setF('name')} placeholder={form.form.kind === 'income' ? 'Ex.: Salário' : form.form.kind === 'debt' ? 'Ex.: Empréstimo' : 'Ex.: Luz'} /></label>
            <div className="row2">
              <label>Valor (R$){form.form.kind === 'debt' && ' da parcela'}<input required inputMode="decimal" value={form.form.amount} onChange={setF('amount')} /></label>
              <label>Dia do vencimento<input inputMode="numeric" value={form.form.dueDay} onChange={setF('dueDay')} placeholder="1–31" /></label>
            </div>
            <label className="check">
              <input type="checkbox" checked={form.form.recurring} onChange={(e) => setForm((c) => c && { ...c, form: { ...c.form, recurring: e.target.checked } })} />
              Recorrente (todo mês, sem fim)
            </label>
            {!form.form.recurring && (
              <div className="row2">
                <label>Número de parcelas<input required inputMode="numeric" value={form.form.installments} onChange={setF('installments')} placeholder="ex.: 12" /></label>
                {form.form.kind === 'debt' && !form.id && (
                  <label>Parcelas já pagas<input inputMode="numeric" value={form.form.paidCount}
                    onChange={(e) => {
                      const paid = Math.max(0, intOrNull(e.target.value) ?? 0);
                      setForm((c) => c && { ...c, form: { ...c.form, paidCount: e.target.value, startMonth: shiftMonth(currentMonth, -paid) } });
                    }} /></label>
                )}
              </div>
            )}
            <label>Primeiro mês<input type="month" required value={form.form.startMonth} onChange={setF('startMonth')} /></label>
            {form.form.kind === 'debt' && !form.form.recurring && !form.id && Number(form.form.paidCount) > 0 && (
              <p className="hint">Começa em {monthName(form.form.startMonth)}: hoje seria a parcela {Math.min(Number(form.form.paidCount) + 1, Number(form.form.installments) || 0)}.</p>
            )}
            <label>Texto para reconhecer no extrato
              <input maxLength={120} value={form.form.matchText} onChange={setF('matchText')} placeholder="ex.: ENEL|ELETROPAULO" />
            </label>
            <p className="hint">Quando um lançamento do mês tiver esse texto, o item é marcado como pago sozinho. Separe termos com “|”.</p>
            <label>Observações<input maxLength={500} value={form.form.notes} onChange={setF('notes')} /></label>
            {formError && <div className="notice danger">{formError}</div>}
            <div className="actions">
              <button type="button" className="btn" onClick={() => setForm(null)}>Cancelar</button>
              <button type="submit" className="btn primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
            </div>
          </form>
        </div>
      )}

      {split && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Dividir compra" onClick={(e) => e.target === e.currentTarget && setSplit(null)}>
          <form className="sheet" onSubmit={saveSplit}>
            <h2>Dividir compra</h2>
            <p className="muted">{split.item.description} · {brl(split.item.value)}{split.item.totalInstallments && split.item.totalInstallments > 1 ? ' por parcela, vale para todas' : ''}</p>
            <label>Quem paga a outra parte?<input required maxLength={60} value={split.person} onChange={(e) => setSplit({ ...split, person: e.target.value })} placeholder="Ex.: Maria" /></label>
            <div className="seg" role="group" aria-label="Forma da divisão">
              <button type="button" className={split.mode === 'percent' ? 'on' : ''} onClick={() => setSplit({ ...split, mode: 'percent', value: '50' })}>Percentual</button>
              <button type="button" className={split.mode === 'amount' ? 'on' : ''} onClick={() => setSplit({ ...split, mode: 'amount', value: '' })}>Valor fixo</button>
            </div>
            <label>{split.mode === 'percent' ? 'Parte dela (%)' : 'Parte dela (R$ por parcela)'}<input required inputMode="decimal" value={split.value} onChange={(e) => setSplit({ ...split, value: e.target.value })} /></label>
            {formError && <div className="notice danger">{formError}</div>}
            <div className="actions">
              <button type="button" className="btn" onClick={() => setSplit(null)}>Cancelar</button>
              <button type="submit" className="btn primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
