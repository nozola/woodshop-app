// The AI connector: lets an owner connect an AI assistant (Claude, Meta's Muse, or any app that speaks MCP or REST).
//
//  1. The AI app reads our sign-in details at /.well-known/... and registers itself at /oauth/register (dynamic client registration).
//  2. The owner is sent to /oauth/authorize, signs in with Google if needed, and presses Allow (choosing look-only or look-and-change).
//  3. The AI app swaps the one-time code for tokens at /oauth/token (PKCE S256 required). It can revoke them at /oauth/revoke.
//  4. It calls the same tools two ways with its access token: MCP at /mcp, or REST at /v1/tools/{name}.
// Every tool calls the app's own /api routes as that owner, so the app's checks and permissions apply. No tool deletes anything.
// Owners see and turn off connections on the Team page. See CONNECTOR.md.
import type { Hono } from 'hono';
import { cors } from 'hono/cors';
import { b64url, currentUser, randomId, requireAdmin, type Ctx, type Env, type User } from '../auth';
import { check, dollars, fromQuery, ToolError, TOOLS, type Call, type Tool } from './tools';

type App = Hono<{ Bindings: Env; Variables: { user: User } }>;

const ACCESS_SECONDS = 3600;
const REFRESH_DAYS = 60;
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SCOPES = { 'shop.read': 'See projects, quotes, bills, suppliers, prices, time and the team', 'shop.write': 'Add and change projects, tasks, quotes, bills, suppliers, prices and time' } as const;
type Scope = keyof typeof SCOPES;
const ALL_SCOPES = Object.keys(SCOPES) as Scope[];

const sha256 = async (s: string) => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const origin = (c: Ctx) => new URL(c.req.url).origin;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const isLoopback = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);
const resources = (c: Ctx) => [`${origin(c)}/mcp`, `${origin(c)}/v1`, origin(c)];

/** The scopes asked for. Nothing asked = both. The old single scope "shop" = both. */
function parseScope(s: unknown): Scope[] | null {
  const words = String(s ?? '').split(/\s+/).filter(Boolean);
  if (!words.length || words.includes('shop')) return [...ALL_SCOPES];
  const known = words.filter((w): w is Scope => w in SCOPES);
  if (!known.length) return null;
  if (known.includes('shop.write') && !known.includes('shop.read')) known.push('shop.read'); // changing things needs looking them up
  return ALL_SCOPES.filter((x) => known.includes(x));
}

/** Where an AI app may send the owner back after Allow: any https address, or a program on the same computer. */
export function allowedRedirect(u: unknown) {
  try {
    const x = new URL(String(u));
    if (x.hash || x.username || x.password) return false;
    return x.protocol === 'https:' || (x.protocol === 'http:' && isLoopback(x.hostname));
  } catch { return false; }
}

/** The connector only works over https (except on this computer, for testing). */
const httpsOnly = async (c: Ctx, next: () => Promise<void>) => {
  const u = new URL(c.req.url);
  if (u.protocol === 'http:' && !isLoopback(u.hostname)) return c.json({ error: { code: 'https_required', message: 'Use https.' } }, 400);
  await next();
};

/** Speed limit for the sign-in endpoints, per address. */
const authLimit = async (c: Ctx, next: () => Promise<void>) => {
  const key = c.req.header('CF-Connecting-IP') ?? 'local';
  if (c.env.AUTH_LIMIT && !(await c.env.AUTH_LIMIT.limit({ key })).success)
    return c.json({ error: 'slow_down', error_description: 'Too many tries. Wait a minute.' }, 429, { 'Retry-After': '60' });
  await next();
};

interface Client { id: string; name: string | null; redirect_uris: string; secret_hash: string | null }
const getClient = (c: Ctx, id: unknown) =>
  c.env.DB.prepare('SELECT * FROM oauth_clients WHERE id = ?').bind(String(id ?? '')).first<Client>();
const clientName = (cl: Client) => (cl.name ?? '').trim().slice(0, 60) || 'An AI app';
const okResource = (c: Ctx, r: unknown) => r === undefined || r === '' || resources(c).includes(String(r).replace(/\/$/, ''));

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
.muted{color:#68716b;font-size:13.5px}
.choice{display:flex;gap:10px;align-items:flex-start;border:1px solid #e3e5e0;border-radius:8px;padding:12px;margin:14px 0 0;cursor:pointer}
.choice input{width:18px;height:18px;margin:2px 0 0;accent-color:#2f6b4a}
.row{display:flex;gap:10px;margin-top:22px}
button{font:inherit;font-weight:600;border-radius:8px;padding:10px 18px;cursor:pointer;border:1px solid #d6d9d3;background:#fff;color:#1f2a24}
button.primary{background:#2f6b4a;border-color:#2f6b4a;color:#fff}
button.primary:hover{background:#285c40}
</style></head><body><main><img src="/logo-lockup.png" alt="Greenhaven Studios"><div class="card"><h1>${esc(title)}</h1>${inner}</div></main></body></html>`, status);
}
const badLink = (c: Ctx, why: string) => page(c, "This link doesn't work", `<p>${esc(why)} Remove the connector in your AI app and add it again.</p>`, 400);

async function authorizeGet(c: Ctx) {
  const q = c.req.query();
  const cl = await getClient(c, q.client_id);
  if (!cl || !JSON.parse(cl.redirect_uris).includes(q.redirect_uri)) return badLink(c, 'The app or its return address is unknown.');
  if (q.response_type !== 'code' || !q.code_challenge || (q.code_challenge_method ?? 'plain') !== 'S256') return badLink(c, "The AI app asked in a way we don't support.");
  const scopes = parseScope(q.scope);
  if (!scopes) return badLink(c, "The AI app asked for access we don't have.");
  if (!okResource(c, q.resource)) return badLink(c, 'The AI app asked for a different server.');
  const u = await currentUser(c);
  if (!u) {
    const url = new URL(c.req.url);
    return c.redirect(`/auth/google?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  if (u.role !== 'admin') return page(c, 'Only owners can connect an AI', '<p>Ask the owner if you need this.</p><p><a href="/">Back to the app</a></p>', 403);
  const name = clientName(cl);
  const back = new URL(q.redirect_uri).host;
  const hidden = ['client_id', 'redirect_uri', 'state', 'code_challenge'].map((k) => `<input type="hidden" name="${k}" value="${esc(q[k])}">`).join('')
    + `<input type="hidden" name="scope" value="${esc(scopes.join(' '))}">`;
  const write = scopes.includes('shop.write');
  return page(c, `Connect ${name}?`, `
<p><b>${esc(name)}</b> wants to work in Greenhaven Studios as you (${esc(u.name ?? u.email)}). It will be able to see projects, quotes, bills, suppliers, prices, time and the team.</p>
<form method="post" action="/oauth/authorize">${hidden}
${write ? `<label class="choice"><input type="checkbox" name="allow_changes" value="1" checked><span><b>Let it add and change things</b><br><span class="muted">Uncheck to let it only look.</span></span></label>` : ''}
<p>It can't delete anything, or change who's on the team. You can turn it off any time on the Team page.</p>
<p class="muted">After you allow it, you go back to <b>${esc(back)}</b>. Only allow this if you were connecting an AI there.</p>
<div class="row"><button class="primary" name="action" value="allow">Allow</button><button name="action" value="deny">Cancel</button></div></form>`);
}

async function authorizePost(c: Ctx) {
  // only our own Allow page can post here
  if (c.req.header('Origin') !== origin(c)) return page(c, 'Blocked', '<p>Try again from the app.</p>', 403);
  const f = await c.req.parseBody();
  const cl = await getClient(c, f.client_id);
  const redirect = String(f.redirect_uri ?? '');
  if (!cl || !JSON.parse(cl.redirect_uris).includes(redirect)) return badLink(c, 'The app or its return address is unknown.');
  const u = await currentUser(c);
  if (!u || u.role !== 'admin') return page(c, 'Only owners can connect an AI', '<p>Sign in as an owner.</p>', 403);
  const back = new URL(redirect);
  if (f.state) back.searchParams.set('state', String(f.state));
  back.searchParams.set('iss', origin(c));
  if (f.action !== 'allow') {
    back.searchParams.set('error', 'access_denied');
    return c.redirect(back.toString());
  }
  const asked = parseScope(f.scope) ?? ['shop.read'];
  const scopes = asked.filter((s) => s !== 'shop.write' || f.allow_changes === '1');
  const code = randomId(32);
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM oauth_codes WHERE expires_at < datetime('now')`),
    c.env.DB.prepare(`INSERT INTO oauth_codes (hash, client_id, user_id, redirect_uri, challenge, scope, expires_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+5 minutes'))`)
      .bind(await sha256(code), cl.id, u.id, redirect, String(f.code_challenge ?? ''), scopes.join(' ')),
  ]);
  back.searchParams.set('code', code);
  return c.redirect(back.toString());
}

// ---------- registration, tokens, revoking ----------
const oauthError = (c: Ctx, error: string, description: string, status: 400 | 401 = 400) =>
  c.json({ error, error_description: description }, status, { 'Cache-Control': 'no-store' });

async function register(c: Ctx) {
  const b: any = await c.req.json().catch(() => null);
  if (!b || typeof b !== 'object') return oauthError(c, 'invalid_client_metadata', 'Send JSON.');
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 10) return oauthError(c, 'invalid_redirect_uri', 'Send one to ten redirect_uris.');
  if (!uris.every(allowedRedirect)) return oauthError(c, 'invalid_redirect_uri', 'Redirect URIs must be https (or http on localhost) with no fragment.');
  if (b.grant_types && !(Array.isArray(b.grant_types) && b.grant_types.every((g: unknown) => g === 'authorization_code' || g === 'refresh_token')))
    return oauthError(c, 'invalid_client_metadata', 'Only authorization_code and refresh_token are supported.');
  const method = ['client_secret_post', 'client_secret_basic'].includes(b.token_endpoint_auth_method) ? b.token_endpoint_auth_method : 'none';
  const id = randomId(16), secret = method === 'none' ? null : randomId(32);
  const name = typeof b.client_name === 'string' ? b.client_name.slice(0, 100) : null;
  await c.env.DB.prepare('INSERT INTO oauth_clients (id, name, redirect_uris, secret_hash) VALUES (?, ?, ?, ?)')
    .bind(id, name, JSON.stringify(uris), secret ? await sha256(secret) : null).run();
  return c.json({
    client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris,
    token_endpoint_auth_method: method, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: ALL_SCOPES.join(' '),
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
  }, 201, { 'Cache-Control': 'no-store' });
}

async function issueTokens(c: Ctx, connectionId: number, scope: string) {
  const access = `gha_${randomId(32)}`, refresh = `ghr_${randomId(32)}`;
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM ai_tokens WHERE expires_at < datetime('now')`),
    c.env.DB.prepare(`INSERT INTO ai_tokens (hash, connection_id, kind, expires_at) VALUES (?, ?, 'access', datetime('now', '+${ACCESS_SECONDS} seconds'))`).bind(await sha256(access), connectionId),
    c.env.DB.prepare(`INSERT INTO ai_tokens (hash, connection_id, kind, expires_at) VALUES (?, ?, 'refresh', datetime('now', '+${REFRESH_DAYS} days'))`).bind(await sha256(refresh), connectionId),
  ]);
  return c.json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: refresh, scope }, 200,
    { 'Cache-Control': 'no-store', Pragma: 'no-cache' });
}

/** Reads the form (or JSON) body and the app's own login (client_id, plus a secret if it registered with one). */
async function clientRequest(c: Ctx) {
  const type = c.req.header('Content-Type') ?? '';
  const f: Record<string, any> = type.includes('application/json') ? await c.req.json().catch(() => ({})) : await c.req.parseBody().catch(() => ({}));
  let clientId = f.client_id ? String(f.client_id) : '', secret = f.client_secret ? String(f.client_secret) : '';
  const basic = c.req.header('Authorization')?.match(/^Basic\s+(.+)$/i);
  if (basic) {
    try {
      const [id, s] = atob(basic[1]).split(':');
      clientId = decodeURIComponent(id); secret = decodeURIComponent(s ?? '');
    } catch { return { f, cl: null }; }
  }
  const cl = await getClient(c, clientId);
  if (!cl || (cl.secret_hash && (await sha256(secret)) !== cl.secret_hash)) return { f, cl: null };
  return { f, cl };
}

async function token(c: Ctx) {
  const { f, cl } = await clientRequest(c);
  if (!cl) return oauthError(c, 'invalid_client', 'Unknown app or wrong client secret. Add the connector again.', 401);
  if (!okResource(c, f.resource)) return oauthError(c, 'invalid_target', `resource must be ${resources(c)[0]} or ${resources(c)[1]}`);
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
    const conn = await db.prepare('INSERT INTO ai_connections (user_id, client_id, client_name, scope) VALUES (?, ?, ?, ?)')
      .bind(code.user_id, cl.id, clientName(cl), code.scope).run();
    return issueTokens(c, Number(conn.meta.last_row_id), code.scope);
  }

  if (f.grant_type === 'refresh_token') {
    const hash = await sha256(String(f.refresh_token ?? ''));
    const t = await db.prepare(`SELECT t.connection_id, a.client_id, a.scope FROM ai_tokens t JOIN ai_connections a ON a.id = t.connection_id
        JOIN users u ON u.id = a.user_id
      WHERE t.hash = ? AND t.kind = 'refresh' AND t.expires_at > datetime('now') AND a.revoked_at IS NULL AND u.role = 'admin'`).bind(hash).first<any>();
    if (!t || t.client_id !== cl.id) return oauthError(c, 'invalid_grant', 'That refresh token is wrong, expired or turned off.');
    // each refresh token works once; a new one comes back with the new access token
    const del = await db.prepare('DELETE FROM ai_tokens WHERE hash = ?').bind(hash).run();
    if (!del.meta.changes) return oauthError(c, 'invalid_grant', 'That refresh token was already used.');
    return issueTokens(c, t.connection_id, t.scope);
  }
  return oauthError(c, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
}

const turnOff = (c: Ctx, connectionId: number) => c.env.DB.batch([
  c.env.DB.prepare(`UPDATE ai_connections SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL`).bind(connectionId),
  c.env.DB.prepare('DELETE FROM ai_tokens WHERE connection_id = ?').bind(connectionId),
]);

/** RFC 7009. Revoking either token ends the whole connection (same as Turn off on the Team page). */
async function revoke(c: Ctx) {
  const { f, cl } = await clientRequest(c);
  if (!cl) return oauthError(c, 'invalid_client', 'Unknown app or wrong client secret.', 401);
  const t = await c.env.DB.prepare(`SELECT t.connection_id FROM ai_tokens t JOIN ai_connections a ON a.id = t.connection_id WHERE t.hash = ? AND a.client_id = ?`)
    .bind(await sha256(String(f.token ?? '')), cl.id).first<{ connection_id: number }>();
  if (t) await turnOff(c, t.connection_id);
  return c.body(null, 200, { 'Cache-Control': 'no-store' });
}

// ---------- who is calling ----------
interface Caller { user: User; connectionId: number; scopes: Scope[] }

/** Checks the access token, its connection, the owner behind it, and the speed limit. Returns the caller or an error response. */
async function authenticate(c: Ctx, resourcePath: '/mcp' | '/v1'): Promise<Caller | Response> {
  const meta = `${origin(c)}/.well-known/oauth-protected-resource${resourcePath}`;
  const deny = (code: string, message: string) => c.json({ error: { code, message } }, 401,
    { 'WWW-Authenticate': `Bearer resource_metadata="${meta}", scope="${ALL_SCOPES.join(' ')}"${code === 'missing_token' ? '' : ', error="invalid_token"'}` });
  const m = c.req.header('Authorization')?.match(/^Bearer\s+(\S+)$/i);
  if (!m) return deny('missing_token', 'Send Authorization: Bearer <access token>. Sign in with OAuth first.');
  const row = await c.env.DB.prepare(`SELECT u.id, u.email, u.name, u.role, u.hourly_cost_cents, a.id AS connection_id, a.scope
      FROM ai_tokens t JOIN ai_connections a ON a.id = t.connection_id JOIN users u ON u.id = a.user_id
    WHERE t.hash = ? AND t.kind = 'access' AND t.expires_at > datetime('now') AND a.revoked_at IS NULL`).bind(await sha256(m[1])).first<any>();
  if (!row || row.role !== 'admin') return deny('invalid_token', 'The access token is wrong, expired or turned off. Refresh it or sign in again.');
  if (c.env.AI_LIMIT && !(await c.env.AI_LIMIT.limit({ key: `connection:${row.connection_id}` })).success)
    return c.json({ error: { code: 'rate_limited', message: 'Too many requests: 120 a minute per connection. Wait a minute.' } }, 429, { 'Retry-After': '60' });
  await c.env.DB.prepare(`UPDATE ai_connections SET last_used_at = datetime('now')
    WHERE id = ? AND (last_used_at IS NULL OR last_used_at < datetime('now', '-10 minutes'))`).bind(row.connection_id).run();
  const { connection_id, scope, ...user } = row;
  return { user: user as User, connectionId: connection_id, scopes: String(scope).split(' ') as Scope[] };
}

const scopeFor = (t: Tool): Scope => (t.access === 'write' ? 'shop.write' : 'shop.read');

// ---------- running a tool (shared by MCP and REST) ----------
type Status = 200 | 400 | 403 | 404 | 409 | 500;
type Result = { status: Status; body: Record<string, unknown> };
const err = (status: Status, code: string, message: string): Result => ({ status, body: { error: { code, message } } });
const API_ERRORS: Record<number, [Status, string]> = { 400: [400, 'invalid_input'], 403: [403, 'forbidden'], 404: [404, 'not_found'] };

async function execute(c: Ctx, app: App, who: Caller, tool: Tool, args: unknown, headerKey?: string): Promise<Result> {
  if (!who.scopes.includes(scopeFor(tool))) return err(403, 'insufficient_scope', `${tool.name} needs the ${scopeFor(tool)} scope. Connect again and allow changes.`);
  if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) return err(400, 'invalid_input', 'Send a JSON object.');
  const a: Record<string, any> = { ...(args as object) };
  const problem = check(tool.input, a);
  if (problem) return err(400, 'invalid_input', problem);

  const env = { ...c.env, MCP_USER: who.user };
  const api: Call = async (method, path, body) => {
    const res = await app.fetch(new Request(origin(c) + path, {
      method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    const j: any = await res.json().catch(() => null);
    if (!res.ok) {
      const [status, code] = API_ERRORS[res.status] ?? [500, 'server_error'];
      throw new ToolError(code, j?.error ?? 'Something went wrong. Try again.', status);
    }
    return j;
  };
  const run = async (): Promise<Result> => {
    try { return { status: 200, body: dollars(await tool.run(a, api)) }; }
    catch (e: any) {
      if (e instanceof ToolError) return err(e.status as Status, e.code, e.message);
      console.error(e);
      return err(500, 'server_error', 'Something went wrong. Try again.');
    }
  };

  const key = tool.idempotency === 'key' ? (a.idempotency_key ?? headerKey) : undefined;
  delete a.idempotency_key;
  if (key === undefined || key === '') return run();
  if (typeof key !== 'string' || key.length > 100) return err(400, 'invalid_input', 'idempotency_key must be 1 to 100 characters.');
  // a retry with the same key gets the first answer back instead of making a second copy
  const db = c.env.DB, hash = await sha256(JSON.stringify(a));
  await db.prepare(`DELETE FROM ai_idempotency WHERE created_at < datetime('now', '-1 day')`).run();
  const claim = await db.prepare('INSERT OR IGNORE INTO ai_idempotency (user_id, tool, key, request_hash) VALUES (?, ?, ?, ?)').bind(who.user.id, tool.name, key, hash).run();
  if (!claim.meta.changes) {
    const prev = await db.prepare('SELECT request_hash, status, response FROM ai_idempotency WHERE user_id = ? AND tool = ? AND key = ?').bind(who.user.id, tool.name, key).first<any>();
    if (prev?.request_hash !== hash) return err(409, 'idempotency_conflict', 'That idempotency_key was already used with different input. Use a new key.');
    if (prev.status == null) return err(409, 'in_progress', 'The first try with this idempotency_key is still running. Retry in a moment.');
    return { status: prev.status, body: JSON.parse(prev.response) };
  }
  const r = await run();
  if (r.status === 200) await db.prepare('UPDATE ai_idempotency SET status = ?, response = ? WHERE user_id = ? AND tool = ? AND key = ?')
    .bind(r.status, JSON.stringify(r.body), who.user.id, tool.name, key).run();
  else await db.prepare('DELETE FROM ai_idempotency WHERE user_id = ? AND tool = ? AND key = ?').bind(who.user.id, tool.name, key).run();
  return r;
}

// ---------- MCP (streamable HTTP, JSON responses) ----------
const INSTRUCTIONS = `Greenhaven Studios is a woodworking shop. This server works in its shop app as the owner who connected it.
Money is in US dollars. Dates are YYYY-MM-DD; times are ISO 8601 with an offset. The shop is on Mountain time (America/Denver).
Quotes become projects when won (mark_quote_won). Projects have tasks; time is logged on projects and tasks.
Bills come from suppliers; suppliers have parts with prices.
Send an idempotency_key with every create_/add_/log_ call so a retry can't make a second copy. Updates only change the fields you send.
Nothing can be deleted here: ask the person to do that in the app. Look things up before changing them, and confirm big changes first.`;

const mcpTool = (t: Tool) => ({
  name: t.name, title: t.title, description: t.description, inputSchema: t.input, outputSchema: t.output,
  annotations: { title: t.title, readOnlyHint: t.access === 'read', destructiveHint: false, idempotentHint: t.access === 'read' || t.idempotency === 'natural', openWorldHint: false },
});

async function mcp(c: Ctx, app: App) {
  const who = await authenticate(c, '/mcp');
  if (who instanceof Response) return who;
  const allowed = TOOLS.filter((t) => who.scopes.includes(scopeFor(t)));

  const handle = async (m: any): Promise<any> => {
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result });
    const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: m?.id ?? null, error: { code, message } });
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(-32600, 'Invalid request');
    if (m.id === undefined) return null; // a notification: nothing to send back
    switch (m.method) {
      case 'initialize': {
        const want = m.params?.protocolVersion;
        return reply({
          protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'greenhaven-shop', title: 'Greenhaven Studios', version: '2.0.0' },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: allowed.map(mcpTool) });
      case 'tools/call': {
        const t = TOOLS.find((x) => x.name === m.params?.name);
        if (!t) return fail(-32602, `Unknown tool: ${m.params?.name}`);
        const r = await execute(c, app, who, t, m.params?.arguments ?? {});
        return reply(r.status === 200
          ? { content: [{ type: 'text', text: JSON.stringify(r.body) }], structuredContent: r.body }
          : { content: [{ type: 'text', text: JSON.stringify(r.body) }], isError: true });
      }
      default: return fail(-32601, `Method not found: ${m.method}`);
    }
  };

  const msg = await c.req.json().catch(() => undefined);
  if (msg === undefined) return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  if (Array.isArray(msg)) {
    const outs = (await Promise.all(msg.map(handle))).filter(Boolean);
    return outs.length ? c.json(outs) : c.body(null, 202);
  }
  const one = await handle(msg);
  return one ? c.json(one) : c.body(null, 202);
}

// ---------- REST ----------
const restTool = (c: Ctx, t: Tool) => ({
  name: t.name, title: t.title, description: t.description, access: t.access, scope: scopeFor(t), idempotency: t.idempotency,
  methods: t.access === 'read' ? ['GET', 'POST'] : ['POST'], url: `${origin(c)}/v1/tools/${t.name}`, input_schema: t.input, output_schema: t.output,
});

async function rest(c: Ctx, app: App) {
  const t = TOOLS.find((x) => x.name === c.req.param('name'));
  if (!t) return c.json({ error: { code: 'unknown_tool', message: 'No such tool. See GET /v1/tools.' } }, 404);
  if (c.req.method === 'GET' && t.access === 'write')
    return c.json({ error: { code: 'method_not_allowed', message: `${t.name} changes things: use POST.` } }, 405, { Allow: 'POST' });
  const who = await authenticate(c, '/v1');
  if (who instanceof Response) return who;
  let args: unknown;
  if (c.req.method === 'GET') args = fromQuery(t, c.req.query());
  else {
    const text = await c.req.text();
    try { args = text.trim() ? JSON.parse(text) : {}; } catch { return c.json({ error: { code: 'invalid_json', message: 'The body is not valid JSON.' } }, 400); }
  }
  const r = await execute(c, app, who, t, args, c.req.header('Idempotency-Key'));
  return c.json(r.body, r.status, r.status === 403 ? { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${scopeFor(t)}"` } : {});
}

function openapi(c: Ctx) {
  const o = origin(c);
  const errorRef = { $ref: '#/components/schemas/Error' };
  const errors = Object.fromEntries([['400', 'invalid_input or invalid_json'], ['401', 'missing_token or invalid_token'], ['403', 'insufficient_scope'],
    ['404', 'not_found or unknown_tool'], ['409', 'idempotency_conflict or in_progress'], ['429', 'rate_limited'], ['500', 'server_error']]
    .map(([s, d]) => [s, { description: d, content: { 'application/json': { schema: errorRef } } }]));
  const paths: Record<string, any> = {};
  for (const t of TOOLS) {
    const base = { summary: t.title, description: t.description, tags: [t.access === 'read' ? 'Read' : 'Write'],
      security: [{ oauth: [scopeFor(t)] }], responses: { 200: { description: 'OK', content: { 'application/json': { schema: t.output } } }, ...errors } };
    paths[`/v1/tools/${t.name}`] = {
      post: { ...base, operationId: t.name, requestBody: { required: false, content: { 'application/json': { schema: t.input } } },
        ...(t.idempotency === 'key' ? { parameters: [{ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', maxLength: 100 },
          description: 'Same as idempotency_key in the body.' }] } : {}) },
      ...(t.access === 'read' ? { get: { ...base, operationId: `${t.name}_get`, parameters: Object.entries(t.input.properties ?? {}).map(([name, s]: any) =>
        ({ name, in: 'query', required: (t.input.required ?? []).includes(name), schema: s, description: s.description })) } } : {}),
    };
  }
  return c.json({
    openapi: '3.1.0',
    info: { title: 'Greenhaven Studios shop API', version: '2.0.0', description: 'The same tools as the MCP server at /mcp. Money in US dollars. See CONNECTOR.md.' },
    servers: [{ url: o }],
    paths,
    components: {
      schemas: { Error: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } }, required: ['code', 'message'] } }, required: ['error'] } },
      securitySchemes: { oauth: { type: 'oauth2', flows: { authorizationCode: {
        authorizationUrl: `${o}/oauth/authorize`, tokenUrl: `${o}/oauth/token`, refreshUrl: `${o}/oauth/token`, scopes: SCOPES } } } },
    },
  });
}

// ---------- routes ----------
export function connector(app: App) {
  const open = cors({ origin: '*', allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'Mcp-Protocol-Version', 'Mcp-Session-Id'],
    exposeHeaders: ['WWW-Authenticate', 'Retry-After', 'Mcp-Session-Id'], maxAge: 86400 });
  for (const p of ['/.well-known/*', '/oauth/token', '/oauth/register', '/oauth/revoke', '/mcp', '/v1', '/v1/*']) app.use(p, open);
  for (const p of ['/oauth/*', '/mcp', '/v1', '/v1/*']) app.use(p, httpsOnly);
  for (const p of ['/oauth/token', '/oauth/register', '/oauth/revoke']) app.use(p, authLimit);

  const resource = (path: '/mcp' | '/v1') => (c: Ctx) => c.json({
    resource: `${origin(c)}${path}`, authorization_servers: [origin(c)], scopes_supported: ALL_SCOPES,
    bearer_methods_supported: ['header'], resource_name: 'Greenhaven Studios', resource_documentation: `${origin(c)}/v1`,
  });
  app.get('/.well-known/oauth-protected-resource', resource('/mcp'));
  app.get('/.well-known/oauth-protected-resource/mcp', resource('/mcp'));
  app.get('/.well-known/oauth-protected-resource/v1', resource('/v1'));
  const server = (c: Ctx) => c.json({
    issuer: origin(c), authorization_endpoint: `${origin(c)}/oauth/authorize`, token_endpoint: `${origin(c)}/oauth/token`,
    registration_endpoint: `${origin(c)}/oauth/register`, revocation_endpoint: `${origin(c)}/oauth/revoke`,
    response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: ALL_SCOPES, authorization_response_iss_parameter_supported: true,
  });
  app.get('/.well-known/oauth-authorization-server', server);
  app.get('/.well-known/oauth-authorization-server/mcp', server);
  app.get('/.well-known/oauth-authorization-server/v1', server);
  app.get('/.well-known/*', (c) => c.json({ error: 'Not found.' }, 404));

  app.post('/oauth/register', (c) => register(c));
  app.get('/oauth/authorize', (c) => authorizeGet(c));
  app.post('/oauth/authorize', (c) => authorizePost(c));
  app.post('/oauth/token', (c) => token(c));
  app.post('/oauth/revoke', (c) => revoke(c));

  app.post('/mcp', (c) => mcp(c, app));
  app.on(['GET', 'DELETE'], '/mcp', (c) => c.json({ error: { code: 'method_not_allowed', message: 'Use POST.' } }, 405, { Allow: 'POST' }));

  app.get('/v1', (c) => c.json({ name: 'Greenhaven Studios shop API', version: '2.0.0', tools: `${origin(c)}/v1/tools`, openapi: `${origin(c)}/v1/openapi.json`,
    mcp: `${origin(c)}/mcp`, oauth: `${origin(c)}/.well-known/oauth-authorization-server`, protected_resource: `${origin(c)}/.well-known/oauth-protected-resource/v1` }));
  app.get('/v1/tools', (c) => c.json({ tools: TOOLS.map((t) => restTool(c, t)) }));
  app.get('/v1/openapi.json', (c) => openapi(c));
  app.on(['GET', 'POST'], '/v1/tools/:name', (c) => rest(c, app));
  app.all('/v1/*', (c) => c.json({ error: { code: 'not_found', message: 'See GET /v1/tools.' } }, 404));

  // the owner's list of connections, on the Team page (not reachable through the connector itself)
  const notFromAi = async (c: Ctx, next: () => Promise<void>) => { if (c.env.MCP_USER) return c.json({ error: 'Not allowed.' }, 403); await next(); };
  app.get('/api/connections', notFromAi, requireAdmin, async (c) =>
    c.json((await c.env.DB.prepare(`SELECT a.id, a.client_name, a.scope, a.created_at, a.last_used_at, u.name AS user_name, u.email AS user_email
      FROM ai_connections a JOIN users u ON u.id = a.user_id WHERE a.revoked_at IS NULL ORDER BY a.created_at DESC`).all()).results));
  app.post('/api/connections/:id/off', notFromAi, requireAdmin, async (c) => {
    await turnOff(c, Number(c.req.param('id')));
    return c.json({ ok: true });
  });
}
