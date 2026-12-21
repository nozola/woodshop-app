import { useState } from 'react';
import { api, hm, money, timeFmt } from './api';
import { Tabs, useLoad } from './ui';
import { ReportsTab } from './Reports';
import { Link, navigate } from './App';
import type { Entry } from './Time';

interface Summary { open_quotes: { n: number; cents: number }; won_90: number; lost_90: number; unpaid_bills: { n: number; cents: number; overdue: number };
  active_projects: number; clocked_in: Entry[] }

export function HomePage() {
  const { data: s, error } = useLoad(() => api<Summary>('/api/summary'));
  const projects = useLoad(() => api<any[]>('/api/projects'));
  const active = (projects.data ?? []).filter((p) => p.status === 'active' && !p.is_shop);
  const [tab, setTab] = useState<'today' | 'reports'>(() => (new URLSearchParams(location.search).get('tab') === 'reports' ? 'reports' : 'today'));
  const changeTab = (t: 'today' | 'reports') => { setTab(t); history.replaceState(null, '', t === 'reports' ? '/home?tab=reports' : '/home'); };
  return (
    <div className="page">
      <div className="toolbar"><h1 className="section-title">Home</h1></div>
      <Tabs value={tab} onChange={changeTab} options={[['today', 'Today'], ['reports', 'Reports']]} />
      {tab === 'reports' ? <ReportsTab /> : <>
      {error && <div className="error">{error}</div>}
      {s && (
        <div className="stats">
          <Link to="/quotes" className="stat"><div className="label">Open quotes</div><div className="value">{money(s.open_quotes.cents, { whole: true })}</div><div className="sub">{s.open_quotes.n} waiting on customers</div></Link>
          <Link to="/quotes" className="stat"><div className="label">Won (90 days)</div><div className="value">{s.won_90 + s.lost_90 ? `${Math.round((s.won_90 / (s.won_90 + s.lost_90)) * 100)}%` : '–'}</div><div className="sub">{s.won_90} won · {s.lost_90} lost</div></Link>
          <Link to="/bills" className="stat"><div className="label">Bills to pay</div><div className={`value${s.unpaid_bills.overdue ? ' bad' : ''}`}>{money(s.unpaid_bills.cents, { whole: true })}</div><div className="sub">{s.unpaid_bills.n} unpaid{s.unpaid_bills.overdue ? ` · ${s.unpaid_bills.overdue} overdue` : ''}</div></Link>
          <Link to="/projects" className="stat"><div className="label">Active projects</div><div className="value">{s.active_projects}</div><div className="sub">&nbsp;</div></Link>
        </div>
      )}
      {s && s.clocked_in.length > 0 && (
        <section className="block flush">
          <h3>Working now</h3>
          <div className="grid-card" style={{ marginTop: 12 }}>
            <table className="report"><tbody>
              {s.clocked_in.map((e) => (
                <tr key={e.id}><td><span className="running-dot" />{e.user_name ?? e.user_email}</td><td>{e.project_name}<span className="sub">{e.task_name ?? 'No task'}</span></td>
                  <td className="num">since {timeFmt(e.started_at)}<span className="sub">{hm(e.minutes)}</span></td></tr>
              ))}
            </tbody></table>
          </div>
        </section>
      )}
      <section className="block flush">
        <h3>Active projects</h3>
        {projects.data && !active.length && <div className="empty">No active projects.</div>}
        {active.length > 0 && (
          <div className="grid-card" style={{ marginTop: 12 }}>
            <table className="report">
              <thead><tr><th>Project</th><th className="num">Price</th><th className="num hide-phone">Cost so far</th><th className="num">Left</th></tr></thead>
              <tbody>
                {active.map((p) => {
                  const left = (p.price_cents ?? 0) - (p.cost_cents ?? 0);
                  return (
                    <tr key={p.id} className="click" onClick={() => navigate(`/projects/${p.id}`)}>
                      <td><Link to={`/projects/${p.id}`}>{p.name}</Link><span className="sub">{p.tasks_done}/{p.task_count} tasks done · {p.hours.toFixed(1)} hrs</span></td>
                      <td className="num">{money(p.price_cents, { whole: true })}</td>
                      <td className="num hide-phone">{money(p.cost_cents, { whole: true })}</td>
                      <td className="num" style={{ color: left < 0 ? 'var(--danger)' : 'var(--success)' }}>{money(left, { whole: true })}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </>}
    </div>
  );
}
