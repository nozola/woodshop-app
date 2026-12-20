import { useId } from 'react';
import { api } from './api';
import { Field, useLoad } from './ui';

export interface JobInfo { address: string; gc_name: string; gc_phone: string; gc_email: string }
export const jobInfo = (x: any): JobInfo => ({ address: x?.address ?? '', gc_name: x?.gc_name ?? '', gc_phone: x?.gc_phone ?? '', gc_email: x?.gc_email ?? '' });
interface Contractor { name: string; phone: string | null; email: string | null }

/** Job address and general contractor, for quotes and projects. The contractor box suggests ones used before. */
export function JobFields<T extends JobInfo>({ f, setF, disabled }: { f: T; setF: (f: T) => void; disabled?: boolean }) {
  const list = useLoad(() => api<Contractor[]>('/api/contractors'));
  const listId = useId();
  const pickName = (name: string) => {
    const known = (list.data ?? []).find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
    setF({ ...f, gc_name: name, ...(known ? { gc_phone: f.gc_phone || known.phone || '', gc_email: f.gc_email || known.email || '' } : {}) });
  };
  return (
    <>
      <Field label="Job address" full><input value={f.address} disabled={disabled} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="Street, city" autoComplete="street-address" /></Field>
      <Field label="General contractor" full hint="Leave empty if we work for the customer directly. Pick one you've used before, or type a new one.">
        <input list={listId} value={f.gc_name} disabled={disabled} onChange={(e) => pickName(e.target.value)} placeholder="Pick or type a contractor" autoComplete="off" />
      </Field>
      <datalist id={listId}>{(list.data ?? []).map((c) => <option key={c.name} value={c.name} />)}</datalist>
      {f.gc_name.trim() && (<>
        <Field label="Contractor phone"><input type="tel" value={f.gc_phone} disabled={disabled} onChange={(e) => setF({ ...f, gc_phone: e.target.value })} /></Field>
        <Field label="Contractor email"><input type="email" value={f.gc_email} disabled={disabled} onChange={(e) => setF({ ...f, gc_email: e.target.value })} /></Field>
      </>)}
    </>
  );
}

export const mapsLink = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
