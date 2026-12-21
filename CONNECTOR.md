# Greenhaven Studios shop app: AI connector

<!-- Made by scripts/connector-doc.mjs from the app's own tool list. Don't edit by hand: change the tools, then run it again. -->

This lets an AI assistant (Claude, Meta's Muse, or any app that speaks MCP or plain REST) look things up and make changes in the shop app **as the owner who connected it**.
The same tools are offered two ways: as a **remote MCP server** and as a **REST API**. Pick either; they behave the same.

## At a glance

| | |
|---|---|
| Host | `https://greenhaven-shop.nozola-25f.workers.dev` (HTTPS only). Will move to `https://app.greenhavenstudios.com`; the paths stay the same. |
| MCP server | `https://greenhaven-shop.nozola-25f.workers.dev/mcp`: Streamable HTTP, POST only, JSON responses, no session. Protocol versions 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05. |
| REST API | `https://greenhaven-shop.nozola-25f.workers.dev/v1/tools/{name}`. List of tools: `GET https://greenhaven-shop.nozola-25f.workers.dev/v1/tools`. OpenAPI 3.1: `GET https://greenhaven-shop.nozola-25f.workers.dev/v1/openapi.json`. |
| Auth | OAuth 2.0 authorization code flow with PKCE (S256). The access token goes in the `Authorization: Bearer <access_token>` header. Nothing else. |
| Scopes | `shop.read` (look things up) and `shop.write` (add and change things). |
| Money | US dollars (numbers like `12.5`). Dates `YYYY-MM-DD`. Times ISO 8601 with offset. The shop is on Mountain time (America/Denver). |
| Deleting | No tool deletes anything. Deleting is done in the app. |

## Signing in (OAuth 2.0)

No passwords, cookies, signed requests or API keys: just the standard authorization code flow.

| | |
|---|---|
| Protected resource metadata (RFC 9728) | `https://greenhaven-shop.nozola-25f.workers.dev/.well-known/oauth-protected-resource/mcp` → `resource` = `https://greenhaven-shop.nozola-25f.workers.dev/mcp` <br> `https://greenhaven-shop.nozola-25f.workers.dev/.well-known/oauth-protected-resource/v1` → `resource` = `https://greenhaven-shop.nozola-25f.workers.dev/v1` |
| Authorization server metadata (RFC 8414) | `https://greenhaven-shop.nozola-25f.workers.dev/.well-known/oauth-authorization-server` |
| Dynamic client registration (RFC 7591) | `POST https://greenhaven-shop.nozola-25f.workers.dev/oauth/register` |
| Authorize | `GET https://greenhaven-shop.nozola-25f.workers.dev/oauth/authorize` |
| Token | `POST https://greenhaven-shop.nozola-25f.workers.dev/oauth/token` (form or JSON body) |
| Revoke (RFC 7009) | `POST https://greenhaven-shop.nozola-25f.workers.dev/oauth/revoke` |
| Grant types | `authorization_code`, `refresh_token` |
| PKCE | Required, `S256` only |
| Client auth | `none` (public client, the default). Apps that register with `client_secret_post` or `client_secret_basic` get a secret. |
| Resource indicator (RFC 8707) | Optional `resource` parameter: `https://greenhaven-shop.nozola-25f.workers.dev/mcp` or `https://greenhaven-shop.nozola-25f.workers.dev/v1`. Tokens work for both. |
| Access token | Lasts 1 hour. |
| Refresh token | Lasts 60 days and works once: each refresh returns a new refresh token. |

Steps:

1. **Register** once: `POST /oauth/register` with JSON `{"client_name": "Muse", "redirect_uris": ["https://…/callback"]}`. Redirect URIs must be `https` (or `http` on `localhost` / `127.0.0.1`) with no `#fragment`. You get a `client_id`.
2. **Send the owner to authorize**: `GET /oauth/authorize?response_type=code&client_id=…&redirect_uri=…&code_challenge=…&code_challenge_method=S256&state=…&scope=shop.read%20shop.write`.
   The owner signs in with Google if needed and sees an Allow page naming your app and where they'll go back to. They can untick **Let it add and change things** to give look-only access. Only owners can connect.
   They come back to `redirect_uri?code=…&state=…&iss=https://greenhaven-shop.nozola-25f.workers.dev`, or `?error=access_denied` if they cancel. With no `scope`, both scopes are asked for.
3. **Get tokens**: `POST /oauth/token` with `grant_type=authorization_code`, `code`, `redirect_uri`, `client_id`, `code_verifier`. The reply is `{access_token, token_type: "Bearer", expires_in: 3600, refresh_token, scope}`.
   `scope` says what the owner allowed.
4. **Call tools** with `Authorization: Bearer <access_token>`.
5. **Refresh**: `POST /oauth/token` with `grant_type=refresh_token`, `refresh_token`, `client_id`.
6. **Revoke**: `POST /oauth/revoke` with `token` (either token) and `client_id`. This ends the whole connection.
   The owner can also turn any connection off on the app's **Team** page. Either way, its tokens stop working at once.

A call with no token, or a bad one, gets `401` with `WWW-Authenticate: Bearer resource_metadata="https://greenhaven-shop.nozola-25f.workers.dev/.well-known/oauth-protected-resource/mcp"` (or `…/v1`).

## Calling tools

**MCP:** `POST https://greenhaven-shop.nozola-25f.workers.dev/mcp` with JSON-RPC 2.0. It supports `initialize`, `ping`, `tools/list` and `tools/call`.
`tools/list` shows only the tools the token's scopes allow, each with `inputSchema`, `outputSchema` and `annotations`. Read tools have `readOnlyHint: true`.
`tools/call` returns the output as `structuredContent`, and the same JSON as text in `content`. A failed call returns `isError: true` with `{"error": {"code", "message"}}` as text.

**REST:** `POST https://greenhaven-shop.nozola-25f.workers.dev/v1/tools/{name}` with the inputs as a JSON object body. Read tools also take `GET` with the inputs as query parameters. The reply is the tool's output as JSON.

### Retries and idempotency

- Read tools never change anything.
- `update_*`, `mark_*`: safe to repeat; the same call ends in the same state. Updates change only the fields you send.
- `create_*`, `add_*` and `log_time`: send an `idempotency_key` (any unique string up to 100 characters, like a UUID), in the input or as an `Idempotency-Key` header.
  The same key and input within 24 hours returns the first result and creates nothing new. The same key with different input gives `409 idempotency_conflict`.

### Errors

Errors look like `{"error": {"code": "…", "message": "…"}}`. The message is written for a person.

| HTTP | code | Meaning |
|---|---|---|
| 400 | `invalid_input` | An input is missing, the wrong type, or breaks a rule (the message says which) |
| 400 | `invalid_json` | The REST body isn't JSON |
| 400 | `https_required` | Called over plain http |
| 401 | `missing_token` / `invalid_token` | No token, or it's wrong, expired or turned off. Refresh it or sign in again. |
| 403 | `insufficient_scope` | A write with a look-only connection |
| 403 | `forbidden` | The app doesn't allow that |
| 404 | `not_found` / `unknown_tool` | No such record or tool |
| 405 | `method_not_allowed` | `GET` on a write tool |
| 409 | `idempotency_conflict` / `in_progress` | Key reused with different input / first try still running |
| 429 | `rate_limited` | Over the limit; see `Retry-After` |
| 500 | `server_error` | Something broke; try again |

OAuth endpoints return the standard OAuth errors (`invalid_grant`, `invalid_client`, `invalid_redirect_uri`, `invalid_target`, …).

### Limits

- 120 tool calls a minute per connection.
- 30 requests a minute per IP address to `/oauth/register`, `/oauth/token` and `/oauth/revoke`.
- Over a limit: `429` with `Retry-After: 60`.

## Tools

31 tools: 15 read (scope `shop.read`) and 16 write (scope `shop.write`). Outputs use the same field names as the app, with money in dollars (`price`, `total`, `unit_price`, …).
Records carry more fields than listed; the full schemas are in `GET /v1/tools`, `GET /v1/openapi.json` and MCP `tools/list`.

## Read tools

### `get_overview`: Shop overview

Shop at a glance: open quotes (count and amount), quotes won and lost in the last 90 days, unpaid bills (count, amount, overdue), active projects, and who is clocked in now.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `get_overview` · **REST:** `GET` or `POST` `/v1/tools/get_overview`
- **Returns:** `{ "overview": {…} }`.

_No inputs._

### `get_report`: Business report

How the business is doing over a period (default: this month so far), compared with the same number of days before: sales won, win rate, profit and margin on finished jobs, earned per hour, billable vs. shop hours, spending; plus 12 months of sales vs. costs, open jobs against budget, hours by person, best customers and contractors, and spending by supplier.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `get_report` · **REST:** `GET` or `POST` `/v1/tools/get_report`
- **Returns:** `{ "report": {…} }`.

| Field | Type | Required | Description |
|---|---|---|---|
| `from` | string (date) |  | First day (YYYY-MM-DD) |
| `to` | string (date) |  | Day after the last day (YYYY-MM-DD) |

### `list_projects`: List projects

All projects with customer, contractor, status, due date, price, task counts, hours and job cost so far (labor, parts, outsourced). The built-in Shop project (is_shop = 1) holds time that is not for a customer and is never billed or quoted.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `list_projects` · **REST:** `GET` or `POST` `/v1/tools/list_projects`
- **Returns:** `{ "projects": [ {…}, … ] }`. Each item has at least: `id`, `name`, `customer_name`, `status`, `due_on`, `price`, `address`, `gc_name`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `status` | `planned` \| `active` \| `on_hold` \| `done` |  | Only projects with this status |

### `get_project`: Get a project

One project: details, tasks (with hours), job cost, its quotes, the team's notes (comments, newest first), parts used, the 50 latest time entries, and photo captions.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `get_project` · **REST:** `GET` or `POST` `/v1/tools/get_project`
- **Returns:** `{ "project": {…} }`. Each `project` has at least: `id`, `name`, `customer_name`, `status`, `due_on`, `price`, `address`, `gc_name`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `project_id` | integer | yes | Project id |

### `list_quotes`: List quotes

All quotes, newest first, with customer, status, total and project.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `list_quotes` · **REST:** `GET` or `POST` `/v1/tools/list_quotes`
- **Returns:** `{ "quotes": [ {…}, … ] }`. Each item has at least: `id`, `title`, `customer_name`, `status`, `total`, `project_id`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `status` | `draft` \| `sent` \| `won` \| `lost` |  | Only quotes with this status |

### `get_quote`: Get a quote

One quote with its lines and total.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `get_quote` · **REST:** `GET` or `POST` `/v1/tools/get_quote`
- **Returns:** `{ "quote": {…} }`. Each `quote` has at least: `id`, `title`, `customer_name`, `status`, `total`, `project_id`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `quote_id` | integer | yes | Quote id |

### `list_contractors`: List general contractors

General contractors used on past quotes and projects, with the phone and email they had last time.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `list_contractors` · **REST:** `GET` or `POST` `/v1/tools/list_contractors`
- **Returns:** `{ "contractors": [ {…}, … ] }`. Each item has at least: `name`, `phone`, `email`, plus more fields.

_No inputs._

### `list_suppliers`: List suppliers

Suppliers and outside shops, with part counts and unpaid bill amounts.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `list_suppliers` · **REST:** `GET` or `POST` `/v1/tools/list_suppliers`
- **Returns:** `{ "suppliers": [ {…}, … ] }`. Each item has at least: `id`, `name`, `kind`, plus more fields.

_No inputs._

### `get_supplier`: Get a supplier

One supplier with contact info, its parts and prices, and its 50 latest bills.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `get_supplier` · **REST:** `GET` or `POST` `/v1/tools/get_supplier`
- **Returns:** `{ "supplier": {…} }`. Each `supplier` has at least: `id`, `name`, `kind`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `supplier_id` | integer | yes | Supplier id |

### `search_parts`: Search parts

Search every supplier's current parts by name, part number or supplier name (up to 200, cheapest first for each name). Empty query lists everything.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `search_parts` · **REST:** `GET` or `POST` `/v1/tools/search_parts`
- **Returns:** `{ "parts": [ {…}, … ] }`. Each item has at least: `id`, `supplier_id`, `name`, `sku`, `unit`, `price`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `query` | string |  | Words to look for |

### `get_part_price_history`: Get a part's price history

A supplier part's past prices, newest first, with where each came from (manual, a bill, or a price list).

- **Access:** read (scope `shop.read`)
- **MCP:** tool `get_part_price_history` · **REST:** `GET` or `POST` `/v1/tools/get_part_price_history`
- **Returns:** `{ "history": [ {…}, … ] }`. Each item has at least: `price`, `recorded_at`, `source`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `part_id` | integer | yes | Part id |

### `list_bills`: List bills

Bills from suppliers (unpaid first, then newest), with supplier, total, photo count and projects.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `list_bills` · **REST:** `GET` or `POST` `/v1/tools/list_bills`
- **Returns:** `{ "bills": [ {…}, … ] }`. Each item has at least: `id`, `supplier_id`, `number`, `bill_date`, `due_date`, `paid_on`, `total`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `unpaid_only` | boolean |  | Only unpaid bills |

### `get_bill`: Get a bill

One bill with its lines (and the project or task each line is for).

- **Access:** read (scope `shop.read`)
- **MCP:** tool `get_bill` · **REST:** `GET` or `POST` `/v1/tools/get_bill`
- **Returns:** `{ "bill": {…} }`. Each `bill` has at least: `id`, `supplier_id`, `number`, `bill_date`, `due_date`, `paid_on`, `total`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `bill_id` | integer | yes | Bill id |

### `list_time`: List time entries

Time entries that overlap a window (default: the last 7 days), for everyone or one person or project. Up to 1000, newest first.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `list_time` · **REST:** `GET` or `POST` `/v1/tools/list_time`
- **Returns:** `{ "time_entries": [ {…}, … ] }`. Each item has at least: `id`, `user_id`, `project_id`, `task_id`, `started_at`, `ended_at`, `minutes`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `from` | string (date-time) |  | Window start (ISO 8601 with offset, e.g. 2026-12-18T08:00:00-07:00) |
| `to` | string (date-time) |  | Window end (ISO 8601 with offset, e.g. 2026-12-18T08:00:00-07:00) |
| `project_id` | integer |  | Only this project |
| `user_id` | integer |  | Only this person |

### `list_team`: List the team

People on the team with their access (admin = owner, worker, none = turned off) and cost per hour. Changing the team is only done in the app.

- **Access:** read (scope `shop.read`)
- **MCP:** tool `list_team` · **REST:** `GET` or `POST` `/v1/tools/list_team`
- **Returns:** `{ "people": [ {…}, … ] }`. Each item has at least: `id`, `email`, `name`, `role`, `hourly_cost`, plus more fields.

_No inputs._

## Write tools

### `create_project`: Create a project

Start a new project. Usually projects come from winning a quote (mark_quote_won); use this for jobs without a quote.

- **Access:** write (scope `shop.write`) · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)
- **MCP:** tool `create_project` · **REST:** `POST` `/v1/tools/create_project`
- **Returns:** `{ "project": {…} }`. Each `project` has at least: `id`, `name`, `customer_name`, `status`, `due_on`, `price`, `address`, `gc_name`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes | Project name |
| `customer_name` | string |  | Customer name |
| `customer_email` | string |  | Customer email |
| `customer_phone` | string |  | Customer phone |
| `address` | string |  | Job address |
| `gc_name` | string |  | General contractor, when the shop is a subcontractor |
| `gc_phone` | string |  | General contractor's phone |
| `gc_email` | string |  | General contractor's email |
| `status` | `planned` \| `active` \| `on_hold` \| `done` |  | Project status |
| `price` | number |  | What the customer pays, in US dollars |
| `due_on` | string (date) |  | Due date (YYYY-MM-DD) |
| `notes` | string |  | Notes |
| `idempotency_key` | string |  | Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy. |

### `update_project`: Update a project

Change a project. Only the fields you send change.

- **Access:** write (scope `shop.write`) · **Idempotent:** sending it twice ends the same way
- **MCP:** tool `update_project` · **REST:** `POST` `/v1/tools/update_project`
- **Returns:** `{ "project": {…} }`. Each `project` has at least: `id`, `name`, `customer_name`, `status`, `due_on`, `price`, `address`, `gc_name`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `project_id` | integer | yes | Project id |
| `name` | string |  | Project name |
| `customer_name` | string |  | Customer name |
| `customer_email` | string |  | Customer email |
| `customer_phone` | string |  | Customer phone |
| `address` | string |  | Job address |
| `gc_name` | string |  | General contractor, when the shop is a subcontractor |
| `gc_phone` | string |  | General contractor's phone |
| `gc_email` | string |  | General contractor's email |
| `status` | `planned` \| `active` \| `on_hold` \| `done` |  | Project status |
| `price` | number |  | What the customer pays, in US dollars |
| `due_on` | string (date) |  | Due date (YYYY-MM-DD) |
| `notes` | string |  | Notes |

### `add_task`: Add a task

Add a task to the end of a project's task list.

- **Access:** write (scope `shop.write`) · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)
- **MCP:** tool `add_task` · **REST:** `POST` `/v1/tools/add_task`
- **Returns:** `{ "task": {…} }`. Each `task` has at least: `id`, `project_id`, `name`, `kind`, `status`, `billable`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `project_id` | integer | yes | Project id |
| `name` | string | yes | Task name |
| `kind` | `shop` \| `outsourced` |  | shop = done in the shop; outsourced = sent to an outside shop (default shop) |
| `supplier_id` | integer |  | Outside shop (a supplier with kind outside_shop) for an outsourced task |
| `est_hours` | number |  | Estimated hours |
| `est_cost` | number |  | Estimated cost of an outsourced task, in US dollars |
| `status` | `todo` \| `doing` \| `done` |  | Task status |
| `billable` | boolean |  | Billable to the customer (default true). Not-billable time still counts in job cost. |
| `idempotency_key` | string |  | Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy. |

### `update_task`: Update a task

Change a task (name, status, estimate, billable...). Only the fields you send change.

- **Access:** write (scope `shop.write`) · **Idempotent:** sending it twice ends the same way
- **MCP:** tool `update_task` · **REST:** `POST` `/v1/tools/update_task`
- **Returns:** `{ "task": {…} }`. Each `task` has at least: `id`, `project_id`, `name`, `kind`, `status`, `billable`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `task_id` | integer | yes | Task id |
| `name` | string |  | Task name |
| `kind` | `shop` \| `outsourced` |  | shop = done in the shop; outsourced = sent to an outside shop (default shop) |
| `supplier_id` | integer |  | Outside shop (a supplier with kind outside_shop) for an outsourced task |
| `est_hours` | number |  | Estimated hours |
| `est_cost` | number |  | Estimated cost of an outsourced task, in US dollars |
| `status` | `todo` \| `doing` \| `done` |  | Task status |
| `billable` | boolean |  | Billable to the customer (default true). Not-billable time still counts in job cost. |

### `add_comment`: Add a note to a project

Add a note to a project's Comments, like what the customer said or a change of plan. It shows as written by the connected owner. Everyone on the team can read notes.

- **Access:** write (scope `shop.write`) · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)
- **MCP:** tool `add_comment` · **REST:** `POST` `/v1/tools/add_comment`
- **Returns:** `{ "comment": {…} }`. Each `comment` has at least: `id`, `body`, `created_at`, `user_name`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `project_id` | integer | yes | Project id |
| `body` | string | yes | The note |
| `idempotency_key` | string |  | Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy. |

### `add_part_used`: Record a part used

Record a part pulled from shop stock for a project. Send part_id (from search_parts) or a description.

- **Access:** write (scope `shop.write`) · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)
- **MCP:** tool `add_part_used` · **REST:** `POST` `/v1/tools/add_part_used`
- **Returns:** `{ "part_used": {…} }`. Each `part_used` has at least: `id`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `project_id` | integer | yes | Project id |
| `part_id` | integer |  | Supplier part id |
| `description` | string |  | What it is, if not a known part |
| `qty` | number |  | Amount (default 1) |
| `unit` | string |  | Unit |
| `unit_cost` | number |  | Cost per unit (default: the part's price), in US dollars |
| `used_on` | string (date) |  | Day used (default today) (YYYY-MM-DD) |
| `idempotency_key` | string |  | Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy. |

### `create_quote`: Create a quote

Make a quote. For an existing project send project_id (customer, contractor and address come from the project). For a new job send title (the new project's name) and customer_name.

- **Access:** write (scope `shop.write`) · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)
- **MCP:** tool `create_quote` · **REST:** `POST` `/v1/tools/create_quote`
- **Returns:** `{ "quote": {…} }`. Each `quote` has at least: `id`, `title`, `customer_name`, `status`, `total`, `project_id`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `project_id` | integer |  | Existing project this quote is for |
| `title` | string |  | Project name, for a new project |
| `customer_name` | string |  | Customer name |
| `customer_email` | string |  | Customer email |
| `customer_phone` | string |  | Customer phone |
| `address` | string |  | Job address |
| `gc_name` | string |  | General contractor, when the shop is a subcontractor |
| `gc_phone` | string |  | General contractor's phone |
| `gc_email` | string |  | General contractor's email |
| `status` | `draft` \| `sent` |  | Default draft |
| `sent_on` | string (date) |  | Day it was sent (YYYY-MM-DD) |
| `notes` | string |  | Notes |
| `lines` | array of objects (below) |  | Quote lines |
| `idempotency_key` | string |  | Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy. |

Each item in `lines`:

| Field | Type | Required | Description |
|---|---|---|---|
| `kind` | `labor` \| `material` \| `outsourced` \| `other` |  | labor lines become shop tasks and outsourced lines become sent-out tasks when the quote is won (default labor) |
| `description` | string | yes | What it is |
| `qty` | number |  | Amount (default 1) |
| `unit` | string |  | Unit, like hrs, bf, each, sheet |
| `unit_price` | number |  | Price per unit, in US dollars |

### `update_quote`: Update a quote

Change a quote. Only the fields you send change; if you send lines, they replace all of its lines. Use mark_quote_won when the customer says yes.

- **Access:** write (scope `shop.write`) · **Idempotent:** sending it twice ends the same way
- **MCP:** tool `update_quote` · **REST:** `POST` `/v1/tools/update_quote`
- **Returns:** `{ "quote": {…} }`. Each `quote` has at least: `id`, `title`, `customer_name`, `status`, `total`, `project_id`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `quote_id` | integer | yes | Quote id |
| `title` | string |  | Title |
| `customer_name` | string |  | Customer name |
| `customer_email` | string |  | Customer email |
| `customer_phone` | string |  | Customer phone |
| `address` | string |  | Job address |
| `gc_name` | string |  | General contractor, when the shop is a subcontractor |
| `gc_phone` | string |  | General contractor's phone |
| `gc_email` | string |  | General contractor's email |
| `status` | `draft` \| `sent` \| `lost` |  | Status |
| `sent_on` | string (date) |  | Day it was sent (YYYY-MM-DD) |
| `decided_on` | string (date) |  | Day the customer decided (YYYY-MM-DD) |
| `notes` | string |  | Notes |
| `lines` | array of objects (below) |  | All of the quote's lines |

Each item in `lines`:

| Field | Type | Required | Description |
|---|---|---|---|
| `kind` | `labor` \| `material` \| `outsourced` \| `other` |  | labor lines become shop tasks and outsourced lines become sent-out tasks when the quote is won (default labor) |
| `description` | string | yes | What it is |
| `qty` | number |  | Amount (default 1) |
| `unit` | string |  | Unit, like hrs, bf, each, sheet |
| `unit_price` | number |  | Price per unit, in US dollars |

### `mark_quote_won`: Mark a quote won

The customer said yes. Adds the quote's total to its project (or makes a new project) and turns labor and outsourced lines into tasks. Safe to repeat: a quote already won just returns its project.

- **Access:** write (scope `shop.write`) · **Idempotent:** sending it twice ends the same way
- **MCP:** tool `mark_quote_won` · **REST:** `POST` `/v1/tools/mark_quote_won`
- **Returns:** `{ "quote": {…}, "project": {…} }`. Each `quote` has at least: `id`, `title`, `customer_name`, `status`, `total`, `project_id`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `quote_id` | integer | yes | Quote id |

### `create_supplier`: Add a supplier

Add a supplier (sells parts) or an outside shop (does outsourced work).

- **Access:** write (scope `shop.write`) · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)
- **MCP:** tool `create_supplier` · **REST:** `POST` `/v1/tools/create_supplier`
- **Returns:** `{ "supplier": {…} }`. Each `supplier` has at least: `id`, `name`, `kind`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes | Supplier name |
| `kind` | `supplier` \| `outside_shop` |  | supplier = sells parts; outside_shop = does outsourced work (default supplier) |
| `contact` | string |  | Contact person |
| `phone` | string |  | Phone |
| `email` | string |  | Email |
| `website` | string |  | Website |
| `notes` | string |  | Notes |
| `idempotency_key` | string |  | Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy. |

### `update_supplier`: Update a supplier

Change a supplier. Only the fields you send change.

- **Access:** write (scope `shop.write`) · **Idempotent:** sending it twice ends the same way
- **MCP:** tool `update_supplier` · **REST:** `POST` `/v1/tools/update_supplier`
- **Returns:** `{ "supplier": {…} }`. Each `supplier` has at least: `id`, `name`, `kind`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `supplier_id` | integer | yes | Supplier id |
| `name` | string |  | Supplier name |
| `kind` | `supplier` \| `outside_shop` |  | supplier = sells parts; outside_shop = does outsourced work (default supplier) |
| `contact` | string |  | Contact person |
| `phone` | string |  | Phone |
| `email` | string |  | Email |
| `website` | string |  | Website |
| `notes` | string |  | Notes |
| `archived` | boolean |  | Hide this supplier |

### `add_supplier_part`: Add a part to a supplier's price list

Add a part and its price to a supplier's price list.

- **Access:** write (scope `shop.write`) · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)
- **MCP:** tool `add_supplier_part` · **REST:** `POST` `/v1/tools/add_supplier_part`
- **Returns:** `{ "part": {…} }`. Each `part` has at least: `id`, `supplier_id`, `name`, `sku`, `unit`, `price`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `supplier_id` | integer | yes | Supplier id |
| `name` | string | yes | Part name |
| `sku` | string |  | Supplier's part number |
| `unit` | string |  | Sold by: each, bf, sheet... (default each) |
| `price` | number | yes | Price per unit, in US dollars |
| `idempotency_key` | string |  | Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy. |

### `update_supplier_part`: Update a supplier's part

Change a supplier's part or its price (the old price is kept in its history). Only the fields you send change.

- **Access:** write (scope `shop.write`) · **Idempotent:** sending it twice ends the same way
- **MCP:** tool `update_supplier_part` · **REST:** `POST` `/v1/tools/update_supplier_part`
- **Returns:** `{ "part": {…} }`. Each `part` has at least: `id`, `supplier_id`, `name`, `sku`, `unit`, `price`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `part_id` | integer | yes | Part id |
| `name` | string |  | Part name |
| `sku` | string |  | Supplier's part number |
| `unit` | string |  | Sold by |
| `price` | number |  | Price per unit, in US dollars |
| `archived` | boolean |  | Hide this part |

### `create_bill`: Log a supplier bill

Log a bill from a supplier. Lines can point at a project (parts bought for the job) or an outsourced task (what an outside shop charged). Lines with part_id update that part's price unless update_prices is false.

- **Access:** write (scope `shop.write`) · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)
- **MCP:** tool `create_bill` · **REST:** `POST` `/v1/tools/create_bill`
- **Returns:** `{ "bill": {…} }`. Each `bill` has at least: `id`, `supplier_id`, `number`, `bill_date`, `due_date`, `paid_on`, `total`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `supplier_id` | integer | yes | Supplier id |
| `number` | string |  | Bill or invoice number |
| `bill_date` | string (date) | yes | Bill date (YYYY-MM-DD) |
| `due_date` | string (date) |  | Due date (YYYY-MM-DD) |
| `paid_on` | string (date) |  | Day it was paid, if already paid (YYYY-MM-DD) |
| `notes` | string |  | Notes |
| `update_prices` | boolean |  | Update part prices from this bill (default true) |
| `lines` | array of objects (below) | yes | Bill lines |
| `idempotency_key` | string |  | Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy. |

Each item in `lines`:

| Field | Type | Required | Description |
|---|---|---|---|
| `description` | string | yes | What was bought |
| `qty` | number |  | Amount (default 1) |
| `unit` | string |  | Unit |
| `unit_price` | number |  | Price per unit, in US dollars |
| `part_id` | integer |  | Supplier's part (its price is updated from this line unless update_prices is false) |
| `project_id` | integer |  | Project it was bought for |
| `task_id` | integer |  | Outsourced task this line pays for |

### `mark_bill_paid`: Mark a bill paid

Mark a bill paid on a day (default today). Safe to repeat.

- **Access:** write (scope `shop.write`) · **Idempotent:** sending it twice ends the same way
- **MCP:** tool `mark_bill_paid` · **REST:** `POST` `/v1/tools/mark_bill_paid`
- **Returns:** `{ "bill": {…} }`. Each `bill` has at least: `id`, `supplier_id`, `number`, `bill_date`, `due_date`, `paid_on`, `total`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `bill_id` | integer | yes | Bill id |
| `paid_on` | string (date) |  | Day paid (default today) (YYYY-MM-DD) |

### `log_time`: Log time worked

Add time someone worked on a project (and optionally one of its tasks). For shop time that is not for a customer (cleaning, maintenance, training, other), use the Shop project (the one with is_shop = 1 in list_projects); it is never billed. Default person: the connected owner. 24 hours at most per entry. The shop is on Mountain time.

- **Access:** write (scope `shop.write`) · **Idempotent with a key:** send `idempotency_key` (or the `Idempotency-Key` header)
- **MCP:** tool `log_time` · **REST:** `POST` `/v1/tools/log_time`
- **Returns:** `{ "time_entry": {…} }`. Each `time_entry` has at least: `id`, `user_id`, `project_id`, `task_id`, `started_at`, `ended_at`, `minutes`, plus more fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `project_id` | integer | yes | Project id |
| `task_id` | integer |  | Task id on that project |
| `started_at` | string (date-time) | yes | Start (ISO 8601 with offset, e.g. 2026-12-18T08:00:00-07:00) |
| `ended_at` | string (date-time) | yes | End (ISO 8601 with offset, e.g. 2026-12-18T08:00:00-07:00) |
| `note` | string |  | Note |
| `user_id` | integer |  | Person (from list_team) |
| `idempotency_key` | string |  | Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy. |
