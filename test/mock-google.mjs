// A fake Google sign-in for local tests. GET /set?email=... picks who "signs in" next.
import http from 'node:http';
let next = { email: 'owner@example.com', name: 'Owner' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/set') {
    next = { email: url.searchParams.get('email'), name: url.searchParams.get('name') ?? null };
    return res.end('ok');
  }
  if (url.pathname === '/auth') {
    const back = new URL(url.searchParams.get('redirect_uri'));
    back.searchParams.set('code', b64(next));
    back.searchParams.set('state', url.searchParams.get('state'));
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }
  if (url.pathname === '/token' && req.method === 'POST') {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      const p = new URLSearchParams(body);
      if (p.get('client_secret') !== 'test-secret' || !p.get('code_verifier')) { res.writeHead(400); return res.end('{"error":"bad"}'); }
      const who = JSON.parse(Buffer.from(p.get('code'), 'base64url').toString());
      const idToken = `${b64({ alg: 'none' })}.${b64({ aud: p.get('client_id'), email: who.email, email_verified: true, name: who.name })}.sig`;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ id_token: idToken, access_token: 'x' }));
    });
    return;
  }
  res.writeHead(404); res.end();
}).listen(8790, '127.0.0.1');
