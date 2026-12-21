// The connector's tools. The same list is served two ways: as MCP tools at /mcp and as REST endpoints at /v1/tools/{name}.
// Each tool calls the app's own /api routes as the connected owner, so the app's checks and permissions always apply.
// Money goes in and out in US dollars (the app keeps cents). Nothing here deletes anything.

export type Access = 'read' | 'write';
export type Call = (method: string, path: string, body?: unknown) => Promise<any>;
type Args = Record<string, any>;
type Schema = Record<string, any>;

export interface Tool {
  name: string;
  title: string;
  description: string;
  access: Access;
  /** natural: sending it twice ends the same way. key: send idempotency_key so a retry can't make a second copy. */
  idempotency: 'natural' | 'key';
  input: Schema;
  output: Schema;
  run: (a: Args, api: Call) => Promise<Record<string, unknown>>;
}

export class ToolError extends Error {
  constructor(public code: string, message: string, public status: number) { super(message); }
}

// ---------- schema helpers ----------
const int = (description: string): Schema => ({ type: 'integer', minimum: 1, description });
const str = (description: string, maxLength = 500): Schema => ({ type: 'string', maxLength, description });
const date = (description: string): Schema => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: `${description} (YYYY-MM-DD)` });
const time = (description: string): Schema => ({ type: 'string', format: 'date-time', maxLength: 40, description: `${description} (ISO 8601 with offset, e.g. 2026-12-18T08:00:00-07:00)` });
const usd = (description: string): Schema => ({ type: 'number', description: `${description}, in US dollars` });
const num = (description: string): Schema => ({ type: 'number', description });
const bool = (description: string): Schema => ({ type: 'boolean', description });
const oneOf = (values: string[], description: string): Schema => ({ type: 'string', enum: values, description });
const obj = (properties: Schema, required: string[] = []): Schema => ({ type: 'object', properties, required, additionalProperties: false });
const IDEMPOTENCY_KEY = { type: 'string', minLength: 1, maxLength: 100,
  description: 'Optional but recommended: a unique string for this action (e.g. a UUID). Sending the same key again within 24 hours returns the first result instead of making a copy.' };

// outputs (open objects: records carry more fields than listed)
const record = (properties: Schema = {}, required: string[] = ['id']): Schema =>
  ({ type: 'object', properties: { id: { type: 'integer' }, ...properties }, required, additionalProperties: true });
const out = (key: string, s: Schema): Schema => ({ type: 'object', properties: { [key]: s }, required: [key], additionalProperties: false });
const list = (key: string, item: Schema = record()): Schema => out(key, { type: 'array', items: item });
const nstr = { type: ['string', 'null'] }, nnum = { type: ['number', 'null'] };

const PROJECT_OUT = record({ name: { type: 'string' }, customer_name: nstr, status: { type: 'string' }, due_on: nstr, price: nnum, address: nstr, gc_name: nstr });
const TASK_OUT = record({ project_id: { type: 'integer' }, name: { type: 'string' }, kind: { type: 'string' }, status: { type: 'string' }, billable: { type: 'integer' } });
const QUOTE_OUT = record({ title: { type: 'string' }, customer_name: nstr, status: { type: 'string' }, total: { type: 'number' }, project_id: { type: ['integer', 'null'] } });
const SUPPLIER_OUT = record({ name: { type: 'string' }, kind: { type: 'string' } });
const PART_OUT = record({ supplier_id: { type: 'integer' }, name: { type: 'string' }, sku: nstr, unit: { type: 'string' }, price: { type: 'number' } });
const BILL_OUT = record({ supplier_id: { type: 'integer' }, number: nstr, bill_date: { type: 'string' }, due_date: nstr, paid_on: nstr, total: { type: 'number' } });
const TIME_OUT = record({ user_id: { type: 'integer' }, project_id: { type: 'integer' }, task_id: { type: ['integer', 'null'] }, started_at: { type: 'string' }, ended_at: nstr, minutes: { type: 'number' } });

// ---------- shared input pieces ----------
const JOB = {
  customer_name: str('Customer name', 120), customer_email: str('Customer email', 120), customer_phone: str('Customer phone', 40),
  address: str('Job address', 300), gc_name: str('General contractor, when the shop is a subcontractor', 120),
  gc_phone: str("General contractor's phone", 40), gc_email: str("General contractor's email", 120),
};
const JOB_KEYS = Object.keys(JOB);
const PROJECT = { name: str('Project name', 200), ...JOB, status: oneOf(['planned', 'active', 'on_hold', 'done'], 'Project status'),
  price: usd('What the customer pays'), due_on: date('Due date'), notes: str('Notes', 4000) };
const PROJECT_KEYS = ['name', ...JOB_KEYS, 'status', 'due_on', 'notes'];
const QUOTE_LINE = obj({
  kind: oneOf(['labor', 'material', 'outsourced', 'other'], 'labor lines become shop tasks and outsourced lines become sent-out tasks when the quote is won (default labor)'),
  description: str('What it is', 300), qty: num('Amount (default 1)'), unit: str('Unit, like hrs, bf, each, sheet', 20), unit_price: usd('Price per unit'),
}, ['description']);
const TASK = { name: str('Task name', 200), kind: oneOf(['shop', 'outsourced'], 'shop = done in the shop; outsourced = sent to an outside shop (default shop)'),
  supplier_id: int('Outside shop (a supplier with kind outside_shop) for an outsourced task'), est_hours: num('Estimated hours'),
  est_cost: usd('Estimated cost of an outsourced task'), status: oneOf(['todo', 'doing', 'done'], 'Task status'),
  billable: bool('Billable to the customer (default true). Not-billable time still counts in job cost.') };
const TASK_KEYS = ['name', 'kind', 'supplier_id', 'est_hours', 'status', 'billable'];
const SUPPLIER = { name: str('Supplier name', 120), kind: oneOf(['supplier', 'outside_shop'], 'supplier = sells parts; outside_shop = does outsourced work (default supplier)'),
  contact: str('Contact person', 120), phone: str('Phone', 40), email: str('Email', 120), website: str('Website', 200), notes: str('Notes', 2000) };
const SUPPLIER_KEYS = Object.keys(SUPPLIER);
const BILL_LINE = obj({
  description: str('What was bought', 300), qty: num('Amount (default 1)'), unit: str('Unit', 20), unit_price: usd('Price per unit'),
  part_id: int("Supplier's part (its price is updated from this line unless update_prices is false)"), project_id: int('Project it was bought for'),
  task_id: int('Outsourced task this line pays for'),
}, ['description']);

// ---------- money: dollars in tools, cents in the app ----------
const toCents = (v: unknown) => (v === undefined ? undefined : v === null ? null : Math.round(Number(v) * 100));
export function dollars(x: any): any {
  if (Array.isArray(x)) return x.map(dollars);
  if (!x || typeof x !== 'object') return x;
  const o: any = {};
  for (const [k, v] of Object.entries(x)) {
    if (k === 'cents' && typeof v === 'number') o.amount = v / 100;
    else if (k.endsWith('_cents') && (typeof v === 'number' || v === null)) o[k.slice(0, -6)] = v === null ? null : (v as number) / 100;
    else o[k] = dollars(v);
  }
  return o;
}
function pick(a: Args, keys: string[], money: string[] = []) {
  const b: Args = {};
  for (const k of keys) if (a[k] !== undefined) b[k] = a[k];
  for (const k of money) if (a[k] !== undefined) b[`${k}_cents`] = toCents(a[k]);
  return b;
}
const linesToCents = (lines: any[] | undefined) => lines?.map(({ unit_price, ...l }: any) => ({ ...l, unit_price_cents: toCents(unit_price) ?? 0 }));
const filterBy = <T>(rows: T[], f: (r: T) => boolean) => rows.filter(f);

// ---------- the tools ----------
const t = (tool: Omit<Tool, 'idempotency'> & { idempotency?: Tool['idempotency'] }): Tool => {
  const idempotency = tool.idempotency ?? 'natural';
  const input = idempotency === 'key' ? { ...tool.input, properties: { ...tool.input.properties, idempotency_key: IDEMPOTENCY_KEY } } : tool.input;
  return { ...tool, idempotency, input };
};

export const TOOLS: Tool[] = [
  // ----- reads -----
  t({ name: 'get_overview', title: 'Shop overview', access: 'read',
    description: 'Shop at a glance: open quotes (count and amount), quotes won and lost in the last 90 days, unpaid bills (count, amount, overdue), active projects, and who is clocked in now.',
    input: obj({}), output: out('overview', { type: 'object' }),
    run: async (_, api) => ({ overview: await api('GET', '/api/summary') }) }),
  t({ name: 'get_report', title: 'Business report', access: 'read',
    description: 'How the business is doing over a period (default: this month so far), compared with the same number of days before: sales won, win rate, profit and margin on finished jobs, earned per hour, billable vs. shop hours, spending; plus 12 months of sales vs. costs, open jobs against budget, hours by person, best customers and contractors, and spending by supplier.',
    input: obj({ from: date('First day'), to: date('Day after the last day') }), output: out('report', { type: 'object' }),
    run: async (a, api) => {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
      const to = a.to ?? new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
      return { report: await api('GET', `/api/reports?from=${a.from ?? today.slice(0, 8) + '01'}&to=${to}`) };
    } }),
  t({ name: 'list_projects', title: 'List projects', access: 'read',
    description: 'All projects with customer, contractor, status, due date, price, task counts, hours and job cost so far (labor, parts, outsourced). The built-in Shop project (is_shop = 1) holds time that is not for a customer and is never billed or quoted.',
    input: obj({ status: oneOf(['planned', 'active', 'on_hold', 'done'], 'Only projects with this status') }), output: list('projects', PROJECT_OUT),
    run: async (a, api) => ({ projects: filterBy(await api('GET', '/api/projects'), (p: any) => !a.status || p.status === a.status) }) }),
  t({ name: 'get_project', title: 'Get a project', access: 'read',
    description: 'One project: details, tasks (with hours), job cost, its quotes, the team\'s notes (comments, newest first), parts used, the 50 latest time entries, and photo captions.',
    input: obj({ project_id: int('Project id') }, ['project_id']), output: out('project', PROJECT_OUT),
    run: async (a, api) => {
      const id = a.project_id;
      const p = await api('GET', `/api/projects/${id}`);
      const [quotes, parts, time, photos, comments] = await Promise.all([api('GET', `/api/projects/${id}/quotes`), api('GET', `/api/projects/${id}/parts`),
        api('GET', `/api/projects/${id}/time`), api('GET', `/api/projects/${id}/photos`), api('GET', `/api/projects/${id}/comments`)]);
      return { project: { ...p, quotes, comments, parts_used: parts, recent_time: time.slice(0, 50), photos: photos.map((f: any) => ({ id: f.id, caption: f.caption, created_at: f.created_at })) } };
    } }),
  t({ name: 'list_quotes', title: 'List quotes', access: 'read', description: 'All quotes, newest first, with customer, status, total and project.',
    input: obj({ status: oneOf(['draft', 'sent', 'won', 'lost'], 'Only quotes with this status') }), output: list('quotes', QUOTE_OUT),
    run: async (a, api) => ({ quotes: filterBy(await api('GET', '/api/quotes'), (q: any) => !a.status || q.status === a.status) }) }),
  t({ name: 'get_quote', title: 'Get a quote', access: 'read', description: 'One quote with its lines and total.',
    input: obj({ quote_id: int('Quote id') }, ['quote_id']), output: out('quote', QUOTE_OUT),
    run: async (a, api) => ({ quote: await api('GET', `/api/quotes/${a.quote_id}`) }) }),
  t({ name: 'list_contractors', title: 'List general contractors', access: 'read', description: 'General contractors used on past quotes and projects, with the phone and email they had last time.',
    input: obj({}), output: list('contractors', { type: 'object', properties: { name: { type: 'string' }, phone: nstr, email: nstr }, required: ['name'] }),
    run: async (_, api) => ({ contractors: await api('GET', '/api/contractors') }) }),
  t({ name: 'list_suppliers', title: 'List suppliers', access: 'read', description: 'Suppliers and outside shops, with part counts and unpaid bill amounts.',
    input: obj({}), output: list('suppliers', SUPPLIER_OUT),
    run: async (_, api) => ({ suppliers: await api('GET', '/api/suppliers') }) }),
  t({ name: 'get_supplier', title: 'Get a supplier', access: 'read', description: 'One supplier with contact info, its parts and prices, and its 50 latest bills.',
    input: obj({ supplier_id: int('Supplier id') }, ['supplier_id']), output: out('supplier', SUPPLIER_OUT),
    run: async (a, api) => ({ supplier: await api('GET', `/api/suppliers/${a.supplier_id}`) }) }),
  t({ name: 'search_parts', title: 'Search parts', access: 'read',
    description: "Search every supplier's current parts by name, part number or supplier name (up to 200, cheapest first for each name). Empty query lists everything.",
    input: obj({ query: str('Words to look for', 100) }), output: list('parts', PART_OUT),
    run: async (a, api) => ({ parts: await api('GET', `/api/parts?q=${encodeURIComponent(a.query ?? '')}`) }) }),
  t({ name: 'get_part_price_history', title: "Get a part's price history", access: 'read', description: "A supplier part's past prices, newest first, with where each came from (manual, a bill, or a price list).",
    input: obj({ part_id: int('Part id') }, ['part_id']),
    output: list('history', { type: 'object', properties: { price: { type: 'number' }, recorded_at: { type: 'string' }, source: nstr }, required: ['price'] }),
    run: async (a, api) => ({ history: await api('GET', `/api/parts/${a.part_id}/history`) }) }),
  t({ name: 'list_bills', title: 'List bills', access: 'read', description: 'Bills from suppliers (unpaid first, then newest), with supplier, total, photo count and projects.',
    input: obj({ unpaid_only: bool('Only unpaid bills') }), output: list('bills', BILL_OUT),
    run: async (a, api) => ({ bills: filterBy(await api('GET', '/api/bills'), (b: any) => !a.unpaid_only || !b.paid_on) }) }),
  t({ name: 'get_bill', title: 'Get a bill', access: 'read', description: 'One bill with its lines (and the project or task each line is for).',
    input: obj({ bill_id: int('Bill id') }, ['bill_id']), output: out('bill', BILL_OUT),
    run: async (a, api) => ({ bill: await api('GET', `/api/bills/${a.bill_id}`) }) }),
  t({ name: 'list_time', title: 'List time entries', access: 'read',
    description: 'Time entries that overlap a window (default: the last 7 days), for everyone or one person or project. Up to 1000, newest first.',
    input: obj({ from: time('Window start'), to: time('Window end'), project_id: int('Only this project'), user_id: int('Only this person') }),
    output: list('time_entries', TIME_OUT),
    run: async (a, api) => {
      const q = new URLSearchParams({ from: a.from ?? new Date(Date.now() - 7 * 86400000).toISOString(), to: a.to ?? new Date().toISOString() });
      if (a.project_id) q.set('project_id', String(a.project_id));
      if (a.user_id) q.set('user_id', String(a.user_id));
      return { time_entries: await api('GET', `/api/time?${q}`) };
    } }),
  t({ name: 'list_team', title: 'List the team', access: 'read', description: 'People on the team with their access (admin = owner, worker, none = turned off) and cost per hour. Changing the team is only done in the app.',
    input: obj({}), output: list('people', record({ email: { type: 'string' }, name: nstr, role: { type: 'string' }, hourly_cost: { type: 'number' } })),
    run: async (_, api) => ({ people: await api('GET', '/api/users') }) }),

  // ----- writes -----
  t({ name: 'create_project', title: 'Create a project', access: 'write', idempotency: 'key',
    description: 'Start a new project. Usually projects come from winning a quote (mark_quote_won); use this for jobs without a quote.',
    input: obj(PROJECT, ['name']), output: out('project', PROJECT_OUT),
    run: async (a, api) => {
      const { id } = await api('POST', '/api/projects', pick(a, PROJECT_KEYS, ['price']));
      return { project: await api('GET', `/api/projects/${id}`) };
    } }),
  t({ name: 'update_project', title: 'Update a project', access: 'write', description: 'Change a project. Only the fields you send change.',
    input: obj({ project_id: int('Project id'), ...PROJECT }, ['project_id']), output: out('project', PROJECT_OUT),
    run: async (a, api) => {
      const p = await api('GET', `/api/projects/${a.project_id}`);
      await api('PUT', `/api/projects/${a.project_id}`, { ...p, ...pick(a, PROJECT_KEYS, ['price']) });
      return { project: await api('GET', `/api/projects/${a.project_id}`) };
    } }),
  t({ name: 'add_task', title: 'Add a task', access: 'write', idempotency: 'key', description: 'Add a task to the end of a project\'s task list.',
    input: obj({ project_id: int('Project id'), ...TASK }, ['project_id', 'name']), output: out('task', TASK_OUT),
    run: async (a, api) => {
      const { id } = await api('POST', `/api/projects/${a.project_id}/tasks`, pick(a, TASK_KEYS, ['est_cost']));
      return { task: await api('GET', `/api/tasks/${id}`) };
    } }),
  t({ name: 'update_task', title: 'Update a task', access: 'write', description: 'Change a task (name, status, estimate, billable...). Only the fields you send change.',
    input: obj({ task_id: int('Task id'), ...TASK }, ['task_id']), output: out('task', TASK_OUT),
    run: async (a, api) => {
      await api('PUT', `/api/tasks/${a.task_id}`, pick(a, TASK_KEYS, ['est_cost']));
      return { task: await api('GET', `/api/tasks/${a.task_id}`) };
    } }),
  t({ name: 'add_comment', title: 'Add a note to a project', access: 'write', idempotency: 'key',
    description: 'Add a note to a project\'s Comments, like what the customer said or a change of plan. It shows as written by the connected owner. Everyone on the team can read notes.',
    input: obj({ project_id: int('Project id'), body: str('The note', 4000) }, ['project_id', 'body']),
    output: out('comment', record({ body: { type: 'string' }, created_at: { type: 'string' }, user_name: nstr })),
    run: async (a, api) => {
      const { id } = await api('POST', `/api/projects/${a.project_id}/comments`, { body: a.body });
      const all = await api('GET', `/api/projects/${a.project_id}/comments`);
      return { comment: all.find((m: any) => m.id === id) ?? { id } };
    } }),
  t({ name: 'add_part_used', title: 'Record a part used', access: 'write', idempotency: 'key',
    description: 'Record a part pulled from shop stock for a project. Send part_id (from search_parts) or a description.',
    input: obj({ project_id: int('Project id'), part_id: int('Supplier part id'), description: str('What it is, if not a known part', 300),
      qty: num('Amount (default 1)'), unit: str('Unit', 20), unit_cost: usd("Cost per unit (default: the part's price)"), used_on: date('Day used (default today)') }, ['project_id']),
    output: out('part_used', record()),
    run: async (a, api) => ({ part_used: { id: (await api('POST', `/api/projects/${a.project_id}/parts`, pick(a, ['part_id', 'description', 'qty', 'unit', 'used_on'], ['unit_cost']))).id } }) }),
  t({ name: 'create_quote', title: 'Create a quote', access: 'write', idempotency: 'key',
    description: 'Make a quote. For an existing project send project_id (customer, contractor and address come from the project). For a new job send title (the new project\'s name) and customer_name.',
    input: obj({ project_id: int('Existing project this quote is for'), title: str('Project name, for a new project', 200), ...JOB,
      status: oneOf(['draft', 'sent'], 'Default draft'), sent_on: date('Day it was sent'), notes: str('Notes', 4000),
      lines: { type: 'array', maxItems: 200, items: QUOTE_LINE, description: 'Quote lines' } }),
    output: out('quote', QUOTE_OUT),
    run: async (a, api) => {
      const { id } = await api('POST', '/api/quotes', { ...pick(a, ['project_id', 'title', ...JOB_KEYS, 'status', 'sent_on', 'notes']), lines: linesToCents(a.lines) ?? [] });
      return { quote: await api('GET', `/api/quotes/${id}`) };
    } }),
  t({ name: 'update_quote', title: 'Update a quote', access: 'write',
    description: 'Change a quote. Only the fields you send change; if you send lines, they replace all of its lines. Use mark_quote_won when the customer says yes.',
    input: obj({ quote_id: int('Quote id'), title: str('Title', 200), ...JOB, status: oneOf(['draft', 'sent', 'lost'], 'Status'),
      sent_on: date('Day it was sent'), decided_on: date('Day the customer decided'), notes: str('Notes', 4000),
      lines: { type: 'array', maxItems: 200, items: QUOTE_LINE, description: 'All of the quote\'s lines' } }, ['quote_id']),
    output: out('quote', QUOTE_OUT),
    run: async (a, api) => {
      const q = await api('GET', `/api/quotes/${a.quote_id}`);
      await api('PUT', `/api/quotes/${a.quote_id}`, { ...q, ...pick(a, ['title', ...JOB_KEYS, 'status', 'sent_on', 'decided_on', 'notes']), lines: linesToCents(a.lines) ?? q.lines });
      return { quote: await api('GET', `/api/quotes/${a.quote_id}`) };
    } }),
  t({ name: 'mark_quote_won', title: 'Mark a quote won', access: 'write',
    description: 'The customer said yes. Adds the quote\'s total to its project (or makes a new project) and turns labor and outsourced lines into tasks. Safe to repeat: a quote already won just returns its project.',
    input: obj({ quote_id: int('Quote id') }, ['quote_id']),
    output: { type: 'object', properties: { quote: QUOTE_OUT, project: PROJECT_OUT }, required: ['quote', 'project'], additionalProperties: false },
    run: async (a, api) => {
      const { project_id } = await api('POST', `/api/quotes/${a.quote_id}/win`);
      return { quote: await api('GET', `/api/quotes/${a.quote_id}`), project: await api('GET', `/api/projects/${project_id}`) };
    } }),
  t({ name: 'create_supplier', title: 'Add a supplier', access: 'write', idempotency: 'key', description: 'Add a supplier (sells parts) or an outside shop (does outsourced work).',
    input: obj(SUPPLIER, ['name']), output: out('supplier', SUPPLIER_OUT),
    run: async (a, api) => {
      const { id } = await api('POST', '/api/suppliers', pick(a, SUPPLIER_KEYS));
      return { supplier: await api('GET', `/api/suppliers/${id}`) };
    } }),
  t({ name: 'update_supplier', title: 'Update a supplier', access: 'write', description: 'Change a supplier. Only the fields you send change.',
    input: obj({ supplier_id: int('Supplier id'), ...SUPPLIER, archived: bool('Hide this supplier') }, ['supplier_id']), output: out('supplier', SUPPLIER_OUT),
    run: async (a, api) => {
      const s = await api('GET', `/api/suppliers/${a.supplier_id}`);
      await api('PUT', `/api/suppliers/${a.supplier_id}`, { ...s, ...pick(a, [...SUPPLIER_KEYS, 'archived']) });
      return { supplier: await api('GET', `/api/suppliers/${a.supplier_id}`) };
    } }),
  t({ name: 'add_supplier_part', title: "Add a part to a supplier's price list", access: 'write', idempotency: 'key', description: "Add a part and its price to a supplier's price list.",
    input: obj({ supplier_id: int('Supplier id'), name: str('Part name', 200), sku: str("Supplier's part number", 60), unit: str('Sold by: each, bf, sheet... (default each)', 20),
      price: usd('Price per unit') }, ['supplier_id', 'name', 'price']),
    output: out('part', PART_OUT),
    run: async (a, api) => {
      const { id } = await api('POST', `/api/suppliers/${a.supplier_id}/parts`, pick(a, ['name', 'sku', 'unit'], ['price']));
      return { part: await api('GET', `/api/parts/${id}`) };
    } }),
  t({ name: 'update_supplier_part', title: "Update a supplier's part", access: 'write',
    description: "Change a supplier's part or its price (the old price is kept in its history). Only the fields you send change.",
    input: obj({ part_id: int('Part id'), name: str('Part name', 200), sku: str("Supplier's part number", 60), unit: str('Sold by', 20), price: usd('Price per unit'),
      archived: bool('Hide this part') }, ['part_id']),
    output: out('part', PART_OUT),
    run: async (a, api) => {
      await api('PUT', `/api/parts/${a.part_id}`, pick(a, ['name', 'sku', 'unit', 'archived'], ['price']));
      return { part: await api('GET', `/api/parts/${a.part_id}`) };
    } }),
  t({ name: 'create_bill', title: 'Log a supplier bill', access: 'write', idempotency: 'key',
    description: "Log a bill from a supplier. Lines can point at a project (parts bought for the job) or an outsourced task (what an outside shop charged). Lines with part_id update that part's price unless update_prices is false.",
    input: obj({ supplier_id: int('Supplier id'), number: str('Bill or invoice number', 60), bill_date: date('Bill date'), due_date: date('Due date'),
      paid_on: date('Day it was paid, if already paid'), notes: str('Notes', 2000), update_prices: bool('Update part prices from this bill (default true)'),
      lines: { type: 'array', minItems: 1, maxItems: 300, items: BILL_LINE, description: 'Bill lines' } }, ['supplier_id', 'bill_date', 'lines']),
    output: out('bill', BILL_OUT),
    run: async (a, api) => {
      const { id } = await api('POST', '/api/bills', { ...pick(a, ['supplier_id', 'number', 'bill_date', 'due_date', 'paid_on', 'notes', 'update_prices']), lines: linesToCents(a.lines) });
      return { bill: await api('GET', `/api/bills/${id}`) };
    } }),
  t({ name: 'mark_bill_paid', title: 'Mark a bill paid', access: 'write', description: 'Mark a bill paid on a day (default today). Safe to repeat.',
    input: obj({ bill_id: int('Bill id'), paid_on: date('Day paid (default today)') }, ['bill_id']), output: out('bill', BILL_OUT),
    run: async (a, api) => {
      await api('GET', `/api/bills/${a.bill_id}`); // so a wrong id says not_found
      await api('POST', `/api/bills/${a.bill_id}/paid`, pick(a, ['paid_on']));
      return { bill: await api('GET', `/api/bills/${a.bill_id}`) };
    } }),
  t({ name: 'log_time', title: 'Log time worked', access: 'write', idempotency: 'key',
    description: 'Add time someone worked on a project (and optionally one of its tasks). For shop time that is not for a customer (cleaning, maintenance, training, other), use the Shop project (the one with is_shop = 1 in list_projects); it is never billed. Default person: the connected owner. 24 hours at most per entry. The shop is on Mountain time.',
    input: obj({ project_id: int('Project id'), task_id: int('Task id on that project'), started_at: time('Start'), ended_at: time('End'),
      note: str('Note', 500), user_id: int('Person (from list_team)') }, ['project_id', 'started_at', 'ended_at']),
    output: out('time_entry', TIME_OUT),
    run: async (a, api) => {
      const { id } = await api('POST', '/api/time', pick(a, ['project_id', 'task_id', 'started_at', 'ended_at', 'note', 'user_id']));
      const rows = await api('GET', `/api/projects/${a.project_id}/time`);
      return { time_entry: rows.find((r: any) => r.id === id) ?? { id } };
    } }),
];

// ---------- input checking (a small JSON Schema subset: the parts the tools use) ----------
export function check(s: Schema, v: unknown, path = 'input'): string | null {
  const types: string[] = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  const is = (ty: string) => (ty === 'integer' ? Number.isInteger(v) : ty === 'number' ? typeof v === 'number' && Number.isFinite(v)
    : ty === 'array' ? Array.isArray(v) : ty === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v) : ty === 'null' ? v === null : typeof v === ty);
  if (types.length && !types.some(is)) return `${path} must be ${types.join(' or ')}`;
  if (s.enum && !s.enum.includes(v)) return `${path} must be one of: ${s.enum.join(', ')}`;
  if (typeof v === 'string') {
    if (s.minLength && v.length < s.minLength) return `${path} is too short`;
    if (s.maxLength && v.length > s.maxLength) return `${path} is longer than ${s.maxLength} characters`;
    if (s.pattern && !new RegExp(s.pattern).test(v)) return `${path} must look like ${s.pattern === '^\\d{4}-\\d{2}-\\d{2}$' ? '2026-12-18' : s.pattern}`;
    if (s.format === 'date-time' && isNaN(Date.parse(v))) return `${path} must be an ISO 8601 time`;
  }
  if (typeof v === 'number' && s.minimum !== undefined && v < s.minimum) return `${path} must be at least ${s.minimum}`;
  if (Array.isArray(v)) {
    if (s.minItems && v.length < s.minItems) return `${path} needs at least ${s.minItems} item(s)`;
    if (s.maxItems && v.length > s.maxItems) return `${path} can have at most ${s.maxItems} items`;
    if (s.items) for (const [i, x] of v.entries()) { const e = check(s.items, x, `${path}[${i}]`); if (e) return e; }
  }
  if (is('object') && s.properties) {
    const o = v as Args;
    for (const k of s.required ?? []) if (o[k] === undefined || o[k] === null || o[k] === '') return `${path}.${k} is required`;
    for (const [k, x] of Object.entries(o)) {
      const ps = s.properties[k];
      if (!ps) { if (s.additionalProperties === false) return `${path}.${k} is not a known field`; continue; }
      if (x === undefined || (x === null && !(s.required ?? []).includes(k))) continue;
      const e = check(ps, x, `${path}.${k}`);
      if (e) return e;
    }
  }
  return null;
}

/** Turns query-string values into the types the tool expects (for GET /v1/tools/{name}). */
export function fromQuery(tool: Tool, q: Record<string, string>): Args {
  const a: Args = {};
  for (const [k, v] of Object.entries(q)) {
    const ty = tool.input.properties?.[k]?.type;
    a[k] = ty === 'integer' || ty === 'number' ? (v.trim() === '' ? v : Number(v)) : ty === 'boolean' ? (v === 'true' ? true : v === 'false' ? false : v) : v;
  }
  return a;
}
