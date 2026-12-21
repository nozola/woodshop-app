import { useMemo, useState } from 'react';
import { api, money, toCents } from './api';
import { Field, SidePanel, useBusy } from './ui';

/** Reads a CSV (or tab-separated) file into rows of cells. Handles quoted cells with commas and line breaks. */
export function parseTable(text: string): string[][] {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some((x) => x)) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((x) => x)) rows.push(row);
  return rows;
}

type Col = 'name' | 'sku' | 'unit' | 'price';
const GUESS: Record<Col, RegExp> = {
  name: /^(name|description|desc|item\s*desc.*|product(\s*name)?|item(\s*name)?|title)$/i,
  sku: /^(sku|part\s*(no|#|number)?|item\s*(no|#|number|code)|product\s*(code|no|#|number)|code|catalog\s*(no|#)|model)\.?$/i,
  unit: /^(unit|uom|u\/m|unit\s*of\s*measure|per|sold\s*by)$/i,
  price: /^(price|cost|unit\s*(price|cost)|your\s*price|net(\s*price)?|each|amount|sell\s*price)$/i,
};
const LABELS: Record<Col, string> = { name: 'Part name', sku: 'Their part number', unit: 'Sold by', price: 'Price' };

export function PriceListPanel({ supplierId, supplierName, onClose, onSaved }: { supplierId: number; supplierName: string; onClose: () => void; onSaved: () => void }) {
  const [table, setTable] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState('');
  const [cols, setCols] = useState<Record<Col, string>>({ name: '', sku: '', unit: '', price: '' });
  const [addNew, setAddNew] = useState(true);
  const [result, setResult] = useState<{ updated: number; added: number; unchanged: number; skipped: number } | null>(null);
  const { busy, error, run, setError } = useBusy();

  const pick = async (f: File | undefined) => {
    setResult(null); setError('');
    if (!f) return;
    if (/\.(xlsx?|numbers)$/i.test(f.name)) { setTable(null); setError('Save the spreadsheet as CSV first (File > Save As or Download > CSV), then pick that file.'); return; }
    const t = parseTable(await f.text());
    if (t.length < 2) { setTable(null); setError("That file doesn't have any rows we can read."); return; }
    setFileName(f.name);
    setTable(t);
    const head = t[0];
    const guess = (c: Col) => { const i = head.findIndex((h) => GUESS[c].test(h.trim())); return i >= 0 ? String(i) : ''; };
    setCols({ name: guess('name'), sku: guess('sku'), unit: guess('unit'), price: guess('price') });
  };

  const rows = useMemo(() => (table ?? []).slice(1).map((r) => ({
    name: cols.name ? r[+cols.name] ?? '' : '',
    sku: cols.sku ? r[+cols.sku] ?? '' : '',
    unit: cols.unit ? r[+cols.unit] ?? '' : '',
    price_cents: cols.price && /\d/.test(r[+cols.price] ?? '') ? toCents(r[+cols.price]) : null,
  })), [table, cols]);
  const usable = rows.filter((r) => (r.name || r.sku) && r.price_cents != null);

  const save = () => run(async () => {
    setResult(await api(`/api/suppliers/${supplierId}/import`, { body: { rows: usable, add_new: addNew } }));
    onSaved();
  });

  const head = table?.[0] ?? [];
  return (
    <SidePanel wide title={`Upload price list: ${supplierName}`} onClose={onClose}
      footer={result ? <button className="btn primary" onClick={onClose}>Done</button> : <>
        <button className="btn primary" disabled={busy || !usable.length || !cols.price || (!cols.name && !cols.sku)} onClick={save}>
          {busy ? 'Updating...' : `Update ${usable.length} part${usable.length === 1 ? '' : 's'}`}</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </>}>
      {result ? (
        <div className="notice">
          Done. {result.updated} price{result.updated === 1 ? '' : 's'} changed, {result.added} new part{result.added === 1 ? '' : 's'} added, {result.unchanged} already up to date
          {result.skipped ? `, ${result.skipped} skipped` : ''}.
        </div>
      ) : (<>
        <p className="muted small" style={{ margin: 0 }}>
          Download your prices or past orders from the supplier's website as a spreadsheet, save it as CSV, and pick it here.
          Parts are matched by their part number first, then by name. Old prices are kept in each part's price history.
        </p>
        <Field label="Price list file" hint="CSV file. Excel or Numbers? Save it as CSV first.">
          <input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" onChange={(e) => pick(e.target.files?.[0])} />
        </Field>
        {table && (<>
          <div className="muted small">{fileName}: {table.length - 1} rows. Tell us which column is which:</div>
          <div className="fields">
            {(Object.keys(LABELS) as Col[]).map((c) => (
              <Field key={c} label={LABELS[c]}>
                <select value={cols[c]} onChange={(e) => setCols({ ...cols, [c]: e.target.value })}>
                  <option value="">{c === 'price' ? 'Pick a column' : 'Not in this file'}</option>
                  {head.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                </select>
              </Field>
            ))}
          </div>
          <label className="switch-row"><input type="checkbox" className="switch" checked={addNew} onChange={(e) => setAddNew(e.target.checked)} /> Add parts that aren't on our list yet</label>
          {usable.length > 0 && (
            <div>
              <div className="field" style={{ marginBottom: 6 }}><span>First rows</span></div>
              <div className="grid-card">
                <table className="report">
                  <thead><tr><th>Part</th><th>Part no.</th><th className="num">Price</th></tr></thead>
                  <tbody>
                    {usable.slice(0, 6).map((r, i) => <tr key={i}><td>{r.name || <span className="muted">–</span>}</td><td>{r.sku}</td><td className="num">{money(r.price_cents)}{r.unit && <span className="muted small"> / {r.unit}</span>}</td></tr>)}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {rows.length > usable.length && <div className="muted small">{rows.length - usable.length} rows have no name or price and will be skipped.</div>}
        </>)}
      </>)}
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}
