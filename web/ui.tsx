import { useEffect, useState, type ReactNode } from 'react';
import { fromCents, toCents } from './api';

/** Forms open here: slides in from the right on desktop, full screen on phones. */
export function SidePanel({ title, onClose, wide, children, footer }: { title: ReactNode; onClose: () => void; wide?: boolean; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <>
      <div className="sp-backdrop" onClick={onClose} />
      <aside className={`side-panel${wide ? ' wide' : ''}`} role="dialog" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="sp-head"><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
        <div className="sp-body">{children}</div>
        {footer && <div className="sp-foot">{footer}</div>}
      </aside>
    </>
  );
}

/** Label above the field. Use `group` for button choices (a <label> would pass every click to its first button). */
export function Field({ label, children, full, hint, group }: { label: string; children: ReactNode; full?: boolean; hint?: string; group?: boolean }) {
  const cls = `field${full ? ' full' : ''}`;
  if (group) return <div className={cls} role="group" aria-label={label}><span>{label}</span><div>{children}</div>{hint && <span className="hint">{hint}</span>}</div>;
  return <label className={cls}><span>{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;
}

/** Dollar input that works in cents. */
export function MoneyInput({ cents, onChange, ...rest }: { cents: number | null | undefined; onChange: (c: number | null) => void; 'aria-label'?: string; placeholder?: string }) {
  const [text, setText] = useState(fromCents(cents));
  useEffect(() => { if (toCents(text) !== cents) setText(fromCents(cents)); }, [cents]); // eslint-disable-line
  return (
    <span className="unit pre" data-unit="$">
      <input inputMode="decimal" value={text} {...rest}
        onChange={(e) => { setText(e.target.value); onChange(e.target.value.trim() === '' ? null : toCents(e.target.value)); }} />
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange, small }: { value: T; options: [T, string][]; onChange: (v: T) => void; small?: boolean }) {
  return (
    <div className={`segmented${small ? ' sm' : ''}`}>
      {options.map(([v, label]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{label}</button>)}
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, string, number?][]; onChange: (v: T) => void }) {
  return (
    <div className="page-tabs" role="tablist">
      {options.map(([v, label, count]) => (
        <button key={v} role="tab" aria-pressed={v === value} onClick={() => onChange(v)}>{label}{count != null && <span className="count">{count}</span>}</button>
      ))}
    </div>
  );
}

const PILLS: Record<string, [string, string]> = {
  draft: ['', 'Draft'], sent: ['info', 'Sent'], won: ['ok', 'Won'], lost: ['bad', 'Lost'],
  planned: ['info', 'Planned'], active: ['ok', 'Active'], on_hold: ['warn', 'On hold'], done: ['', 'Done'],
  todo: ['', 'To do'], doing: ['info', 'Doing'],
  unpaid: ['warn', 'Unpaid'], overdue: ['bad', 'Overdue'], paid: ['ok', 'Paid'],
  admin: ['accent', 'Owner'], worker: ['', 'Worker'], none: ['bad', 'Turned off'],
  shop: ['', 'In shop'], outsourced: ['warn', 'Sent out'], supplier: ['', 'Supplier'], outside_shop: ['warn', 'Outside shop'],
  bill: ['info', 'Bought for job'], stock: ['', 'From stock'], nonbillable: ['', 'Not billable'],
};
export const Pill = ({ s, children }: { s: string; children?: ReactNode }) => <span className={`pill ${PILLS[s]?.[0] ?? ''}`}>{children ?? PILLS[s]?.[1] ?? s}</span>;

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    fn().then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [...deps, n]); // eslint-disable-line
  return { data, error, reload: () => setN((x) => x + 1), setData };
}

/** Runs a save; shows its error in the panel. */
export function useBusy() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); return true; } catch (e: any) { setError(e.message); return false; } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}

const PATHS: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-13v4.5l3 2',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  quote: 'M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm7 0v5h5M9 13h6m-6 4h6',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zm3 5h6m-6 4h6',
  truck: 'M3 6h11v10H3zm11 4h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  team: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 10a7 7 0 0 1 14 0m1-10a3 3 0 1 0 0-6m2 16a6 6 0 0 0-3-5',
  x: 'M6 6l12 12M18 6 6 18',
  plus: 'M12 5v14M5 12h14',
  camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zm8 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  trash: 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13',
};
export const Icon = ({ name }: { name: keyof typeof PATHS | string }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
