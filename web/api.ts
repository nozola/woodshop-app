export class ApiError extends Error {}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET'),
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    credentials: 'same-origin',
  });
  if (res.status === 401) { location.href = '/'; throw new ApiError('Please sign in.'); }
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(j.error ?? 'Something went wrong. Try again.');
  return j as T;
}

export interface Me { id: number; email: string; name: string | null; role: 'admin' | 'worker'; hourly_cost_cents: number }

// ---- formatting ----
export const money = (cents: number | null | undefined, opts: { whole?: boolean } = {}) =>
  cents == null ? '' : (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: opts.whole ? 0 : 2, maximumFractionDigits: opts.whole ? 0 : 2 });
export const toCents = (s: string) => { const n = parseFloat(String(s).replace(/[$,\s]/g, '')); return isNaN(n) ? 0 : Math.round(n * 100); };
export const fromCents = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2));
export const hours = (minutes: number) => (Math.round((minutes / 60) * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const hm = (minutes: number) => { const m = Math.max(0, Math.round(minutes)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
export const qtyFmt = (q: number) => (Math.round(q * 100) / 100).toString();

export const today = () => localDate(new Date());
export const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dateFmt = (s: string | null | undefined) => {
  if (!s) return '';
  const d = s.length === 10 ? new Date(`${s}T12:00:00`) : new Date(s.includes('T') || s.endsWith('Z') ? s : `${s.replace(' ', 'T')}Z`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};
export const timeFmt = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const dayFmt = (d: Date) => d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
/** ISO time -> value for <input type="datetime-local"> in the browser's own time zone */
export const toLocalInput = (iso: string) => { const d = new Date(iso); return `${localDate(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const startOfWeek = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
export const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
