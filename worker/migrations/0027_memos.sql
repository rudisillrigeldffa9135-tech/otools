-- 随心记（参考 Memos）：无标题时间流卡片、多级标签、热力图、待办勾选、压缩图片附件与分享
-- 正文、标签列表、附件索引使用 VAULT_KEY AES-GCM 加密存于 data；
-- 仅保留状态、可见性、置顶、日期与分享字段明文用于热力图、筛选与公开分享。

CREATE TABLE memos (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status           TEXT    NOT NULL DEFAULT 'active',  -- active | archived
  visibility       TEXT    NOT NULL DEFAULT 'private', -- private | protected | public
  pinned           INTEGER NOT NULL DEFAULT 0,
  has_media        INTEGER NOT NULL DEFAULT 0,
  has_todo         INTEGER NOT NULL DEFAULT 0,
  day              TEXT    NOT NULL,                   -- 用户本地日期 'YYYY-MM-DD'
  share_code       TEXT,
  share_password   TEXT,                               -- 加密存储的访问密码（为空表示免密）
  share_expires_at INTEGER NOT NULL DEFAULT 0,         -- 过期时间戳（0 表示永不过期）
  data             TEXT    NOT NULL,                   -- AES-GCM 密文 (MemoSecret)
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);

CREATE INDEX idx_memos_user_status_time ON memos (user_id, status, pinned DESC, created_at DESC, id DESC);
CREATE INDEX idx_memos_user_day ON memos (user_id, day DESC);
CREATE INDEX idx_memos_visibility ON memos (visibility, status, created_at DESC);
CREATE UNIQUE INDEX idx_memos_share_code ON memos (share_code) WHERE share_code IS NOT NULL;

CREATE TABLE memo_attachments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  storage_key TEXT    NOT NULL,
  provider    TEXT    NOT NULL DEFAULT 'r2',
  mime        TEXT    NOT NULL,
  size_bytes  INTEGER NOT NULL,
  meta        TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);

CREATE INDEX idx_memo_att_user_key ON memo_attachments (user_id, storage_key);
