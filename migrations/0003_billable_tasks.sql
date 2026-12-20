-- Tasks can be marked not billable (e.g. "Discuss ideas with team"). Their time still counts toward job cost.
ALTER TABLE tasks ADD COLUMN billable INTEGER NOT NULL DEFAULT 1;
