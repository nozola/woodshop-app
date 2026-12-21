-- Let an AI assistant (like Claude) work in the app for an owner, through a connector.
-- Sign-in is OAuth: the owner signs in with Google and presses Allow. Only hashes of codes and tokens are stored.

-- apps that registered themselves (Claude does this on its own when you add the connector)
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT,
  redirect_uris TEXT NOT NULL,        -- JSON list
  secret_hash TEXT,                   -- only for apps that asked for a secret
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- one-time codes handed back after the owner presses Allow (good for 5 minutes)
CREATE TABLE oauth_codes (
  hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- each time someone connects an AI; turning it off sets revoked_at
CREATE TABLE ai_connections (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  client_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE TABLE ai_tokens (
  hash TEXT PRIMARY KEY,
  connection_id INTEGER NOT NULL REFERENCES ai_connections(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  expires_at TEXT NOT NULL
);
CREATE INDEX ai_tokens_connection ON ai_tokens(connection_id);
