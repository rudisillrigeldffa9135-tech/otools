-- 轻网盘：逻辑目录树 + R2 物理对象解耦、外链分享、WebDAV 独立凭证与 Class 2 锁

CREATE TABLE drive_nodes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  parent_id  INTEGER NOT NULL DEFAULT 0,
  is_dir     INTEGER NOT NULL DEFAULT 0,
  name       TEXT    NOT NULL,
  size       INTEGER NOT NULL DEFAULT 0,
  mime       TEXT    NOT NULL DEFAULT 'application/octet-stream',
  sha256     TEXT    NOT NULL DEFAULT '',
  r2_key     TEXT    NOT NULL DEFAULT '',
  trashed_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX idx_drive_nodes_unique_active
  ON drive_nodes (user_id, parent_id, name)
  WHERE trashed_at = 0;

CREATE INDEX idx_drive_nodes_parent
  ON drive_nodes (user_id, trashed_at, parent_id, is_dir DESC, name);

CREATE INDEX idx_drive_nodes_sha256
  ON drive_nodes (user_id, sha256)
  WHERE sha256 != '' AND trashed_at = 0;

CREATE INDEX idx_drive_nodes_r2_key
  ON drive_nodes (r2_key)
  WHERE r2_key != '';

CREATE INDEX idx_drive_nodes_trashed
  ON drive_nodes (trashed_at)
  WHERE trashed_at > 0;

CREATE TABLE drive_shares (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  code          TEXT    NOT NULL UNIQUE,
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  node_id       INTEGER NOT NULL REFERENCES drive_nodes (id) ON DELETE CASCADE,
  password_hash TEXT    NOT NULL DEFAULT '',
  expires_at    INTEGER NOT NULL DEFAULT 0,
  downloads     INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE INDEX idx_drive_shares_user ON drive_shares (user_id, created_at DESC);
CREATE INDEX idx_drive_shares_node ON drive_shares (node_id);

CREATE TABLE drive_webdav_tokens (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  username     TEXT    NOT NULL UNIQUE,
  secret_hash  TEXT    NOT NULL,
  root_node_id INTEGER NOT NULL DEFAULT 0,
  readonly     INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);

CREATE INDEX idx_drive_webdav_user ON drive_webdav_tokens (user_id, created_at DESC);

CREATE TABLE drive_locks (
  token      TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  path       TEXT    NOT NULL,
  depth      TEXT    NOT NULL DEFAULT '0',
  owner      TEXT    NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL
);

CREATE INDEX idx_drive_locks_user_path ON drive_locks (user_id, path);
CREATE INDEX idx_drive_locks_expires ON drive_locks (expires_at);
