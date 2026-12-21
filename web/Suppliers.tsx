import { useState } from 'react';
import { api, dateFmt, money } from './api';
import { Field, Icon, MoneyInput, Pill, Segmented, SidePanel, Tabs, useBusy, useLoad } from './ui';
import { Link, navigate } from './App';
import { BillPanel, billState } from './Bills';
import { PriceListPanel } from './PriceList';

interface Supplier { id: number; name: string; kind: 'supplier' | 'outside_shop'; contact: string | null; phone: string | null; email: string | null; website: string | null;
  notes: string | null; archived: number; part_count?: number; unpaid_cents?: number }
interface Part { id: number; name: string; sku: string | null; unit: string; price_cents: number; price_updated_at: string; archived: number }
interface SupplierFull extends Supplier { parts: Part[]; bills: { id: number; number: string | null; bill_date: string; paid_on: string | null; total_cents: number }[] }

export function SuppliersPage() {
  const [tab, setTab] = useState<'supplier' | 'outside_shop' | 'compare'>('supplier');
  const [adding, setAdding] = useState(false);
  const { data, error } = useLoad(() => api<Supplier[]>('/api/suppliers'));
  const rows = (data ?? []).filter((s) => s.kind === tab);
  return (
    <div className="page">
      <div className="toolbar">
        <h1 className="section-title">Suppliers</h1>
        <div className="toolbar-right"><button className="btn primary" onClick={() => setAdding(true)}>Add supplier</button></div>
      </div>
      <Tabs value={tab} onChange={setTab} options={[
        ['supplier', 'Suppliers', (data ?? []).filter((s) => s.kind === 'supplier' && !s.archived).length],
        ['outside_shop', 'Outside shops', (data ?? []).filter((s) => s.kind === 'outside_shop' && !s.archived).length],
        ['compare', 'Compare prices'],
      ]} />
      {error && <div className="error">{error}</div>}
      {tab === 'compare' ? <Compare /> : (
        <section className="block flush">
          {data && !rows.length && <div className="empty">{tab === 'supplier' ? 'No suppliers yet. Add the places you buy wood and hardware.' : 'No outside shops yet. Add shops you send work to.'}</div>}
          {rows.length > 0 && (
            <div className="grid-card">
              <table className="report">
                <thead><tr><th>Name</th><th className="hide-phone">Contact</th><th className="num">Parts</th><th className="num">Owed</th></tr></thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id} className="click" onClick={() => navigate(`/suppliers/${s.id}`)}>
                      <td><Link to={`/suppliers/${s.id}`}>{s.name}</Link>{s.archived ? <> <Pill s="none">Hidden</Pill></> : null}</td>
                      <td className="hide-phone">{[s.contact, s.phone].filter(Boolean).join(' · ')}</td>
                      <td className="num">{s.part_count}</td>
                      <td className="num">{s.unpaid_cents ? money(s.unpaid_cents) : <span className="muted">–</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {adding && <SupplierPanel kind={tab === 'outside_shop' ? 'outside_shop' : 'supplier'} onClose={() => setAdding(false)} onSaved={(id) => navigate(`/suppliers/${id}`)} />}
    </div>
  );
}

/** Search one part across every supplier, cheapest first. */
function Compare() {
  const [q, setQ] = useState('');
  const { data } = useLoad(() => api<(Part & { supplier_id: number; supplier_name: string })[]>(`/api/parts?q=${encodeURIComponent(q)}`), [q]);
  const cheapest = new Map<string, number>();
  (data ?? []).forEach((p) => { const k = `${p.name.toLowerCase()}|${p.unit}`; if (!cheapest.has(k) || p.price_cents < cheapest.get(k)!) cheapest.set(k, p.price_cents); });
  return (
    <section className="block flush">
      <div style={{ padding: '16px 20px 0' }}><input className="search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search parts, like walnut or hinge" aria-label="Search parts" /></div>
      {data && !data.length && <div className="empty">No parts found.</div>}
      {data && data.length > 0 && (
        <div className="grid-card" style={{ marginTop: 12 }}>
          <table className="report">
            <thead><tr><th>Part</th><th>Supplier</th><th className="num">Price</th><th className="hide-phone">Updated</th></tr></thead>
            <tbody>
              {data.map((p) => {
                const best = cheapest.get(`${p.name.toLowerCase()}|${p.unit}`) === p.price_cents && data.filter((x) => x.name.toLowerCase() === p.name.toLowerCase() && x.unit === p.unit).length > 1;
                return (
                  <tr key={p.id} className={best ? 'cheapest' : ''}>
                    <td>{p.name}{p.sku && <span className="sub">{p.sku}</span>}</td>
                    <td><Link to={`/suppliers/${p.supplier_id}`}>{p.supplier_name}</Link></td>
                    <td className="num">{money(p.price_cents)} <span className="muted small">/ {p.unit}</span>{best && <span className="sub">cheapest</span>}</td>
                    <td className="hide-phone">{dateFmt(p.price_updated_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SupplierPanel({ supplier, kind, onClose, onSaved }: { supplier?: Supplier; kind?: Supplier['kind']; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({ name: supplier?.name ?? '', kind: supplier?.kind ?? kind ?? 'supplier', contact: supplier?.contact ?? '', phone: supplier?.phone ?? '',
    email: supplier?.email ?? '', website: supplier?.website ?? '', notes: supplier?.notes ?? '', archived: !!supplier?.archived });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { busy, error, run } = useBusy();
  const save = () => run(async () => {
    const r = await api<{ id?: number }>(supplier ? `/api/suppliers/${supplier.id}` : '/api/suppliers', { method: supplier ? 'PUT' : 'POST', body: f });
    onSaved(supplier?.id ?? r.id!);
  });
  return (
    <SidePanel title={supplier ? 'Edit supplier' : 'Add supplier'} onClose={onClose}
      footer={<><button className="btn primary" disabled={busy} onClick={save}>Save</button><button className="btn" onClick={onClose}>Cancel</button></>}>
      <div className="fields">
        <Field label="Name" full><input value={f.name} onChange={set('name')} /></Field>
        <Field label="Type" full group><Segmented value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[['supplier', 'Sells us parts'], ['outside_shop', 'Does work for us']]} /></Field>
        <Field label="Contact person"><input value={f.contact} onChange={set('contact')} /></Field>
        <Field label="Phone"><input type="tel" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Website"><input value={f.website} onChange={set('website')} /></Field>
        <Field label="Notes" full><textarea value={f.notes} onChange={set('notes')} placeholder="Account number, delivery days..." /></Field>
      </div>
      {supplier && <label className="switch-row"><input type="checkbox" className="switch" checked={f.archived} onChange={(e) => setF({ ...f, archived: e.target.checked })} /> Hide this supplier</label>}
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}

export function SupplierPage({ id }: { id: number }) {
  const { data: s, error, reload } = useLoad(() => api<SupplierFull>(`/api/suppliers/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const [part, setPart] = useState<Partial<Part> | null>(null);
  const [bill, setBill] = useState<number | 'new' | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [upload, setUpload] = useState(false);
  if (error) return <div className="page"><div className="error">{error}</div></div>;
  if (!s) return null;
  const parts = s.parts.filter((p) => showHidden || !p.archived);
  return (
    <div className="page">
      <div className="crumb"><Link to="/suppliers">Suppliers</Link></div>
      <div className="toolbar">
        <h1 className="section-title">{s.name}</h1><Pill s={s.kind} />
        <div className="toolbar-right"><button className="btn" onClick={() => setEditing(true)}>Edit</button><button className="btn primary" onClick={() => setBill('new')}>Add bill</button></div>
      </div>
      {(s.contact || s.phone || s.email || s.website || s.notes) && (
        <section className="block">
          <dl className="kv">
            {s.contact && <><dt>Contact</dt><dd>{s.contact}</dd></>}
            {s.phone && <><dt>Phone</dt><dd><a href={`tel:${s.phone}`}>{s.phone}</a></dd></>}
            {s.email && <><dt>Email</dt><dd><a href={`mailto:${s.email}`}>{s.email}</a></dd></>}
            {s.website && <><dt>Website</dt><dd><a href={/^https?:\/\//.test(s.website) ? s.website : `https://${s.website}`} target="_blank" rel="noreferrer">{s.website}</a></dd></>}
            {s.notes && <><dt>Notes</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{s.notes}</dd></>}
          </dl>
        </section>
      )}
      <section className="block flush">
        <h3>Parts and prices<span className="right btn-row">
          {s.parts.some((p) => p.archived) && <button className="link small" onClick={() => setShowHidden(!showHidden)}>{showHidden ? 'Hide old parts' : 'Show old parts'}</button>}
          <button className="btn sm" onClick={() => setUpload(true)}>Upload price list</button>
          <button className="btn sm primary" onClick={() => setPart({})}><Icon name="plus" />Add part</button></span></h3>
        {!parts.length && <div className="empty">No parts yet.</div>}
        {parts.length > 0 && (
          <div className="grid-card" style={{ marginTop: 12 }}>
            <table className="report">
              <thead><tr><th>Part</th><th className="num">Price</th><th className="hide-phone">Updated</th></tr></thead>
              <tbody>
                {parts.map((p) => (
                  <tr key={p.id} className="click" onClick={() => setPart(p)}>
                    <td><button className="link">{p.name}</button>{p.archived ? <> <Pill s="none">Old</Pill></> : null}{p.sku && <span className="sub">{p.sku}</span>}</td>
                    <td className="num">{money(p.price_cents)} <span className="muted small">/ {p.unit}</span></td>
                    <td className="hide-phone">{dateFmt(p.price_updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="block flush">
        <h3>Bills</h3>
        {!s.bills.length && <div className="empty">No bills yet.</div>}
        {s.bills.length > 0 && (
          <div className="grid-card" style={{ marginTop: 12 }}>
            <table className="report">
              <tbody>
                {s.bills.map((b) => (
                  <tr key={b.id} className="click" onClick={() => setBill(b.id)}>
                    <td>{dateFmt(b.bill_date)}{b.number && <span className="sub">#{b.number}</span>}</td>
                    <td><Pill s={billState({ ...b, due_date: null })} /></td>
                    <td className="num">{money(b.total_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {editing && <SupplierPanel supplier={s} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      {part && <PartPanel supplierId={s.id} part={part} onClose={() => setPart(null)} onSaved={() => { setPart(null); reload(); }} />}
      {bill && <BillPanel id={bill === 'new' ? null : bill} supplierId={s.id} onClose={() => setBill(null)} onSaved={(nid) => { reload(); setBill(nid ?? null); }} />}
      {upload && <PriceListPanel supplierId={s.id} supplierName={s.name} onClose={() => setUpload(false)} onSaved={reload} />}
    </div>
  );
}

function PartPanel({ supplierId, part, onClose, onSaved }: { supplierId: number; part: Partial<Part>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: part.name ?? '', sku: part.sku ?? '', unit: part.unit ?? 'each', price_cents: part.price_cents ?? null as number | null, archived: !!part.archived });
  const history = useLoad(() => (part.id ? api<{ price_cents: number; recorded_at: string; source: string | null }[]>(`/api/parts/${part.id}/history`) : Promise.resolve([])), [part.id]);
  const { busy, error, run } = useBusy();
  const save = () => run(async () => {
    await api(part.id ? `/api/parts/${part.id}` : `/api/suppliers/${supplierId}/parts`, { method: part.id ? 'PUT' : 'POST', body: { ...f, price_cents: f.price_cents ?? 0 } });
    onSaved();
  });
  return (
    <SidePanel title={part.id ? part.name! : 'Add part'} onClose={onClose}
      footer={<><button className="btn primary" disabled={busy} onClick={save}>Save</button><button className="btn" onClick={onClose}>Cancel</button></>}>
      <div className="fields">
        <Field label="Part" full><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Walnut 8/4 FAS" /></Field>
        <Field label="Their part number"><input value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} /></Field>
        <Field label="Sold by"><input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder="each, bf, sheet, box" /></Field>
        <Field label="Price"><MoneyInput cents={f.price_cents} onChange={(c) => setF({ ...f, price_cents: c })} /></Field>
      </div>
      {part.id && <label className="switch-row"><input type="checkbox" className="switch" checked={f.archived} onChange={(e) => setF({ ...f, archived: e.target.checked })} /> They don't sell this anymore</label>}
      {(history.data ?? []).length > 1 && (
        <div>
          <div className="field" style={{ marginBottom: 6 }}><span>Price history</span></div>
          <div className="block flush grid-card">
            <table className="report"><tbody>
              {history.data!.map((h, i) => <tr key={i}><td>{dateFmt(h.recorded_at)}<span className="sub">{h.source === 'manual' ? 'Typed in' : h.source}</span></td><td className="num">{money(h.price_cents)}</td></tr>)}
            </tbody></table>
          </div>
        </div>
      )}
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}
