import { useState } from 'react';
import { api, dateFmt, money, type Me } from './api';
import { Field, MoneyInput, Pill, Segmented, SidePanel, useBusy, useLoad } from './ui';

interface U { id: number; email: string; name: string | null; role: 'admin' | 'worker' | 'none'; hourly_cost_cents: number; last_login: string | null }

export function TeamPage({ me }: { me: Me }) {
  const { data, error, reload } = useLoad(() => api<U[]>('/api/users'));
  const [edit, setEdit] = useState<Partial<U> | null>(null);
  return (
    <div className="page">
      <div className="toolbar">
        <h1 className="section-title">Team</h1>
        <div className="toolbar-right"><button className="btn primary" onClick={() => setEdit({ role: 'worker' })}>Add person</button></div>
      </div>
      {error && <div className="error">{error}</div>}
      <section className="block flush">
        <p className="muted small" style={{ margin: '14px 20px 0' }}>People sign in with the Google account for the email you add here.</p>
        {data && (
          <div className="grid-card" style={{ marginTop: 12 }}>
            <table className="report">
              <thead><tr><th>Name</th><th>Access</th><th className="num">Cost per hour</th><th className="hide-phone">Last sign-in</th></tr></thead>
              <tbody>
                {data.map((u) => (
                  <tr key={u.id} className="click" onClick={() => setEdit(u)}>
                    <td><button className="link">{u.name ?? u.email}</button><span className="sub">{u.email}</span></td>
                    <td><Pill s={u.role} /></td>
                    <td className="num">{u.hourly_cost_cents ? money(u.hourly_cost_cents) : <span className="muted">–</span>}</td>
                    <td className="hide-phone">{u.last_login ? dateFmt(u.last_login) : <span className="muted">Never</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {edit && <PersonPanel me={me} user={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function PersonPanel({ me, user, onClose, onSaved }: { me: Me; user: Partial<U>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ email: user.email ?? '', name: user.name ?? '', role: user.role ?? 'worker', hourly_cost_cents: user.hourly_cost_cents ?? null as number | null });
  const { busy, error, run } = useBusy();
  const self = user.id === me.id;
  const save = () => run(async () => {
    await api(user.id ? `/api/users/${user.id}` : '/api/users', { method: user.id ? 'PATCH' : 'POST', body: { ...f, hourly_cost_cents: f.hourly_cost_cents ?? 0 } });
    onSaved();
  });
  return (
    <SidePanel title={user.id ? user.name ?? user.email! : 'Add person'} onClose={onClose}
      footer={<><button className="btn primary" disabled={busy} onClick={save}>Save</button><button className="btn" onClick={onClose}>Cancel</button></>}>
      <div className="fields">
        <Field label="Google email" full><input type="email" value={f.email} disabled={!!user.id} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@gmail.com" /></Field>
        <Field label="Name" full><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Access" full hint={f.role === 'admin' ? 'Sees everything: money, quotes, bills, suppliers and the team.' : f.role === 'worker' ? 'Tracks time, adds parts and photos. No money.' : "Can't sign in."} group>
          {self ? <div><Pill s="admin" /> <span className="muted small">You can't change your own access.</span></div> :
            <Segmented value={f.role} onChange={(v) => setF({ ...f, role: v })} options={user.id ? [['worker', 'Worker'], ['admin', 'Owner'], ['none', 'Turned off']] : [['worker', 'Worker'], ['admin', 'Owner']]} />}
        </Field>
        <Field label="Cost per hour" hint="What an hour of their time costs the shop. Used for job costs."><MoneyInput cents={f.hourly_cost_cents} onChange={(c) => setF({ ...f, hourly_cost_cents: c })} /></Field>
      </div>
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}
