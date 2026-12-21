-- "Shop": a built-in project for time that isn't for a customer (cleaning, maintenance, training...).
-- Its tasks are never billable, it can't be quoted, and it stays active.
ALTER TABLE projects ADD COLUMN is_shop INTEGER NOT NULL DEFAULT 0;
INSERT INTO projects (name, status, is_shop, notes) VALUES ('Shop', 'active', 1, 'Shop time that isn''t for a customer. Never billed.');
INSERT INTO tasks (project_id, name, kind, billable, sort) SELECT id, 'Cleaning', 'shop', 0, 1 FROM projects WHERE is_shop = 1;
INSERT INTO tasks (project_id, name, kind, billable, sort) SELECT id, 'Maintenance', 'shop', 0, 2 FROM projects WHERE is_shop = 1;
INSERT INTO tasks (project_id, name, kind, billable, sort) SELECT id, 'Training', 'shop', 0, 3 FROM projects WHERE is_shop = 1;
INSERT INTO tasks (project_id, name, kind, billable, sort) SELECT id, 'Other', 'shop', 0, 4 FROM projects WHERE is_shop = 1;
