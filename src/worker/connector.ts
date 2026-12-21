// The AI connector: lets an owner connect Claude (or another AI app that speaks MCP) to the shop app.
//
// How it works:
//  1. The AI app finds our sign-in details at /.well-known/... and registers itself at /oauth/register.
//  2. The owner is sent to /oauth/authorize, signs in with Google if needed, and presses Allow.
//  3. The AI app swaps the one-time code for tokens at /oauth/token (PKCE required).
//  4. It calls tools at /mcp with its token. Each tool calls our own /api routes as that owner, so every rule
//     the app already has (checks, permissions) applies. No tool deletes anything.
// Owners see and turn off connections on the Team page.
import type { Hono } from 'hono';
import { cors } from 'hono/cors';
import { b64url, currentUser, randomId, requireAdmin, type Ctx, type Env, type User } from './auth';

type App = Hono<{ Bindings: Env; Variables: { user: User } }>;

const ACCESS_SECONDS = 3600;
const REFRESH_DAYS = 60;
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const sha256 = async (s: string) => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const origin = (c: Ctx) => new URL(c.req.url).origin;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Where an AI app may send the owner back to after Allow: Claude on the web and desktop, or a program on this computer. */
export function allowedRedirect(u: unknown) {
  try {
    const x = new URL(String(u));
    if (x.hash || x.username || x.password) return false;
    if (x.protocol === 'https:' && ['claude.ai', 'claude.com'].includes(x.hostname)) return true;
    return x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname);
  } catch { return false; }
}

interface Client { id: string; name: string | null; redirect_uris: string; secret_hash: string | null }
const getClient = (c: Ctx, id: unknown) =>
  c.env.DB.prepare('SELECT * FROM oauth_clients WHERE id = ?').bind(String(id ?? '')).first<Client>();
const clientName = (cl: Client) => (cl.name ?? '').trim().slice(0, 60) || 'An AI app';

// ---------- the Allow page ----------
function page(c: Ctx, title: string, inner: string, status: 200 | 400 | 403 = 200) {
  return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Greenhaven Studios</title><link rel="icon" href="/favicon.png">
<style>
body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:#f5f5f2;color:#1f2a24;font-size:15px;line-height:1.5}
main{max-width:440px;margin:48px auto;padding:0 16px}
.card{background:#fff;border:1px solid #e3e5e0;border-radius:12px;padding:28px}
img{display:block;width:150px;margin:0 auto 20px}
h1{color:#23422f;font-size:20px;margin:0 0 12px}
ul{padding-left:20px;margin:12px 0}
.muted{color:#68716b;font-size:13.5px}
.row{display:flex;gap:10px;margin-top:22px}
button{font:inherit;font-weight:600;border-radius:8px;padding:10px 18px;cursor:pointer;border:1px solid #d6d9d3;background:#fff;color:#1f2a24}
button.primary{background:#2f6b4a;border-color:#2f6b4a;color:#fff}
button.primary:hover{background:#285c40}
</style></head><body><main><img src="/logo-lockup.png" alt="Greenhaven Studios"><div class="card"><h1>${esc(title)}</h1>${inner}</div></main></body></html>`, status);
}

async function authorizeGet(c: Ctx) {
  const q = c.req.query();
  const cl = await getClient(c, q.client_id);
  if (!cl || !JSON.parse(cl.redirect_uris).includes(q.redirect_uri))
    return page(c, "This link doesn't work", '<p>Remove the connector in your AI app and add it again.</p>', 400);
  if (q.response_type !== 'code' || !q.code_challenge || (q.code_challenge_method ?? 'plain') !== 'S256')
    return page(c, "This link doesn't work", '<p>The AI app asked in a way we don\'t support. Remove the connector and add it again.</p>', 400);
  const u = await currentUser(c);
  if (!u) {
    const url = new URL(c.req.url);
    return c.redirect(`/auth/google?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  if (u.role !== 'admin') return page(c, 'Only owners can connect an AI', '<p>Ask the owner if you need this.</p><p><a href="/">Back to the app</a></p>', 403);
  const name = clientName(cl);
  const back = new URL(q.redirect_uri).host;
  const hidden = ['client_id', 'redirect_uri', 'state', 'code_challenge'].map((k) => `<input type="hidden" name="${k}" value="${esc(q[k])}">`).join('');
  return page(c, `Connect ${name}?`, `
<p><b>${esc(name)}</b> wants to work in Greenhaven Studios as you (${esc(u.name ?? u.email)}). It will be able to:</p>
<ul><li>See projects, quotes, bills, suppliers, prices and time</li><li>Add and change them</li></ul>
<p>It can't delete anything, or change who's on the team. You can turn it off any time on the Team page.</p>
<p class="muted">After you allow it, you go back to ${esc(back)}.</p>
<form method="post" action="/oauth/authorize">${hidden}
<div class="row"><button class="primary" name="action" value="allow">Allow</button><button name="action" value="deny">Cancel</button></div></form>`);
}

async function authorizePost(c: Ctx) {
  // only our own Allow page can post here
  if (c.req.header('Origin') !== origin(c)) return page(c, 'Blocked', '<p>Try again from the app.</p>', 403);
  const f = await c.req.parseBody();
  const cl = await getClient(c, f.client_id);
  const redirect = String(f.redirect_uri ?? '');
  if (!cl || !JSON.parse(cl.redirect_uris).includes(redirect)) return page(c, "This link doesn't work", '<p>Add the connector again.</p>', 400);
  const u = await currentUser(c);
  if (!u || u.role !== 'admin') return page(c, 'Only owners can connect an AI', '<p>Sign in as an owner.</p>', 403);
  const back = new URL(redirect);
  if (f.state) back.searchParams.set('state', String(f.state));
  back.searchParams.set('iss', origin(c));
  if (f.action !== 'allow') {
    back.searchParams.set('error', 'access_denied');
    return c.redirect(back.toString());
  }
  const code = randomId(32);
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM oauth_codes WHERE expires_at < datetime('now')`),
    c.env.DB.prepare(`INSERT INTO oauth_codes (hash, client_id, user_id, redirect_uri, challenge, expires_at) VALUES (?, ?, ?, ?, ?, datetime('now', '+5 minutes'))`)
      .bind(await sha256(code), cl.id, u.id, redirect, String(f.code_challenge ?? '')),
  ]);
  back.searchParams.set('code', code);
  return c.redirect(back.toString());
}

// ---------- registration and tokens ----------
const oauthError = (c: Ctx, error: string, description: string, status: 400 | 401 = 400) =>
  c.json({ error, error_description: description }, status, { 'Cache-Control': 'no-store' });

async function register(c: Ctx) {
  const b: any = await c.req.json().catch(() => ({}));
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 10) return oauthError(c, 'invalid_redirect_uri', 'Give one to ten redirect_uris.');
  if (!uris.every(allowedRedirect)) return oauthError(c, 'invalid_redirect_uri', 'Only Claude (claude.ai, claude.com) or a program on this computer (localhost) can connect.');
  const method = ['client_secret_post', 'client_secret_basic'].includes(b.token_endpoint_auth_method) ? b.token_endpoint_auth_method : 'none';
  const id = randomId(16), secret = method === 'none' ? null : randomId(32);
  const name = typeof b.client_name === 'string' ? b.client_name.slice(0, 100) : null;
  await c.env.DB.prepare('INSERT INTO oauth_clients (id, name, redirect_uris, secret_hash) VALUES (?, ?, ?, ?)')
    .bind(id, name, JSON.stringify(uris), secret ? await sha256(secret) : null).run();
  return c.json({
    client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris,
    token_endpoint_auth_method: method, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
  }, 201);
}

async function issueTokens(c: Ctx, connectionId: number) {
  const access = `gha_${randomId(32)}`, refresh = `ghr_${randomId(32)}`;
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM ai_tokens WHERE expires_at < datetime('now')`),
    c.env.DB.prepare(`INSERT INTO ai_tokens (hash, connection_id, kind, expires_at) VALUES (?, ?, 'access', datetime('now', '+${ACCESS_SECONDS} seconds'))`).bind(await sha256(access), connectionId),
    c.env.DB.prepare(`INSERT INTO ai_tokens (hash, connection_id, kind, expires_at) VALUES (?, ?, 'refresh', datetime('now', '+${REFRESH_DAYS} days'))`).bind(await sha256(refresh), connectionId),
  ]);
  return c.json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: 'shop' }, 200,
    { 'Cache-Control': 'no-store', Pragma: 'no-cache' });
}

async function token(c: Ctx) {
  const type = c.req.header('Content-Type') ?? '';
  const f: Record<string, any> = type.includes('application/json') ? await c.req.json().catch(() => ({})) : await c.req.parseBody().catch(() => ({}));
  let clientId = f.client_id ? String(f.client_id) : '', secret = f.client_secret ? String(f.client_secret) : '';
  const basic = c.req.header('Authorization')?.match(/^Basic\s+(.+)$/i);
  if (basic) {
    try {
      const [id, s] = atob(basic[1]).split(':');
      clientId = decodeURIComponent(id); secret = decodeURIComponent(s ?? '');
    } catch { return oauthError(c, 'invalid_client', 'Bad client login.', 401); }
  }
  const cl = await getClient(c, clientId);
  if (!cl) return oauthError(c, 'invalid_client', 'Unknown app. Add the connector again.', 401);
  if (cl.secret_hash && (await sha256(secret)) !== cl.secret_hash) return oauthError(c, 'invalid_client', 'Bad client login.', 401);
  const db = c.env.DB;

  if (f.grant_type === 'authorization_code') {
    const hash = await sha256(String(f.code ?? ''));
    const code = await db.prepare(`SELECT * FROM oauth_codes WHERE hash = ? AND expires_at > datetime('now')`).bind(hash).first<any>();
    if (!code || code.client_id !== cl.id) return oauthError(c, 'invalid_grant', 'That code is wrong or expired.');
    if (f.redirect_uri && f.redirect_uri !== code.redirect_uri) return oauthError(c, 'invalid_grant', 'redirect_uri does not match.');
    if (!f.code_verifier || (await sha256(String(f.code_verifier))) !== code.challenge) return oauthError(c, 'invalid_grant', 'code_verifier does not match.');
    // single use: whoever deletes it first gets the tokens
    const del = await db.prepare('DELETE FROM oauth_codes WHERE hash = ?').bind(hash).run();
    if (!del.meta.changes) return oauthError(c, 'invalid_grant', 'That code was already used.');
    const user = await db.prepare(`SELECT role FROM users WHERE id = ?`).bind(code.user_id).first<{ role: string }>();
    if (user?.role !== 'admin') return oauthError(c, 'invalid_grant', 'Only owners can connect an AI.');
    const conn = await db.prepare('INSERT INTO ai_connections (user_id, client_id, client_name) VALUES (?, ?, ?)').bind(code.user_id, cl.id, clientName(cl)).run();
    return issueTokens(c, Number(conn.meta.last_row_id));
  }

  if (f.grant_type === 'refresh_token') {
    const hash = await sha256(String(f.refresh_token ?? ''));
    const t = await db.prepare(`SELECT t.connection_id, a.client_id FROM ai_tokens t JOIN ai_connections a ON a.id = t.connection_id
        JOIN users u ON u.id = a.user_id
      WHERE t.hash = ? AND t.kind = 'refresh' AND t.expires_at > datetime('now') AND a.revoked_at IS NULL AND u.role = 'admin'`).bind(hash).first<any>();
    if (!t || t.client_id !== cl.id) return oauthError(c, 'invalid_grant', 'That refresh token is wrong, expired or turned off.');
    // each refresh token works once; a new one comes back with the new access token
    const del = await db.prepare('DELETE FROM ai_tokens WHERE hash = ?').bind(hash).run();
    if (!del.meta.changes) return oauthError(c, 'invalid_grant', 'That refresh token was already used.');
    return issueTokens(c, t.connection_id);
  }
  return oauthError(c, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
}

/** The owner behind a connector's access token, or null. */
async function tokenUser(c: Ctx): Promise<User | null> {
  const m = c.req.header('Authorization')?.match(/^Bearer\s+(\S+)$/i);
  if (!m) return null;
  const row = await c.env.DB.prepare(`SELECT u.id, u.email, u.name, u.role, u.hourly_cost_cents, a.id AS connection_id
      FROM ai_tokens t JOIN ai_connections a ON a.id = t.connection_id JOIN users u ON u.id = a.user_id
    WHERE t.hash = ? AND t.kind = 'access' AND t.expires_at > datetime('now') AND a.revoked_at IS NULL`).bind(await sha256(m[1])).first<any>();
  if (!row || row.role !== 'admin') return null;
  await c.env.DB.prepare(`UPDATE ai_connections SET last_used_at = datetime('now')
    WHERE id = ? AND (last_used_at IS NULL OR last_used_at < datetime('now', '-10 minutes'))`).bind(row.connection_id).run();
  const { connection_id, ...u } = row;
  return u as User;
}

// ---------- tools ----------
class ToolError extends Error {}
type Call = (method: string, path: string, body?: unknown) => Promise<any>;
type Args = Record<string, any>;
interface Tool { name: string; description: string; inputSchema: any; write?: boolean; run: (a: Args, api: Call) => Promise<unknown> }

/** Money goes in and out of tools in dollars; the app keeps cents. */
const toCents = (v: unknown) => (v === undefined ? undefined : v === null || v === '' ? null : Math.round(Number(v) * 100));
function dollars(x: any): any {
  if (Array.isArray(x)) return x.map(dollars);
  if (!x || typeof x !== 'object') return x;
  const out: any = {};
  for (const [k, v] of Object.entries(x)) {
    if (k === 'cents' && typeof v === 'number') out.amount = v / 100;
    else if (k.endsWith('_cents') && (typeof v === 'number' || v === null)) out[k.slice(0, -6)] = v === null ? null : (v as number) / 100;
    else out[k] = dollars(v);
  }
  return out;
}
/** Copies the given keys from a to b, turning dollar keys into the app's cents keys. */
function pick(a: Args, keys: string[], money: string[] = []) {
  const b: Args = {};
  for (const k of keys) if (a[k] !== undefined) b[k] = a[k];
  for (const k of money) if (a[k] !== undefined) b[`${k}_cents`] = toCents(a[k]);
  return b;
}

const S = {
  id: (what: string) => ({ type: 'integer', description: `The ${what} id.` }),
  str: (description: string) => ({ type: 'string', description }),
  date: (description: string) => ({ type: 'string', description: `${description} (YYYY-MM-DD)` }),
  money: (description: string) => ({ type: 'number', description: `${description}, in US dollars` }),
  num: (description: string) => ({ type: 'number', description }),
  bool: (description: string) => ({ type: 'boolean', description }),
  enum: (values: string[], description: string) => ({ type: 'string', enum: values, description }),
};
const obj = (properties: Args, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });

const JOB = {
  customer_name: S.str('Customer name'), customer_email: S.str('Customer email'), customer_phone: S.str('Customer phone'),
  address: S.str('Job address'), gc_name: S.str('General contractor, when the shop is a subcontractor'),
  gc_phone: S.str("General contractor's phone"), gc_email: S.str("General contractor's email"),
};
const JOB_KEYS = Object.keys(JOB);
const PROJECT = { name: S.str('Project name'), ...JOB, status: S.enum(['planned', 'active', 'on_hold', 'done'], 'Project status'),
  price: S.money('What the customer pays'), due_on: S.date('Due date'), notes: S.str('Notes') };
const PROJECT_KEYS = ['name', ...JOB_KEYS, 'status', 'due_on', 'notes'];
const LINE = obj({
  kind: S.enum(['labor', 'material', 'outsourced', 'other'], 'labor lines become shop tasks and outsourced lines become sent-out tasks when the quote is won'),
  description: S.str('What it is'), qty: S.num('Amount (default 1)'), unit: S.str('Unit, like hrs, bf, each, sheet'), unit_price: S.money('Price per unit'),
}, ['description']);
const TASK = { name: S.str('Task name'), kind: S.enum(['shop', 'outsourced'], 'shop = done in the shop; outsourced = sent to an outside shop'),
  supplier_id: S.id('outside shop (supplier) for an outsourced task'), est_hours: S.num('Estimated hours'), est_cost: S.money('Estimated cost of an outsourced task'),
  status: S.enum(['todo', 'doing', 'done'], 'Task status'), billable: S.bool('Billable to the customer (default true). Not-billable time still counts in job cost.') };
const TASK_KEYS = ['name', 'kind', 'supplier_id', 'est_hours', 'status', 'billable'];
const SUPPLIER = { name: S.str('Supplier name'), kind: S.enum(['supplier', 'outside_shop'], 'supplier = sells parts; outside_shop = does outsourced work'),
  contact: S.str('Contact person'), phone: S.str('Phone'), email: S.str('Email'), website: S.str('Website'), notes: S.str('Notes') };
const SUPPLIER_KEYS = Object.keys(SUPPLIER);
const BILL_LINE = obj({
  description: S.str('What was bought'), qty: S.num('Amount (default 1)'), unit: S.str('Unit'), unit_price: S.money('Price per unit'),
  part_id: S.id("supplier's part (updates its price unless update_prices is false)"), project_id: S.id('project it was bought for'),
  task_id: S.id('outsourced task this pays for'),
}, ['description']);

const linesToCents = (lines: any[] | undefined) => lines?.map(({ unit_price, ...l }: any) => ({ ...l, unit_price_cents: toCents(unit_price) ?? 0 }));

const TOOLS: Tool[] = [
  { name: 'get_overview', description: 'Shop at a glance: open quotes, quotes won/lost in the last 90 days, unpaid bills, active projects and who is clocked in now.',
    inputSchema: obj({}), run: (_, api) => api('GET', '/api/summary') },

  // projects
  { name: 'list_projects', description: 'All projects with customer, status, due date, price, hours and job cost so far.',
    inputSchema: obj({ status: S.enum(['planned', 'active', 'on_hold', 'done'], 'Only this status') }),
    run: async (a, api) => (await api('GET', '/api/projects')).filter((p: any) => !a.status || p.status === a.status) },
  { name: 'get_project', description: 'One project: details, tasks (with hours), job cost, its quotes, parts used, recent time and photo captions.',
    inputSchema: obj({ project_id: S.id('project') }, ['project_id']),
    run: async (a, api) => {
      const p = await api('GET', `/api/projects/${a.project_id}`);
      const [quotes, parts, time, photos] = await Promise.all([api('GET', `/api/projects/${a.project_id}/quotes`), api('GET', `/api/projects/${a.project_id}/parts`),
        api('GET', `/api/projects/${a.project_id}/time`), api('GET', `/api/projects/${a.project_id}/photos`)]);
      return { ...p, quotes, parts_used: parts, recent_time: time.slice(0, 50), photos: photos.map((f: any) => ({ id: f.id, caption: f.caption, created_at: f.created_at })) };
    } },
  { name: 'create_project', description: 'Start a new project. Usually a project comes from winning a quote; use this for jobs without a quote.', write: true,
    inputSchema: obj(PROJECT, ['name']),
    run: (a, api) => api('POST', '/api/projects', pick(a, PROJECT_KEYS, ['price'])) },
  { name: 'update_project', description: 'Change a project. Only the fields you give change.', write: true,
    inputSchema: obj({ project_id: S.id('project'), ...PROJECT }, ['project_id']),
    run: async (a, api) => {
      const p = await api('GET', `/api/projects/${a.project_id}`);
      return api('PUT', `/api/projects/${a.project_id}`, { ...p, ...pick(a, PROJECT_KEYS, ['price']) });
    } },
  { name: 'add_task', description: 'Add a task to a project.', write: true,
    inputSchema: obj({ project_id: S.id('project'), ...TASK }, ['project_id', 'name']),
    run: (a, api) => api('POST', `/api/projects/${a.project_id}/tasks`, pick(a, TASK_KEYS, ['est_cost'])) },
  { name: 'update_task', description: 'Change a task (name, status, estimate, billable...). Only the fields you give change.', write: true,
    inputSchema: obj({ task_id: S.id('task'), ...TASK }, ['task_id']),
    run: (a, api) => api('PUT', `/api/tasks/${a.task_id}`, pick(a, TASK_KEYS, ['est_cost'])) },
  { name: 'add_part_used', description: 'Record a part pulled from shop stock for a project. Give part_id (from search_parts) or a description.', write: true,
    inputSchema: obj({ project_id: S.id('project'), part_id: S.id('supplier part'), description: S.str('What it is, if not a known part'),
      qty: S.num('Amount (default 1)'), unit: S.str('Unit'), unit_cost: S.money("Cost per unit (defaults to the part's price)"), used_on: S.date('Day used (default today)') }, ['project_id']),
    run: (a, api) => api('POST', `/api/projects/${a.project_id}/parts`, pick(a, ['part_id', 'description', 'qty', 'unit', 'used_on'], ['unit_cost'])) },

  // quotes
  { name: 'list_quotes', description: 'All quotes with customer, status, total and project.',
    inputSchema: obj({ status: S.enum(['draft', 'sent', 'won', 'lost'], 'Only this status') }),
    run: async (a, api) => (await api('GET', '/api/quotes')).filter((q: any) => !a.status || q.status === a.status) },
  { name: 'get_quote', description: 'One quote with its lines.', inputSchema: obj({ quote_id: S.id('quote') }, ['quote_id']),
    run: (a, api) => api('GET', `/api/quotes/${a.quote_id}`) },
  { name: 'create_quote', write: true,
    description: 'Make a quote. For an existing project give project_id (customer details come from the project). For a new job give title (the project name) and customer_name.',
    inputSchema: obj({ project_id: S.id('existing project this quote is for'), title: S.str('Project name, for a new project'), ...JOB,
      status: S.enum(['draft', 'sent'], 'Default draft'), sent_on: S.date('Day it was sent'), notes: S.str('Notes'), lines: { type: 'array', items: LINE } }),
    run: (a, api) => api('POST', '/api/quotes', { ...pick(a, ['project_id', 'title', ...JOB_KEYS, 'status', 'sent_on', 'notes']), lines: linesToCents(a.lines) ?? [] }) },
  { name: 'update_quote', write: true,
    description: 'Change a quote. Only the fields you give change. If you give lines, they replace all of its lines. Use mark_quote_won when the customer says yes.',
    inputSchema: obj({ quote_id: S.id('quote'), title: S.str('Title'), ...JOB, status: S.enum(['draft', 'sent', 'lost'], 'Status'),
      sent_on: S.date('Day it was sent'), decided_on: S.date('Day the customer decided'), notes: S.str('Notes'), lines: { type: 'array', items: LINE } }, ['quote_id']),
    run: async (a, api) => {
      const q = await api('GET', `/api/quotes/${a.quote_id}`);
      return api('PUT', `/api/quotes/${a.quote_id}`, { ...q, ...pick(a, ['title', ...JOB_KEYS, 'status', 'sent_on', 'decided_on', 'notes']), lines: linesToCents(a.lines) ?? q.lines });
    } },
  { name: 'mark_quote_won', write: true,
    description: 'The customer said yes. Adds the quote to its project (or makes a new project) and turns labor and outsourced lines into tasks. Returns the project id.',
    inputSchema: obj({ quote_id: S.id('quote') }, ['quote_id']), run: (a, api) => api('POST', `/api/quotes/${a.quote_id}/win`) },
  { name: 'list_contractors', description: 'General contractors used before, with their phone and email.', inputSchema: obj({}),
    run: (_, api) => api('GET', '/api/contractors') },

  // suppliers and parts
  { name: 'list_suppliers', description: 'Suppliers and outside shops, with part counts and unpaid bills.', inputSchema: obj({}),
    run: (_, api) => api('GET', '/api/suppliers') },
  { name: 'get_supplier', description: 'One supplier with contact info, its parts and prices, and recent bills.',
    inputSchema: obj({ supplier_id: S.id('supplier') }, ['supplier_id']), run: (a, api) => api('GET', `/api/suppliers/${a.supplier_id}`) },
  { name: 'create_supplier', write: true, description: 'Add a supplier or outside shop.', inputSchema: obj(SUPPLIER, ['name']),
    run: (a, api) => api('POST', '/api/suppliers', pick(a, SUPPLIER_KEYS)) },
  { name: 'update_supplier', write: true, description: 'Change a supplier. Only the fields you give change.',
    inputSchema: obj({ supplier_id: S.id('supplier'), ...SUPPLIER, archived: S.bool('Hide this supplier') }, ['supplier_id']),
    run: async (a, api) => {
      const s = await api('GET', `/api/suppliers/${a.supplier_id}`);
      return api('PUT', `/api/suppliers/${a.supplier_id}`, { ...s, ...pick(a, [...SUPPLIER_KEYS, 'archived']) });
    } },
  { name: 'search_parts', description: "Search every supplier's parts by name, part number or supplier name. Cheapest first for each name.",
    inputSchema: obj({ query: S.str('Words to look for (empty = everything, up to 200)') }),
    run: (a, api) => api('GET', `/api/parts?q=${encodeURIComponent(a.query ?? '')}`) },
  { name: 'add_supplier_part', write: true, description: "Add a part to a supplier's price list.",
    inputSchema: obj({ supplier_id: S.id('supplier'), name: S.str('Part name'), sku: S.str("Supplier's part number"), unit: S.str('Sold by (each, bf, sheet...)'), price: S.money('Price per unit') }, ['supplier_id', 'name', 'price']),
    run: (a, api) => api('POST', `/api/suppliers/${a.supplier_id}/parts`, pick(a, ['name', 'sku', 'unit'], ['price'])) },
  { name: 'update_supplier_part', write: true, description: "Change a supplier's part or its price (the old price is kept in its history). Only the fields you give change.",
    inputSchema: obj({ part_id: S.id('part'), name: S.str('Part name'), sku: S.str("Supplier's part number"), unit: S.str('Sold by'), price: S.money('Price per unit'), archived: S.bool('Hide this part') }, ['part_id']),
    run: (a, api) => api('PUT', `/api/parts/${a.part_id}`, pick(a, ['name', 'sku', 'unit', 'archived'], ['price'])) },
  { name: 'get_part_price_history', description: "A part's past prices.", inputSchema: obj({ part_id: S.id('part') }, ['part_id']),
    run: (a, api) => api('GET', `/api/parts/${a.part_id}/history`) },

  // bills
  { name: 'list_bills', description: 'Bills from suppliers, unpaid first, with totals and projects.',
    inputSchema: obj({ unpaid_only: S.bool('Only unpaid bills') }),
    run: async (a, api) => (await api('GET', '/api/bills')).filter((b: any) => !a.unpaid_only || !b.paid_on) },
  { name: 'get_bill', description: 'One bill with its lines.', inputSchema: obj({ bill_id: S.id('bill') }, ['bill_id']),
    run: (a, api) => api('GET', `/api/bills/${a.bill_id}`) },
  { name: 'create_bill', write: true,
    description: "Log a bill from a supplier. Lines can point at a project (parts bought for the job) or an outsourced task (what an outside shop charged). Lines with part_id update that part's price unless update_prices is false.",
    inputSchema: obj({ supplier_id: S.id('supplier'), number: S.str('Bill or invoice number'), bill_date: S.date('Bill date'), due_date: S.date('Due date'),
      paid_on: S.date('Day it was paid, if already paid'), notes: S.str('Notes'), update_prices: S.bool('Update part prices from this bill (default true)'),
      lines: { type: 'array', items: BILL_LINE } }, ['supplier_id', 'bill_date', 'lines']),
    run: (a, api) => api('POST', '/api/bills', { ...pick(a, ['supplier_id', 'number', 'bill_date', 'due_date', 'paid_on', 'notes', 'update_prices']), lines: linesToCents(a.lines) }) },
  { name: 'mark_bill_paid', write: true, description: 'Mark a bill paid.',
    inputSchema: obj({ bill_id: S.id('bill'), paid_on: S.date('Day paid (default today)') }, ['bill_id']),
    run: (a, api) => api('POST', `/api/bills/${a.bill_id}/paid`, pick(a, ['paid_on'])) },

  // time and team
  { name: 'list_time', description: 'Time entries between two times (default: the last 7 days), for everyone or one person or project.',
    inputSchema: obj({ from: S.str('Start, ISO time like 2026-12-01T00:00:00-07:00'), to: S.str('End, ISO time'), project_id: S.id('project'), user_id: S.id('person') }),
    run: (a, api) => {
      const q = new URLSearchParams({ from: a.from ?? new Date(Date.now() - 7 * 86400000).toISOString(), to: a.to ?? new Date().toISOString() });
      if (a.project_id) q.set('project_id', String(a.project_id));
      if (a.user_id) q.set('user_id', String(a.user_id));
      return api('GET', `/api/time?${q}`);
    } },
  { name: 'log_time', write: true, description: 'Add time someone worked on a project (and task). Default person: you. Times are ISO with the offset; the shop is on Mountain time.',
    inputSchema: obj({ project_id: S.id('project'), task_id: S.id('task'), started_at: S.str('Start, like 2026-12-18T08:00:00-07:00'), ended_at: S.str('End'),
      note: S.str('Note'), user_id: S.id('person (from list_team)') }, ['project_id', 'started_at', 'ended_at']),
    run: (a, api) => api('POST', '/api/time', pick(a, ['project_id', 'task_id', 'started_at', 'ended_at', 'note', 'user_id'])) },
  { name: 'list_team', description: "The people on the team, their access and cost per hour. (Changing the team is done in the app.)", inputSchema: obj({}),
    run: (_, api) => api('GET', '/api/users') },
];

const INSTRUCTIONS = `Greenhaven Studios is a woodworking shop. This connector works in its shop app as the owner who connected it.
Money is in US dollars. Dates are YYYY-MM-DD. The shop is on Mountain time (America/Denver).
Quotes become projects when won (mark_quote_won). Projects have tasks; time is logged on projects and tasks.
Bills are from suppliers; suppliers have parts with prices. Nothing can be deleted here: tell the person to do that in the app.
Look things up before changing them, and confirm big changes with the person first.`;

async function mcp(c: Ctx, app: App) {
  const unauthorized = () => c.json({ error: 'invalid_token', error_description: 'Sign in again.' }, 401,
    { 'WWW-Authenticate': `Bearer resource_metadata="${origin(c)}/.well-known/oauth-protected-resource/mcp", error="invalid_token"` });
  const user = await tokenUser(c);
  if (!user) return unauthorized();

  const env = { ...c.env, MCP_USER: user };
  const api: Call = async (method, path, body) => {
    const res = await app.fetch(new Request(origin(c) + path, {
      method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    const j: any = await res.json().catch(() => null);
    if (!res.ok) throw new ToolError(j?.error ?? `The app said ${res.status}.`);
    return j;
  };

  const handle = async (m: any): Promise<any> => {
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result });
    const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(-32600, 'Invalid request');
    if (m.id === undefined) return null; // a notification: nothing to send back
    switch (m.method) {
      case 'initialize': {
        const want = m.params?.protocolVersion;
        return reply({
          protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[1],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'greenhaven-shop', title: 'Greenhaven Studios', version: '1.0.0' },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping': return reply({});
      case 'tools/list':
        return reply({ tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema,
          annotations: { readOnlyHint: !t.write, destructiveHint: false, openWorldHint: false } })) });
      case 'tools/call': {
        const t = TOOLS.find((x) => x.name === m.params?.name);
        if (!t) return fail(-32602, `Unknown tool: ${m.params?.name}`);
        const args = m.params?.arguments ?? {};
        const missing = (t.inputSchema.required as string[]).filter((k) => args[k] === undefined || args[k] === null || args[k] === '');
        if (missing.length) return reply({ content: [{ type: 'text', text: `Missing: ${missing.join(', ')}` }], isError: true });
        try {
          const out = dollars(await t.run(args, api));
          return reply({ content: [{ type: 'text', text: JSON.stringify(out ?? { ok: true }) }] });
        } catch (e: any) {
          if (e instanceof ToolError) return reply({ content: [{ type: 'text', text: e.message }], isError: true });
          console.error(e);
          return reply({ content: [{ type: 'text', text: 'Something went wrong. Try again.' }], isError: true });
        }
      }
      default: return fail(-32601, `Method not found: ${m.method}`);
    }
  };

  const msg = await c.req.json().catch(() => undefined);
  if (msg === undefined) return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  if (Array.isArray(msg)) {
    const out = (await Promise.all(msg.map(handle))).filter(Boolean);
    return out.length ? c.json(out) : c.body(null, 202);
  }
  const out = await handle(msg);
  return out ? c.json(out) : c.body(null, 202);
}

// ---------- routes ----------
export function connector(app: App) {
  const open = cors({ origin: '*', allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Authorization', 'Content-Type', 'Mcp-Protocol-Version', 'Mcp-Session-Id'],
    exposeHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'], maxAge: 86400 });
  app.use('/.well-known/*', open);
  app.use('/oauth/token', open);
  app.use('/oauth/register', open);
  app.use('/mcp', open);

  const resource = (c: Ctx) => c.json({ resource: `${origin(c)}/mcp`, authorization_servers: [origin(c)], scopes_supported: ['shop'],
    bearer_methods_supported: ['header'], resource_name: 'Greenhaven Studios' });
  app.get('/.well-known/oauth-protected-resource', resource);
  app.get('/.well-known/oauth-protected-resource/mcp', resource);
  const server = (c: Ctx) => c.json({
    issuer: origin(c), authorization_endpoint: `${origin(c)}/oauth/authorize`, token_endpoint: `${origin(c)}/oauth/token`,
    registration_endpoint: `${origin(c)}/oauth/register`, response_types_supported: ['code'], response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'], scopes_supported: ['shop'],
    authorization_response_iss_parameter_supported: true,
  });
  app.get('/.well-known/oauth-authorization-server', server);
  app.get('/.well-known/oauth-authorization-server/mcp', server);
  app.get('/.well-known/*', (c) => c.json({ error: 'Not found.' }, 404));

  app.post('/oauth/register', (c) => register(c));
  app.get('/oauth/authorize', (c) => authorizeGet(c));
  app.post('/oauth/authorize', (c) => authorizePost(c));
  app.post('/oauth/token', (c) => token(c));
  app.post('/mcp', (c) => mcp(c, app));
  app.on(['GET', 'DELETE'], '/mcp', (c) => c.json({ error: 'Use POST.' }, 405, { Allow: 'POST' }));

  // the owner's list of connections, on the Team page (not reachable through the connector itself)
  const notFromAi = async (c: Ctx, next: () => Promise<void>) => { if (c.env.MCP_USER) return c.json({ error: 'Not allowed.' }, 403); await next(); };
  app.get('/api/connections', notFromAi, requireAdmin, async (c) =>
    c.json((await c.env.DB.prepare(`SELECT a.id, a.client_name, a.created_at, a.last_used_at, u.name AS user_name, u.email AS user_email
      FROM ai_connections a JOIN users u ON u.id = a.user_id WHERE a.revoked_at IS NULL ORDER BY a.created_at DESC`).all()).results));
  app.post('/api/connections/:id/off', notFromAi, requireAdmin, async (c) => {
    const cid = Number(c.req.param('id'));
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE ai_connections SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL`).bind(cid),
      c.env.DB.prepare('DELETE FROM ai_tokens WHERE connection_id = ?').bind(cid),
    ]);
    return c.json({ ok: true });
  });
}
