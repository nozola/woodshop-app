// End-to-end tests. Run `bash test/start.sh` first, then `node test/e2e.mjs`.
// Signs in through the fake Google (test/mock-google.mjs) and drives the real app in a browser.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';

const BASE = 'http://127.0.0.1:8787';
const GOOGLE = 'http://127.0.0.1:8790';
const SHOTS = process.env.SHOTS; // folder for screenshots, optional
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message.split('\n').slice(0, 6).join('\n       ')}`); }
};

const browser = await chromium.launch();
async function signIn(email, name, viewport = { width: 1280, height: 860 }) {
  await fetch(`${GOOGLE}/set?email=${encodeURIComponent(email)}&name=${encodeURIComponent(name)}`);
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(BASE);
  await page.getByRole('link', { name: 'Sign in with Google' }).click();
  return page;
}
const call = (page, path, opts = {}) => page.evaluate(async ([path, opts]) => {
  const r = await fetch(path, { method: opts.method ?? (opts.body ? 'POST' : 'GET'), headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}, [path, opts]);
const panel = (page) => page.locator('.side-panel').last();
const field = (scope, label) => {
  const pg = typeof scope.page === 'function' ? scope.page() : scope;
  return scope.locator('label.field').filter({ has: pg.locator(`span:text-is("${label}")`) }).locator('input, select, textarea').first();
};
const shot = async (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const noSideScroll = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'page scrolls sideways');

console.log('Greenhaven shop app tests');
let owner, worker, projectId;

await test('a Google account nobody added is turned away', async () => {
  const p = await signIn('stranger@example.com', 'Stranger');
  await p.getByText("stranger@example.com hasn't been added yet").waitFor();
  await p.context().close();
});

await test('the owner signs in with Google and lands on Home', async () => {
  owner = await signIn('owner@example.com', 'Olivia Owner');
  await owner.getByRole('heading', { name: 'Home' }).waitFor();
  for (const m of ['Time', 'Projects', 'Quotes', 'Bills', 'Suppliers', 'Team']) await owner.locator('.menu').getByRole('link', { name: m }).waitFor();
  await shot(owner, 'home-empty');
});

await test('the owner adds a worker with an hourly cost', async () => {
  await owner.locator('.menu').getByRole('link', { name: 'Team' }).click();
  await owner.getByRole('button', { name: 'Add person' }).click();
  const sp = panel(owner);
  await field(sp, 'Google email').fill('sam@example.com');
  await field(sp, 'Name').fill('Sam Sander');
  await sp.locator('.unit.pre input').fill('30');
  await sp.getByRole('button', { name: 'Save' }).click();
  await owner.getByRole('button', { name: 'Sam Sander' }).waitFor();
  await owner.locator('tr', { hasText: 'Sam Sander' }).getByText('$30.00').waitFor();
  // the owner also costs $40/hr
  const users = (await call(owner, '/api/users')).json;
  const me = users.find((u) => u.email === 'owner@example.com');
  assert.equal((await call(owner, `/api/users/${me.id}`, { method: 'PATCH', body: { hourly_cost_cents: 4000 } })).status, 200);
  assert.equal((await call(owner, `/api/users/${me.id}`, { method: 'PATCH', body: { role: 'worker' } })).status, 400, 'owner removed own access');
});

await test('suppliers: add one with parts and prices, and an outside shop', async () => {
  await owner.locator('.menu').getByRole('link', { name: 'Suppliers' }).click();
  await owner.getByRole('button', { name: 'Add supplier' }).click();
  let sp = panel(owner);
  await field(sp, 'Name').fill('Hardwood Co');
  await field(sp, 'Phone').fill('555-0100');
  await sp.getByRole('button', { name: 'Save' }).click();
  await owner.getByRole('heading', { name: 'Hardwood Co' }).waitFor();
  for (const [name, unit, price] of [['Walnut 8/4', 'bf', '14.50'], ['Wood glue', 'each', '9.99']]) {
    await owner.getByRole('button', { name: 'Add part' }).click();
    sp = panel(owner);
    await field(sp, 'Part').fill(name);
    await field(sp, 'Sold by').fill(unit);
    await sp.locator('.unit.pre input').fill(price);
    await sp.getByRole('button', { name: 'Save' }).click();
    await owner.getByRole('button', { name }).waitFor();
  }
  await owner.locator('tr', { hasText: 'Walnut 8/4' }).getByText('$14.50').waitFor();
  // a second supplier with cheaper walnut, and an outside shop (by API to keep it quick)
  const s2 = (await call(owner, '/api/suppliers', { body: { name: 'Lumber Barn' } })).json.id;
  await call(owner, `/api/suppliers/${s2}/parts`, { body: { name: 'Walnut 8/4', unit: 'bf', price_cents: 1295 } });
  await call(owner, '/api/suppliers', { body: { name: 'Precision CNC', kind: 'outside_shop' } });
});

await test('compare prices shows the cheapest supplier', async () => {
  await owner.locator('.menu').getByRole('link', { name: 'Suppliers' }).click();
  await owner.getByRole('tab', { name: /Compare prices/ }).click();
  await owner.getByRole('searchbox', { name: 'Search parts' }).fill('walnut');
  const best = owner.locator('tr.cheapest');
  await best.getByText('Lumber Barn').waitFor();
  assert.equal(await best.count(), 1);
  await owner.getByRole('tab', { name: /Outside shops/ }).click();
  await owner.getByRole('link', { name: 'Precision CNC' }).waitFor();
});

await test('quotes: build a quote with lines, then win it into a project with tasks', async () => {
  await owner.locator('.menu').getByRole('link', { name: 'Quotes' }).click();
  await owner.getByRole('button', { name: 'New quote' }).click();
  const sp = panel(owner);
  await field(sp, 'Project name').fill('Walnut dining table');
  await field(sp, 'Customer').fill('Jordan Smith');
  await field(sp, 'Job address').fill('1234 Elm St, Denver');
  await field(sp, 'General contractor').fill('Peak Builders');
  await field(sp, 'Contractor phone').fill('555-0199');
  const lines = sp.locator('.line');
  await field(lines.nth(0), 'Description').fill('Mill and glue up top');
  await field(lines.nth(0), 'Qty').fill('10');
  await lines.nth(0).locator('.unit.pre input').fill('75');
  await sp.getByRole('button', { name: 'Material' }).click();
  await field(lines.nth(1), 'Description').fill('Walnut 8/4');
  await field(lines.nth(1), 'Qty').fill('60');
  await field(lines.nth(1), 'Unit').fill('bf');
  await lines.nth(1).locator('.unit.pre input').fill('20');
  await sp.getByRole('button', { name: 'Sent out' }).click();
  await field(lines.nth(2), 'Description').fill('CNC cut base');
  await lines.nth(2).locator('.unit.pre input').fill('400');
  await sp.getByText('$2,350.00').waitFor(); // 750 + 1200 + 400
  await sp.getByRole('button', { name: 'Save' }).click();
  await sp.getByRole('button', { name: 'Won: make project' }).waitFor();
  await shot(owner, 'quote');
  await owner.locator('tr', { hasText: 'Walnut dining table' }).getByText('$2,350.00').waitFor();
  owner.once('dialog', (d) => d.accept());
  await sp.getByRole('button', { name: 'Won: make project' }).click();
  await owner.waitForURL(/\/projects\/\d+/);
  await owner.locator('h1', { hasText: 'Walnut dining table' }).waitFor();
  projectId = Number(owner.url().match(/projects\/(\d+)/)[1]);
  await owner.getByRole('button', { name: 'Mill and glue up top' }).waitFor();
  await owner.getByRole('button', { name: 'CNC cut base' }).waitFor();
  await owner.locator('.stat', { hasText: 'Price' }).getByText('$2,350').waitFor();
  await owner.locator('.kv').getByText('Peak Builders · 555-0199').waitFor();
  await owner.locator('.kv').getByText('1234 Elm St, Denver').waitFor();
  assert.match(await owner.locator('.kv').getByRole('link', { name: 'Map' }).getAttribute('href'), /google\.com\/maps.*1234%20Elm/);
  const q = (await call(owner, '/api/quotes')).json[0];
  assert.equal(q.status, 'won');
  assert.equal(q.project_id, projectId);
});

await test('tasks: add one, and point the sent-out task at the outside shop', async () => {
  await owner.getByRole('button', { name: 'Add task' }).click();
  let sp = panel(owner);
  await field(sp, 'Task').fill('Finish and oil');
  await field(sp, 'Planned hours').fill('4');
  await sp.getByRole('button', { name: 'Save' }).click();
  await owner.getByRole('button', { name: 'Finish and oil' }).waitFor();
  await owner.getByRole('button', { name: 'CNC cut base' }).click();
  sp = panel(owner);
  await field(sp, 'Outside shop').selectOption({ label: 'Precision CNC' });
  await sp.getByRole('button', { name: 'Save' }).click();
  await owner.locator('tr', { hasText: 'CNC cut base' }).getByText('Precision CNC').waitFor();
  await owner.locator('tr', { hasText: 'CNC cut base' }).getByText('expected').waitFor();
});

await test('general contractors used before show up in a list and fill in their phone', async () => {
  await owner.goto(`${BASE}/projects`);
  await owner.getByRole('button', { name: 'New project' }).click();
  const sp = panel(owner);
  await field(sp, 'Project name').fill('Kitchen cabinets');
  await field(sp, 'Customer').fill('Pat Lee');
  const gc = field(sp, 'General contractor');
  const options = await gc.evaluate((i) => [...i.list.options].map((o) => o.value));
  assert.deepEqual(options, ['Peak Builders']);
  await gc.fill('peak builders');
  assert.equal(await field(sp, 'Contractor phone').inputValue(), '555-0199');
  await gc.fill('Peak Builders');
  await field(sp, 'Job address').fill('9 Oak Ave');
  await sp.getByRole('button', { name: 'Save' }).click();
  await owner.locator('h1', { hasText: 'Kitchen cabinets' }).waitFor();
  await owner.locator('.kv').getByText('Peak Builders · 555-0199').waitFor();
  await owner.goto(`${BASE}/projects`);
  await owner.locator('tr', { hasText: 'Kitchen cabinets' }).getByText('Pat Lee · via Peak Builders').waitFor();
  assert.equal((await call(owner, '/api/contractors')).json.length, 1, 'same contractor listed twice');
  await owner.goto(`${BASE}/projects/${projectId}`);
});

await test('a worker signs in, sees only Time and Projects, and no money', async () => {
  worker = await signIn('sam@example.com', 'Sam');
  await worker.getByRole('heading', { name: 'Time' }).waitFor();
  assert.equal(await worker.locator('.menu').getByRole('link', { name: 'Quotes' }).count(), 0);
  assert.equal((await call(worker, '/api/quotes')).status, 403);
  assert.equal((await call(worker, '/api/bills')).status, 403);
  assert.equal((await call(worker, '/api/users')).status, 403);
  const p = (await call(worker, `/api/projects/${projectId}`)).json;
  assert.equal(p.price_cents, undefined);
  assert.equal(p.money, undefined);
  assert.equal(p.address, '1234 Elm St, Denver');
  assert.equal(p.gc_name, 'Peak Builders');
  assert.equal(p.gc_phone, undefined, 'worker saw contractor phone');
  assert.equal(p.customer_phone, undefined, 'worker saw customer phone');
  assert.equal((await call(worker, '/api/contractors')).status, 403);
  const parts = (await call(worker, '/api/parts?q=walnut')).json;
  assert.ok(parts.length && parts.every((x) => x.price_cents === undefined), 'worker saw part prices');
});

await test('the worker starts and stops a timer on a task', async () => {
  await field(worker, 'Project').selectOption({ label: 'Walnut dining table · Jordan Smith' });
  await field(worker, 'Task').selectOption({ label: 'Mill and glue up top' });
  await worker.getByRole('button', { name: 'Start' }).click();
  await worker.getByText('Clocked in since').waitFor();
  await worker.locator('.elapsed').waitFor();
  await shot(worker, 'timer-running');
  // owner sees them working now
  await owner.locator('.menu').getByRole('link', { name: 'Home' }).click();
  await owner.locator('.block', { hasText: 'Working now' }).getByText('Sam Sander').waitFor();
  await worker.getByPlaceholder('What you worked on').fill('Jointed boards');
  await worker.getByRole('button', { name: 'Stop' }).click();
  await worker.getByRole('button', { name: 'Start' }).waitFor();
  await worker.locator('tr', { hasText: 'Walnut dining table' }).getByText('Jointed boards').waitFor();
  const t = (await call(worker, `/api/projects/${projectId}`)).json.tasks.find((k) => k.name === 'Mill and glue up top');
  assert.equal(t.status, 'doing', 'starting a timer moves the task to Doing');
});

await test('the worker adds time after the fact and can only see their own', async () => {
  await worker.getByRole('button', { name: 'Add time' }).click();
  const sp = panel(worker);
  await field(sp, 'Project').selectOption({ label: 'Walnut dining table · Jordan Smith' });
  await field(sp, 'Task').selectOption({ label: 'Mill and glue up top' });
  const d = new Date(); const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await field(sp, 'Start').fill(`${day}T06:00`);
  await field(sp, 'End').fill(`${day}T08:00`);
  await sp.getByText('2:00 (2.0 hrs)').waitFor();
  await sp.getByRole('button', { name: 'Save' }).click();
  await worker.locator('tr', { hasText: 'Mill and glue up top' }).getByText('2:00').waitFor();
  const mine = (await call(worker, `/api/time?from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z&user_id=999`)).json;
  assert.ok(mine.length >= 2 && mine.every((e) => e.user_email === 'sam@example.com'));
  // owner logs 1 hour too, on the finish task
  const tasks = (await call(owner, `/api/projects/${projectId}`)).json.tasks;
  const fin = tasks.find((k) => k.name === 'Finish and oil');
  const r = await call(owner, '/api/time', { body: { project_id: projectId, task_id: fin.id, started_at: '2026-12-01T15:00:00Z', ended_at: '2026-12-01T16:00:00Z' } });
  assert.equal(r.status, 200);
  const bad = await call(owner, '/api/time', { body: { project_id: projectId, started_at: '2026-12-01T16:00:00Z', ended_at: '2026-12-01T15:00:00Z' } });
  assert.equal(bad.status, 400);
});

await test('the worker adds a part from stock and a photo to the project', async () => {
  await worker.locator('.menu').getByRole('link', { name: 'Projects' }).click();
  await worker.getByRole('link', { name: 'Walnut dining table' }).click();
  await worker.getByRole('tab', { name: 'Parts' }).click();
  await worker.getByRole('button', { name: 'Add part' }).click();
  let sp = panel(worker);
  await field(sp, 'Find a part').fill('glue');
  await sp.getByText('Wood glue').click();
  await field(sp, 'Amount').fill('2');
  await sp.getByRole('button', { name: 'Save' }).click();
  await worker.locator('tr', { hasText: 'Wood glue' }).getByText('From stock').waitFor();

  await worker.getByRole('tab', { name: 'Photos' }).click();
  await worker.getByRole('button', { name: 'Add photos' }).click();
  sp = panel(worker);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await sp.locator('input[type=file]').setInputFiles({ name: 'legs.png', mimeType: 'image/png', buffer: png });
  await field(sp, 'Caption (optional)').fill('Leg measurements');
  await sp.getByRole('button', { name: 'Upload', exact: true }).click();
  await worker.locator('.photo', { hasText: 'Leg measurements' }).waitFor();
  // a big photo is made smaller before it uploads
  const big = await worker.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 4000; c.height = 3000;
    const x = c.getContext('2d'), d = x.createImageData(4000, 3000);
    for (let i = 0; i < d.data.length; i += 4) { const v = (i / 4) % 4000; const n = Math.random() * 40; d.data[i] = (v / 16 + n) % 256; d.data[i + 1] = (i / 64000 + n) % 256; d.data[i + 2] = 120 + n; d.data[i + 3] = 255; } // photo-like: smooth colors plus grain
    x.putImageData(d, 0, 0);
    const b = await new Promise((ok) => c.toBlob(ok, 'image/png'));
    const bytes = new Uint8Array(await b.arrayBuffer()); let s = ''; for (const n of bytes) s += String.fromCharCode(n);
    return btoa(s);
  });
  const bigBuf = Buffer.from(big, 'base64');
  await worker.getByRole('button', { name: 'Add photos' }).click();
  sp = panel(worker);
  await sp.locator('input[type=file]').setInputFiles({ name: 'board.png', mimeType: 'image/png', buffer: bigBuf });
  await field(sp, 'Caption (optional)').fill('Board layout');
  await sp.getByRole('button', { name: 'Upload', exact: true }).click();
  await worker.locator('.photo', { hasText: 'Board layout' }).waitFor();
  const stored = (await call(worker, `/api/projects/${projectId}/photos`)).json.find((x) => x.caption === 'Board layout');
  assert.equal(stored.content_type, 'image/jpeg');
  assert.ok(stored.size < bigBuf.length / 3, `not made smaller: ${bigBuf.length} -> ${stored.size}`);
  const dims = await worker.locator('.photo', { hasText: 'Board layout' }).locator('img').evaluate((i) => new Promise((ok) => { const f = () => ok([i.naturalWidth, i.naturalHeight]); i.complete ? f() : (i.onload = f); }));
  assert.deepEqual(dims, [2560, 1920]);
  const img = await worker.locator('.photo', { hasText: 'Leg measurements' }).locator('img').evaluate((i) => new Promise((ok) => (i.complete ? ok(i.naturalWidth) : (i.onload = () => ok(i.naturalWidth)))));
  assert.equal(img, 1, 'photo did not load');
  // other file types are refused
  const form = await worker.evaluate(async (pid) => {
    const f = new FormData(); f.append('file', new Blob(['x'], { type: 'text/html' }), 'x.html');
    return (await fetch(`/api/projects/${pid}/photos`, { method: 'POST', body: f })).status;
  }, projectId);
  assert.equal(form, 400);
  await worker.locator('.photo').first().click();
  await panel(worker).getByRole('button', { name: 'Delete' }).waitFor();
  await panel(worker).getByRole('button', { name: 'Close' }).click();
});

await test('bills: log a supplier bill for the project, prices update, sent-out cost uses the real bill', async () => {
  await owner.locator('.menu').getByRole('link', { name: 'Bills' }).click();
  await owner.getByRole('button', { name: 'Add bill' }).click();
  const sp = panel(owner);
  await field(sp, 'Supplier').selectOption({ label: 'Hardwood Co' });
  await field(sp, 'Bill number').fill('A-100');
  await field(sp, 'Due').fill('2020-01-01');
  const line = sp.locator('.line').first();
  await line.getByRole('combobox', { name: 'Part from price list' }).selectOption({ label: 'Walnut 8/4' });
  await field(line, 'Qty').fill('50');
  await line.locator('.unit.pre input').fill('15'); // price went up
  await field(line, 'Project').selectOption({ label: 'Walnut dining table' });
  await sp.getByText('$750.00').first().waitFor();
  await sp.getByRole('button', { name: 'Save' }).click();
  await sp.getByRole('button', { name: 'Mark paid' }).waitFor(); // the panel stays open so a picture can be added
  await sp.getByRole('button', { name: 'Close' }).click();
  const row = owner.locator('tr', { hasText: 'Hardwood Co' });
  await row.getByText('Overdue').waitFor();
  await row.getByText('Walnut dining table').waitFor();

  // CNC shop bill paying for the sent-out task (by API)
  const shops = (await call(owner, '/api/suppliers')).json;
  const cnc = shops.find((s) => s.name === 'Precision CNC');
  const task = (await call(owner, `/api/projects/${projectId}`)).json.tasks.find((k) => k.name === 'CNC cut base');
  const r = await call(owner, '/api/bills', { body: { supplier_id: cnc.id, bill_date: '2026-12-10', lines: [{ description: 'Base cutting', qty: 1, unit_price_cents: 35000, task_id: task.id }] } });
  assert.equal(r.status, 200);

  // price list now says $15 with history
  const hw = shops.find((s) => s.name === 'Hardwood Co');
  const s = (await call(owner, `/api/suppliers/${hw.id}`)).json;
  const walnut = s.parts.find((p) => p.name === 'Walnut 8/4');
  assert.equal(walnut.price_cents, 1500);
  const hist = (await call(owner, `/api/parts/${walnut.id}/history`)).json;
  assert.equal(hist[0].price_cents, 1500);
  assert.match(hist[0].source, /A-100/);
});

await test('the project shows what it really cost', async () => {
  const p = (await call(owner, `/api/projects/${projectId}`)).json;
  // labor: Sam 2h at $30 (+ a few seconds of timer) + owner 1h at $40 = ~$100
  assert.ok(Math.abs(p.money.labor_cents - 10000) < 50, `labor ${p.money.labor_cents}`);
  // parts: 50 bf walnut at $15 = $750 + 2 glue at $9.99 = $19.98
  assert.equal(p.money.parts_cents, 76998);
  // sent out: the real CNC bill ($350) replaces the $400 estimate
  assert.equal(p.money.outsourced_cents, 35000);
  await owner.goto(`${BASE}/projects/${projectId}`);
  await owner.locator('.stat', { hasText: 'Cost so far' }).getByText('$1,220').waitFor();
  await owner.locator('tr', { hasText: 'CNC cut base' }).getByText('billed').waitFor();
  await shot(owner, 'project');
  await owner.getByRole('tab', { name: 'Parts' }).click();
  await owner.locator('tr', { hasText: 'Walnut 8/4' }).getByText('Bought for job').waitFor();
  await owner.locator('tfoot').getByText('$769.98').waitFor();
});

await test('a task can be not billable; its time still counts toward job cost', async () => {
  await owner.goto(`${BASE}/projects/${projectId}`);
  await owner.getByRole('button', { name: 'Add task' }).click();
  const sp = panel(owner);
  const sw = sp.getByRole('checkbox', { name: 'Billable to the customer' });
  assert.equal(await sw.isChecked(), true, 'new tasks should start billable');
  await field(sp, 'Task').fill('Discuss ideas with team');
  await sw.uncheck();
  await sp.getByRole('button', { name: 'Save' }).click();
  await owner.locator('tr', { hasText: 'Discuss ideas with team' }).getByText('Not billable').waitFor();
  assert.equal(await owner.locator('tr', { hasText: 'Mill and glue up top' }).getByText('Not billable').count(), 0);
  const before = (await call(owner, `/api/projects/${projectId}`)).json;
  const task = before.tasks.find((k) => k.name === 'Discuss ideas with team');
  assert.equal(task.billable, 0);
  await call(owner, '/api/time', { body: { project_id: projectId, task_id: task.id, started_at: '2026-12-02T15:00:00Z', ended_at: '2026-12-02T16:00:00Z' } });
  const after = (await call(owner, `/api/projects/${projectId}`)).json;
  assert.equal(after.money.nonbillable_hours, 1);
  assert.equal(after.money.labor_cents - before.money.labor_cents, 4000, 'not-billable time left out of job cost');
  await owner.reload();
  await owner.locator('.stat', { hasText: 'Hours' }).getByText('1.0 not billable').waitFor();
  // turning it back on
  await owner.getByRole('button', { name: 'Discuss ideas with team' }).click();
  await panel(owner).getByRole('checkbox', { name: 'Billable to the customer' }).check();
  await panel(owner).getByRole('button', { name: 'Save' }).click();
  await owner.locator('tr', { hasText: 'Discuss ideas with team' }).getByText('Not billable').waitFor({ state: 'detached' });
});

await test('a second quote for the same project adds its price and tasks when won', async () => {
  await owner.goto(`${BASE}/projects/${projectId}`);
  await owner.getByRole('tab', { name: 'Quotes' }).click();
  await owner.locator('tr', { hasText: 'Walnut dining table' }).getByText('Won').waitFor();
  await owner.getByRole('button', { name: 'New quote' }).click();
  const sp = panel(owner);
  await sp.locator('option:checked', { hasText: 'Walnut dining table · Jordan Smith' }).waitFor({ state: 'attached' });
  for (const box of ['Customer', 'Job address', 'General contractor']) {
    assert.equal(await sp.locator('label.field').filter({ has: owner.locator(`span:text-is("${box}")`) }).count(), 0, `${box} shown for an existing project`);
  }
  assert.equal(await sp.locator('label.field', { hasText: 'Project name' }).count(), 0, 'name box shown for an existing project');
  const line = sp.locator('.line').first();
  await field(line, 'Description').fill('Build bench');
  await field(line, 'Qty').fill('6');
  await line.locator('.unit.pre input').fill('75');
  await sp.getByRole('button', { name: 'Save' }).click();
  owner.once('dialog', (d) => d.accept());
  await sp.getByRole('button', { name: 'Won: add to project' }).click();
  await owner.getByRole('button', { name: 'Build bench' }).waitFor();
  await owner.locator('.stat', { hasText: 'Price' }).getByText('$2,800').waitFor(); // 2,350 + 450
  const projects = (await call(owner, '/api/projects')).json.filter((x) => x.name === 'Walnut dining table');
  assert.equal(projects.length, 1, 'made a second project');
  // the Quotes page dropdown can point a quote at a project too
  const others = (await call(owner, '/api/projects')).json.find((x) => x.name === 'Kitchen cabinets');
  await owner.goto(`${BASE}/quotes`);
  await owner.getByRole('button', { name: 'New quote' }).click();
  const sp2 = panel(owner);
  await field(sp2, 'Project').selectOption({ label: 'Kitchen cabinets · Pat Lee' });
  await sp2.locator('label.field', { hasText: 'General contractor' }).waitFor({ state: 'detached' });
  await sp2.getByRole('button', { name: 'Save' }).click();
  await sp2.getByRole('button', { name: 'Won: add to project' }).waitFor();
  await owner.locator('tr', { hasText: 'Pat Lee' }).getByRole('link', { name: 'Kitchen cabinets' }).waitFor();
  const q = (await call(owner, '/api/quotes')).json.find((x) => x.customer_name === 'Pat Lee');
  assert.equal(q.title, 'Kitchen cabinets', 'quote not named after its project');
  assert.equal(q.project_id, others.id);
  await sp2.getByRole('button', { name: 'Close' }).click();
});

await test('marking a bill paid moves it off the Unpaid list', async () => {
  await owner.locator('.menu').getByRole('link', { name: 'Bills' }).click();
  await owner.getByRole('button', { name: 'Hardwood Co' }).click();
  await panel(owner).getByRole('button', { name: 'Mark paid' }).click();
  await owner.locator('tr', { hasText: 'Hardwood Co' }).waitFor({ state: 'detached' });
  await owner.getByRole('tab', { name: 'Paid', exact: true }).click();
  await owner.locator('tr', { hasText: 'Hardwood Co' }).getByText('Paid').waitFor();
});

await test('quotes can be marked lost, and a won quote cannot be deleted', async () => {
  const id = (await call(owner, '/api/quotes', { body: { title: 'Bookshelf', customer_name: 'Lee', status: 'sent', lines: [{ description: 'Build', qty: 1, unit_price_cents: 90000 }] } })).json.id;
  await owner.goto(`${BASE}/quotes`);
  await owner.getByRole('button', { name: 'Bookshelf' }).click();
  await panel(owner).locator('.sp-foot').getByRole('button', { name: 'Lost' }).click();
  await owner.getByRole('tab', { name: /Lost/ }).click();
  await owner.locator('tr', { hasText: 'Bookshelf' }).waitFor();
  const won = (await call(owner, '/api/quotes')).json.find((q) => q.status === 'won');
  assert.equal((await call(owner, `/api/quotes/${won.id}`, { method: 'DELETE' })).status, 400);
  assert.ok(id);
});

await test('a supplier price list updates prices by part number or name and adds new parts', async () => {
  const sid = (await call(owner, '/api/suppliers', { body: { name: 'Mountain Lumber' } })).json.id;
  await call(owner, `/api/suppliers/${sid}/parts`, { body: { name: 'Cherry 4/4', sku: 'CH-44', unit: 'bf', price_cents: 800 } });
  await call(owner, `/api/suppliers/${sid}/parts`, { body: { name: 'Maple 4/4', unit: 'bf', price_cents: 600 } });
  await call(owner, `/api/suppliers/${sid}/parts`, { body: { name: 'Hinges', unit: 'pair', price_cents: 1200 } });
  // a worker can't upload prices
  assert.equal((await call(worker, `/api/suppliers/${sid}/import`, { body: { rows: [{ name: 'Hinges', price_cents: 1 }] } })).status, 403);
  await owner.goto(`${BASE}/suppliers/${sid}`);
  await owner.getByRole('button', { name: 'Upload price list' }).click();
  const sp = panel(owner);
  const csv = 'Item #,Description,UOM,Your Price\nch-44,"Cherry, 4/4 FAS",BF,"$8.75"\n,Maple 4/4,BF,6.00\nBN-9,"Brad nails 18ga, 5000",box,"$1,234.50"\n,Junk row,,\n';
  await sp.locator('input[type=file]').setInputFiles({ name: 'prices.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await sp.getByText('prices.csv: 4 rows').waitFor();
  assert.equal(await field(sp, 'Price').inputValue(), '3');
  assert.equal(await field(sp, 'Their part number').inputValue(), '0');
  await sp.getByText('$1,234.50').waitFor();
  await sp.getByText('1 rows have no name or price').waitFor();
  await sp.getByRole('button', { name: 'Update 3 parts' }).click();
  await sp.getByText('1 price changed, 1 new part added, 1 already up to date').waitFor();
  await sp.getByRole('button', { name: 'Done' }).click();
  await owner.locator('tr', { hasText: 'Cherry 4/4' }).getByText('$8.75').waitFor();
  await owner.locator('tr', { hasText: 'Brad nails 18ga, 5000' }).getByText('$1,234.50').waitFor();
  await owner.locator('tr', { hasText: 'Hinges' }).getByText('$12.00').waitFor();
  const parts = (await call(owner, `/api/suppliers/${sid}`)).json.parts;
  const cherry = parts.find((p) => p.sku === 'CH-44');
  const hist = (await call(owner, `/api/parts/${cherry.id}/history`)).json;
  assert.ok(hist.some((h) => h.price_cents === 875 && /^price list/.test(h.source ?? '')), 'price history should note the price list');
  assert.ok(hist.some((h) => h.price_cents === 800), 'old price kept in history');
  // turning off "add new" only updates what we already have
  await owner.getByRole('button', { name: 'Upload price list' }).click();
  await panel(owner).locator('input[type=file]').setInputFiles({ name: 'p2.csv', mimeType: 'text/csv', buffer: Buffer.from('Name\tPrice\nMaple 4/4\t6.50\nOak 4/4\t5.00\n') });
  await panel(owner).locator('input.switch').uncheck();
  await panel(owner).getByRole('button', { name: 'Update 2 parts' }).click();
  await panel(owner).getByText('1 price changed, 0 new parts added, 0 already up to date, 1 skipped').waitFor();
  await panel(owner).getByRole('button', { name: 'Done' }).click();
  await owner.locator('tr', { hasText: 'Maple 4/4' }).getByText('$6.50').waitFor();
  assert.equal(await owner.locator('tr', { hasText: 'Oak 4/4' }).count(), 0);
});

await test('AI connector: Claude can connect with the owner\'s OK, use tools, and be turned off', async () => {
  const b64 = (buf) => buf.toString('base64url');
  // the app tells AI apps how to sign in
  const meta = await (await fetch(`${BASE}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.equal(meta.resource, `${BASE}/mcp`);
  const as = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
  assert.equal(as.token_endpoint, `${BASE}/oauth/token`);
  const noToken = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(noToken.status, 401);
  assert.match(noToken.headers.get('www-authenticate'), /resource_metadata=/);
  // only Claude or this computer may register
  const evil = await fetch(as.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['https://evil.example/cb'] }) });
  assert.equal(evil.status, 400);
  const redirect = 'http://localhost:9911/callback';
  const reg = await (await fetch(as.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect], token_endpoint_auth_method: 'none' }) })).json();
  const verifier = b64(randomBytes(32));
  const challenge = b64(createHash('sha256').update(verifier).digest());
  const authUrl = `${as.authorization_endpoint}?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect, state: 'xyz', code_challenge: challenge, code_challenge_method: 'S256' });
  // someone not signed in is sent to Google first
  const anon = await fetch(authUrl, { redirect: 'manual' });
  assert.match(anon.headers.get('location'), /^\/auth\/google\?next=%2Foauth%2Fauthorize/);
  // a worker can't connect an AI
  await worker.goto(authUrl);
  await worker.getByRole('heading', { name: 'Only owners can connect an AI' }).waitFor();
  // the owner presses Allow and Claude gets a code
  await owner.goto(authUrl);
  await owner.getByRole('heading', { name: 'Connect Claude?' }).waitFor();
  await owner.getByText("It can't delete anything").waitFor();
  const [allowed] = await Promise.all([
    owner.waitForResponse((r) => r.url().endsWith('/oauth/authorize') && r.request().method() === 'POST'),
    owner.getByRole('button', { name: 'Allow' }).click(),
  ]);
  assert.equal(allowed.status(), 302);
  const back = new URL(allowed.headers().location);
  assert.equal(back.origin + back.pathname, redirect);
  await owner.waitForURL((u) => !u.href.includes('/oauth/authorize')).catch(() => {}); // nothing is listening at the Claude address in tests
  await owner.goto(`${BASE}/home`);
  assert.equal(back.searchParams.get('state'), 'xyz');
  const code = back.searchParams.get('code');
  const tokenCall = (params) => fetch(as.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  assert.equal((await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: reg.client_id, code_verifier: 'wrong' })).status, 400);
  const tok = await (await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: reg.client_id, code_verifier: verifier })).json();
  assert.ok(tok.access_token && tok.refresh_token);
  assert.equal((await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: reg.client_id, code_verifier: verifier })).status, 400, 'a code works once');

  let n = 0;
  const rpc = async (access, method, params) => {
    const r = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${access}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
    return { status: r.status, json: r.status === 200 ? await r.json() : null };
  };
  const tool = async (name, args = {}) => {
    const r = await rpc(tok.access_token, 'tools/call', { name, arguments: args });
    const res = r.json.result;
    if (res.isError) throw new Error(`${name}: ${res.content[0].text}`);
    return JSON.parse(res.content[0].text);
  };
  const init = await rpc(tok.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.json.result.protocolVersion, '2025-06-18');
  const names = (await rpc(tok.access_token, 'tools/list')).json.result.tools.map((t) => t.name);
  assert.ok(names.includes('create_quote') && names.includes('log_time'));
  assert.ok(!names.some((x) => /delete|remove/.test(x)), 'no tool deletes things');

  // money comes back in dollars
  const projects = await tool('list_projects');
  const kitchen = projects.find((p) => p.name === 'Kitchen cabinets');
  assert.equal(typeof kitchen.price, 'number');
  assert.equal(kitchen.price_cents, undefined);
  // make a quote, change it, win it
  const q = await tool('create_quote', { title: 'Mudroom bench', customer_name: 'Sam Rivers', address: '12 Elm St',
    lines: [{ kind: 'labor', description: 'Build bench', qty: 6, unit: 'hrs', unit_price: 75 }, { kind: 'material', description: 'White oak', qty: 1, unit_price: 180.5 }] });
  let quote = await tool('get_quote', { quote_id: q.id });
  assert.equal(quote.total, 630.5);
  await tool('update_quote', { quote_id: q.id, status: 'sent', sent_on: '2026-12-18' });
  quote = await tool('get_quote', { quote_id: q.id });
  assert.equal(quote.status, 'sent');
  assert.equal(quote.lines.length, 2, 'lines kept when not given');
  assert.equal(quote.address, '12 Elm St');
  const won = await tool('mark_quote_won', { quote_id: q.id });
  const proj = await tool('get_project', { project_id: won.project_id });
  assert.equal(proj.price, 630.5);
  assert.equal(proj.tasks[0].name, 'Build bench');
  await tool('update_project', { project_id: won.project_id, due_on: '2027-01-15' });
  const after = await tool('get_project', { project_id: won.project_id });
  assert.equal(after.due_on, '2027-01-15');
  assert.equal(after.customer_name, 'Sam Rivers', 'other fields kept');
  await tool('log_time', { project_id: won.project_id, task_id: proj.tasks[0].id, started_at: '2026-12-18T08:00:00-07:00', ended_at: '2026-12-18T10:30:00-07:00', note: 'cut parts' });
  assert.equal((await tool('get_project', { project_id: won.project_id })).money.hours, 2.5);
  // the app's own rules still apply
  const bad = await rpc(tok.access_token, 'tools/call', { name: 'create_quote', arguments: { title: 'No customer' } });
  assert.equal(bad.json.result.isError, true);
  assert.match(bad.json.result.content[0].text, /Customer name is required/);
  // it shows in the app
  await owner.goto(`${BASE}/projects/${won.project_id}`);
  await owner.locator('h1', { hasText: 'Mudroom bench' }).waitFor();

  // refresh gives new tokens; the old refresh token stops working
  const tok2 = await (await tokenCall({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id })).json();
  assert.ok(tok2.access_token);
  assert.equal((await tokenCall({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id })).status, 400);
  // the owner turns it off on the Team page
  await owner.locator('.menu').getByRole('link', { name: 'Team' }).click();
  const row = owner.locator('tr', { hasText: 'Claude' });
  await row.getByText('for Olivia Owner').waitFor();
  await row.getByRole('button', { name: 'Turn off' }).click();
  await panel(owner).getByRole('button', { name: 'Turn off' }).click();
  await owner.getByText('Nothing connected yet.').waitFor();
  assert.equal((await rpc(tok2.access_token, 'tools/list')).status, 401);
  assert.equal((await tokenCall({ grant_type: 'refresh_token', refresh_token: tok2.refresh_token, client_id: reg.client_id })).status, 400);
});

await test('a turned-off person is signed out', async () => {
  const sam = (await call(owner, '/api/users')).json.find((u) => u.email === 'sam@example.com');
  await call(owner, `/api/users/${sam.id}`, { method: 'PATCH', body: { role: 'none' } });
  assert.equal((await call(worker, '/api/projects')).status, 401);
  await call(owner, `/api/users/${sam.id}`, { method: 'PATCH', body: { role: 'worker' } });
});

await test('changes from another website are blocked', async () => {
  const r = await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});

await test('phone (390px): pages fit, Menu is at the bottom, side panel is full screen', async () => {
  const cookies = await owner.context().cookies();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addCookies(cookies);
  const p = await ctx.newPage();
  for (const path of ['/home', '/time', '/projects', `/projects/${projectId}`, '/quotes', '/bills', '/suppliers', '/team']) {
    await p.goto(BASE + path);
    await p.locator('.section-title').first().waitFor();
    await p.waitForTimeout(150);
    await noSideScroll(p);
  }
  // fields must be at least 16px on phones, or iPhones zoom in when one is tapped
  const small = await p.evaluate(() => [...document.querySelectorAll('input, select, textarea')].filter((x) => parseFloat(getComputedStyle(x).fontSize) < 16).length);
  assert.equal(small, 0, 'a field is smaller than 16px on a phone');
  const box = await p.locator('.menu').boundingBox();
  assert.ok(box.y > 700, 'menu is not at the bottom');
  await p.goto(`${BASE}/projects/${projectId}`);
  await p.locator('.section-title').waitFor();
  await shot(p, 'phone-project');
  await p.goto(`${BASE}/time`);
  await p.getByRole('button', { name: 'Start' }).waitFor();
  await shot(p, 'phone-time');
  await p.goto(`${BASE}/quotes`);
  await p.getByRole('button', { name: 'New quote' }).click();
  const sp = await p.locator('.side-panel').boundingBox();
  assert.equal(Math.round(sp.width), 390);
  await noSideScroll(p);
  // a long project name in the Project list must not stretch the panel past the screen
  await call(p, '/api/projects', { body: { name: 'New kitchen install with pantry and island', customer_name: 'James and Jany Owen-Richardson' } });
  await p.reload();
  await p.getByRole('button', { name: 'New quote' }).click();
  await p.locator('.side-panel select').first().waitFor();
  await p.waitForTimeout(500);
  const fits = await p.locator('.sp-body').evaluate((b) => [...b.querySelectorAll('input, select')].every((x) => x.getBoundingClientRect().right <= window.innerWidth + 1));
  assert.ok(fits, 'a field runs past the right edge of the phone screen');
  await shot(p, 'phone-quote');
  await ctx.close();
});

await test('desktop screenshots', async () => {
  await owner.goto(`${BASE}/home`);
  await owner.getByText('Active projects').first().waitFor();
  await shot(owner, 'home');
  await owner.goto(`${BASE}/time`);
  await owner.locator('.clock').waitFor();
  await shot(owner, 'time');
});

await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
