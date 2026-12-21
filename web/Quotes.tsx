import { useEffect, useState } from 'react';
import { api, dateFmt, money, today } from './api';
import { Field, Icon, MoneyInput, Pill, Segmented, SidePanel, Tabs, useBusy, useLoad } from './ui';
import { Link, navigate } from './App';
import { JobFields, jobInfo } from './JobFields';

interface Line { kind: 'labor' | 'material' | 'outsourced' | 'other'; description: string; qty: string; unit: string; unit_price_cents: number | null }
interface Quote { id: number; title: string; customer_name: string; customer_email: string | null; customer_phone: string | null; status: 'draft' | 'sent' | 'won' | 'lost'; address: string | null; gc_name: string | null; gc_phone: string | null; gc_email: string | null;
  sent_on: string | null; decided_on: string | null; notes: string | null; project_id: number | null; project_name?: string | null; total_cents: number; created_at: string; lines?: any[] }

export function QuotesPage() {
  const [tab, setTab] = useState('open');
  const [open, setOpen] = useState<number | 'new' | null>(() => Number(new URLSearchParams(location.search).get('open')) || null);
  const { data, error, reload } = useLoad(() => api<Quote[]>('/api/quotes'));
  const match = (q: Quote) => tab === 'all' || (tab === 'open' ? q.status === 'draft' || q.status === 'sent' : q.status === tab);
  const rows = (data ?? []).filter(match);
  const n = (f: (q: Quote) => boolean) => (data ?? []).filter(f).length;
  const openTotal = (data ?? []).filter((q) => q.status === 'draft' || q.status === 'sent').reduce((s, q) => s + q.total_cents, 0);
  const close = () => { setOpen(null); history.replaceState(null, '', '/quotes'); };
  return (
    <div className="page">
      <div className="toolbar">
        <h1 className="section-title">Quotes</h1>
        <div className="toolbar-right"><button className="btn primary" onClick={() => setOpen('new')}>New quote</button></div>
      </div>
      <Tabs value={tab} onChange={setTab} options={[
        ['open', 'Open', n((q) => q.status === 'draft' || q.status === 'sent')], ['won', 'Won', n((q) => q.status === 'won')],
        ['lost', 'Lost', n((q) => q.status === 'lost')], ['all', 'All'],
      ]} />
      {error && <div className="error">{error}</div>}
      <section className="block flush">
        {tab === 'open' && openTotal > 0 && <h3>Open quotes<span className="right muted">{money(openTotal, { whole: true })} waiting</span></h3>}
        {data && !rows.length && <div className="empty">No quotes here yet.</div>}
        {rows.length > 0 && (
          <div className="grid-card" style={tab === 'open' && openTotal > 0 ? { marginTop: 12 } : undefined}>
            <table className="report">
              <thead><tr><th>Job</th><th>Status</th><th className="hide-phone">Sent</th><th className="num">Total</th></tr></thead>
              <tbody>
                {rows.map((q) => (
                  <tr key={q.id} className="click" onClick={() => setOpen(q.id)}>
                    <td><button className="link">{q.title}</button><span className="sub">{[q.customer_name, q.gc_name && `via ${q.gc_name}`].filter(Boolean).join(' · ')}</span></td>
                    <td><Pill s={q.status} />{q.project_id && <span className="sub">{q.status === 'won' ? '' : 'for '}<Link to={`/projects/${q.project_id}`}>{q.project_name}</Link></span>}</td>
                    <td className="hide-phone">{dateFmt(q.sent_on) || <span className="muted">–</span>}</td>
                    <td className="num">{money(q.total_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {open && <QuotePanel id={open === 'new' ? null : open} onClose={close} onSaved={(id) => { reload(); if (id) setOpen(id); }} />}
    </div>
  );
}

const blankLine = (kind: Line['kind'] = 'labor'): Line => ({ kind, description: '', qty: '1', unit: kind === 'labor' ? 'hrs' : '', unit_price_cents: null });
const lineTotal = (l: Line) => Math.round((parseFloat(l.qty) || 0) * (l.unit_price_cents ?? 0));

export function QuotePanel({ id, onClose, onSaved, projectId }: { id: number | null; onClose: () => void; onSaved: (id?: number) => void; projectId?: number }) {
  const [f, setF] = useState({ title: '', customer_name: '', customer_email: '', customer_phone: '', status: 'draft' as Quote['status'], sent_on: '', decided_on: '', notes: '', ...jobInfo(null),
    project_id: '' });
  const projects = useLoad(() => api<{ id: number; name: string; status: string; customer_name: string | null; is_shop: number }[]>('/api/projects'));
  // picking a project fills in its customer, contractor and address
  const pickProject = async (v: string, base = f) => {
    if (!v) return setF({ ...base, project_id: '' });
    const p = await api<any>(`/api/projects/${v}`);
    setF({ ...base, project_id: v, customer_name: p.customer_name ?? '', customer_email: p.customer_email ?? '', customer_phone: p.customer_phone ?? '', ...jobInfo(p) });
  };
  useEffect(() => { if (!id && projectId) pickProject(String(projectId)); }, []); // eslint-disable-line
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [q, setQ] = useState<Quote | null>(null);
  const { busy, error, run } = useBusy();
  useEffect(() => {
    if (!id) return;
    api<Quote>(`/api/quotes/${id}`).then((x) => {
      setQ(x);
      setF({ title: x.title, customer_name: x.customer_name, customer_email: x.customer_email ?? '', customer_phone: x.customer_phone ?? '', status: x.status,
        sent_on: x.sent_on ?? '', decided_on: x.decided_on ?? '', notes: x.notes ?? '', ...jobInfo(x), project_id: x.project_id ? String(x.project_id) : '' });
      setLines(x.lines!.length ? x.lines!.map((l) => ({ ...l, qty: String(l.qty), unit: l.unit ?? '' })) : [blankLine()]);
    });
  }, [id]);
  const won = q?.status === 'won';
  const total = lines.reduce((s, l) => s + lineTotal(l), 0);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const payload = (over: Partial<typeof f> = {}) => ({ ...f, ...over, lines: lines.map((l) => ({ ...l, qty: parseFloat(l.qty) || 0 })) });

  const save = (over: Partial<typeof f> = {}) => run(async () => {
    const r = await api<{ id: number }>(id ? `/api/quotes/${id}` : '/api/quotes', { method: id ? 'PUT' : 'POST', body: payload(over) });
    onSaved(r.id);
    if (id) onClose();
  });
  const win = () => run(async () => {
    if (!confirm(f.project_id ? 'Mark this quote won and add it to the project?' : 'Mark this quote won and make a project from it?')) return;
    await api(`/api/quotes/${id}`, { method: 'PUT', body: payload() });
    const r = await api<{ project_id: number }>(`/api/quotes/${id}/win`, { body: {} });
    onClose();
    navigate(`/projects/${r.project_id}?tab=tasks`);
  });
  const del = () => confirm('Delete this quote?') && run(async () => { await api(`/api/quotes/${id}`, { method: 'DELETE' }); onSaved(); onClose(); });

  return (
    <SidePanel wide title={id ? (q ? q.title : 'Quote') : 'New quote'} onClose={onClose}
      footer={<>
        {!won && <button className="btn primary" disabled={busy} onClick={() => save()}>Save</button>}
        {id && !won && <button className="btn" disabled={busy} onClick={win}>{f.project_id ? 'Won: add to project' : 'Won: make project'}</button>}
        {id && !won && f.status !== 'lost' && <button className="btn" disabled={busy} onClick={() => save({ status: 'lost', decided_on: f.decided_on || today() })}>Lost</button>}
        {won && q?.project_id && <Link className="btn primary" to={`/projects/${q.project_id}`}>Open project</Link>}
        {won && <button className="btn" disabled={busy} onClick={() => save()}>Save notes</button>}
        <span className="grow" />
        {id && !won && <button className="btn danger" disabled={busy} onClick={del}>Delete</button>}
      </>}>
      {won && <div className="notice">This quote was won. Change the price on the project.</div>}
      <div className="fields">
        <Field label="Project" full hint={f.project_id ? 'When it\'s won, its price and tasks are added to this project.' : 'A new project is made when it\'s won.'}>
          <select value={f.project_id} disabled={won} onChange={(e) => pickProject(e.target.value)}>
            <option value="">New project</option>
            {(projects.data ?? []).filter((p) => !p.is_shop && (p.status !== 'done' || String(p.id) === f.project_id)).map((p) => <option key={p.id} value={p.id}>{p.customer_name ? `${p.name} · ${p.customer_name}` : p.name}</option>)}
          </select>
        </Field>
        {!f.project_id && <Field label="Project name" full><input value={f.title} onChange={set('title')} placeholder="Walnut dining table" disabled={won} /></Field>}
        {!f.project_id && (<>
          <Field label="Customer" full><input value={f.customer_name} onChange={set('customer_name')} disabled={won} /></Field>
          <Field label="Email"><input type="email" value={f.customer_email} onChange={set('customer_email')} disabled={won} /></Field>
          <Field label="Phone"><input type="tel" value={f.customer_phone} onChange={set('customer_phone')} disabled={won} /></Field>
          <JobFields f={f} setF={setF} disabled={won} />
        </>)}
        {!won && <Field label="Status" full group><Segmented value={f.status === 'won' ? 'sent' : f.status} options={[['draft', 'Draft'], ['sent', 'Sent'], ['lost', 'Lost']]}
          onChange={(v) => setF({ ...f, status: v, sent_on: v === 'sent' && !f.sent_on ? today() : f.sent_on, decided_on: v === 'lost' && !f.decided_on ? today() : f.decided_on })} /></Field>}
        <Field label="Sent on"><input type="date" value={f.sent_on} onChange={set('sent_on')} disabled={won} /></Field>
        <Field label={f.status === 'lost' ? 'Lost on' : 'Decided on'}><input type="date" value={f.decided_on} onChange={set('decided_on')} disabled={won} /></Field>
      </div>

      <div>
        <div className="field" style={{ marginBottom: 8 }}><span>Lines</span><span className="hint">Labor and sent-out lines become tasks when the quote is won.</span></div>
        <div className="lines">
          {lines.map((l, i) => (
            <div className="line" key={i}>
              <Field label="Type">
                <select value={l.kind} disabled={won} onChange={(e) => setLine(i, { kind: e.target.value as Line['kind'], unit: e.target.value === 'labor' && !l.unit ? 'hrs' : l.unit })}>
                  <option value="labor">Labor</option><option value="material">Material</option><option value="outsourced">Sent out</option><option value="other">Other</option>
                </select>
              </Field>
              <Field label="Description"><input value={l.description} disabled={won} onChange={(e) => setLine(i, { description: e.target.value })} /></Field>
              <Field label="Qty"><input inputMode="decimal" value={l.qty} disabled={won} onChange={(e) => setLine(i, { qty: e.target.value })} /></Field>
              <Field label="Unit"><input value={l.unit} disabled={won} onChange={(e) => setLine(i, { unit: e.target.value })} /></Field>
              <Field label="Price each"><MoneyInput cents={l.unit_price_cents} onChange={(c) => setLine(i, { unit_price_cents: c })} /></Field>
              <div className="total">{money(lineTotal(l))}</div>
              {!won ? <button className="icon-btn" aria-label="Remove line" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [blankLine()])}><Icon name="trash" /></button> : <span />}
            </div>
          ))}
        </div>
        {!won && <div className="btn-row" style={{ marginTop: 10 }}>
          <button className="btn sm" onClick={() => setLines([...lines, blankLine('labor')])}><Icon name="plus" />Labor</button>
          <button className="btn sm" onClick={() => setLines([...lines, blankLine('material')])}><Icon name="plus" />Material</button>
          <button className="btn sm" onClick={() => setLines([...lines, blankLine('outsourced')])}><Icon name="plus" />Sent out</button>
        </div>}
        <div className="total-row" style={{ marginTop: 12 }}><span>Total</span><span className="money">{money(total)}</span></div>
      </div>

      <Field label="Notes"><textarea value={f.notes} onChange={set('notes')} placeholder="Wood, finish, delivery..." /></Field>
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}
