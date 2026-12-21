-- The day a project was marked Done, for the Reports page (profit on finished jobs).
-- Projects already done get the day they were made.
ALTER TABLE projects ADD COLUMN completed_on TEXT;
UPDATE projects SET completed_on = date(created_at) WHERE status = 'done';
