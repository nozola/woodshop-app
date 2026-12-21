import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api, dateFmt, localDate, money } from './api';
import { Pill, Segmented, useLoad } from './ui';
import { Link, navigate } from './App';

type Period = 'month' | 'last_month' | 'quarter' | 'year' | '12mo';
const PERIODS: [Period, string][] = [['month', 'This month'], ['last_month', 'Last month'], ['quarter', 'This quarter'], ['year', 'This year'], ['12mo', '12 months']];

interface Stats {
  sales_cents: number; won: number; lost: number; sent: number; win_rate: number | null; avg_job_cents: number | null;
  finished: number; finished_price_cents: number; finished_profit_cents: number; margin: number | null; per_hour_cents: number | null;
  hours: number; billable_hours: number; nonbillable_hours: number; shop_hours: number; billable_pct: number | null;
  labor_cents: number; shop_cost_cents: number; spend_cents: number;
}
interface Month { month: string; sales_cents: number; labor_cents: number; bills_cents: number }
interface Report {
  period: { from: string; to: string }; previous: { from: string; to: string }; now: Stats; before: Stats;
  pipeline: { n: number; cents: number }; unpaid: { n: number; cents: number; overdue: number };
  monthly: Month[];
  finished: { id: number; name: string; customer_name: string | null; completed_on: string; price_cents: number; cost_cents: number; profit_cents: number; hours: number; per_hour_cents: number | null }[];
  active: { id: number; name: string; customer_name: string | null; status: string; due_on: string | null; price_cents: number; cost_cents: number; hours: number; est_hours: number }[];
  people: { user_id: number; name: string; hours: number; billable_hours: number; nonbillable_hours: number; shop_hours: number; labor_cents: number }[];
  suppliers: { id: number; name: string; bills: number; cents: number }[];
  customers: { name: string; won: number; cents: number }[];
  contractors: { name: string; won: number; cents: number }[];
}

/** The days a period covers, in the shop's own dates. Periods that aren't over yet end today. */
function range(p: Period): { from: string; to: string } {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const d = (yy: number, mm: number, dd = 1) => localDate(new Date(yy, mm, dd));
  const tomorrow = d(y, m, now.getDate() + 1);
  const cap = (to: string) => (to > tomorrow ? tomorrow : to);
  switch (p) {
    case 'month': return { from: d(y, m), to: cap(d(y, m + 1)) };
    case 'last_month': return { from: d(y, m - 1), to: d(y, m) };
    case 'quarter': { const q = Math.floor(m / 3) * 3; return { from: d(y, q), to: cap(d(y, q + 3)) }; }
    case 'year': return { from: d(y, 0), to: cap(d(y + 1, 0)) };
    default: return { from: d(y, m - 11), to: tomorrow };
  }
}
const lastDay = (to: string) => localDate(new Date(new Date(`${to}T12:00:00`).getTime() - 86400000));
const whole = (c: number | null | undefined) => money(c, { whole: true });
const pct = (n: number | null) => (n == null ? '–' : `${n}%`);

/** "▲ $1,200 vs. before". Arrow and words carry the meaning; color only backs it up. */
function Change({ now, before, fmt, upIsGood = true }: { now: number | null; before: number | null; fmt: (n: number) => string; upIsGood?: boolean }) {
  if (now == null || before == null) return <span className="muted">No earlier numbers</span>;
  const diff = now - before;
  if (Math.abs(diff) < 1e-9) return <span className="muted">Same as before</span>;
  const good = diff > 0 === upIsGood;
  return <span className={`change ${good ? 'up' : 'down'}`}>{diff > 0 ? '▲' : '▼'} {fmt(Math.abs(diff))} {diff > 0 ? 'more' : 'less'} than before</span>;
}

export function ReportsTab() {
  const [period, setPeriod] = useState<Period>('month');
  const r = range(period);
  const { data, error } = useLoad(() => api<Report>(`/api/reports?from=${r.from}&to=${r.to}`), [period]);
  const n = data?.now, b = data?.before;
  return (
    <>
      <div className="report-bar">
        <Segmented small value={period} onChange={setPeriod} options={PERIODS} />
        {data && <span className="muted small">{dateFmt(data.period.from)} to {dateFmt(lastDay(data.period.to))} · compared with {dateFmt(data.previous.from)} to {dateFmt(lastDay(data.previous.to))}</span>}
      </div>
      {error && <div className="error">{error}</div>}
      {n && b && data && (<>
        <div className="stats report-stats">
          <div className="stat"><div className="label">Sales won</div><div className="value">{whole(n.sales_cents)}</div>
            <div className="sub">{n.won} job{n.won === 1 ? '' : 's'}{n.avg_job_cents ? ` · ${whole(n.avg_job_cents)} each` : ''}</div>
            <div className="sub"><Change now={n.sales_cents} before={b.sales_cents} fmt={whole} /></div></div>
          <div className="stat"><div className="label">Profit on finished jobs</div><div className={`value${n.finished_profit_cents < 0 ? ' bad' : ''}`}>{whole(n.finished_profit_cents)}</div>
            <div className="sub">{n.finished} finished · {pct(n.margin)} margin</div>
            <div className="sub"><Change now={n.finished_profit_cents} before={b.finished_profit_cents} fmt={whole} /></div></div>
          <div className="stat"><div className="label">Earned per hour</div><div className="value">{n.per_hour_cents != null ? whole(n.per_hour_cents) : '–'}</div>
            <div className="sub">On finished jobs, after parts and outside shops</div>
            <div className="sub"><Change now={n.per_hour_cents} before={b.per_hour_cents} fmt={whole} /></div></div>
          <div className="stat"><div className="label">Quotes won</div><div className="value">{pct(n.win_rate)}</div>
            <div className="sub">{n.won} won · {n.lost} lost · {n.sent} sent</div>
            <div className="sub"><Link to="/quotes">{whole(data.pipeline.cents)} still waiting ({data.pipeline.n})</Link></div></div>
          <div className="stat"><div className="label">Billable hours</div><div className="value">{pct(n.billable_pct)}</div>
            <div className="sub">{n.billable_hours} of {n.hours} hrs · shop {n.shop_hours} · not billable {n.nonbillable_hours}</div>
            <div className="sub"><Change now={n.billable_pct} before={b.billable_pct} fmt={(x) => `${x} points`} /></div></div>
          <div className="stat"><div className="label">Spent with suppliers</div><div className="value">{whole(n.spend_cents)}</div>
            <div className="sub"><Link to="/bills">{whole(data.unpaid.cents)} unpaid{data.unpaid.overdue ? ` · ${data.unpaid.overdue} overdue` : ''}</Link></div>
            <div className="sub"><Change now={n.spend_cents} before={b.spend_cents} fmt={whole} upIsGood={false} /></div></div>
        </div>

        <section className="block">
          <MonthlyChart months={data.monthly} />
        </section>

        <section className="block flush">
          <h3>Finished jobs<span className="right muted small hide-phone">Marked done in this period</span></h3>
          {!data.finished.length && <div className="empty">No jobs finished in this period.</div>}
          {data.finished.length > 0 && (
            <div className="grid-card" style={{ marginTop: 12 }}>
              <table className="report">
                <thead><tr><th>Job</th><th className="num hide-phone">Price</th><th className="num hide-phone">Cost</th><th className="num">Profit</th><th className="num">Margin</th><th className="num hide-phone">Per hour</th></tr></thead>
                <tbody>
                  {data.finished.map((p) => (
                    <tr key={p.id} className="click" onClick={() => navigate(`/projects/${p.id}`)}>
                      <td><Link to={`/projects/${p.id}`}>{p.name}</Link><span className="sub">{[p.customer_name, `done ${dateFmt(p.completed_on)}`].filter(Boolean).join(' · ')}</span></td>
                      <td className="num hide-phone">{whole(p.price_cents)}</td>
                      <td className="num hide-phone">{whole(p.cost_cents)}</td>
                      <td className={`num ${p.profit_cents < 0 ? 'neg' : ''}`}>{whole(p.profit_cents)}</td>
                      <td className="num">{p.price_cents ? `${Math.round((p.profit_cents / p.price_cents) * 100)}%` : '–'}</td>
                      <td className="num hide-phone">{p.per_hour_cents != null ? whole(p.per_hour_cents) : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="block flush">
          <h3>Open jobs: on budget?</h3>
          {!data.active.length && <div className="empty">No open jobs.</div>}
          {data.active.length > 0 && (
            <div className="grid-card" style={{ marginTop: 12 }}>
              <table className="report">
                <thead><tr><th>Job</th><th className="num hide-phone">Price</th><th className="num">Cost so far</th><th className="num hide-phone">Hours</th><th>Budget</th></tr></thead>
                <tbody>
                  {data.active.map((p) => {
                    const used = p.price_cents ? Math.round((p.cost_cents / p.price_cents) * 100) : null;
                    const overCost = p.price_cents > 0 && p.cost_cents > p.price_cents, overHours = p.est_hours > 0 && p.hours > p.est_hours;
                    return (
                      <tr key={p.id} className="click" onClick={() => navigate(`/projects/${p.id}`)}>
                        <td><Link to={`/projects/${p.id}`}>{p.name}</Link><span className="sub">{[p.customer_name, p.due_on && `due ${dateFmt(p.due_on)}`].filter(Boolean).join(' · ')}</span></td>
                        <td className="num hide-phone">{whole(p.price_cents)}</td>
                        <td className="num">{whole(p.cost_cents)}{used != null && <span className="sub">{used}% of price</span>}</td>
                        <td className="num hide-phone">{p.hours.toFixed(1)}{p.est_hours > 0 && <span className="sub">of {p.est_hours} planned</span>}</td>
                        <td>{overCost ? <Pill s="overdue">Over price</Pill> : overHours ? <Pill s="unpaid">Over hours</Pill> : !p.price_cents ? <Pill s="draft">No price</Pill> : <Pill s="paid">On track</Pill>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="block flush">
          <h3>Team hours<span className="right muted small hide-phone">Shop time includes cleaning, maintenance and training</span></h3>
          {!data.people.length && <div className="empty">No time logged in this period.</div>}
          {data.people.length > 0 && (
            <div className="grid-card" style={{ marginTop: 12 }}>
              <table className="report">
                <thead><tr><th>Person</th><th className="num">Hours</th><th className="num">Billable</th><th className="num hide-phone">Not billable</th><th className="num hide-phone">Shop</th><th className="num hide-phone">Cost</th></tr></thead>
                <tbody>
                  {data.people.map((p) => (
                    <tr key={p.user_id}>
                      <td>{p.name}</td>
                      <td className="num">{p.hours.toFixed(1)}</td>
                      <td className="num">{p.billable_hours.toFixed(1)}<span className="sub">{p.hours ? Math.round((p.billable_hours / p.hours) * 100) : 0}%</span></td>
                      <td className="num hide-phone">{p.nonbillable_hours.toFixed(1)}</td>
                      <td className="num hide-phone">{p.shop_hours.toFixed(1)}</td>
                      <td className="num hide-phone">{whole(p.labor_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="report-pair">
          <Ranked title="Best customers" empty="No jobs won in this period." rows={data.customers.map((c) => ({ key: c.name, name: c.name, sub: `${c.won} job${c.won === 1 ? '' : 's'} won`, cents: c.cents }))} />
          <Ranked title="Contractors who send us work" empty="No contractor jobs won in this period." rows={data.contractors.map((c) => ({ key: c.name, name: c.name, sub: `${c.won} job${c.won === 1 ? '' : 's'} won`, cents: c.cents }))} />
        </div>
        <Ranked title="Spending by supplier" empty="No bills in this period." rows={data.suppliers.map((s) => ({ key: String(s.id), name: <Link to={`/suppliers/${s.id}`}>{s.name}</Link>, sub: `${s.bills} bill${s.bills === 1 ? '' : 's'}`, cents: s.cents }))} />
      </>)}
    </>
  );
}

function Ranked({ title, empty, rows }: { title: string; empty: string; rows: { key: string; name: ReactNode; sub: string; cents: number }[] }) {
  return (
    <section className="block flush">
      <h3>{title}</h3>
      {!rows.length && <div className="empty">{empty}</div>}
      {rows.length > 0 && (
        <div className="grid-card" style={{ marginTop: 12 }}>
          <table className="report"><tbody>
            {rows.map((r) => <tr key={r.key}><td>{r.name}<span className="sub">{r.sub}</span></td><td className="num">{whole(r.cents)}</td></tr>)}
          </tbody></table>
        </div>
      )}
    </section>
  );
}

// ---------- sales vs. costs by month (grouped bars, one axis) ----------
const MONTH = (m: string, long = false) => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-US', long ? { month: 'long', year: 'numeric' } : { month: 'short' });
function niceMax(v: number) {
  if (v <= 0) return 100000; // $1,000 so an empty chart still has an axis
  const p = 10 ** Math.floor(Math.log10(v)), f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
const short = (c: number) => (c >= 100000000 ? `$${Math.round(c / 100000000)}M` : c >= 100000 ? `$${Math.round(c / 100000)}k` : `$${Math.round(c / 100)}`);
const bar = (x: number, y: number, w: number, h: number) => {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

function MonthlyChart({ months }: { months: Month[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(700);
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  useLayoutEffect(() => { if (box.current) setW(box.current.clientWidth); }, [asTable]);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [asTable]);
  const rows = months.map((m) => ({ ...m, costs_cents: m.labor_cents + m.bills_cents }));
  const max = niceMax(Math.max(...rows.map((r) => Math.max(r.sales_cents, r.costs_cents))));
  const H = 240, L = 48, B = 24, T = 8, plotW = Math.max(100, w - L), plotH = H - B - T;
  const step = plotW / rows.length, bw = Math.max(3, Math.min(18, (step * 0.72 - 2) / 2));
  const y = (c: number) => T + plotH - (c / max) * plotH;
  const every = w < 480 ? 2 : 1;
  const tip = hover != null ? rows[hover] : null;
  const totalSales = rows.reduce((t, r) => t + r.sales_cents, 0), totalCosts = rows.reduce((t, r) => t + r.costs_cents, 0);
  return (
    <>
      <div className="chart-head">
        <h3 style={{ margin: 0 }}>Sales won vs. costs, last 12 months</h3>
        <button className="link small" onClick={() => setAsTable(!asTable)}>{asTable ? 'Show chart' : 'Show as table'}</button>
      </div>
      <div className="legend">
        <span><i className="sw sales" />Sales won</span>
        <span><i className="sw costs" />Costs (labor + supplier bills)</span>
      </div>
      {asTable ? (
        <div className="grid-card" style={{ marginTop: 8 }}>
          <table className="report">
            <thead><tr><th>Month</th><th className="num">Sales won</th><th className="num">Labor</th><th className="num">Bills</th><th className="num">Costs</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.month}><td>{MONTH(r.month, true)}</td><td className="num">{whole(r.sales_cents)}</td><td className="num">{whole(r.labor_cents)}</td><td className="num">{whole(r.bills_cents)}</td><td className="num">{whole(r.costs_cents)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="chart" ref={box} onMouseLeave={() => setHover(null)}>
          <svg width={w} height={H} role="img" aria-label={`Sales won ${whole(totalSales)} and costs ${whole(totalCosts)} over the last 12 months, by month.`}>
            {[0, 0.25, 0.5, 0.75, 1].map((f) => (
              <g key={f}>
                <line x1={L} x2={w} y1={y(max * f)} y2={y(max * f)} className={f === 0 ? 'axis' : 'grid'} />
                <text x={L - 8} y={y(max * f) + 4} textAnchor="end" className="tick">{short(max * f)}</text>
              </g>
            ))}
            {rows.map((r, i) => {
              const cx = L + step * i + step / 2;
              return (
                <g key={r.month}>
                  {hover === i && <rect x={L + step * i} y={T} width={step} height={plotH} className="band" />}
                  <path d={bar(cx - bw - 1, y(r.sales_cents), bw, y(0) - y(r.sales_cents))} className="sales" />
                  <path d={bar(cx + 1, y(r.costs_cents), bw, y(0) - y(r.costs_cents))} className="costs" />
                  {i % every === (rows.length - 1) % every && <text x={cx} y={H - 6} textAnchor="middle" className="tick">{MONTH(r.month)}</text>}
                  <rect x={L + step * i} y={T} width={step} height={plotH + B} fill="transparent"
                    onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
                </g>
              );
            })}
          </svg>
          {tip && hover != null && (
            <div className="chart-tip" style={{ left: Math.min(Math.max(L + step * hover + step / 2, 90), w - 90) }}>
              <b>{MONTH(tip.month, true)}</b>
              <div><i className="sw sales" />Sales won <span>{whole(tip.sales_cents)}</span></div>
              <div><i className="sw costs" />Costs <span>{whole(tip.costs_cents)}</span></div>
              <div className="muted">Labor {whole(tip.labor_cents)} · Bills {whole(tip.bills_cents)}</div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
