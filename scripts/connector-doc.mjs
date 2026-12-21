// Writes CONNECTOR.md from the app's own tool list, so the document always matches the code.
// Run with the app running locally (bash test/start.sh):  node scripts/connector-doc.mjs
// The tests check that CONNECTOR.md is up to date.
import fs from 'node:fs';

export const HOST = 'https://greenhaven-shop.nozola-25f.workers.dev';

const typeOf = (s) => {
  if (!s) return 'any';
  if (s.enum) return s.enum.map((v) => `\`${v}\``).join(' \\| ');
  const t = Array.isArray(s.type) ? s.type.join(' \\| ') : s.type;
  if (t === 'array') return `array of ${s.items?.type === 'object' ? 'objects (below)' : typeOf(s.items)}`;
  if (s.pattern === '^\\d{4}-\\d{2}-\\d{2}$') return 'string (date)';
  if (s.format === 'date-time') return 'string (date-time)';
  return t;
};
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
function fields(schema, indent = '') {
  const req = new Set(schema.required ?? []);
  const rows = Object.entries(schema.properties ?? {});
  if (!rows.length) return `${indent}_No inputs._\n`;
  let out = `${indent}| Field | Type | Required | Description |\n${indent}|---|---|---|---|\n`;
  for (const [k, s] of rows) out += `${indent}| \`${k}\` | ${typeOf(s)} | ${req.has(k) ? 'yes' : ''} | ${cell(s.description)} |\n`;
  for (const [k, s] of rows) if (s.type === 'array' && s.items?.type === 'object') out += `\n${indent}Each item in \`${k}\`:\n\n${fields(s.items, indent)}`;
  return out;
}
function output(schema) {
  const [[key, s]] = Object.entries(schema.properties);
  const more = Object.entries(schema.properties).slice(1).map(([k]) => `, "${k}": {…}`).join('');
  const rec = s.type === 'array' ? s.items : s;
  const keys = Object.keys(rec.properties ?? {});
  const shape = s.type === 'array' ? `{ "${key}": [ {…}, … ]${more} }` : `{ "${key}": {…}${more} }`;
  return `\`${shape}\`${keys.length ? `. Each ${s.type === 'array' ? 'item' : `\`${key}\``} has at least: ${keys.map((k) => `\`${k}\``).join(', ')}` : ''}${s.type === 'array' || keys.length ? ', plus more fields.' : '.'}`;
}

export function render(tools) {
  const reads = tools.filter((t) => t.access === 'read'), writes = tools.filter((t) => t.access === 'write');
  const one = (t) => `### \`${t.name}\`: ${t.title}

${t.description}

- **Access:** ${t.access} (scope \`${t.scope}\`)${t.idempotency === 'key' ? ' · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)' : t.access === 'write' ? ' · **Idempotent:** sending it twice ends the same way' : ''}
- **MCP:** tool \`${t.name}\` · **REST:** ${t.methods.map((m) => `\`${m}\``).join(' or ')} \`/v1/tools/${t.name}\`
- **Returns:** ${output(t.output_schema)}

${fields(t.input_schema)}`;
  return `# Greenhaven Studios shop app: AI connector

<!-- Made by scripts/connector-doc.mjs from the app's own tool list. Don't edit by hand: change the tools, then run it again. -->

This lets an AI assistant (Claude, Meta's Muse, or any app that speaks MCP or plain REST) look things up and make changes in the shop app **as the owner who connected it**.
The same tools are offered two ways: as a **remote MCP server** and as a **REST API**. Pick either; they behave the same.

## At a glance

| | |
|---|---|
| Host | \`${HOST}\` (HTTPS only). Will move to \`https://app.greenhavenstudios.com\`; the paths stay the same. |
| MCP server | \`${HOST}/mcp\`: Streamable HTTP, POST only, JSON responses, no session. Protocol versions 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05. |
| REST API | \`${HOST}/v1/tools/{name}\`. List of tools: \`GET ${HOST}/v1/tools\`. OpenAPI 3.1: \`GET ${HOST}/v1/openapi.json\`. |
| Auth | OAuth 2.0 authorization code flow with PKCE (S256). The access token goes in the \`Authorization: Bearer <access_token>\` header. Nothing else. |
| Scopes | \`shop.read\` (look things up) and \`shop.write\` (add and change things). |
| Money | US dollars (numbers like \`12.5\`). Dates \`YYYY-MM-DD\`. Times ISO 8601 with offset. The shop is on Mountain time (America/Denver). |
| Deleting | No tool deletes anything. Deleting is done in the app. |

## Signing in (OAuth 2.0)

No passwords, cookies, signed requests or API keys: just the standard authorization code flow.

| | |
|---|---|
| Protected resource metadata (RFC 9728) | \`${HOST}/.well-known/oauth-protected-resource/mcp\` → \`resource\` = \`${HOST}/mcp\` <br> \`${HOST}/.well-known/oauth-protected-resource/v1\` → \`resource\` = \`${HOST}/v1\` |
| Authorization server metadata (RFC 8414) | \`${HOST}/.well-known/oauth-authorization-server\` |
| Dynamic client registration (RFC 7591) | \`POST ${HOST}/oauth/register\` |
| Authorize | \`GET ${HOST}/oauth/authorize\` |
| Token | \`POST ${HOST}/oauth/token\` (form or JSON body) |
| Revoke (RFC 7009) | \`POST ${HOST}/oauth/revoke\` |
| Grant types | \`authorization_code\`, \`refresh_token\` |
| PKCE | Required, \`S256\` only |
| Client auth | \`none\` (public client, the default). Apps that register with \`client_secret_post\` or \`client_secret_basic\` get a secret. |
| Resource indicator (RFC 8707) | Optional \`resource\` parameter: \`${HOST}/mcp\` or \`${HOST}/v1\`. Tokens work for both. |
| Access token | Lasts 1 hour. |
| Refresh token | Lasts 60 days and works once: each refresh returns a new refresh token. |

Steps:

1. **Register** once: \`POST /oauth/register\` with JSON \`{"client_name": "Muse", "redirect_uris": ["https://…/callback"]}\`. Redirect URIs must be \`https\` (or \`http\` on \`localhost\` / \`127.0.0.1\`) with no \`#fragment\`. You get a \`client_id\`.
2. **Send the owner to authorize**: \`GET /oauth/authorize?response_type=code&client_id=…&redirect_uri=…&code_challenge=…&code_challenge_method=S256&state=…&scope=shop.read%20shop.write\`.
   The owner signs in with Google if needed and sees an Allow page naming your app and where they'll go back to. They can untick **Let it add and change things** to give look-only access. Only owners can connect.
   They come back to \`redirect_uri?code=…&state=…&iss=${HOST}\`, or \`?error=access_denied\` if they cancel. With no \`scope\`, both scopes are asked for.
3. **Get tokens**: \`POST /oauth/token\` with \`grant_type=authorization_code\`, \`code\`, \`redirect_uri\`, \`client_id\`, \`code_verifier\`. The reply is \`{access_token, token_type: "Bearer", expires_in: 3600, refresh_token, scope}\`.
   \`scope\` says what the owner allowed.
4. **Call tools** with \`Authorization: Bearer <access_token>\`.
5. **Refresh**: \`POST /oauth/token\` with \`grant_type=refresh_token\`, \`refresh_token\`, \`client_id\`.
6. **Revoke**: \`POST /oauth/revoke\` with \`token\` (either token) and \`client_id\`. This ends the whole connection.
   The owner can also turn any connection off on the app's **Team** page. Either way, its tokens stop working at once.

A call with no token, or a bad one, gets \`401\` with \`WWW-Authenticate: Bearer resource_metadata="${HOST}/.well-known/oauth-protected-resource/mcp"\` (or \`…/v1\`).

## Calling tools

**MCP:** \`POST ${HOST}/mcp\` with JSON-RPC 2.0. It supports \`initialize\`, \`ping\`, \`tools/list\` and \`tools/call\`.
\`tools/list\` shows only the tools the token's scopes allow, each with \`inputSchema\`, \`outputSchema\` and \`annotations\`. Read tools have \`readOnlyHint: true\`.
\`tools/call\` returns the output as \`structuredContent\`, and the same JSON as text in \`content\`. A failed call returns \`isError: true\` with \`{"error": {"code", "message"}}\` as text.

**REST:** \`POST ${HOST}/v1/tools/{name}\` with the inputs as a JSON object body. Read tools also take \`GET\` with the inputs as query parameters. The reply is the tool's output as JSON.

### Retries and idempotency

- Read tools never change anything.
- \`update_*\`, \`mark_*\`: safe to repeat; the same call ends in the same state. Updates change only the fields you send.
- \`create_*\`, \`add_*\` and \`log_time\`: send an \`idempotency_key\` (any unique string up to 100 characters, like a UUID), in the input or as an \`Idempotency-Key\` header.
  The same key and input within 24 hours returns the first result and creates nothing new. The same key with different input gives \`409 idempotency_conflict\`.

### Errors

Errors look like \`{"error": {"code": "…", "message": "…"}}\`. The message is written for a person.

| HTTP | code | Meaning |
|---|---|---|
| 400 | \`invalid_input\` | An input is missing, the wrong type, or breaks a rule (the message says which) |
| 400 | \`invalid_json\` | The REST body isn't JSON |
| 400 | \`https_required\` | Called over plain http |
| 401 | \`missing_token\` / \`invalid_token\` | No token, or it's wrong, expired or turned off. Refresh it or sign in again. |
| 403 | \`insufficient_scope\` | A write with a look-only connection |
| 403 | \`forbidden\` | The app doesn't allow that |
| 404 | \`not_found\` / \`unknown_tool\` | No such record or tool |
| 405 | \`method_not_allowed\` | \`GET\` on a write tool |
| 409 | \`idempotency_conflict\` / \`in_progress\` | Key reused with different input / first try still running |
| 429 | \`rate_limited\` | Over the limit; see \`Retry-After\` |
| 500 | \`server_error\` | Something broke; try again |

OAuth endpoints return the standard OAuth errors (\`invalid_grant\`, \`invalid_client\`, \`invalid_redirect_uri\`, \`invalid_target\`, …).

### Limits

- 120 tool calls a minute per connection.
- 30 requests a minute per IP address to \`/oauth/register\`, \`/oauth/token\` and \`/oauth/revoke\`.
- Over a limit: \`429\` with \`Retry-After: 60\`.

## Tools

${tools.length} tools: ${reads.length} read (scope \`shop.read\`) and ${writes.length} write (scope \`shop.write\`). Outputs use the same field names as the app, with money in dollars (\`price\`, \`total\`, \`unit_price\`, …).
Records carry more fields than listed; the full schemas are in \`GET /v1/tools\`, \`GET /v1/openapi.json\` and MCP \`tools/list\`.

## Read tools

${reads.map(one).join('\n')}
## Write tools

${writes.map(one).join('\n')}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { tools } = await (await fetch('http://127.0.0.1:8787/v1/tools')).json();
  fs.writeFileSync(new URL('../CONNECTOR.md', import.meta.url), render(tools));
  console.log(`CONNECTOR.md written (${tools.length} tools)`);
}
