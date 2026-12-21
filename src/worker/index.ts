import { Hono } from 'hono';
import { currentUser, devLogin, googleCallback, googleLogin, logout, requireAdmin, requireUser, type Ctx, type Env, type User } from './auth';
import { connector } from './connector/index';

type App = { Bindings: Env; Variables: { user: User } };
const app = new Hono<App>();

// ---------- small helpers ----------
class Bad extends Error {}
const bad = (msg: string): never => { throw new Bad(msg); };
const str = (v: unknown, max = 500): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
const need = (v: unknown, what: string, max = 500) => str(v, max) ?? bad(`${what} is required.`);
const num = (v: unknown): number | null => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));
const cents = (v: unknown): number => Math.round(num(v) ?? 0);
const oneOf = <T extends string>(v: unknown, list: readonly T[], def: T): T => (list.includes(v as T) ? (v as T) : def);
const date = (v: unknown): string | null => {
  const s = str(v, 10);
  if (!s) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : bad('Dates look like 2026-12-16.');
};
const iso = (v: unknown, what: string): string => {
  const d = new Date(String(v ?? ''));
  return isNaN(d.getTime()) ? bad(`${what} is not a valid time.`) : d.toISOString();
};
const id = (c: Ctx, name = 'id') => {
  const n = Number(c.req.param(name));
  return Number.isInteger(n) && n > 0 ? n : bad('Not found.');
};
const isAdmin = (c: Ctx) => c.get('user').role === 'admin';
const body = async (c: Ctx): Promise<any> => c.req.json().catch(() => ({}));
const db = (c: Ctx) => c.env.DB;
const all = async <T = any>(c: Ctx, sql: string, ...args: unknown[]) => (await db(c).prepare(sql).bind(...args).all<T>()).results;
const first = <T = any>(c: Ctx, sql: string, ...args: unknown[]) => db(c).prepare(sql).bind(...args).first<T>();
const run = (c: Ctx, sql: string, ...args: unknown[]) => db(c).prepare(sql).bind(...args).run();
const insert = async (c: Ctx, sql: string, ...args: unknown[]) => Number((await run(c, sql, ...args)).meta.last_row_id);
/** Today's date in the shop's time zone (Mountain). */
const shopDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
const found = <T>(row: T): NonNullable<T> => (row ?? bad('Not found.')) as NonNullable<T>;

app.onError((err, c) => {
  if (err instanceof Bad) return c.json({ error: err.message }, err.message === 'Not found.' ? 404 : 400);
  console.error(err);
  return c.json({ error: 'Something went wrong. Try again.' }, 500);
});

// Changes must come from our own pages (stops other sites posting on someone's behalf).
app.use('/api/*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('Origin');
    if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: 'Blocked.' }, 403);
  }
  await next();
});

// ---------- sign-in ----------
app.get('/auth/google', (c) => googleLogin(c));
app.get('/auth/google/callback', (c) => googleCallback(c));
app.get('/auth/dev', (c) => devLogin(c));
app.post('/auth/logout', (c) => logout(c));

app.get('/api/me', async (c) => {
  const u = await currentUser(c);
  return c.json({ user: u, appName: c.env.APP_NAME ?? 'Greenhaven Studios' });
});

app.use('/api/*', requireUser);

// ---------- team ----------
app.get('/api/users', requireAdmin, async (c) =>
  c.json(await all(c, 'SELECT id, email, name, role, hourly_cost_cents, last_login FROM users ORDER BY role = \'none\', name, email')));

app.post('/api/users', requireAdmin, async (c) => {
  const b = await body(c);
  const email = need(b.email, 'Email', 200).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) bad('That email does not look right.');
  if (await first(c, 'SELECT 1 FROM users WHERE email = ?', email)) bad('That person is already on the team.');
  const newId = await insert(c, 'INSERT INTO users (email, name, role, hourly_cost_cents) VALUES (?, ?, ?, ?)',
    email, str(b.name, 100), oneOf(b.role, ['admin', 'worker'] as const, 'worker'), cents(b.hourly_cost_cents));
  return c.json({ id: newId });
});

app.patch('/api/users/:id', requireAdmin, async (c) => {
  const uid = id(c), b = await body(c);
  const u = found(await first(c, 'SELECT * FROM users WHERE id = ?', uid));
  const role = oneOf(b.role, ['admin', 'worker', 'none'] as const, u.role);
  if (uid === c.get('user').id && role !== 'admin') bad("You can't remove your own owner access.");
  await run(c, 'UPDATE users SET name = ?, role = ?, hourly_cost_cents = ? WHERE id = ?',
    b.name === undefined ? u.name : str(b.name, 100), role,
    b.hourly_cost_cents === undefined ? u.hourly_cost_cents : cents(b.hourly_cost_cents), uid);
  return c.json({ ok: true });
});

// ---------- suppliers and their parts ----------
app.get('/api/suppliers', async (c) => {
  // workers need the outside-shop names on tasks; contact details and prices are for the owner
  if (!isAdmin(c)) return c.json(await all(c, 'SELECT id, name, kind FROM suppliers WHERE archived = 0 ORDER BY name'));
  return c.json(await all(c, `SELECT s.*,
      (SELECT COUNT(*) FROM supplier_parts p WHERE p.supplier_id = s.id AND p.archived = 0) AS part_count,
      (SELECT COALESCE(SUM(ROUND(l.qty * l.unit_price_cents)), 0) FROM bills b JOIN bill_lines l ON l.bill_id = b.id
         WHERE b.supplier_id = s.id AND b.paid_on IS NULL) AS unpaid_cents
    FROM suppliers s ORDER BY s.archived, s.name`));
});

const supplierFields = (b: any) => [need(b.name, 'Name', 120), oneOf(b.kind, ['supplier', 'outside_shop'] as const, 'supplier'),
  str(b.contact, 120), str(b.phone, 40), str(b.email, 120), str(b.website, 200), str(b.notes, 2000)];

app.post('/api/suppliers', requireAdmin, async (c) => {
  const newId = await insert(c, 'INSERT INTO suppliers (name, kind, contact, phone, email, website, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ...supplierFields(await body(c)));
  return c.json({ id: newId });
});

app.get('/api/suppliers/:id', requireAdmin, async (c) => {
  const sid = id(c);
  const s = found(await first(c, 'SELECT * FROM suppliers WHERE id = ?', sid));
  s.parts = await all(c, 'SELECT * FROM supplier_parts WHERE supplier_id = ? ORDER BY archived, name', sid);
  s.bills = await all(c, `SELECT b.id, b.number, b.bill_date, b.paid_on,
      (SELECT COALESCE(SUM(ROUND(qty * unit_price_cents)), 0) FROM bill_lines WHERE bill_id = b.id) AS total_cents
    FROM bills b WHERE b.supplier_id = ? ORDER BY b.bill_date DESC LIMIT 50`, sid);
  return c.json(s);
});

app.put('/api/suppliers/:id', requireAdmin, async (c) => {
  const sid = id(c), b = await body(c);
  found(await first(c, 'SELECT 1 FROM suppliers WHERE id = ?', sid));
  await run(c, 'UPDATE suppliers SET name = ?, kind = ?, contact = ?, phone = ?, email = ?, website = ?, notes = ?, archived = ? WHERE id = ?',
    ...supplierFields(b), b.archived ? 1 : 0, sid);
  return c.json({ ok: true });
});

app.post('/api/suppliers/:id/parts', requireAdmin, async (c) => {
  const sid = id(c), b = await body(c);
  found(await first(c, 'SELECT 1 FROM suppliers WHERE id = ?', sid));
  const price = cents(b.price_cents);
  const pid = await insert(c, 'INSERT INTO supplier_parts (supplier_id, name, sku, unit, price_cents) VALUES (?, ?, ?, ?, ?)',
    sid, need(b.name, 'Part name', 200), str(b.sku, 60), str(b.unit, 20) ?? 'each', price);
  await run(c, `INSERT INTO part_price_history (part_id, price_cents, source) VALUES (?, ?, 'manual')`, pid, price);
  return c.json({ id: pid });
});

/** Upload a supplier's price list: matches by their part number, then by name; updates prices (with history) and can add new parts. */
app.post('/api/suppliers/:id/import', requireAdmin, async (c) => {
  const sid = id(c), b = await body(c);
  found(await first(c, 'SELECT 1 FROM suppliers WHERE id = ?', sid));
  const rows: any[] = Array.isArray(b.rows) ? b.rows : [];
  if (!rows.length) bad('The price list has no rows.');
  if (rows.length > 5000) bad('That price list is too long (5,000 rows max). Split it into smaller files.');
  const addNew = b.add_new !== false;
  const source = `price list ${new Date().toISOString().slice(0, 10)}`;
  const existing = await all(c, 'SELECT id, name, sku, price_cents, archived FROM supplier_parts WHERE supplier_id = ?', sid);
  const bySku = new Map<string, any>(), byName = new Map<string, any>();
  for (const p of existing) {
    if (p.sku) bySku.set(String(p.sku).trim().toLowerCase(), p);
    byName.set(String(p.name).trim().toLowerCase(), p);
  }
  const groups: D1PreparedStatement[][] = []; // each group runs in one batch (a new part and its first price stay together)
  const counts = { updated: 0, added: 0, unchanged: 0, skipped: 0 };
  const seen = new Set<number>();
  for (const r of rows) {
    const name = str(r.name, 200), sku = str(r.sku, 60), unit = str(r.unit, 20);
    const price = num(r.price_cents);
    if ((!name && !sku) || price == null || price < 0) { counts.skipped++; continue; }
    const match = (sku && bySku.get(sku.toLowerCase())) || (name && byName.get(name.toLowerCase()));
    if (match) {
      if (seen.has(match.id)) { counts.skipped++; continue; } // same part twice in one file: keep the first
      seen.add(match.id);
      const p = Math.round(price);
      if (p === match.price_cents && !match.archived) { counts.unchanged++; continue; }
      const g = [db(c).prepare(`UPDATE supplier_parts SET price_cents = ?, archived = 0, sku = COALESCE(sku, ?), unit = COALESCE(?, unit),
          price_updated_at = CASE WHEN price_cents = ? THEN price_updated_at ELSE datetime('now') END WHERE id = ?`).bind(p, sku, unit, p, match.id)];
      if (p !== match.price_cents) g.push(db(c).prepare('INSERT INTO part_price_history (part_id, price_cents, source) VALUES (?, ?, ?)').bind(match.id, p, source));
      groups.push(g);
      counts.updated++;
    } else if (addNew) {
      const p = Math.round(price);
      groups.push([
        db(c).prepare('INSERT INTO supplier_parts (supplier_id, name, sku, unit, price_cents) VALUES (?, ?, ?, ?, ?)').bind(sid, name ?? sku, sku, unit ?? 'each', p),
        db(c).prepare('INSERT INTO part_price_history (part_id, price_cents, source) VALUES (last_insert_rowid(), ?, ?)').bind(p, source),
      ]);
      const added = { id: -1, name: name ?? sku, sku, price_cents: p, archived: 0 };
      if (sku) bySku.set(sku.toLowerCase(), added);
      byName.set(String(name ?? sku).toLowerCase(), added);
      counts.added++;
    } else counts.skipped++;
  }
  let chunk: D1PreparedStatement[] = [];
  for (const g of groups) {
    chunk.push(...g);
    if (chunk.length >= 100) { await db(c).batch(chunk); chunk = []; }
  }
  if (chunk.length) await db(c).batch(chunk);
  return c.json(counts);
});

app.put('/api/parts/:id', requireAdmin, async (c) => {
  const pid = id(c), b = await body(c);
  const p = found(await first(c, 'SELECT * FROM supplier_parts WHERE id = ?', pid));
  const price = b.price_cents === undefined ? p.price_cents : cents(b.price_cents);
  await run(c, `UPDATE supplier_parts SET name = ?, sku = ?, unit = ?, price_cents = ?, archived = ?,
      price_updated_at = CASE WHEN ? THEN datetime('now') ELSE price_updated_at END WHERE id = ?`,
    need(b.name ?? p.name, 'Part name', 200), b.sku === undefined ? p.sku : str(b.sku, 60), str(b.unit ?? p.unit, 20) ?? 'each',
    price, b.archived === undefined ? p.archived : b.archived ? 1 : 0, price !== p.price_cents ? 1 : 0, pid);
  if (price !== p.price_cents) await run(c, `INSERT INTO part_price_history (part_id, price_cents, source) VALUES (?, ?, 'manual')`, pid, price);
  return c.json({ ok: true });
});

app.get('/api/parts/:id', requireAdmin, async (c) =>
  c.json(found(await first(c, 'SELECT p.*, s.name AS supplier_name FROM supplier_parts p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?', id(c)))));

app.get('/api/parts/:id/history', requireAdmin, async (c) =>
  c.json(await all(c, 'SELECT price_cents, recorded_at, source FROM part_price_history WHERE part_id = ? ORDER BY recorded_at DESC, id DESC', id(c))));

/** Search parts across all suppliers (cheapest first) — for price comparison and part pickers. */
app.get('/api/parts', async (c) => {
  const q = `%${(c.req.query('q') ?? '').trim().toLowerCase()}%`;
  const rows = await all(c, `SELECT p.id, p.name, p.sku, p.unit, p.price_cents, p.price_updated_at, s.id AS supplier_id, s.name AS supplier_name
    FROM supplier_parts p JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.archived = 0 AND s.archived = 0 AND (lower(p.name) LIKE ? OR lower(COALESCE(p.sku, '')) LIKE ? OR lower(s.name) LIKE ?)
    ORDER BY lower(p.name), p.price_cents LIMIT 200`, q, q, q);
  if (!isAdmin(c)) rows.forEach((r: any) => { delete r.price_cents; });
  return c.json(rows);
});

// ---------- job address and general contractor (shared by quotes and projects) ----------
const extraFields = (b: any) => [str(b.address, 300), str(b.gc_name, 120), str(b.gc_phone, 40), str(b.gc_email, 120)];

/** General contractors used before, newest first, with the phone and email they had last time. */
app.get('/api/contractors', requireAdmin, async (c) =>
  c.json(await all(c, `SELECT gc_name AS name, gc_phone AS phone, gc_email AS email FROM (
      SELECT gc_name, gc_phone, gc_email, created_at, ROW_NUMBER() OVER (PARTITION BY lower(gc_name) ORDER BY created_at DESC, id DESC) AS rn
      FROM (SELECT id, gc_name, gc_phone, gc_email, created_at FROM projects WHERE gc_name IS NOT NULL
            UNION ALL SELECT id, gc_name, gc_phone, gc_email, created_at FROM quotes WHERE gc_name IS NOT NULL))
    WHERE rn = 1 ORDER BY lower(name)`)));

// ---------- quotes ----------
const quoteTotal = `(SELECT COALESCE(SUM(ROUND(qty * unit_price_cents)), 0) FROM quote_lines WHERE quote_id = q.id)`;

app.get('/api/quotes', requireAdmin, async (c) =>
  c.json(await all(c, `SELECT q.*, ${quoteTotal} AS total_cents, p.name AS project_name FROM quotes q
    LEFT JOIN projects p ON p.id = q.project_id ORDER BY q.created_at DESC, q.id DESC`)));

app.get('/api/projects/:id/quotes', requireAdmin, async (c) =>
  c.json(await all(c, `SELECT q.id, q.title, q.status, q.sent_on, q.decided_on, ${quoteTotal} AS total_cents FROM quotes q
    WHERE q.project_id = ? ORDER BY q.created_at, q.id`, id(c))));

app.get('/api/quotes/:id', requireAdmin, async (c) => {
  const qid = id(c);
  const q = found(await first(c, `SELECT q.*, ${quoteTotal} AS total_cents FROM quotes q WHERE q.id = ?`, qid));
  q.lines = await all(c, 'SELECT * FROM quote_lines WHERE quote_id = ? ORDER BY sort, id', qid);
  return c.json(q);
});

const QUOTE_STATUS = ['draft', 'sent', 'won', 'lost'] as const;
const LINE_KIND = ['labor', 'material', 'outsourced', 'other'] as const;

async function saveQuote(c: Ctx, qid: number | null, b: any) {
  const status = oneOf(b.status, QUOTE_STATUS, 'draft');
  // the project this quote is for (empty = a new project is made when it's won)
  const projectId = num(b.project_id);
  const project = projectId ? found(await first(c, 'SELECT * FROM projects WHERE id = ?', projectId)) : null;
  // a quote for an existing project takes that project's customer, contractor and address
  if (project?.is_shop) bad("Shop time can't be quoted. Pick a customer's project.");
  if (project) for (const k of ['customer_name', 'customer_email', 'customer_phone', 'address', 'gc_name', 'gc_phone', 'gc_email']) b[k] = project[k];
  // a quote for an existing project is named after it; one for a new project needs the new project's name
  const title = str(b.title, 200) ?? project?.name ?? bad('Project name is required.');
  const fields = [title, str(b.customer_name, 120) ?? (project ? '' : bad('Customer name is required.')), str(b.customer_email, 120),
    str(b.customer_phone, 40), status, date(b.sent_on), date(b.decided_on), str(b.notes, 4000), ...extraFields(b)];
  if (qid) {
    const old = found(await first(c, 'SELECT status, project_id FROM quotes WHERE id = ?', qid));
    if (old.status === 'won' && status !== 'won') bad('This quote was already won.');
    await run(c, 'UPDATE quotes SET title = ?, customer_name = ?, customer_email = ?, customer_phone = ?, status = ?, sent_on = ?, decided_on = ?, notes = ?, address = ?, gc_name = ?, gc_phone = ?, gc_email = ?, project_id = ? WHERE id = ?',
      ...fields, old.status === 'won' ? old.project_id : projectId, qid);
  } else {
    if (status === 'won') bad('Save the quote first, then mark it won.');
    qid = await insert(c, 'INSERT INTO quotes (title, customer_name, customer_email, customer_phone, status, sent_on, decided_on, notes, address, gc_name, gc_phone, gc_email, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ...fields, projectId);
  }
  const lines: any[] = Array.isArray(b.lines) ? b.lines.slice(0, 200) : [];
  const stmts = [db(c).prepare('DELETE FROM quote_lines WHERE quote_id = ?').bind(qid)];
  lines.forEach((l, i) => {
    const desc = str(l.description, 300);
    if (!desc) return;
    stmts.push(db(c).prepare('INSERT INTO quote_lines (quote_id, kind, description, qty, unit, unit_price_cents, sort) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(qid, oneOf(l.kind, LINE_KIND, 'labor'), desc, num(l.qty) ?? 1, str(l.unit, 20), cents(l.unit_price_cents), i));
  });
  await db(c).batch(stmts);
  return qid;
}

app.post('/api/quotes', requireAdmin, async (c) => c.json({ id: await saveQuote(c, null, await body(c)) }));
app.put('/api/quotes/:id', requireAdmin, async (c) => c.json({ id: await saveQuote(c, id(c), await body(c)) }));

app.delete('/api/quotes/:id', requireAdmin, async (c) => {
  const q = found(await first(c, 'SELECT status FROM quotes WHERE id = ?', id(c)));
  if (q.status === 'won') bad('This quote was won, so it stays.');
  await run(c, 'DELETE FROM quotes WHERE id = ?', id(c));
  return c.json({ ok: true });
});

/** Customer said yes: mark the quote won. If it's for a project, its price is added to that project; otherwise a new project is made.
 *  Labor lines become shop tasks, outsourced lines become outsourced tasks. */
app.post('/api/quotes/:id/win', requireAdmin, async (c) => {
  const qid = id(c);
  const q = found(await first(c, `SELECT q.*, ${quoteTotal} AS total_cents FROM quotes q WHERE q.id = ?`, qid));
  if (q.status === 'won') return c.json({ project_id: q.project_id });
  const lines = await all(c, 'SELECT * FROM quote_lines WHERE quote_id = ? ORDER BY sort, id', qid);
  let pid: number, sort0 = 0;
  const stmts: D1PreparedStatement[] = [];
  if (q.project_id && (await first(c, 'SELECT 1 FROM projects WHERE id = ?', q.project_id))) {
    pid = q.project_id;
    sort0 = (await first(c, 'SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM tasks WHERE project_id = ?', pid)).s;
    stmts.push(db(c).prepare('UPDATE projects SET price_cents = price_cents + ? WHERE id = ?').bind(q.total_cents, pid));
  } else {
    pid = await insert(c, `INSERT INTO projects (name, customer_name, customer_email, customer_phone, status, quote_id, price_cents, notes, address, gc_name, gc_phone, gc_email)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`, q.title, q.customer_name, q.customer_email, q.customer_phone, qid, q.total_cents, q.notes,
      q.address, q.gc_name, q.gc_phone, q.gc_email);
  }
  stmts.push(...lines.filter((l: any) => l.kind === 'labor' || l.kind === 'outsourced').map((l: any, i: number) =>
    l.kind === 'labor'
      ? db(c).prepare(`INSERT INTO tasks (project_id, name, kind, est_hours, sort) VALUES (?, ?, 'shop', ?, ?)`)
        .bind(pid, l.description, /^h(ou)?rs?$/i.test(l.unit ?? '') ? l.qty : null, sort0 + i)
      : db(c).prepare(`INSERT INTO tasks (project_id, name, kind, est_cost_cents, sort) VALUES (?, ?, 'outsourced', ?, ?)`)
        .bind(pid, l.description, Math.round(l.qty * l.unit_price_cents), sort0 + i)));
  stmts.push(db(c).prepare(`UPDATE quotes SET status = 'won', decided_on = COALESCE(decided_on, date('now')), project_id = ? WHERE id = ?`).bind(pid, qid));
  await db(c).batch(stmts);
  return c.json({ project_id: pid });
});

// ---------- projects ----------
const PROJECT_STATUS = ['planned', 'active', 'on_hold', 'done'] as const;
const minutesSql = `(julianday(COALESCE(t.ended_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) - julianday(t.started_at)) * 1440`;

/** What a project has cost so far: people's time, parts, and outside shops. */
async function projectMoney(c: Ctx, pid: number) {
  const labor = await first(c, `SELECT COALESCE(SUM(${minutesSql}), 0) AS minutes,
      COALESCE(SUM(CASE WHEN k.billable = 0 THEN ${minutesSql} ELSE 0 END), 0) AS nonbillable_minutes,
      COALESCE(SUM(${minutesSql} / 60.0 * u.hourly_cost_cents), 0) AS cost
    FROM time_entries t JOIN users u ON u.id = t.user_id LEFT JOIN tasks k ON k.id = t.task_id WHERE t.project_id = ?`, pid);
  const bought = await first(c, `SELECT COALESCE(SUM(ROUND(qty * unit_price_cents)), 0) AS c FROM bill_lines WHERE project_id = ? AND task_id IS NULL`, pid);
  const stock = await first(c, `SELECT COALESCE(SUM(ROUND(qty * unit_cost_cents)), 0) AS c FROM parts_used WHERE project_id = ?`, pid);
  const outside = await first(c, `SELECT COALESCE(SUM(CASE WHEN billed > 0 THEN billed ELSE COALESCE(est_cost_cents, 0) END), 0) AS c FROM (
      SELECT k.est_cost_cents, (SELECT COALESCE(SUM(ROUND(qty * unit_price_cents)), 0) FROM bill_lines WHERE task_id = k.id) AS billed
      FROM tasks k WHERE k.project_id = ? AND k.kind = 'outsourced')`, pid);
  const labor_cents = Math.round(labor.cost), parts_cents = bought.c + stock.c, outsourced_cents = outside.c;
  // time on not-billable tasks still costs the shop, so it stays in labor; it's only counted separately
  return { hours: Math.round(labor.minutes / 6) / 10, nonbillable_hours: Math.round(labor.nonbillable_minutes / 6) / 10, labor_cents, parts_cents, outsourced_cents, cost_cents: labor_cents + parts_cents + outsourced_cents };
}

app.get('/api/projects', async (c) => {
  const rows = await all(c, `SELECT p.id, p.name, p.customer_name, p.gc_name, p.status, p.due_on, p.price_cents, p.created_at, p.is_shop, p.cover_photo_id,
      (SELECT COUNT(*) FROM tasks k WHERE k.project_id = p.id) AS task_count,
      (SELECT COUNT(*) FROM tasks k WHERE k.project_id = p.id AND k.status = 'done') AS tasks_done,
      (SELECT COUNT(*) FROM photos f WHERE f.project_id = p.id) AS photo_count
    FROM projects p ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 WHEN 'on_hold' THEN 2 ELSE 3 END, p.due_on IS NULL, p.due_on, p.id DESC`);
  if (isAdmin(c)) { for (const r of rows as any[]) Object.assign(r, await projectMoney(c, r.id)); }
  else rows.forEach((r: any) => delete r.price_cents);
  return c.json(rows);
});

const projectFields = (b: any) => [need(b.name, 'Project name', 200), str(b.customer_name, 120), str(b.customer_email, 120), str(b.customer_phone, 40),
  oneOf(b.status, PROJECT_STATUS, 'active'), cents(b.price_cents), date(b.due_on), str(b.notes, 4000), ...extraFields(b)];

app.post('/api/projects', requireAdmin, async (c) => {
  const fields = projectFields(await body(c));
  return c.json({ id: await insert(c,
    'INSERT INTO projects (name, customer_name, customer_email, customer_phone, status, price_cents, due_on, notes, address, gc_name, gc_phone, gc_email, completed_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ...fields, fields[4] === 'done' ? shopDay() : null) });
});

app.put('/api/projects/:id', requireAdmin, async (c) => {
  const pid = id(c);
  const old = found(await first(c, 'SELECT is_shop, status, completed_on FROM projects WHERE id = ?', pid));
  const fields = projectFields(await body(c));
  if (old.is_shop) { fields[4] = 'active'; fields[5] = 0; } // the Shop project is never billed and never closes
  // remember the day it was finished (shop day, Mountain time)
  const completed = fields[4] !== 'done' ? null : old.status === 'done' ? old.completed_on : shopDay();
  await run(c, 'UPDATE projects SET name = ?, customer_name = ?, customer_email = ?, customer_phone = ?, status = ?, price_cents = ?, due_on = ?, notes = ?, address = ?, gc_name = ?, gc_phone = ?, gc_email = ?, completed_on = ? WHERE id = ?',
    ...fields, completed, pid);
  return c.json({ ok: true });
});

app.get('/api/projects/:id', async (c) => {
  const pid = id(c);
  const p = found(await first(c, 'SELECT *, (SELECT COUNT(*) FROM project_comments WHERE project_id = projects.id) AS comment_count FROM projects WHERE id = ?', pid));
  p.tasks = await all(c, `SELECT k.*, s.name AS supplier_name,
      (SELECT COALESCE(SUM(${minutesSql}), 0) / 60.0 FROM time_entries t WHERE t.task_id = k.id) AS hours,
      (SELECT COALESCE(SUM(ROUND(qty * unit_price_cents)), 0) FROM bill_lines WHERE task_id = k.id) AS billed_cents
    FROM tasks k LEFT JOIN suppliers s ON s.id = k.supplier_id WHERE k.project_id = ? ORDER BY k.sort, k.id`, pid);
  if (isAdmin(c)) p.money = await projectMoney(c, pid);
  else { for (const k of ['price_cents', 'customer_email', 'customer_phone', 'gc_email', 'gc_phone']) delete p[k]; p.tasks.forEach((k: any) => { delete k.est_cost_cents; delete k.billed_cents; }); }
  return c.json(p);
});

// tasks
const taskFields = (b: any, shopProject = false) => {
  if (shopProject) b = { ...b, kind: 'shop', billable: false }; // Shop tasks are done in the shop and never billed
  const kind = oneOf(b.kind, ['shop', 'outsourced'] as const, 'shop');
  return [need(b.name, 'Task name', 200), kind, kind === 'outsourced' ? num(b.supplier_id) : null, num(b.est_hours),
    kind === 'outsourced' && b.est_cost_cents !== '' && b.est_cost_cents != null ? cents(b.est_cost_cents) : null, oneOf(b.status, ['todo', 'doing', 'done'] as const, 'todo'),
    b.billable === false || b.billable === 0 ? 0 : 1];
};
app.post('/api/projects/:id/tasks', requireAdmin, async (c) => {
  const pid = id(c);
  const p = found(await first(c, 'SELECT is_shop FROM projects WHERE id = ?', pid));
  const sort = (await first(c, 'SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM tasks WHERE project_id = ?', pid)).s;
  return c.json({ id: await insert(c, 'INSERT INTO tasks (project_id, name, kind, supplier_id, est_hours, est_cost_cents, status, billable, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    pid, ...taskFields(await body(c), !!p.is_shop), sort) });
});
app.get('/api/tasks/:id', requireAdmin, async (c) =>
  c.json(found(await first(c, 'SELECT k.*, s.name AS supplier_name FROM tasks k LEFT JOIN suppliers s ON s.id = k.supplier_id WHERE k.id = ?', id(c)))));
app.put('/api/tasks/:id', async (c) => {
  const tid = id(c), b = await body(c);
  const k = found(await first(c, 'SELECT k.*, p.is_shop FROM tasks k JOIN projects p ON p.id = k.project_id WHERE k.id = ?', tid));
  if (!isAdmin(c)) { // workers can only move a task along (to do / doing / done)
    await run(c, 'UPDATE tasks SET status = ? WHERE id = ?', oneOf(b.status, ['todo', 'doing', 'done'] as const, k.status), tid);
    return c.json({ ok: true });
  }
  await run(c, 'UPDATE tasks SET name = ?, kind = ?, supplier_id = ?, est_hours = ?, est_cost_cents = ?, status = ?, billable = ? WHERE id = ?', ...taskFields({ ...k, ...b }, !!k.is_shop), tid);
  return c.json({ ok: true });
});
app.delete('/api/tasks/:id', requireAdmin, async (c) => {
  const tid = id(c);
  if (await first(c, 'SELECT 1 FROM time_entries WHERE task_id = ?', tid)) bad('Time was logged on this task, so it stays. Mark it done instead.');
  if (await first(c, 'SELECT 1 FROM bill_lines WHERE task_id = ?', tid)) bad('A bill is tied to this task, so it stays.');
  await run(c, 'DELETE FROM tasks WHERE id = ?', tid);
  return c.json({ ok: true });
});

// parts on a project: bought for the job (bill lines) plus pulled from shop stock
app.get('/api/projects/:id/parts', async (c) => {
  const pid = id(c);
  const rows = await all(c, `SELECT 'bill' AS source, l.id, l.description, l.qty, l.unit, l.unit_price_cents AS unit_cost_cents, b.bill_date AS used_on,
        b.id AS bill_id, b.number AS bill_number, s.name AS supplier_name, NULL AS added_by_name, NULL AS added_by
      FROM bill_lines l JOIN bills b ON b.id = l.bill_id JOIN suppliers s ON s.id = b.supplier_id WHERE l.project_id = ? AND l.task_id IS NULL
    UNION ALL
    SELECT 'stock', u.id, u.description, u.qty, u.unit, u.unit_cost_cents, u.used_on, NULL, NULL, s.name, us.name, u.added_by
      FROM parts_used u LEFT JOIN supplier_parts sp ON sp.id = u.part_id LEFT JOIN suppliers s ON s.id = sp.supplier_id
      LEFT JOIN users us ON us.id = u.added_by WHERE u.project_id = ?
    ORDER BY used_on DESC`, pid, pid);
  if (!isAdmin(c)) rows.forEach((r: any) => delete r.unit_cost_cents);
  return c.json(rows);
});

app.post('/api/projects/:id/parts', async (c) => {
  const pid = id(c), b = await body(c);
  found(await first(c, 'SELECT 1 FROM projects WHERE id = ?', pid));
  let desc = str(b.description, 300), unit = str(b.unit, 20), cost = isAdmin(c) && b.unit_cost_cents != null && b.unit_cost_cents !== '' ? cents(b.unit_cost_cents) : null;
  const partId = num(b.part_id);
  if (partId) {
    const p = found(await first(c, 'SELECT * FROM supplier_parts WHERE id = ?', partId));
    desc ??= p.name; unit ??= p.unit; cost ??= p.price_cents;
  }
  const qty = num(b.qty) ?? 1;
  if (qty <= 0) bad('Amount must be more than zero.');
  return c.json({ id: await insert(c, 'INSERT INTO parts_used (project_id, part_id, description, qty, unit, unit_cost_cents, used_on, added_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    pid, partId, desc ?? bad('Pick a part or type what it is.'), qty, unit, cost ?? 0, date(b.used_on) ?? new Date().toISOString().slice(0, 10), c.get('user').id) });
});

app.delete('/api/parts-used/:id', async (c) => {
  const u = found(await first(c, 'SELECT added_by FROM parts_used WHERE id = ?', id(c)));
  if (!isAdmin(c) && u.added_by !== c.get('user').id) bad('Only the person who added it, or the owner, can remove it.');
  await run(c, 'DELETE FROM parts_used WHERE id = ?', id(c));
  return c.json({ ok: true });
});

// ---------- photos (projects and bills) ----------
const MAX_PHOTO = 15 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif', 'application/pdf'];

async function savePhoto(c: Ctx, where: { project_id?: number; bill_id?: number }) {
  const form = await c.req.formData().catch(() => bad('Pick a photo to upload.'));
  const file = form.get('file');
  if (!file || typeof file === 'string') bad('Pick a photo to upload.');
  const f = file as File;
  if (!PHOTO_TYPES.includes(f.type)) bad('That file type is not allowed. Use a photo or PDF.');
  if (f.size > MAX_PHOTO) bad('That file is too big (15 MB max).');
  const key = `${where.project_id ? `projects/${where.project_id}` : `bills/${where.bill_id}`}/${crypto.randomUUID()}`;
  await c.env.PHOTOS.put(key, f.stream(), { httpMetadata: { contentType: f.type } });
  return insert(c, 'INSERT INTO photos (project_id, bill_id, key, caption, content_type, size, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    where.project_id ?? null, where.bill_id ?? null, key, str(form.get('caption'), 300), f.type, f.size, c.get('user').id);
}
const photoList = (c: Ctx, col: 'project_id' | 'bill_id', v: number) => all(c, `SELECT f.id, f.caption, f.content_type, f.size, f.created_at, f.uploaded_by, u.name AS uploaded_by_name
  FROM photos f LEFT JOIN users u ON u.id = f.uploaded_by WHERE f.${col} = ? ORDER BY f.created_at DESC, f.id DESC`, v);

app.get('/api/projects/:id/photos', async (c) => c.json(await photoList(c, 'project_id', id(c))));
app.post('/api/projects/:id/photos', async (c) => {
  const pid = id(c);
  found(await first(c, 'SELECT 1 FROM projects WHERE id = ?', pid));
  return c.json({ id: await savePhoto(c, { project_id: pid }) });
});
app.get('/api/bills/:id/photos', requireAdmin, async (c) => c.json(await photoList(c, 'bill_id', id(c))));
app.post('/api/bills/:id/photos', requireAdmin, async (c) => {
  const bid = id(c);
  found(await first(c, 'SELECT 1 FROM bills WHERE id = ?', bid));
  return c.json({ id: await savePhoto(c, { bill_id: bid }) });
});

app.get('/api/photos/:id/file', async (c) => {
  const f = found(await first(c, 'SELECT * FROM photos WHERE id = ?', id(c)));
  if (f.bill_id && !isAdmin(c)) bad('Not found.');
  const obj = await c.env.PHOTOS.get(f.key);
  if (!obj) bad('Not found.');
  return new Response(obj!.body, { headers: { 'Content-Type': f.content_type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
});
app.put('/api/photos/:id', async (c) => {
  const f = found(await first(c, 'SELECT * FROM photos WHERE id = ?', id(c)));
  if (f.bill_id && !isAdmin(c)) bad('Not found.');
  await run(c, 'UPDATE photos SET caption = ? WHERE id = ?', str((await body(c)).caption, 300), f.id);
  return c.json({ ok: true });
});
app.delete('/api/photos/:id', async (c) => {
  const f = found(await first(c, 'SELECT * FROM photos WHERE id = ?', id(c)));
  if (!isAdmin(c) && f.uploaded_by !== c.get('user').id) bad('Only the person who added it, or the owner, can remove it.');
  await c.env.PHOTOS.delete(f.key);
  await db(c).batch([
    db(c).prepare('UPDATE projects SET cover_photo_id = NULL WHERE cover_photo_id = ?').bind(f.id),
    db(c).prepare('DELETE FROM photos WHERE id = ?').bind(f.id),
  ]);
  return c.json({ ok: true });
});

/** Pick the photo shown across the top of the project page (or none). Anyone on the team can. */
app.put('/api/projects/:id/cover', async (c) => {
  const pid = id(c), photoId = num((await body(c)).photo_id);
  found(await first(c, 'SELECT 1 FROM projects WHERE id = ?', pid));
  if (photoId) {
    const f = await first(c, 'SELECT content_type FROM photos WHERE id = ? AND project_id = ?', photoId, pid);
    if (!f) bad("That photo isn't on this project.");
    if (!f.content_type.startsWith('image/')) bad('Pick a photo, not a PDF.');
  }
  await run(c, 'UPDATE projects SET cover_photo_id = ? WHERE id = ?', photoId, pid);
  return c.json({ ok: true });
});

// ---------- comments on a project (everyone on the team) ----------
app.get('/api/projects/:id/comments', async (c) =>
  c.json(await all(c, `SELECT m.id, m.body, m.created_at, m.edited_at, m.user_id, COALESCE(u.name, u.email) AS user_name
    FROM project_comments m LEFT JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY m.created_at DESC, m.id DESC`, id(c))));
app.post('/api/projects/:id/comments', async (c) => {
  const pid = id(c);
  found(await first(c, 'SELECT 1 FROM projects WHERE id = ?', pid));
  return c.json({ id: await insert(c, 'INSERT INTO project_comments (project_id, user_id, body) VALUES (?, ?, ?)', pid, c.get('user').id, need((await body(c)).body, 'Note', 4000)) });
});
app.put('/api/comments/:id', async (c) => {
  const m = found(await first(c, 'SELECT user_id FROM project_comments WHERE id = ?', id(c)));
  if (m.user_id !== c.get('user').id) bad('Only the person who wrote a note can change it.');
  await run(c, `UPDATE project_comments SET body = ?, edited_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, need((await body(c)).body, 'Note', 4000), id(c));
  return c.json({ ok: true });
});
app.delete('/api/comments/:id', async (c) => {
  const m = found(await first(c, 'SELECT user_id FROM project_comments WHERE id = ?', id(c)));
  if (!isAdmin(c) && m.user_id !== c.get('user').id) bad('Only the person who wrote it, or an owner, can delete a note.');
  await run(c, 'DELETE FROM project_comments WHERE id = ?', id(c));
  return c.json({ ok: true });
});

// ---------- time ----------
const timeSelect = `SELECT t.id, t.user_id, u.name AS user_name, u.email AS user_email, t.project_id, p.name AS project_name, t.task_id, k.name AS task_name,
    t.started_at, t.ended_at, t.note, ${minutesSql} AS minutes
  FROM time_entries t JOIN users u ON u.id = t.user_id JOIN projects p ON p.id = t.project_id LEFT JOIN tasks k ON k.id = t.task_id`;

/** Projects and their in-shop tasks that time can go on. */
app.get('/api/time/options', async (c) => {
  const projects = await all(c, `SELECT id, name, status, customer_name FROM projects WHERE status IN ('active', 'planned') ORDER BY is_shop DESC, name`);
  const tasks = await all(c, `SELECT k.id, k.project_id, k.name, k.status FROM tasks k JOIN projects p ON p.id = k.project_id
    WHERE p.status IN ('active', 'planned') AND k.kind = 'shop' ORDER BY k.sort, k.id`);
  return c.json(projects.map((p: any) => ({ ...p, tasks: tasks.filter((k: any) => k.project_id === p.id) })));
});

app.get('/api/time/current', async (c) =>
  c.json(await first(c, `${timeSelect} WHERE t.user_id = ? AND t.ended_at IS NULL ORDER BY t.started_at DESC LIMIT 1`, c.get('user').id)));

async function checkProjectTask(c: Ctx, projectId: unknown, taskId: unknown) {
  const pid = num(projectId) ?? bad('Pick a project.');
  found(await first(c, 'SELECT 1 FROM projects WHERE id = ?', pid));
  const tid = num(taskId);
  if (tid && !(await first(c, 'SELECT 1 FROM tasks WHERE id = ? AND project_id = ?', tid, pid))) bad('That task is not on this project.');
  return [pid, tid] as const;
}

app.post('/api/time/start', async (c) => {
  const b = await body(c), uid = c.get('user').id, now = new Date().toISOString();
  const [pid, tid] = await checkProjectTask(c, b.project_id, b.task_id);
  await db(c).batch([
    db(c).prepare('UPDATE time_entries SET ended_at = ? WHERE user_id = ? AND ended_at IS NULL').bind(now, uid),
    db(c).prepare('INSERT INTO time_entries (user_id, project_id, task_id, started_at, note) VALUES (?, ?, ?, ?, ?)').bind(uid, pid, tid, now, str(b.note, 500)),
    ...(tid ? [db(c).prepare(`UPDATE tasks SET status = 'doing' WHERE id = ? AND status = 'todo'`).bind(tid)] : []),
  ]);
  return c.json({ ok: true });
});

app.post('/api/time/stop', async (c) => {
  const b = await body(c);
  const cur = await first(c, 'SELECT id, note FROM time_entries WHERE user_id = ? AND ended_at IS NULL', c.get('user').id);
  if (!cur) return c.json({ ok: true });
  await run(c, 'UPDATE time_entries SET ended_at = ?, note = ? WHERE id = ?', new Date().toISOString(), b.note === undefined ? cur.note : str(b.note, 500), cur.id);
  return c.json({ ok: true });
});

app.get('/api/time', async (c) => {
  const from = iso(c.req.query('from'), 'From'), to = iso(c.req.query('to'), 'To');
  const who = isAdmin(c) ? num(c.req.query('user_id')) : c.get('user').id;
  const pid = num(c.req.query('project_id'));
  const where = ['t.started_at < ?', 'COALESCE(t.ended_at, ?) >= ?'];
  const args: unknown[] = [to, new Date().toISOString(), from];
  if (who) { where.push('t.user_id = ?'); args.push(who); }
  if (pid) { where.push('t.project_id = ?'); args.push(pid); }
  return c.json(await all(c, `${timeSelect} WHERE ${where.join(' AND ')} ORDER BY t.started_at DESC LIMIT 1000`, ...args));
});

app.get('/api/projects/:id/time', async (c) =>
  c.json(await all(c, `${timeSelect} WHERE t.project_id = ? ORDER BY t.started_at DESC LIMIT 1000`, id(c))));

async function timeFields(c: Ctx, b: any) {
  const [pid, tid] = await checkProjectTask(c, b.project_id, b.task_id);
  const start = iso(b.started_at, 'Start'), end = iso(b.ended_at, 'End');
  if (end <= start) bad('End has to be after start.');
  if (Date.parse(end) - Date.parse(start) > 24 * 3600000) bad('One entry can be 24 hours at most.');
  return [pid, tid, start, end, str(b.note, 500)];
}

app.post('/api/time', async (c) => {
  const b = await body(c);
  const uid = isAdmin(c) ? num(b.user_id) ?? c.get('user').id : c.get('user').id;
  return c.json({ id: await insert(c, 'INSERT INTO time_entries (project_id, task_id, started_at, ended_at, note, user_id) VALUES (?, ?, ?, ?, ?, ?)',
    ...(await timeFields(c, b)), uid) });
});

const ownEntry = async (c: Ctx) => {
  const t = found(await first(c, 'SELECT * FROM time_entries WHERE id = ?', id(c)));
  if (!isAdmin(c) && t.user_id !== c.get('user').id) bad('Not found.');
  return t;
};
app.put('/api/time/:id', async (c) => {
  const t = await ownEntry(c), b = await body(c);
  if (!t.ended_at) bad('Stop the timer before changing this entry.');
  await run(c, 'UPDATE time_entries SET project_id = ?, task_id = ?, started_at = ?, ended_at = ?, note = ? WHERE id = ?', ...(await timeFields(c, { ...t, ...b })), t.id);
  return c.json({ ok: true });
});
app.delete('/api/time/:id', async (c) => {
  const t = await ownEntry(c);
  await run(c, 'DELETE FROM time_entries WHERE id = ?', t.id);
  return c.json({ ok: true });
});

// ---------- bills from suppliers ----------
const billTotal = `(SELECT COALESCE(SUM(ROUND(qty * unit_price_cents)), 0) FROM bill_lines WHERE bill_id = b.id)`;

app.get('/api/bills', requireAdmin, async (c) =>
  c.json(await all(c, `SELECT b.*, s.name AS supplier_name, ${billTotal} AS total_cents,
      (SELECT COUNT(*) FROM photos f WHERE f.bill_id = b.id) AS photo_count,
      (SELECT GROUP_CONCAT(DISTINCT p.name) FROM bill_lines l JOIN projects p ON p.id = l.project_id WHERE l.bill_id = b.id) AS project_names
    FROM bills b JOIN suppliers s ON s.id = b.supplier_id ORDER BY b.paid_on IS NOT NULL, b.bill_date DESC, b.id DESC LIMIT 500`)));

app.get('/api/bills/:id', requireAdmin, async (c) => {
  const bid = id(c);
  const b = found(await first(c, `SELECT b.*, s.name AS supplier_name, ${billTotal} AS total_cents FROM bills b JOIN suppliers s ON s.id = b.supplier_id WHERE b.id = ?`, bid));
  b.lines = await all(c, `SELECT l.*, p.name AS project_name, k.name AS task_name FROM bill_lines l
    LEFT JOIN projects p ON p.id = l.project_id LEFT JOIN tasks k ON k.id = l.task_id WHERE l.bill_id = ? ORDER BY l.sort, l.id`, bid);
  return c.json(b);
});

async function saveBill(c: Ctx, bid: number | null, b: any) {
  const sid = num(b.supplier_id) ?? bad('Pick a supplier.');
  found(await first(c, 'SELECT 1 FROM suppliers WHERE id = ?', sid));
  const fields = [sid, str(b.number, 60), date(b.bill_date) ?? bad('Bill date is required.'), date(b.due_date), date(b.paid_on), str(b.notes, 2000)];
  if (bid) {
    found(await first(c, 'SELECT 1 FROM bills WHERE id = ?', bid));
    await run(c, 'UPDATE bills SET supplier_id = ?, number = ?, bill_date = ?, due_date = ?, paid_on = ?, notes = ? WHERE id = ?', ...fields, bid);
  } else bid = await insert(c, 'INSERT INTO bills (supplier_id, number, bill_date, due_date, paid_on, notes) VALUES (?, ?, ?, ?, ?, ?)', ...fields);

  const lines: any[] = Array.isArray(b.lines) ? b.lines.slice(0, 300) : [];
  const stmts = [db(c).prepare('DELETE FROM bill_lines WHERE bill_id = ?').bind(bid)];
  for (const [i, l] of lines.entries()) {
    const desc = str(l.description, 300);
    if (!desc) continue;
    const partId = num(l.part_id), price = cents(l.unit_price_cents);
    let pid = num(l.project_id), tid = num(l.task_id);
    if (tid) {
      const k = found(await first(c, 'SELECT project_id FROM tasks WHERE id = ?', tid));
      pid = k.project_id;
    }
    stmts.push(db(c).prepare('INSERT INTO bill_lines (bill_id, part_id, description, qty, unit, unit_price_cents, project_id, task_id, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(bid, partId, desc, num(l.qty) ?? 1, str(l.unit, 20), price, pid, tid, i));
    // keep the supplier's price list up to date from what they actually charged
    if (partId && b.update_prices !== false) {
      const p = await first(c, 'SELECT price_cents FROM supplier_parts WHERE id = ? AND supplier_id = ?', partId, sid);
      if (p && p.price_cents !== price && price > 0) {
        stmts.push(db(c).prepare(`UPDATE supplier_parts SET price_cents = ?, price_updated_at = datetime('now') WHERE id = ?`).bind(price, partId));
        stmts.push(db(c).prepare('INSERT INTO part_price_history (part_id, price_cents, source) VALUES (?, ?, ?)').bind(partId, price, `bill ${str(b.number, 60) ?? `#${bid}`}`));
      }
    }
  }
  await db(c).batch(stmts);
  return bid;
}

app.post('/api/bills', requireAdmin, async (c) => c.json({ id: await saveBill(c, null, await body(c)) }));
app.put('/api/bills/:id', requireAdmin, async (c) => c.json({ id: await saveBill(c, id(c), await body(c)) }));
app.post('/api/bills/:id/paid', requireAdmin, async (c) => {
  const b = await body(c);
  await run(c, 'UPDATE bills SET paid_on = ? WHERE id = ?', b.paid === false ? null : date(b.paid_on) ?? new Date().toISOString().slice(0, 10), id(c));
  return c.json({ ok: true });
});
app.delete('/api/bills/:id', requireAdmin, async (c) => {
  const bid = id(c);
  const photos = await all(c, 'SELECT key FROM photos WHERE bill_id = ?', bid);
  for (const p of photos) await c.env.PHOTOS.delete(p.key);
  await run(c, 'DELETE FROM bills WHERE id = ?', bid);
  return c.json({ ok: true });
});

// ---------- home (owner) ----------
app.get('/api/summary', requireAdmin, async (c) => {
  const quotes = await first(c, `SELECT COUNT(*) AS n, COALESCE(SUM(${quoteTotal}), 0) AS cents FROM quotes q WHERE status IN ('draft', 'sent')`);
  const won = await first(c, `SELECT COUNT(*) AS n FROM quotes WHERE status = 'won' AND decided_on >= date('now', '-90 days')`);
  const lost = await first(c, `SELECT COUNT(*) AS n FROM quotes WHERE status = 'lost' AND decided_on >= date('now', '-90 days')`);
  const bills = await first(c, `SELECT COUNT(*) AS n, COALESCE(SUM(${billTotal}), 0) AS cents,
      SUM(CASE WHEN due_date < date('now') THEN 1 ELSE 0 END) AS overdue FROM bills b WHERE paid_on IS NULL`);
  const active = await first(c, `SELECT COUNT(*) AS n FROM projects WHERE status = 'active' AND is_shop = 0`);
  const running = await all(c, `${timeSelect} WHERE t.ended_at IS NULL ORDER BY t.started_at`);
  return c.json({ open_quotes: quotes, won_90: won.n, lost_90: lost.n, unpaid_bills: bills, active_projects: active.n, clocked_in: running });
});

// ---------- reports (owner) ----------
const TZ = 'America/Denver';
const monthKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' });
/** The UTC moment a shop day (Mountain time) starts. */
function dayStart(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  for (const h of [6, 7, 5, 8]) {
    const t = new Date(Date.UTC(y, m - 1, d, h));
    if (t.toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }) === '0') return t.toISOString();
  }
  return new Date(Date.UTC(y, m - 1, d, 7)).toISOString();
}
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Time worked between two shop days, with who, rate, and what kind of time. */
const timeRows = (c: Ctx, from: string, to: string) => all(c, `SELECT t.user_id, COALESCE(u.name, u.email) AS name, u.hourly_cost_cents AS rate, t.started_at,
    ${minutesSql} AS minutes, p.is_shop, COALESCE(k.billable, 1) AS billable
  FROM time_entries t JOIN users u ON u.id = t.user_id JOIN projects p ON p.id = t.project_id LEFT JOIN tasks k ON k.id = t.task_id
  WHERE t.started_at >= ? AND t.started_at < ?`, dayStart(from), dayStart(to));

async function periodStats(c: Ctx, from: string, to: string) {
  const sales = await first(c, `SELECT COUNT(*) AS n, COALESCE(SUM(${quoteTotal}), 0) AS cents FROM quotes q WHERE status = 'won' AND decided_on >= ? AND decided_on < ?`, from, to);
  const lost = await first(c, `SELECT COUNT(*) AS n FROM quotes WHERE status = 'lost' AND decided_on >= ? AND decided_on < ?`, from, to);
  const sent = await first(c, `SELECT COUNT(*) AS n FROM quotes WHERE sent_on >= ? AND sent_on < ?`, from, to);
  const spend = await first(c, `SELECT COALESCE(SUM(${billTotal}), 0) AS cents FROM bills b WHERE bill_date >= ? AND bill_date < ?`, from, to);
  const finished = await all(c, `SELECT id, name, customer_name, completed_on, price_cents FROM projects WHERE is_shop = 0 AND status = 'done' AND completed_on >= ? AND completed_on < ? ORDER BY completed_on DESC`, from, to);
  for (const p of finished) {
    const m = await projectMoney(c, p.id);
    Object.assign(p, { cost_cents: m.cost_cents, hours: m.hours, profit_cents: p.price_cents - m.cost_cents,
      // what the shop earned for each hour of work, after parts and outside shops
      per_hour_cents: m.hours > 0 ? Math.round((p.price_cents - m.parts_cents - m.outsourced_cents) / m.hours) : null });
  }
  const rows = await timeRows(c, from, to);
  const h = { hours: 0, billable: 0, nonbillable: 0, shop: 0, labor_cents: 0, shop_cents: 0 };
  for (const r of rows) {
    const hrs = r.minutes / 60, cost = hrs * r.rate;
    h.hours += hrs; h.labor_cents += cost;
    if (r.is_shop) { h.shop += hrs; h.shop_cents += cost; } else if (r.billable) h.billable += hrs; else h.nonbillable += hrs;
  }
  const price = finished.reduce((t: number, p: any) => t + p.price_cents, 0), profit = finished.reduce((t: number, p: any) => t + p.profit_cents, 0);
  const workedHours = finished.reduce((t: number, p: any) => t + p.hours, 0);
  const earned = finished.filter((p: any) => p.per_hour_cents != null).reduce((t: number, p: any) => t + p.per_hour_cents * p.hours, 0);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    stats: {
      sales_cents: sales.cents, won: sales.n, lost: lost.n, sent: sent.n,
      win_rate: sales.n + lost.n ? Math.round((sales.n / (sales.n + lost.n)) * 100) : null,
      avg_job_cents: sales.n ? Math.round(sales.cents / sales.n) : null,
      finished: finished.length, finished_price_cents: price, finished_profit_cents: profit,
      margin: price ? Math.round((profit / price) * 100) : null,
      per_hour_cents: workedHours ? Math.round(earned / workedHours) : null,
      hours: r1(h.hours), billable_hours: r1(h.billable), nonbillable_hours: r1(h.nonbillable), shop_hours: r1(h.shop),
      billable_pct: h.hours ? Math.round((h.billable / h.hours) * 100) : null,
      labor_cents: Math.round(h.labor_cents), shop_cost_cents: Math.round(h.shop_cents), spend_cents: spend.cents,
    },
    finished, rows,
  };
}

app.get('/api/reports', requireAdmin, async (c) => {
  const from = date(c.req.query('from')) ?? bad('Pick a start date.'), to = date(c.req.query('to')) ?? bad('Pick an end date.');
  if (to <= from) bad('The end has to be after the start.');
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  if (days > 800) bad('Pick two years or less.');
  const prevFrom = addDays(from, -days);
  const [now, before] = [await periodStats(c, from, to), await periodStats(c, prevFrom, from)];

  // people: hours by kind in this period
  const people = new Map<number, any>();
  for (const r of now.rows as any[]) {
    const p = people.get(r.user_id) ?? { user_id: r.user_id, name: r.name, hours: 0, billable_hours: 0, nonbillable_hours: 0, shop_hours: 0, labor_cents: 0 };
    const hrs = r.minutes / 60;
    p.hours += hrs; p.labor_cents += hrs * r.rate;
    if (r.is_shop) p.shop_hours += hrs; else if (r.billable) p.billable_hours += hrs; else p.nonbillable_hours += hrs;
    people.set(r.user_id, p);
  }
  const r1 = (x: number) => Math.round(x * 10) / 10;

  // the last 12 months (by shop month), whatever the period
  const thisMonth = shopDay().slice(0, 7) + '-01';
  const startMonth = (() => { const [y, m] = thisMonth.split('-').map(Number); const d = new Date(Date.UTC(y, m - 12, 1)); return d.toISOString().slice(0, 10); })();
  const months: string[] = [];
  for (let i = 0; i < 12; i++) { const [y, m] = startMonth.split('-').map(Number); months.push(new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 7)); }
  const monthly = new Map(months.map((m) => [m, { month: m, sales_cents: 0, labor_cents: 0, bills_cents: 0 }]));
  const endDay = addDays(shopDay(), 1);
  for (const r of await all(c, `SELECT substr(decided_on, 1, 7) AS m, SUM(${quoteTotal}) AS cents FROM quotes q WHERE status = 'won' AND decided_on >= ? AND decided_on < ? GROUP BY m`, startMonth, endDay))
    if (monthly.has(r.m)) monthly.get(r.m)!.sales_cents = r.cents;
  for (const r of await all(c, `SELECT substr(bill_date, 1, 7) AS m, SUM(${billTotal}) AS cents FROM bills b WHERE bill_date >= ? AND bill_date < ? GROUP BY m`, startMonth, endDay))
    if (monthly.has(r.m)) monthly.get(r.m)!.bills_cents = r.cents;
  for (const r of await timeRows(c, startMonth, endDay) as any[]) {
    const m = monthly.get(monthKey.format(new Date(r.started_at)));
    if (m) m.labor_cents += (r.minutes / 60) * r.rate;
  }

  // open jobs: are they on budget?
  const active = await all(c, `SELECT id, name, customer_name, status, due_on, price_cents,
      (SELECT COALESCE(SUM(est_hours), 0) FROM tasks k WHERE k.project_id = p.id AND k.kind = 'shop') AS est_hours
    FROM projects p WHERE is_shop = 0 AND status != 'done' ORDER BY due_on IS NULL, due_on, id`);
  for (const p of active) { const m = await projectMoney(c, p.id); Object.assign(p, { cost_cents: m.cost_cents, hours: m.hours }); }

  const group = (col: string) => all(c, `SELECT ${col} AS name, COUNT(*) AS won, SUM(${quoteTotal}) AS cents FROM quotes q
    WHERE status = 'won' AND ${col} IS NOT NULL AND decided_on >= ? AND decided_on < ? GROUP BY lower(${col}) ORDER BY cents DESC LIMIT 10`, from, to);

  return c.json({
    period: { from, to }, previous: { from: prevFrom, to: from },
    now: now.stats, before: before.stats,
    pipeline: await first(c, `SELECT COUNT(*) AS n, COALESCE(SUM(${quoteTotal}), 0) AS cents FROM quotes q WHERE status IN ('draft', 'sent')`),
    unpaid: await first(c, `SELECT COUNT(*) AS n, COALESCE(SUM(${billTotal}), 0) AS cents, COALESCE(SUM(CASE WHEN due_date < ? THEN 1 ELSE 0 END), 0) AS overdue FROM bills b WHERE paid_on IS NULL`, shopDay()),
    monthly: [...monthly.values()].map((m) => ({ ...m, labor_cents: Math.round(m.labor_cents) })),
    finished: now.finished, active,
    people: [...people.values()].map((p) => ({ ...p, hours: r1(p.hours), billable_hours: r1(p.billable_hours), nonbillable_hours: r1(p.nonbillable_hours), shop_hours: r1(p.shop_hours), labor_cents: Math.round(p.labor_cents) }))
      .sort((a, b) => b.hours - a.hours),
    suppliers: await all(c, `SELECT s.id, s.name, COUNT(*) AS bills, SUM(${billTotal}) AS cents FROM bills b JOIN suppliers s ON s.id = b.supplier_id
      WHERE b.bill_date >= ? AND b.bill_date < ? GROUP BY s.id ORDER BY cents DESC LIMIT 10`, from, to),
    customers: await group('customer_name'),
    contractors: await group('gc_name'),
  });
});

// ---------- AI connector (Claude etc.) ----------
connector(app);

app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));

// Everything else is the web app's files.
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

// The old workers.dev address sends everyone to the shop's own address.
export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(req.url);
    if (env.CANONICAL_HOST && url.hostname.endsWith('.workers.dev')) {
      url.protocol = 'https:'; url.hostname = env.CANONICAL_HOST; url.port = '';
      return Response.redirect(url.toString(), req.method === 'GET' || req.method === 'HEAD' ? 301 : 308);
    }
    return app.fetch(req, env, ctx);
  },
};
export { app };
