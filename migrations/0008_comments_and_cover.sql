-- Notes the team keeps on a project (talks with the customer, changes of plan).
CREATE TABLE project_comments (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  edited_at TEXT
);
CREATE INDEX project_comments_project ON project_comments(project_id, created_at);

-- The photo shown across the top of the project page.
ALTER TABLE projects ADD COLUMN cover_photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL;
