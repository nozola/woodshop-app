-- Greenhaven Studios shop app: first database setup.
-- Money is stored in cents (whole numbers). Times are stored in UTC (ISO text).

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  role TEXT NOT NULL DEFAULT 'worker',      -- admin | worker | none (blocked)
  hourly_cost_cents INTEGER NOT NULL DEFAULT 0, -- what an hour of this person costs the shop
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT
);

CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'supplier',    -- supplier (sells parts) | outside_shop (does work for us)
  contact TEXT, phone TEXT, email TEXT, website TEXT, notes TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE supplier_parts (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  name TEXT NOT NULL,
  sku TEXT,
  unit TEXT NOT NULL DEFAULT 'each',        -- each, bf, sheet, ft, box...
  price_cents INTEGER NOT NULL DEFAULT 0,
  price_updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX supplier_parts_supplier ON supplier_parts(supplier_id);

CREATE TABLE part_price_history (
  id INTEGER PRIMARY KEY,
  part_id INTEGER NOT NULL REFERENCES supplier_parts(id),
  price_cents INTEGER NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT (datetime('now')),
  source TEXT                                -- 'manual' or 'bill #123'
);
CREATE INDEX part_price_history_part ON part_price_history(part_id);

CREATE TABLE quotes (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT, customer_phone TEXT,
  status TEXT NOT NULL DEFAULT 'draft',     -- draft | sent | won | lost
  sent_on TEXT, decided_on TEXT,
  notes TEXT,
  project_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE quote_lines (
  id INTEGER PRIMARY KEY,
  quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'labor',       -- labor | material | outsourced | other
  description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit TEXT,
  unit_price_cents INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX quote_lines_quote ON quote_lines(quote_id);

CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  customer_name TEXT,
  customer_email TEXT, customer_phone TEXT,
  status TEXT NOT NULL DEFAULT 'active',    -- planned | active | on_hold | done
  quote_id INTEGER,
  price_cents INTEGER NOT NULL DEFAULT 0,   -- what the customer pays (from the quote)
  due_on TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'shop',        -- shop (we do it) | outsourced (another shop does it)
  supplier_id INTEGER REFERENCES suppliers(id), -- the outside shop, for outsourced tasks
  est_hours REAL,
  est_cost_cents INTEGER,                   -- expected outside cost, for outsourced tasks
  status TEXT NOT NULL DEFAULT 'todo',      -- todo | doing | done
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX tasks_project ON tasks(project_id);

CREATE TABLE time_entries (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  project_id INTEGER NOT NULL REFERENCES projects(id),
  task_id INTEGER REFERENCES tasks(id),
  started_at TEXT NOT NULL,
  ended_at TEXT,                            -- empty while the timer is running
  note TEXT
);
CREATE INDEX time_entries_user ON time_entries(user_id, started_at);
CREATE INDEX time_entries_project ON time_entries(project_id);

CREATE TABLE bills (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  number TEXT,
  bill_date TEXT NOT NULL,
  due_date TEXT,
  paid_on TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX bills_supplier ON bills(supplier_id);

CREATE TABLE bill_lines (
  id INTEGER PRIMARY KEY,
  bill_id INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  part_id INTEGER REFERENCES supplier_parts(id),
  description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit TEXT,
  unit_price_cents INTEGER NOT NULL DEFAULT 0,
  project_id INTEGER REFERENCES projects(id), -- the job this was bought for (empty = shop stock)
  task_id INTEGER REFERENCES tasks(id),       -- set when this pays for an outsourced task
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX bill_lines_bill ON bill_lines(bill_id);
CREATE INDEX bill_lines_project ON bill_lines(project_id);

-- Parts taken from shop stock for a project (parts bought for the job come from bill lines).
CREATE TABLE parts_used (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  part_id INTEGER REFERENCES supplier_parts(id),
  description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit TEXT,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  used_on TEXT NOT NULL,
  added_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX parts_used_project ON parts_used(project_id);

CREATE TABLE photos (
  id INTEGER PRIMARY KEY,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  bill_id INTEGER REFERENCES bills(id) ON DELETE CASCADE,
  key TEXT NOT NULL UNIQUE,                 -- where the file sits in photo storage
  caption TEXT,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX photos_project ON photos(project_id);
CREATE INDEX photos_bill ON photos(bill_id);
