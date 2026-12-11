import { useState, type FormEvent } from 'react';
import { api, useApi, type Debt, type Debts as DebtsData } from '../api';
import { brl } from '../format';
import { Empty } from '../ui';

type Form = { name: string; creditor: string; total: string; remaining: string; monthly_payment: string; due_day: string; interest_rate: string; notes: string };
const blank: Form = { name: '', creditor: '', total: '', remaining: '', monthly_payment: '', due_day: '', interest_rate: '', notes: '' };
const toForm = (d: Debt): Form => ({
  name: d.name, creditor: d.creditor ?? '', total: String(d.total), remaining: String(d.remaining),
  monthly_payment: String(d.monthly_payment), due_day: d.due_day ? String(d.due_day) : '',
  interest_rate: d.interest_rate != null ? String(d.interest_rate) : '', notes: d.notes ?? '',
});
const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));

export function Debts() {
  const { data, error, reload } = useApi<DebtsData>('/debts');
  const [editing, setEditing] = useState<{ id?: number; form: Form } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const f = editing.form;
    setSaving(true);
    setFormError(null);
    try {
      const body = {
        name: f.name, creditor: f.creditor, total: num(f.total), remaining: num(f.remaining),
        monthly_payment: num(f.monthly_payment), due_day: num(f.due_day), interest_rate: num(f.interest_rate), notes: f.notes,
      };
      await api(editing.id ? `/debts/${editing.id}` : '/debts', { method: editing.id ? 'PUT' : 'POST', body });
      setEditing(null);
      reload();
    } catch (err) {
      setFormError((err as Error).message);
    } finally { setSaving(false); }
  };

  const remove = async (d: Debt) => {
    if (!window.confirm(`Remover a dívida “${d.name}” da lista?`)) return;
    await api(`/debts/${d.id}`, { method: 'DELETE' });
    reload();
  };

  const set = (k: keyof Form) => (e: { target: { value: string } }) =>
    setEditing((cur) => (cur ? { ...cur, form: { ...cur.form, [k]: e.target.value } } : cur));

  if (error) return <div className="notice danger">{error}</div>;
  if (!data) return <div className="muted pad">Carregando…</div>;

  return (
    <>
      <header className="page-head">
        <div><h1>Dívidas</h1><p className="muted">Cadastro manual: o banco não informa empréstimos de fora.</p></div>
        <button className="btn primary" onClick={() => { setFormError(null); setEditing({ form: blank }); }}>+ Nova</button>
      </header>

      <section className="kpis two">
        <div className="kpi"><span>Saldo devedor</span><b className="neg">{brl(data.totalRemaining)}</b><small>soma das dívidas</small></div>
        <div className="kpi"><span>Parcelas por mês</span><b>{brl(data.monthlyPayments)}</b><small>comprometimento fixo</small></div>
      </section>

      {data.items.length === 0 ? <Empty>Nenhuma dívida cadastrada.</Empty> : (
        <div className="panel flush">
          {data.items.map((d) => {
            const paid = d.total > 0 ? Math.min(100, Math.max(0, ((d.total - d.remaining) / d.total) * 100)) : 0;
            return (
              <div className="debt" key={d.id}>
                <div className="debt-top">
                  <div><b>{d.name}</b><small className="muted">{[d.creditor, d.due_day ? `vence dia ${d.due_day}` : null, d.interest_rate != null ? `${d.interest_rate}% a.m.` : null].filter(Boolean).join(' · ')}</small></div>
                  <b className="neg">{brl(d.remaining)}</b>
                </div>
                <div className="bar"><i style={{ width: `${paid}%` }} /></div>
                <div className="debt-bottom">
                  <small className="muted">{paid.toFixed(0)}% quitado · parcela {brl(d.monthly_payment)}</small>
                  <span><button className="link" onClick={() => { setFormError(null); setEditing({ id: d.id, form: toForm(d) }); }}>editar</button><button className="link danger" onClick={() => remove(d)}>remover</button></span>
                </div>
                {d.notes && <small className="muted">{d.notes}</small>}
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Dívida" onClick={(e) => e.target === e.currentTarget && setEditing(null)}>
          <form className="sheet" onSubmit={save}>
            <h2>{editing.id ? 'Editar dívida' : 'Nova dívida'}</h2>
            <label>Nome<input required maxLength={80} value={editing.form.name} onChange={set('name')} placeholder="Ex.: Empréstimo pessoal" /></label>
            <label>Credor<input maxLength={80} value={editing.form.creditor} onChange={set('creditor')} placeholder="Banco, pessoa…" /></label>
            <div className="row2">
              <label>Valor original (R$)<input inputMode="decimal" value={editing.form.total} onChange={set('total')} /></label>
              <label>Saldo devedor (R$)<input inputMode="decimal" value={editing.form.remaining} onChange={set('remaining')} /></label>
            </div>
            <div className="row2">
              <label>Parcela mensal (R$)<input inputMode="decimal" value={editing.form.monthly_payment} onChange={set('monthly_payment')} /></label>
              <label>Dia do vencimento<input inputMode="numeric" value={editing.form.due_day} onChange={set('due_day')} placeholder="1–31" /></label>
            </div>
            <label>Juros (% ao mês)<input inputMode="decimal" value={editing.form.interest_rate} onChange={set('interest_rate')} /></label>
            <label>Observações<input maxLength={500} value={editing.form.notes} onChange={set('notes')} /></label>
            {formError && <div className="notice danger">{formError}</div>}
            <div className="actions">
              <button type="button" className="btn" onClick={() => setEditing(null)}>Cancelar</button>
              <button type="submit" className="btn primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
