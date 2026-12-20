-- Job address and general contractor (we're often a subcontractor) on quotes and projects.
ALTER TABLE quotes ADD COLUMN address TEXT;
ALTER TABLE quotes ADD COLUMN gc_name TEXT;
ALTER TABLE quotes ADD COLUMN gc_phone TEXT;
ALTER TABLE quotes ADD COLUMN gc_email TEXT;
ALTER TABLE projects ADD COLUMN address TEXT;
ALTER TABLE projects ADD COLUMN gc_name TEXT;
ALTER TABLE projects ADD COLUMN gc_phone TEXT;
ALTER TABLE projects ADD COLUMN gc_email TEXT;
