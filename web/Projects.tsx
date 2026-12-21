import { useEffect, useState, type KeyboardEvent } from 'react';
import { api, dateFmt, hm, hours, money, qtyFmt, timeFmt, today, type Me } from './api';
import { Field, Icon, MoneyInput, Pill, Segmented, SidePanel, Tabs, useBusy, useLoad } from './ui';
import { Link, navigate } from './App';
import { EntryPanel, type Entry } from './Time';
import { JobFields, jobInfo, mapsLink } from './JobFields';
import { QuotePanel } from './Quotes';
import { shrinkPhoto } from './shrink';

interface Money { hours: number; nonbillable_hours: number; labor_cents: number; parts_cents: number; outsourced_cents: number; cost_cents: number }
interface ProjectRow extends Partial<Money> { id: number; name: string; customer_name: string | null; gc_name: string | null; status: string; due_on: string | null; price_cents?: number; cover_photo_id: number | null;
  task_count: number; tasks_done: number; photo_count: number; is_shop: number }
interface Task { id: number; name: string; kind: 'shop' | 'outsourced'; supplier_id: number | null; supplier_name: string | null; est_hours: number | null;
  est_cost_cents?: number | null; billed_cents?: number; status: 'todo' | 'doing' | 'done'; hours: number; billable: number }
interface Project { id: number; name: string; customer_name: string | null; customer_email: string | null; customer_phone: string | null; status: string;
  address: string | null; gc_name: string | null; gc_phone?: string | null; gc_email?: string | null;
  price_cents?: number; due_on: string | null; notes: string | null; quote_id: number | null; is_shop: number; cover_photo_id: number | null; comment_count: number; tasks: Task[]; money?: Money }

const STATUS: [string, string][] = [['active', 'Active'], ['planned', 'Planned'], ['on_hold', 'On hold'], ['done', 'Done']];

export function ProjectsPage({ me }: { me: Me }) {
  const admin = me.role === 'admin';
  const [tab, setTab] = useState('active');
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useLoad(() => api<ProjectRow[]>('/api/projects'));
  const shop = data?.find((p) => p.is_shop);
  const jobs = (data ?? []).filter((p) => !p.is_shop);
  const rows = jobs.filter((p) => tab === 'all' || p.status === tab);
  const count = (s: string) => jobs.filter((p) => p.status === s).length;
  return (
    <div className="page">
      <div className="toolbar">
        <h1 className="section-title">Projects</h1>
        {admin && <div className="toolbar-right"><button className="btn primary" onClick={() => setAdding(true)}>New project</button></div>}
      </div>
      {shop && (
        <Link to={`/projects/${shop.id}`} className="block shop-card">
          <div><b>Shop</b><span className="sub">Cleaning, maintenance, training and other time that isn't for a customer. Never billed.</span></div>
          <div className="num">{shop.hours != null && <>{shop.hours.toFixed(1)} hrs</>}{admin && shop.cost_cents != null && <span className="sub">{money(shop.cost_cents, { whole: true })} cost</span>}</div>
        </Link>
      )}
      <Tabs value={tab} onChange={setTab} options={[...STATUS.map(([v, l]) => [v, l, count(v)] as [string, string, number]), ['all', 'All']]} />
      {error && <div className="error">{error}</div>}
      <section className="block flush">
        {data && !rows.length && <div className="empty">No projects here yet.</div>}
        {rows.length > 0 && (
          <div className="grid-card">
            <table className="report">
              <thead><tr>
                <th>Project</th><th className="hide-phone">Due</th><th className="num">Tasks</th><th className="num">Hours</th>
                {admin && <><th className="num hide-phone">Price</th><th className="num hide-phone">Cost so far</th><th className="num">Left</th></>}
              </tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="click" onClick={() => navigate(`/projects/${p.id}`)}>
                    <td><div className="proj-cell">
                      {p.cover_photo_id ? <img className="thumb" src={`/api/photos/${p.cover_photo_id}/file`} alt="" loading="lazy" /> : <span className="thumb none" aria-hidden="true" />}
                      <div><Link to={`/projects/${p.id}`}>{p.name}</Link><span className="sub">{[p.customer_name, p.gc_name && `via ${p.gc_name}`].filter(Boolean).join(' · ')}{tab === 'all' && <> · <Pill s={p.status} /></>}</span></div>
                    </div></td>
                    <td className="hide-phone">{dateFmt(p.due_on)}</td>
                    <td className="num">{p.tasks_done}/{p.task_count}</td>
                    <td className="num">{p.hours != null ? p.hours.toFixed(1) : '–'}</td>
                    {admin && <>
                      <td className="num hide-phone">{money(p.price_cents, { whole: true })}</td>
                      <td className="num hide-phone">{money(p.cost_cents, { whole: true })}</td>
                      <td className="num" style={{ color: (p.price_cents ?? 0) - (p.cost_cents ?? 0) < 0 ? 'var(--danger)' : undefined }}>{money((p.price_cents ?? 0) - (p.cost_cents ?? 0), { whole: true })}</td>
                    </>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {adding && <ProjectPanel onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); id ? navigate(`/projects/${id}`) : reload(); }} />}
    </div>
  );
}

function ProjectPanel({ project, onClose, onSaved }: { project?: Project; onClose: () => void; onSaved: (id?: number) => void }) {
  const [f, setF] = useState({
    name: project?.name ?? '', customer_name: project?.customer_name ?? '', customer_email: project?.customer_email ?? '', customer_phone: project?.customer_phone ?? '',
    status: project?.status ?? 'active', price_cents: project?.price_cents ?? 0 as number | null, due_on: project?.due_on ?? '', notes: project?.notes ?? '',
    ...jobInfo(project),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { busy, error, run } = useBusy();
  const save = () => run(async () => {
    const r = await api<{ id?: number }>(project ? `/api/projects/${project.id}` : '/api/projects', { method: project ? 'PUT' : 'POST', body: f });
    onSaved(project ? undefined : r.id);
  });
  return (
    <SidePanel title={project ? 'Edit project' : 'New project'} onClose={onClose}
      footer={<><button className="btn primary" disabled={busy} onClick={save}>Save</button><button className="btn" onClick={onClose}>Cancel</button></>}>
      <div className="fields">
        <Field label="Project name" full><input value={f.name} onChange={set('name')} placeholder="Walnut dining table" /></Field>
        <Field label="Status" full group><Segmented value={f.status} onChange={(v) => setF({ ...f, status: v })} options={STATUS} small /></Field>
        <Field label="Customer" full><input value={f.customer_name} onChange={set('customer_name')} /></Field>
        <Field label="Email"><input type="email" value={f.customer_email} onChange={set('customer_email')} /></Field>
        <Field label="Phone"><input type="tel" value={f.customer_phone} onChange={set('customer_phone')} /></Field>
        <JobFields f={f} setF={setF} />
        <Field label="Price to customer"><MoneyInput cents={f.price_cents} onChange={(c) => setF({ ...f, price_cents: c })} /></Field>
        <Field label="Due"><input type="date" value={f.due_on} onChange={set('due_on')} /></Field>
        <Field label="Notes" full><textarea value={f.notes} onChange={set('notes')} /></Field>
      </div>
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}

type Tab = 'comments' | 'tasks' | 'time' | 'parts' | 'photos' | 'quotes';

export function ProjectPage({ id, me }: { id: number; me: Me }) {
  const admin = me.role === 'admin';
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(location.search).get('tab') as Tab) || 'comments');
  useEffect(() => {
    const f = () => { setTab((new URLSearchParams(location.search).get('tab') as Tab) || 'comments'); reload(); };
    window.addEventListener('popstate', f);
    return () => window.removeEventListener('popstate', f);
  }, []); // eslint-disable-line
  const [editing, setEditing] = useState(false);
  const { data: p, error, reload } = useLoad(() => api<Project>(`/api/projects/${id}`), [id]);
  if (error) return <div className="page"><div className="error">{error}</div></div>;
  if (!p) return null;
  const m = p.money;
  const left = (p.price_cents ?? 0) - (m?.cost_cents ?? 0);
  const changeTab = (t: Tab) => { setTab(t); history.replaceState(null, '', `/projects/${id}?tab=${t}`); };
  return (
    <div className="page">
      <div className="crumb"><Link to="/projects">Projects</Link></div>
      {p.cover_photo_id && (
        <button className="cover" onClick={() => changeTab('photos')} aria-label="Cover photo. Open photos"
          style={{ backgroundImage: `url(/api/photos/${p.cover_photo_id}/file)` }} />
      )}
      <div className="toolbar">
        <h1 className="section-title">{p.name}</h1>{p.is_shop ? <Pill s="nonbillable" /> : <Pill s={p.status} />}
        {admin && !p.is_shop && <div className="toolbar-right"><button className="btn" onClick={() => setEditing(true)}>Edit project</button></div>}
      </div>

      {admin && m && !!p.is_shop && (
        <div className="stats">
          <div className="stat"><div className="label">Hours</div><div className="value">{m.hours.toFixed(1)}</div><div className="sub">All time</div></div>
          <div className="stat"><div className="label">Cost</div><div className="value">{money(m.cost_cents, { whole: true })}</div>
            <div className="sub">Labor {money(m.labor_cents, { whole: true })} · Parts {money(m.parts_cents, { whole: true })}</div></div>
        </div>
      )}
      {admin && m && !p.is_shop && (
        <div className="stats">
          <div className="stat"><div className="label">Price</div><div className="value">{money(p.price_cents, { whole: true })}</div>
            <div className="sub"><button className="link" onClick={() => changeTab('quotes')}>{p.quote_id ? 'From quotes' : 'Quotes'}</button></div></div>
          <div className="stat"><div className="label">Cost so far</div><div className="value">{money(m.cost_cents, { whole: true })}</div>
            <div className="sub">Labor {money(m.labor_cents, { whole: true })} · Parts {money(m.parts_cents, { whole: true })} · Sent out {money(m.outsourced_cents, { whole: true })}</div></div>
          <div className="stat"><div className="label">Left</div><div className={`value ${left < 0 ? 'bad' : 'good'}`}>{money(left, { whole: true })}</div>
            <div className="sub">{p.price_cents ? `${Math.round((left / p.price_cents) * 100)}% of price` : ''}</div></div>
          <div className="stat"><div className="label">Hours</div><div className="value">{m.hours.toFixed(1)}</div>
            <div className="sub">{m.nonbillable_hours > 0 && <>{m.nonbillable_hours.toFixed(1)} not billable · </>}Planned {p.tasks.reduce((s, t) => s + (t.est_hours ?? 0), 0).toFixed(1)}</div></div>
        </div>
      )}

      {(p.customer_name || p.gc_name || p.address || p.due_on || p.notes) && (
        <section className="block">
          <dl className="kv">
            {p.customer_name && <><dt>Customer</dt><dd>{p.customer_name}{admin && [p.customer_phone, p.customer_email].filter(Boolean).map((x) => ` · ${x}`)}</dd></>}
            {p.gc_name && <><dt>Contractor</dt><dd>{p.gc_name}{admin && [p.gc_phone, p.gc_email].filter(Boolean).map((x) => ` · ${x}`)}</dd></>}
            {p.address && <><dt>Address</dt><dd>{p.address} · <a href={mapsLink(p.address)} target="_blank" rel="noreferrer">Map</a></dd></>}
            {p.due_on && <><dt>Due</dt><dd>{dateFmt(p.due_on)}</dd></>}
            {p.notes && <><dt>Notes</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{p.notes}</dd></>}
          </dl>
        </section>
      )}

      <Tabs value={tab} onChange={changeTab} options={[['comments', 'Comments', p.comment_count], ['tasks', 'Tasks', p.tasks.length], ['time', 'Time'], ['parts', 'Parts'], ['photos', 'Photos'], ...(admin && !p.is_shop ? [['quotes', 'Quotes'] as [Tab, string]] : [])]} />
      {tab === 'comments' && <CommentsTab p={p} me={me} reload={reload} />}
      {tab === 'tasks' && <TasksTab p={p} admin={admin} reload={reload} />}
      {tab === 'time' && <TimeTab p={p} me={me} reload={reload} />}
      {tab === 'parts' && <PartsTab p={p} admin={admin} me={me} reload={reload} />}
      {tab === 'photos' && <PhotosTab projectId={p.id} me={me} coverId={p.cover_photo_id} onCover={reload} />}
      {tab === 'quotes' && admin && !p.is_shop && <QuotesTab p={p} reload={reload} />}
      {editing && <ProjectPanel project={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
    </div>
  );
}

// ---------- comments ----------
interface Comment { id: number; body: string; created_at: string; edited_at: string | null; user_id: number | null; user_name: string | null }
const when = (iso: string) => `${dateFmt(iso)}, ${timeFmt(iso)}`;

function CommentsTab({ p, me, reload }: { p: Project; me: Me; reload: () => void }) {
  const { data, error, reload: again } = useLoad(() => api<Comment[]>(`/api/projects/${p.id}/comments`), [p.id]);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: number; body: string } | null>(null);
  const { busy, error: saveError, run } = useBusy();
  const done = () => { again(); reload(); };
  const post = () => text.trim() && run(async () => { await api(`/api/projects/${p.id}/comments`, { body: { body: text } }); setText(''); done(); });
  const saveEdit = () => editing && run(async () => { await api(`/api/comments/${editing.id}`, { method: 'PUT', body: { body: editing.body } }); setEditing(null); done(); });
  const del = (m: Comment) => confirm('Delete this note?') && run(async () => { await api(`/api/comments/${m.id}`, { method: 'DELETE' }); done(); });
  const keys = (e: KeyboardEvent, go: () => void) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); go(); } };
  return (
    <section className="block flush">
      <h3>Comments</h3>
      <div className="composer">
        <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => keys(e, post)} aria-label="New note"
          placeholder="Add a note: what the customer said, a change of plan..." rows={3} />
        <div className="btn-row"><span className="muted small">Everyone on the team can see notes.</span><span className="grow" />
          <button className="btn primary" disabled={busy || !text.trim()} onClick={post}>Post</button></div>
        {saveError && <div className="error">{saveError}</div>}
      </div>
      {error && <div className="error" style={{ margin: 16 }}>{error}</div>}
      {data && !data.length && <div className="empty">No notes yet.</div>}
      {data && data.length > 0 && (
        <ul className="comments">
          {data.map((m) => (
            <li key={m.id}>
              <div className="comment-head">
                <b>{m.user_name ?? 'Someone'}</b><span className="muted small">{when(m.created_at)}{m.edited_at ? ' · edited' : ''}</span>
                <span className="grow" />
                {m.user_id === me.id && editing?.id !== m.id && <button className="link small" onClick={() => setEditing({ id: m.id, body: m.body })}>Edit</button>}
                {(m.user_id === me.id || me.role === 'admin') && editing?.id !== m.id && <button className="link small danger-link" onClick={() => del(m)}>Delete</button>}
              </div>
              {editing?.id === m.id ? (
                <div className="composer flat">
                  <textarea value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} onKeyDown={(e) => keys(e, saveEdit)} aria-label="Edit note" rows={3} autoFocus />
                  <div className="btn-row"><button className="btn sm primary" disabled={busy || !editing.body.trim()} onClick={saveEdit}>Save</button><button className="btn sm" onClick={() => setEditing(null)}>Cancel</button></div>
                </div>
              ) : <div className="comment-body">{m.body}</div>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- tasks ----------
function TasksTab({ p, admin, reload }: { p: Project; admin: boolean; reload: () => void }) {
  const [edit, setEdit] = useState<Partial<Task> | null>(null);
  const setStatus = async (t: Task, status: string) => { await api(`/api/tasks/${t.id}`, { method: 'PUT', body: { status } }).catch((e) => alert(e.message)); reload(); };
  return (
    <section className="block flush">
      <h3>Tasks{admin && <span className="right"><button className="btn sm primary" onClick={() => setEdit({ kind: 'shop' })}><Icon name="plus" />Add task</button></span>}</h3>
      {!p.tasks.length && <div className="empty">No tasks yet.</div>}
      {p.tasks.length > 0 && (
        <div className="grid-card" style={{ marginTop: 12 }}>
          <table className="report">
            <thead><tr><th>Task</th><th className="num">Hours</th>{admin && !p.is_shop && <th className="num hide-phone">Outside cost</th>}{!p.is_shop && <th>Status</th>}</tr></thead>
            <tbody>
              {p.tasks.map((t) => (
                <tr key={t.id}>
                  <td>
                    {admin ? <button className="link" onClick={() => setEdit(t)}>{t.name}</button> : t.name}
                    {!p.is_shop && <span className="sub">{t.kind === 'outsourced' ? <><Pill s="outsourced" /> {t.supplier_name ?? 'Outside shop not picked'}</> : 'In shop'}{!t.billable && <> <Pill s="nonbillable" /></>}</span>}
                    {!!p.is_shop && <span className="sub"><Pill s="nonbillable" /></span>}
                  </td>
                  <td className="num">{t.kind === 'shop' ? <>{t.hours.toFixed(1)}{t.est_hours != null && <span className="sub">of {t.est_hours}</span>}</> : '–'}</td>
                  {admin && !p.is_shop && <td className="num hide-phone">{t.kind === 'outsourced' ? <>{money(t.billed_cents || t.est_cost_cents)}<span className="sub">{t.billed_cents ? 'billed' : t.est_cost_cents != null ? 'expected' : ''}</span></> : ''}</td>}
                  {!p.is_shop && <td><Segmented small value={t.status} onChange={(v) => setStatus(t, v)} options={[['todo', 'To do'], ['doing', 'Doing'], ['done', 'Done']]} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && <TaskPanel projectId={p.id} shop={!!p.is_shop} task={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </section>
  );
}

function TaskPanel({ projectId, shop, task, onClose, onSaved }: { projectId: number; shop: boolean; task: Partial<Task>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: task.name ?? '', kind: task.kind ?? 'shop', supplier_id: task.supplier_id ? String(task.supplier_id) : '',
    est_hours: task.est_hours != null ? String(task.est_hours) : '', est_cost_cents: task.est_cost_cents ?? null as number | null, status: task.status ?? 'todo',
    billable: task.billable === undefined ? true : !!task.billable });
  const shops = useLoad(() => api<{ id: number; name: string; kind: string }[]>('/api/suppliers'));
  const { busy, error, run } = useBusy();
  const save = () => run(async () => {
    await api(task.id ? `/api/tasks/${task.id}` : `/api/projects/${projectId}/tasks`, { method: task.id ? 'PUT' : 'POST', body: f });
    onSaved();
  });
  const del = () => confirm('Delete this task?') && run(async () => { await api(`/api/tasks/${task.id}`, { method: 'DELETE' }); onSaved(); });
  const list = (shops.data ?? []).filter((s) => s.kind === 'outside_shop' || String(s.id) === f.supplier_id);
  return (
    <SidePanel title={task.id ? 'Edit task' : 'Add task'} onClose={onClose}
      footer={<><button className="btn primary" disabled={busy} onClick={save}>Save</button><button className="btn" onClick={onClose}>Cancel</button>
        <span className="grow" />{task.id && <button className="btn danger" disabled={busy} onClick={del}>Delete</button>}</>}>
      <div className="fields">
        <Field label="Task" full><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Glue up top" /></Field>
        {shop ? <p className="muted small" style={{ margin: 0 }}>Shop tasks are never billed. Their time counts as shop cost.</p> : <>
        <Field label="Who does it" full group>
          <Segmented value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[['shop', 'We do it'], ['outsourced', 'Sent out']]} />
        </Field>
        <div className="field full">
          <label className="switch-row"><input type="checkbox" className="switch" checked={f.billable} onChange={(e) => setF({ ...f, billable: e.target.checked })} /> Billable to the customer</label>
          <span className="hint">Turn off for things like team meetings. Their time still counts toward what the job costs.</span>
        </div>
        {f.kind === 'shop' ? (
          <Field label="Planned hours"><span className="unit" data-unit="hrs"><input inputMode="decimal" value={f.est_hours} onChange={(e) => setF({ ...f, est_hours: e.target.value })} /></span></Field>
        ) : (<>
          <Field label="Outside shop" full hint={list.length ? undefined : 'Add outside shops on the Suppliers page.'}>
            <select value={f.supplier_id} onChange={(e) => setF({ ...f, supplier_id: e.target.value })}>
              <option value="">Pick a shop</option>
              {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="Expected cost" hint="Their bill replaces this once it's logged."><MoneyInput cents={f.est_cost_cents} onChange={(c) => setF({ ...f, est_cost_cents: c })} /></Field>
        </>)}
        </>}
      </div>
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}

// ---------- time ----------
function TimeTab({ p, me, reload }: { p: Project; me: Me; reload: () => void }) {
  const admin = me.role === 'admin';
  const { data, error, reload: again } = useLoad(() => api<Entry[]>(`/api/projects/${p.id}/time`), [p.id]);
  const users = useLoad(() => (admin ? api<{ id: number; name: string | null; email: string }[]>('/api/users') : Promise.resolve([])));
  const [edit, setEdit] = useState<Partial<Entry> | null>(null);
  const byPerson = new Map<string, number>();
  (data ?? []).forEach((e) => byPerson.set(e.user_name ?? e.user_email, (byPerson.get(e.user_name ?? e.user_email) ?? 0) + e.minutes));
  const opt = { id: p.id, name: p.name, customer_name: p.customer_name, tasks: p.tasks.filter((t) => t.kind === 'shop').map((t) => ({ id: t.id, name: t.name, status: t.status })) };
  return (
    <>
      {byPerson.size > 0 && (
        <div className="stats">{[...byPerson].map(([n, m]) => <div className="stat" key={n}><div className="label">{n}</div><div className="value">{hours(m)}</div><div className="sub">hours</div></div>)}</div>
      )}
      <section className="block flush">
        <h3>Time logged<span className="right"><button className="btn sm" onClick={() => setEdit({})}><Icon name="plus" />Add time</button></span></h3>
        {error && <div className="error" style={{ margin: 16 }}>{error}</div>}
        {data && !data.length && <div className="empty">No time logged yet.</div>}
        {data && data.length > 0 && (
          <div className="grid-card" style={{ marginTop: 12 }}>
            <table className="report">
              <thead><tr><th>Day</th><th>Who</th><th>Task</th><th className="num">Time</th></tr></thead>
              <tbody>
                {data.map((e) => {
                  const mine = admin || e.user_id === me.id;
                  return (
                    <tr key={e.id} className={mine && e.ended_at ? 'click' : ''} onClick={() => mine && e.ended_at && setEdit(e)}>
                      <td>{dateFmt(e.started_at)}<span className="sub">{new Date(e.started_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span></td>
                      <td>{e.user_name ?? e.user_email}</td>
                      <td>{e.task_name ?? <span className="muted">No task</span>}{e.note && <span className="sub">{e.note}</span>}</td>
                      <td className="num">{e.ended_at ? hm(e.minutes) : <><span className="running-dot" />{hm(e.minutes)}</>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {edit && <EntryPanel me={me} entry={edit} options={[opt]} fixedProject={opt} users={users.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); again(); reload(); }} />}
    </>
  );
}

// ---------- parts ----------
interface PartRow { source: 'bill' | 'stock'; id: number; description: string; qty: number; unit: string | null; unit_cost_cents?: number; used_on: string;
  bill_id: number | null; bill_number: string | null; supplier_name: string | null; added_by_name: string | null; added_by: number | null }

function PartsTab({ p, admin, me, reload }: { p: Project; admin: boolean; me: Me; reload: () => void }) {
  const { data, error, reload: again } = useLoad(() => api<PartRow[]>(`/api/projects/${p.id}/parts`), [p.id]);
  const [adding, setAdding] = useState(false);
  const total = (data ?? []).reduce((s, r) => s + Math.round(r.qty * (r.unit_cost_cents ?? 0)), 0);
  const remove = async (r: PartRow) => {
    if (!confirm(`Remove ${r.description}?`)) return;
    await api(`/api/parts-used/${r.id}`, { method: 'DELETE' }).catch((e) => alert(e.message));
    again(); reload();
  };
  return (
    <section className="block flush">
      <h3>Parts used<span className="right"><button className="btn sm primary" onClick={() => setAdding(true)}><Icon name="plus" />Add part</button></span></h3>
      <p className="muted small" style={{ margin: '4px 20px 0' }}>Parts on bills for this project show up here on their own. Add parts you took from shop stock.</p>
      {error && <div className="error" style={{ margin: 16 }}>{error}</div>}
      {data && !data.length && <div className="empty">No parts yet.</div>}
      {data && data.length > 0 && (
        <div className="grid-card" style={{ marginTop: 12 }}>
          <table className="report">
            <thead><tr><th>Part</th><th className="hide-phone">Where from</th><th className="num">Amount</th>{admin && <th className="num">Cost</th>}<th /></tr></thead>
            <tbody>
              {data.map((r) => (
                <tr key={`${r.source}${r.id}`}>
                  <td>{r.description}<span className="sub">{dateFmt(r.used_on)}{r.added_by_name ? ` · ${r.added_by_name}` : ''}</span></td>
                  <td className="hide-phone"><Pill s={r.source} /> <span className="muted small">{r.supplier_name}{r.bill_number ? ` · bill ${r.bill_number}` : ''}</span></td>
                  <td className="num">{qtyFmt(r.qty)} {r.unit}</td>
                  {admin && <td className="num">{money(Math.round(r.qty * (r.unit_cost_cents ?? 0)))}</td>}
                  <td className="num">{r.source === 'stock' && (admin || r.added_by === me.id) && <button className="icon-btn" aria-label={`Remove ${r.description}`} onClick={() => remove(r)}><Icon name="trash" /></button>}</td>
                </tr>
              ))}
            </tbody>
            {admin && <tfoot><tr><td colSpan={3}>Total</td><td className="num">{money(total)}</td><td /></tr></tfoot>}
          </table>
        </div>
      )}
      {adding && <PartUsedPanel projectId={p.id} admin={admin} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); again(); reload(); }} />}
    </section>
  );
}

interface PartHit { id: number; name: string; sku: string | null; unit: string; price_cents?: number; supplier_name: string }

function PartUsedPanel({ projectId, admin, onClose, onSaved }: { projectId: number; admin: boolean; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState('');
  const [part, setPart] = useState<PartHit | null>(null);
  const [f, setF] = useState({ description: '', qty: '1', unit: '', unit_cost_cents: null as number | null, used_on: today() });
  const hits = useLoad(() => (q.trim().length > 1 && !part ? api<PartHit[]>(`/api/parts?q=${encodeURIComponent(q)}`) : Promise.resolve([])), [q, part]);
  const { busy, error, run } = useBusy();
  const pick = (h: PartHit) => { setPart(h); setF({ ...f, description: h.name, unit: h.unit, unit_cost_cents: h.price_cents ?? null }); };
  const save = () => run(async () => {
    await api(`/api/projects/${projectId}/parts`, { body: { ...f, part_id: part?.id ?? null, qty: Number(f.qty) } });
    onSaved();
  });
  return (
    <SidePanel title="Add part from stock" onClose={onClose}
      footer={<><button className="btn primary" disabled={busy || !f.description} onClick={save}>Save</button><button className="btn" onClick={onClose}>Cancel</button></>}>
      {!part ? (
        <Field label="Find a part" hint="Search your suppliers' parts, or just type what it is below.">
          <input value={q} onChange={(e) => { setQ(e.target.value); setF({ ...f, description: e.target.value }); }} placeholder="Walnut, screws, finish..." />
        </Field>
      ) : (
        <div className="notice">{part.name} · {part.supplier_name} <button className="link" style={{ marginLeft: 8 }} onClick={() => { setPart(null); }}>Change</button></div>
      )}
      {!part && (hits.data ?? []).length > 0 && (
        <div className="grid-card block flush">
          <table className="report"><tbody>
            {hits.data!.slice(0, 8).map((h) => (
              <tr key={h.id} className="click" onClick={() => pick(h)}>
                <td>{h.name}<span className="sub">{h.supplier_name}{h.sku ? ` · ${h.sku}` : ''}</span></td>
                {admin && <td className="num">{money(h.price_cents)}/{h.unit}</td>}
              </tr>
            ))}
          </tbody></table>
        </div>
      )}
      <div className="fields">
        {!part && <Field label="What it is" full><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>}
        <Field label="Amount"><input inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
        <Field label="Unit"><input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder="each, bf, sheet" /></Field>
        {admin && <Field label="Cost per unit"><MoneyInput cents={f.unit_cost_cents} onChange={(c) => setF({ ...f, unit_cost_cents: c })} /></Field>}
        <Field label="Day used"><input type="date" value={f.used_on} onChange={(e) => setF({ ...f, used_on: e.target.value })} /></Field>
      </div>
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}

// ---------- photos ----------
export interface Photo { id: number; caption: string | null; content_type: string; size: number; created_at: string; uploaded_by: number | null; uploaded_by_name: string | null }

export function PhotosTab({ projectId, billId, me, flat, coverId, onCover }: { projectId?: number; billId?: number; me: Me; flat?: boolean; coverId?: number | null; onCover?: () => void }) {
  const base = projectId ? `/api/projects/${projectId}/photos` : `/api/bills/${billId}/photos`;
  const { data, error, reload } = useLoad(() => api<Photo[]>(base), [base]);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Photo | null>(null);
  const grid = (
    <>
      {error && <div className="error" style={{ margin: 16 }}>{error}</div>}
      {data && !data.length && <div className="empty">No photos yet.</div>}
      {data && data.length > 0 && (
        <div className="photos">
          {data.map((ph) => (
            <button key={ph.id} className="photo" onClick={() => setOpen(ph)}>
              {ph.content_type === 'application/pdf' ? <div className="pdf">PDF</div> : <img src={`/api/photos/${ph.id}/file`} alt={ph.caption ?? 'Photo'} loading="lazy" />}
              <div className="cap">{ph.id === coverId && <><Pill s="paid">Cover</Pill> </>}{ph.caption || <span className="muted">{dateFmt(ph.created_at)}</span>}</div>
            </button>
          ))}
        </div>
      )}
      {adding && <UploadPanel base={base} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      {open && <PhotoPanel photo={open} me={me} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); onCover?.(); }}
        cover={projectId && open.content_type.startsWith('image/') ? { isCover: open.id === coverId, set: (on: boolean) => api(`/api/projects/${projectId}/cover`, { method: 'PUT', body: { photo_id: on ? open.id : null } }) } : undefined} />}
    </>
  );
  if (flat) return <div><div className="btn-row"><button className="btn sm" onClick={() => setAdding(true)}><Icon name="camera" />Add photo</button></div>{grid}</div>;
  return (
    <section className="block flush">
      <h3>Photos and reference<span className="right"><button className="btn sm primary" onClick={() => setAdding(true)}><Icon name="camera" />Add photos</button></span></h3>
      {grid}
    </section>
  );
}

function UploadPanel({ base, onClose, onSaved }: { base: string; onClose: () => void; onSaved: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [caption, setCaption] = useState('');
  const [done, setDone] = useState(0);
  const [saved, setSaved] = useState(0); // bytes saved by shrinking, for the note while uploading
  const { busy, error, run } = useBusy();
  const save = () => run(async () => {
    for (const [i, original] of files.entries()) {
      const file = await shrinkPhoto(original);
      setSaved((s) => s + original.size - file.size);
      const form = new FormData();
      form.append('file', file);
      if (caption) form.append('caption', files.length > 1 ? `${caption} (${i + 1})` : caption);
      await api(base, { form });
      setDone(i + 1);
    }
    onSaved();
  });
  return (
    <SidePanel title="Add photos" onClose={onClose}
      footer={<><button className="btn primary" disabled={busy || !files.length} onClick={save}>{busy ? `Uploading ${done + 1} of ${files.length}...` : 'Upload'}</button><button className="btn" onClick={onClose}>Cancel</button></>}>
      <Field label="Photos or PDFs" hint="On a phone you can take a picture right here. Big photos are made smaller before they upload.">
        <input type="file" accept="image/*,application/pdf" multiple onChange={(e) => setFiles([...(e.target.files ?? [])])} />
      </Field>
      {files.length > 0 && <div className="muted small">{files.length} file{files.length > 1 ? 's' : ''} picked{busy && saved > 1024 * 1024 ? ` · ${(saved / 1024 / 1024).toFixed(1)} MB smaller` : ''}</div>}
      <Field label="Caption (optional)"><input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Leg measurements, customer sketch..." /></Field>
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}

function PhotoPanel({ photo, me, onClose, onSaved, cover }: { photo: Photo; me: Me; onClose: () => void; onSaved: () => void;
  cover?: { isCover: boolean; set: (on: boolean) => Promise<unknown> } }) {
  const [caption, setCaption] = useState(photo.caption ?? '');
  const { busy, error, run } = useBusy();
  const url = `/api/photos/${photo.id}/file`;
  const canDelete = me.role === 'admin' || photo.uploaded_by === me.id;
  return (
    <SidePanel title={photo.caption || 'Photo'} onClose={onClose} wide
      footer={<>
        <button className="btn primary" disabled={busy} onClick={() => run(async () => { await api(`/api/photos/${photo.id}`, { method: 'PUT', body: { caption } }); onSaved(); })}>Save caption</button>
        {cover && <button className="btn" disabled={busy} onClick={() => run(async () => { await cover.set(!cover.isCover); onSaved(); })}>{cover.isCover ? 'Remove cover' : 'Use as cover'}</button>}
        <a className="btn" href={url} target="_blank" rel="noreferrer">Open full size</a>
        <span className="grow" />
        {canDelete && <button className="btn danger" disabled={busy} onClick={() => confirm('Delete this photo?') && run(async () => { await api(`/api/photos/${photo.id}`, { method: 'DELETE' }); onSaved(); })}>Delete</button>}
      </>}>
      {photo.content_type === 'application/pdf' ? <iframe src={url} title="PDF" style={{ width: '100%', height: '60vh', border: 0 }} /> : <img className="photo-big" src={url} alt={photo.caption ?? 'Photo'} />}
      <div className="muted small">Added {dateFmt(photo.created_at)}{photo.uploaded_by_name ? ` by ${photo.uploaded_by_name}` : ''}</div>
      <Field label="Caption"><input value={caption} onChange={(e) => setCaption(e.target.value)} /></Field>
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}

// ---------- quotes for this project (owner only) ----------
function QuotesTab({ p, reload }: { p: Project; reload: () => void }) {
  const { data, error, reload: again } = useLoad(() => api<{ id: number; title: string; status: string; sent_on: string | null; decided_on: string | null; total_cents: number }[]>(`/api/projects/${p.id}/quotes`), [p.id]);
  const [open, setOpen] = useState<number | 'new' | null>(null);
  const won = (data ?? []).filter((q) => q.status === 'won').reduce((s, q) => s + q.total_cents, 0);
  return (
    <section className="block flush">
      <h3>Quotes<span className="right"><button className="btn sm primary" onClick={() => setOpen('new')}><Icon name="plus" />New quote</button></span></h3>
      <p className="muted small" style={{ margin: '4px 20px 0' }}>Extra work for this job? Make a new quote here. When it's won, its price and tasks are added to this project.</p>
      {error && <div className="error" style={{ margin: 16 }}>{error}</div>}
      {data && !data.length && <div className="empty">No quotes for this project yet.</div>}
      {data && data.length > 0 && (
        <div className="grid-card" style={{ marginTop: 12 }}>
          <table className="report">
            <thead><tr><th>Quote</th><th>Status</th><th className="num">Total</th></tr></thead>
            <tbody>
              {data.map((q) => (
                <tr key={q.id} className="click" onClick={() => setOpen(q.id)}>
                  <td><button className="link">{q.title}</button><span className="sub">{dateFmt(q.sent_on ?? q.decided_on)}</span></td>
                  <td><Pill s={q.status} /></td>
                  <td className="num">{money(q.total_cents)}</td>
                </tr>
              ))}
            </tbody>
            {won > 0 && <tfoot><tr><td colSpan={2}>Won</td><td className="num">{money(won)}</td></tr></tfoot>}
          </table>
        </div>
      )}
      {open && <QuotePanel id={open === 'new' ? null : open} projectId={p.id} onClose={() => { setOpen(null); again(); reload(); }} onSaved={(nid) => { again(); if (nid) setOpen(nid); }} />}
    </section>
  );
}
