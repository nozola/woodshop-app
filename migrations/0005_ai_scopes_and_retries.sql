-- What each AI connection may do: shop.read (look things up) and/or shop.write (add and change things).
-- Connections made before this keep both.
ALTER TABLE ai_connections ADD COLUMN scope TEXT NOT NULL DEFAULT 'shop.read shop.write';
ALTER TABLE oauth_codes ADD COLUMN scope TEXT NOT NULL DEFAULT 'shop.read shop.write';

-- Remembers the answer to a write sent with an idempotency key for a day, so a retry can't make a second copy.
CREATE TABLE ai_idempotency (
  user_id INTEGER NOT NULL,
  tool TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status INTEGER,                 -- empty while the first try is still running
  response TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, tool, key)
);
CREATE INDEX ai_idempotency_created ON ai_idempotency(created_at);
