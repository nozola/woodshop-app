import type { Context, Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';

export interface Env {
  DB: D1Database;
  PHOTOS: R2Bucket;
  ASSETS: Fetcher;
  AI_LIMIT?: RateLimit;
  AUTH_LIMIT?: RateLimit;
  APP_NAME?: string;
  SESSION_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_AUTH_BASE?: string;
  GOOGLE_TOKEN_URL?: string;
  ADMIN_EMAILS?: string;
  CANONICAL_HOST?: string;
  DEV_LOGIN?: string;
  /** Set only inside the worker, for calls an AI connector makes on someone's behalf. Never comes from a request. */
  MCP_USER?: User;
}
export interface User { id: number; email: string; name: string | null; role: 'admin' | 'worker' | 'none'; hourly_cost_cents: number }
export type Ctx = Context<{ Bindings: Env; Variables: { user: User } }>;

const SESSION = 'gh_session';
const OAUTH = 'gh_oauth';
const enc = new TextEncoder();

export const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
export const randomId = (n = 16) => b64url(crypto.getRandomValues(new Uint8Array(n)));

async function hmac(data: string, secret: string) {
  if (!secret || secret.length < 16) throw new Error('SESSION_SECRET is missing or too short');
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function sign(obj: object, secret: string) {
  const body = b64url(enc.encode(JSON.stringify(obj)));
  return `${body}.${await hmac(body, secret)}`;
}
async function verify<T>(token: string | undefined, secret: string): Promise<T | null> {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = await hmac(body, secret);
  if (want.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff) return null;
  const obj = JSON.parse(new TextDecoder().decode(fromB64url(body)));
  return obj.exp && obj.exp > Date.now() ? obj : null;
}

const isLocal = (url: URL) => url.hostname === '127.0.0.1' || url.hostname === 'localhost';
const adminEmails = (env: Env) => (env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const SESSION_DAYS = 30;

async function startSession(c: Ctx, email: string) {
  const exp = Date.now() + SESSION_DAYS * 86400000;
  setCookie(c, SESSION, await sign({ email, exp }, c.env.SESSION_SECRET), {
    httpOnly: true, secure: !isLocal(new URL(c.req.url)), sameSite: 'Lax', path: '/', maxAge: SESSION_DAYS * 86400,
  });
}

/** Let a person in if an admin added them, or their email is in ADMIN_EMAILS (the owner's first sign-in). */
async function admit(c: Ctx, email: string, name: string | null): Promise<string | null> {
  const db = c.env.DB;
  let u = await db.prepare('SELECT role FROM users WHERE email = ?').bind(email).first<{ role: string }>();
  if (!u && adminEmails(c.env).includes(email)) {
    await db.prepare(`INSERT INTO users (email, name, role) VALUES (?, ?, 'admin')`).bind(email, name).run();
    u = { role: 'admin' };
  }
  if (!u) return `${email} hasn't been added yet. Ask the owner to add you on the Team page.`;
  if (u.role === 'none') return 'This account has been turned off. Ask the owner if that is a mistake.';
  await db.prepare(`UPDATE users SET name = COALESCE(name, ?), last_login = datetime('now') WHERE email = ?`).bind(name, email).run();
  await startSession(c, email);
  return null;
}

const errRedirect = (c: Ctx, msg: string) => c.redirect(`/?signin_error=${encodeURIComponent(msg)}`);

export async function googleLogin(c: Ctx) {
  const env = c.env;
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return c.text('Google sign-in is not set up yet. See docs/SETUP.md.', 503);
  const url = new URL(c.req.url);
  const state = randomId(), verifier = randomId(32);
  // where to go after signing in (only our own connector Allow page)
  const next = c.req.query('next') ?? '';
  const to = /^\/oauth\/authorize\?/.test(next) ? next : '/';
  setCookie(c, OAUTH, await sign({ state, verifier, to, exp: Date.now() + 600000 }, env.SESSION_SECRET),
    { httpOnly: true, secure: !isLocal(url), sameSite: 'Lax', path: '/auth', maxAge: 600 });
  const challenge = b64url(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  const a = new URL(env.GOOGLE_AUTH_BASE || 'https://accounts.google.com/o/oauth2/v2/auth');
  a.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, response_type: 'code', redirect_uri: `${url.origin}/auth/google/callback`,
    scope: 'openid email profile', state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
  }).toString();
  return c.redirect(a.toString());
}

export async function googleCallback(c: Ctx) {
  const env = c.env;
  const url = new URL(c.req.url);
  const o = await verify<{ state: string; verifier: string; to?: string }>(getCookie(c, OAUTH), env.SESSION_SECRET);
  deleteCookie(c, OAUTH, { path: '/auth' });
  const err = url.searchParams.get('error');
  if (err) return errRedirect(c, err === 'access_denied' ? 'Google sign-in was canceled.' : 'Google sign-in failed.');
  if (!o || o.state !== url.searchParams.get('state')) return errRedirect(c, 'Sign-in expired. Try again.');
  const res = await fetch(env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, grant_type: 'authorization_code',
      code: url.searchParams.get('code') ?? '', redirect_uri: `${url.origin}/auth/google/callback`, code_verifier: o.verifier,
    }),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || !j.id_token) return errRedirect(c, 'Google sign-in failed. Try again.');
  // The id_token came straight from Google's token endpoint over HTTPS with our client secret, so its claims are trusted.
  let claims: any;
  try { claims = JSON.parse(new TextDecoder().decode(fromB64url(j.id_token.split('.')[1]))); } catch { return errRedirect(c, 'Google sign-in failed.'); }
  if (claims.aud !== env.GOOGLE_CLIENT_ID) return errRedirect(c, 'Google sign-in failed.');
  if (!claims.email || claims.email_verified === false) return errRedirect(c, 'That Google account has no verified email.');
  const msg = await admit(c, String(claims.email).toLowerCase(), claims.name ?? null);
  return msg ? errRedirect(c, msg) : c.redirect(o.to?.startsWith('/oauth/authorize?') ? o.to : '/');
}

/** Local testing only: sign in as any email without Google. Off unless DEV_LOGIN=true and the address is local. */
export async function devLogin(c: Ctx) {
  if (c.env.DEV_LOGIN !== 'true' || !isLocal(new URL(c.req.url))) return c.notFound();
  const email = (c.req.query('email') ?? '').toLowerCase();
  const msg = await admit(c, email, c.req.query('name') ?? null);
  return msg ? errRedirect(c, msg) : c.redirect(c.req.query('to') ?? '/');
}

export function logout(c: Ctx) {
  deleteCookie(c, SESSION, { path: '/' });
  return c.json({ ok: true });
}

export async function currentUser(c: Ctx): Promise<User | null> {
  if (c.env.MCP_USER) return c.env.MCP_USER;
  const s = await verify<{ email: string }>(getCookie(c, SESSION), c.env.SESSION_SECRET);
  if (!s) return null;
  const u = await c.env.DB.prepare('SELECT id, email, name, role, hourly_cost_cents FROM users WHERE email = ?').bind(s.email).first<User>();
  return u && u.role !== 'none' ? u : null;
}

export async function requireUser(c: Ctx, next: Next) {
  const u = await currentUser(c);
  if (!u) return c.json({ error: 'Please sign in.' }, 401);
  c.set('user', u);
  await next();
}

export async function requireAdmin(c: Ctx, next: Next) {
  if (c.get('user')?.role !== 'admin') return c.json({ error: 'Only the owner can do that.' }, 403);
  await next();
}
