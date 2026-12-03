-- 图床：图片本体存放在 R2，元数据存放在 D1；支持外链直出、同用户 SHA-256 秒传去重与可选有效期
CREATE TABLE images (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code       TEXT    NOT NULL UNIQUE,
  r2_key     TEXT    NOT NULL,
  name       TEXT    NOT NULL,
  ext        TEXT    NOT NULL,
  mime       TEXT    NOT NULL,
  size       INTEGER NOT NULL,
  width      INTEGER NOT NULL DEFAULT 0,
  height     INTEGER NOT NULL DEFAULT 0,
  sha256     TEXT    NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL DEFAULT 0,
  views      INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_images_user_created ON images (user_id, created_at DESC, id DESC);
CREATE INDEX idx_images_user_sha256 ON images (user_id, sha256);
CREATE INDEX idx_images_expires ON images (expires_at) WHERE expires_at > 0;
