import { useEffect, useState } from 'react';
import { api, dateFmt, money, today, type Me } from './api';
import { Field, Icon, MoneyInput, Pill, SidePanel, Tabs, useBusy, useLoad } from './ui';
import { PhotosTab } from './Projects';

interface Bill { id: number; supplier_id: number; supplier_name: string; number: string | null; bill_date: string; due_date: string | null; paid_on: string | null;
  notes: string | null; total_cents: number; photo_count?: number; project_names?: string | null; lines?: any[] }
interface Line { part_id: number | null; description: string; qty: string; unit: string; unit_price_cents: number | null; project_id: string; task_id: string }
interface Supplier { id: number; name: string; kind: string; parts?: { id: number; name: string; sku: string | null; unit: string; price_cents: number; archived: number }[] }
interface ProjectOpt { id: number; name: string; status: string }

export const billState = (b: { paid_on: string | null; due_date: string | null }) => (b.paid_on ? 'paid' : b.due_date && b.due_date < today() ? 'overdue' : 'unpaid');

export function BillsPage() {
  const [tab, setTab] = useState('unpaid');
  const [open, setOpen] = useState<number | 'new' | null>(null);
  const { data, error, reload } = useLoad(() => api<Bill[]>('/api/bills'));
  const rows = (data ?? []).filter((b) => tab === 'all' || (tab === 'paid' ? b.paid_on : !b.paid_on));
  const unpaid = (data ?? []).filter((b) => !b.paid_on);
  const unpaidTotal = unpaid.reduce((s, b) => s + b.total_cents, 0);
  return (
    <div className="page">
      <div className="toolbar">
        <h1 className="section-title">Bills</h1>
        <div className="toolbar-right"><button className="btn primary" onClick={() => setOpen('new')}>Add bill</button></div>
      </div>
      <Tabs value={tab} onChange={setTab} options={[['unpaid', 'Unpaid', unpaid.length], ['paid', 'Paid'], ['all', 'All']]} />
      {error && <div className="error">{error}</div>}
      <section className="block flush">
        {tab === 'unpaid' && unpaidTotal > 0 && <h3>Bills to pay<span className="right muted">{money(unpaidTotal)} owed</span></h3>}
        {data && !rows.length && <div className="empty">{tab === 'unpaid' ? 'All bills are paid.' : 'No bills yet.'}</div>}
        {rows.length > 0 && (
          <div className="grid-card" style={tab === 'unpaid' && unpaidTotal > 0 ? { marginTop: 12 } : undefined}>
            <table className="report">
              <thead><tr><th>Supplier</th><th className="hide-phone">Projects</th><th>Status</th><th className="num">Total</th></tr></thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id} className="click" onClick={() => setOpen(b.id)}>
                    <td><button className="link">{b.supplier_name}</button><span className="sub">{dateFmt(b.bill_date)}{b.number ? ` · #${b.number}` : ''}</span></td>
                    <td className="hide-phone">{b.project_names?.split(',').join(', ') || <span className="muted">Shop stock</span>}</td>
                    <td><Pill s={billState(b)} /><span className="sub">{b.paid_on ? dateFmt(b.paid_on) : b.due_date ? `due ${dateFmt(b.due_date)}` : ''}</span></td>
                    <td className="num">{money(b.total_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {open && <BillPanel id={open === 'new' ? null : open} onClose={() => setOpen(null)} onSaved={(id) => { reload(); if (id) setOpen(id); else setOpen(null); }} />}
    </div>
  );
}

const blank = (): Line => ({ part_id: null, description: '', qty: '1', unit: '', unit_price_cents: null, project_id: '', task_id: '' });
const lineTotal = (l: Line) => Math.round((parseFloat(l.qty) || 0) * (l.unit_price_cents ?? 0));

export function BillPanel({ id, onClose, onSaved, supplierId }: { id: number | null; onClose: () => void; onSaved: (id?: number) => void; supplierId?: number }) {
  const [f, setF] = useState({ supplier_id: supplierId ? String(supplierId) : '', number: '', bill_date: today(), due_date: '', paid_on: '', notes: '' });
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [updatePrices, setUpdatePrices] = useState(true);
  const [loaded, setLoaded] = useState(!id);
  const suppliers = useLoad(() => api<Supplier[]>('/api/suppliers'));
  const supplier = useLoad(() => (f.supplier_id ? api<Supplier>(`/api/suppliers/${f.supplier_id}`) : Promise.resolve(null)), [f.supplier_id]);
  const projects = useLoad(() => api<ProjectOpt[]>('/api/projects'));
  const [tasks, setTasks] = useState<Record<string, { id: number; name: string; kind: string }[]>>({});
  const me = useLoad(() => api<{ user: Me }>('/api/me'));
  const { busy, error, run } = useBusy();

  useEffect(() => {
    if (!id) return;
    api<Bill>(`/api/bills/${id}`).then((b) => {
      setF({ supplier_id: String(b.supplier_id), number: b.number ?? '', bill_date: b.bill_date, due_date: b.due_date ?? '', paid_on: b.paid_on ?? '', notes: b.notes ?? '' });
      setLines(b.lines!.length ? b.lines!.map((l) => ({ part_id: l.part_id, description: l.description, qty: String(l.qty), unit: l.unit ?? '', unit_price_cents: l.unit_price_cents,
        project_id: l.project_id ? String(l.project_id) : '', task_id: l.task_id ? String(l.task_id) : '' })) : [blank()]);
      setLoaded(true);
    });
  }, [id]);
  // outsourced tasks for each project picked, so a line can pay for one
  const pickedProjects = [...new Set(lines.map((l) => l.project_id).filter(Boolean))];
  useEffect(() => {
    pickedProjects.filter((p) => !tasks[p]).forEach((p) =>
      api<{ tasks: { id: number; name: string; kind: string }[] }>(`/api/projects/${p}`).then((r) => setTasks((t) => ({ ...t, [p]: r.tasks.filter((k) => k.kind === 'outsourced') }))));
  }, [pickedProjects.join(',')]); // eslint-disable-line

  const parts = (supplier.data?.parts ?? []).filter((p) => !p.archived);
  const total = lines.reduce((s, l) => s + lineTotal(l), 0);
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pickPart = (i: number, v: string) => {
    const p = parts.find((x) => String(x.id) === v);
    setLine(i, p ? { part_id: p.id, description: p.name, unit: p.unit, unit_price_cents: p.price_cents } : { part_id: null });
  };
  const projList = (projects.data ?? []).filter((p) => p.status !== 'done' || lines.some((l) => l.project_id === String(p.id)));

  const save = () => run(async () => {
    const r = await api<{ id: number }>(id ? `/api/bills/${id}` : '/api/bills', { method: id ? 'PUT' : 'POST',
      body: { ...f, update_prices: updatePrices, lines: lines.map((l) => ({ ...l, qty: parseFloat(l.qty) || 0, project_id: l.project_id ? Number(l.project_id) : null, task_id: l.task_id ? Number(l.task_id) : null })) } });
    onSaved(id ? undefined : r.id);
  });
  const pay = (paid: boolean) => run(async () => { await api(`/api/bills/${id}/paid`, { body: { paid } }); onSaved(); });
  const del = () => confirm('Delete this bill?') && run(async () => { await api(`/api/bills/${id}`, { method: 'DELETE' }); onSaved(); });

  if (!loaded) return null;
  return (
    <SidePanel wide title={id ? 'Bill' : 'Add bill'} onClose={onClose}
      footer={<>
        <button className="btn primary" disabled={busy} onClick={save}>Save</button>
        {id && !f.paid_on && <button className="btn" disabled={busy} onClick={() => pay(true)}>Mark paid</button>}
        {id && f.paid_on && <button className="btn" disabled={busy} onClick={() => pay(false)}>Mark unpaid</button>}
        <span className="grow" />
        {id && <button className="btn danger" disabled={busy} onClick={del}>Delete</button>}
      </>}>
      <div className="fields">
        <Field label="Supplier" full hint={suppliers.data && !suppliers.data.length ? 'Add a supplier first on the Suppliers page.' : undefined}>
          <select value={f.supplier_id} onChange={(e) => { setF({ ...f, supplier_id: e.target.value }); setLines(lines.map((l) => ({ ...l, part_id: null }))); }}>
            <option value="">Pick a supplier</option>
            {(suppliers.data ?? []).filter((s) => !(s as any).archived || String(s.id) === f.supplier_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Bill number"><input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
        <Field label="Bill date"><input type="date" value={f.bill_date} onChange={(e) => setF({ ...f, bill_date: e.target.value })} /></Field>
        <Field label="Due"><input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
        <Field label="Paid on" hint="Leave empty if not paid yet."><input type="date" value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} /></Field>
      </div>

      <div>
        <div className="field" style={{ marginBottom: 8 }}><span>What's on the bill</span><span className="hint">Pick a project to count a line toward that job. No project means shop stock.</span></div>
        <div className="lines">
          {lines.map((l, i) => (
            <div className="line bill" key={i}>
              <Field label="Part">
                {parts.length > 0 && (
                  <select value={l.part_id ?? ''} onChange={(e) => pickPart(i, e.target.value)} aria-label="Part from price list" style={{ marginBottom: 6 }}>
                    <option value="">Not on price list</option>
                    {parts.map((p) => <option key={p.id} value={p.id}>{p.name}{p.sku ? ` (${p.sku})` : ''}</option>)}
                  </select>
                )}
                <input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="Description" />
              </Field>
              <Field label="Qty"><input inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></Field>
              <Field label="Unit"><input value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} /></Field>
              <Field label="Price each"><MoneyInput cents={l.unit_price_cents} onChange={(c) => setLine(i, { unit_price_cents: c })} /></Field>
              <div className="total">{money(lineTotal(l))}</div>
              <button className="icon-btn" aria-label="Remove line" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [blank()])}><Icon name="trash" /></button>
              <div className="line-extra">
                <Field label="Project">
                  <select value={l.project_id} onChange={(e) => setLine(i, { project_id: e.target.value, task_id: '' })}>
                    <option value="">Shop stock</option>
                    {projList.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </Field>
                {l.project_id && (tasks[l.project_id] ?? []).length > 0 && (
                  <Field label="Pays for sent-out task">
                    <select value={l.task_id} onChange={(e) => setLine(i, { task_id: e.target.value })}>
                      <option value="">No, it's parts</option>
                      {tasks[l.project_id].map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                    </select>
                  </Field>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="btn-row" style={{ marginTop: 10 }}><button className="btn sm" onClick={() => setLines([...lines, blank()])}><Icon name="plus" />Add line</button></div>
        <div className="total-row" style={{ marginTop: 12 }}><span>Total</span><span className="money">{money(total)}</span></div>
      </div>

      <label className="switch-row"><input type="checkbox" className="switch" checked={updatePrices} onChange={(e) => setUpdatePrices(e.target.checked)} /> Update the supplier's price list with these prices</label>
      <Field label="Notes"><textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      {id && me.data && <div><div className="field" style={{ marginBottom: 8 }}><span>Picture of the bill</span></div><PhotosTab billId={id} me={me.data.user} flat /></div>}
      {!id && <div className="muted small">Save the bill, then you can add a picture of it.</div>}
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}
