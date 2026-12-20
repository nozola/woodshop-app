import { useEffect, useMemo, useState } from 'react';
import { addDays, api, dateFmt, dayFmt, hm, hours, localDate, startOfWeek, timeFmt, toLocalInput, type Me } from './api';
import { Field, Segmented, SidePanel, useBusy, useLoad } from './ui';
import { Link, signOut } from './App';

/** "Kitchen cabinets · Pat Lee", so two jobs with the same name can be told apart */
const projectLabel = (p: Option) => (p.customer_name ? `${p.name} · ${p.customer_name}` : p.name);

export interface Entry { id: number; user_id: number; user_name: string | null; user_email: string; project_id: number; project_name: string;
  task_id: number | null; task_name: string | null; started_at: string; ended_at: string | null; note: string | null; minutes: number }
interface Option { id: number; name: string; customer_name?: string | null; tasks: { id: number; name: string; status: string }[] }

export function TimePage({ me }: { me: Me }) {
  const admin = me.role === 'admin';
  const [week, setWeek] = useState(() => startOfWeek(new Date()));
  const [whose, setWhose] = useState<'mine' | 'all'>('mine');
  const [person, setPerson] = useState('');
  const [edit, setEdit] = useState<Partial<Entry> | null>(null);
  const options = useLoad(() => api<Option[]>('/api/time/options'));
  const current = useLoad(() => api<Entry | null>('/api/time/current').then((e) => e ?? false));
  const users = useLoad(() => (admin ? api<{ id: number; name: string | null; email: string }[]>('/api/users') : Promise.resolve([])));
  const userId = !admin || whose === 'mine' ? me.id : person ? Number(person) : 0;
  const entries = useLoad(() => api<Entry[]>(`/api/time?from=${week.toISOString()}&to=${addDays(week, 7).toISOString()}${userId ? `&user_id=${userId}` : ''}`), [week.getTime(), userId]);
  const reload = () => { current.reload(); entries.reload(); };

  const days = useMemo(() => {
    const out: { day: Date; rows: Entry[]; minutes: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const day = addDays(week, i);
      const rows = (entries.data ?? []).filter((e) => localDate(new Date(e.started_at)) === localDate(day));
      if (rows.length) out.push({ day, rows, minutes: rows.reduce((s, e) => s + e.minutes, 0) });
    }
    return out;
  }, [entries.data, week]);
  const total = days.reduce((s, d) => s + d.minutes, 0);
  const thisWeek = startOfWeek(new Date()).getTime() === week.getTime();

  return (
    <div className="page">
      <div className="toolbar">
        <h1 className="section-title">Time</h1>
        <div className="toolbar-right"><button className="btn primary" onClick={() => setEdit({})}>Add time</button></div>
      </div>

      {options.data && current.data !== null && <Clock options={options.data} current={current.data} onChange={reload} />}

      <section className="block flush">
        <h3>
          {thisWeek ? 'This week' : `Week of ${dateFmt(localDate(week))}`}
          <span className="muted small">{hours(total)} hrs</span>
          <span className="right btn-row">
            <button className="btn sm" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}>‹</button>
            {!thisWeek && <button className="btn sm" onClick={() => setWeek(startOfWeek(new Date()))}>Today</button>}
            <button className="btn sm" aria-label="Next week" onClick={() => setWeek(addDays(week, 7))}>›</button>
          </span>
        </h3>
        {admin && (
          <div className="btn-row" style={{ padding: '12px 20px 0' }}>
            <Segmented value={whose} onChange={setWhose} options={[['mine', 'Mine'], ['all', "Everyone's"]]} />
            {whose === 'all' && (
              <select aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)} style={{ width: 'auto' }}>
                <option value="">Everyone</option>
                {(users.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name ?? u.email}</option>)}
              </select>
            )}
          </div>
        )}
        {entries.error && <div className="error" style={{ margin: 16 }}>{entries.error}</div>}
        {entries.data && !days.length && <div className="empty">No time logged this week.</div>}
        {days.length > 0 && (
          <div className="grid-card" style={{ marginTop: 12 }}>
            <table className="report">
              <tbody>
                {days.map((d) => [
                  <tr key={d.day.toISOString()} className="day-head"><td colSpan={userId ? 3 : 4}>{dayFmt(d.day)}</td><td className="num">{hm(d.minutes)}</td></tr>,
                  ...d.rows.map((e) => (
                    <tr key={e.id} className="click" onClick={() => e.ended_at ? setEdit(e) : undefined}>
                      <td className="num" style={{ textAlign: 'left' }}>{timeFmt(e.started_at)} – {e.ended_at ? timeFmt(e.ended_at) : <span><span className="running-dot" />now</span>}</td>
                      {!userId && <td>{e.user_name ?? e.user_email}</td>}
                      <td>{e.project_name}<span className="sub">{e.task_name ?? 'No task'}{e.note ? ` · ${e.note}` : ''}</span></td>
                      <td className="hide-phone" />
                      <td className="num">{hm(e.minutes)}</td>
                    </tr>
                  )),
                ])}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="only-phone muted small" style={{ textAlign: 'center' }}>Signed in as {me.name ?? me.email} · <button className="link" onClick={signOut}>Sign out</button></div>

      {edit && <EntryPanel me={me} entry={edit} options={options.data ?? []} users={users.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function Clock({ options, current: cur, onChange }: { options: Option[]; current: Entry | false; onChange: () => void }) {
  const current = cur || null;
  const [projectId, setProjectId] = useState('');
  const [taskId, setTaskId] = useState('');
  const [note, setNote] = useState('');
  const [now, setNow] = useState(Date.now());
  const { busy, error, run } = useBusy();
  // counts on the screen only; nothing is fetched while the timer runs
  useEffect(() => { if (!current) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [current]);
  useEffect(() => { setNote(current?.note ?? ''); }, [current?.id]); // eslint-disable-line
  const tasks = options.find((p) => String(p.id) === projectId)?.tasks ?? [];

  const start = () => run(async () => {
    await api('/api/time/start', { body: { project_id: Number(projectId), task_id: taskId ? Number(taskId) : null, note } });
    onChange();
  });
  const stop = () => run(async () => { await api('/api/time/stop', { body: { note } }); setNote(''); onChange(); });

  if (current) {
    const secs = Math.max(0, Math.floor((now - Date.parse(current.started_at)) / 1000));
    return (
      <section className="block clock" aria-label="Timer">
        <div className="muted small"><span className="running-dot" />Clocked in since {timeFmt(current.started_at)}</div>
        <div className="elapsed">{Math.floor(secs / 3600)}:{String(Math.floor(secs / 60) % 60).padStart(2, '0')}:{String(secs % 60).padStart(2, '0')}</div>
        <div className="on-what"><Link to={`/projects/${current.project_id}`}>{current.project_name}</Link>{current.task_name && <span className="muted"> · {current.task_name}</span>}</div>
        <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What you worked on" /></Field>
        {error && <div className="error">{error}</div>}
        <div className="btn-row"><button className="btn primary big" disabled={busy} onClick={stop}>Stop</button></div>
      </section>
    );
  }
  return (
    <section className="block clock" aria-label="Timer">
      <h3 style={{ margin: 0, fontSize: '1rem' }}>Start working</h3>
      {!options.length && <div className="notice">There are no active projects yet.</div>}
      <div className="clock-row">
        <Field label="Project">
          <select value={projectId} onChange={(e) => { setProjectId(e.target.value); setTaskId(''); }}>
            <option value="">Pick a project</option>
            {options.map((p) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
          </select>
        </Field>
        <Field label="Task">
          <select value={taskId} onChange={(e) => setTaskId(e.target.value)} disabled={!projectId}>
            <option value="">{tasks.length ? 'Pick a task' : 'No task'}</option>
            {tasks.map((t) => <option key={t.id} value={t.id}>{t.name}{t.status === 'done' ? ' (done)' : ''}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What you're working on" /></Field>
      {error && <div className="error">{error}</div>}
      <div className="btn-row"><button className="btn primary big" disabled={busy || !projectId} onClick={start}>Start</button></div>
    </section>
  );
}

/** Add time after the fact, or fix an entry. */
export function EntryPanel({ me, entry, options, users, onClose, onSaved, fixedProject }:
  { me: Me; entry: Partial<Entry>; options: Option[]; users: { id: number; name: string | null; email: string }[]; onClose: () => void; onSaved: () => void; fixedProject?: Option }) {
  const now = new Date();
  const [f, setF] = useState({
    user_id: String(entry.user_id ?? me.id),
    project_id: String(entry.project_id ?? fixedProject?.id ?? ''),
    task_id: entry.task_id ? String(entry.task_id) : '',
    started_at: entry.started_at ? toLocalInput(entry.started_at) : `${localDate(now)}T08:00`,
    ended_at: entry.ended_at ? toLocalInput(entry.ended_at) : `${localDate(now)}T12:00`,
    note: entry.note ?? '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value, ...(k === 'project_id' ? { task_id: '' } : {}) });
  const { busy, error, run } = useBusy();
  const projectList = fixedProject ? [fixedProject] : options.some((o) => o.id === entry.project_id) || !entry.project_id ? options : [...options, { id: entry.project_id, name: entry.project_name ?? 'Project', tasks: [] }];
  const tasks = projectList.find((p) => String(p.id) === f.project_id)?.tasks ?? [];
  const taskList = entry.task_id && !tasks.some((t) => t.id === entry.task_id) ? [...tasks, { id: entry.task_id, name: entry.task_name ?? 'Task', status: '' }] : tasks;
  const minutes = (Date.parse(f.ended_at) - Date.parse(f.started_at)) / 60000;

  const save = () => run(async () => {
    const b = { ...f, project_id: Number(f.project_id), task_id: f.task_id ? Number(f.task_id) : null, user_id: Number(f.user_id),
      started_at: new Date(f.started_at).toISOString(), ended_at: new Date(f.ended_at).toISOString() };
    await api(entry.id ? `/api/time/${entry.id}` : '/api/time', { method: entry.id ? 'PUT' : 'POST', body: b });
    onSaved();
  });
  const del = () => confirm('Delete this time entry?') && run(async () => { await api(`/api/time/${entry.id}`, { method: 'DELETE' }); onSaved(); });

  return (
    <SidePanel title={entry.id ? 'Edit time' : 'Add time'} onClose={onClose}
      footer={<>
        <button className="btn primary" disabled={busy || !f.project_id} onClick={save}>Save</button>
        <button className="btn" onClick={onClose}>Cancel</button>
        <span className="grow" />
        {entry.id && <button className="btn danger" disabled={busy} onClick={del}>Delete</button>}
      </>}>
      <div className="fields">
        {me.role === 'admin' && !entry.id && (
          <Field label="Person" full>
            <select value={f.user_id} onChange={set('user_id')}>{users.map((u) => <option key={u.id} value={u.id}>{u.name ?? u.email}</option>)}</select>
          </Field>
        )}
        <Field label="Project" full>
          <select value={f.project_id} onChange={set('project_id')} disabled={!!fixedProject}>
            <option value="">Pick a project</option>
            {projectList.map((p) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
          </select>
        </Field>
        <Field label="Task" full>
          <select value={f.task_id} onChange={set('task_id')}>
            <option value="">No task</option>
            {taskList.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Start"><input type="datetime-local" value={f.started_at} onChange={set('started_at')} /></Field>
        <Field label="End"><input type="datetime-local" value={f.ended_at} onChange={set('ended_at')} /></Field>
        <Field label="Note" full><input value={f.note} onChange={set('note')} /></Field>
      </div>
      {minutes > 0 && <div className="muted">That's {hm(minutes)} ({hours(minutes)} hrs).</div>}
      {error && <div className="error">{error}</div>}
    </SidePanel>
  );
}
