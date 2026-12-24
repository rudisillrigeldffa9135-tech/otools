-- 拉了吗？：排便与排尿健康打卡记录与压缩实拍附件
-- 敏感详情（布里斯托分型、颜色、症状、备注、图片索引）使用 AES-GCM 加密存于 data；
-- 仅保留类型、日期与时间戳明文索引用于快速统计。

CREATE TABLE bowel_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL DEFAULT 'stool', -- stool(大便) | urine(小便)
  day        TEXT    NOT NULL,                 -- 用户本地日期 'YYYY-MM-DD'
  logged_at  INTEGER NOT NULL,                 -- 发生时间戳 (UTC 秒)
  data       TEXT    NOT NULL,                 -- AES-GCM 密文 (BowelLogSecret)
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_bowel_logs_user_day ON bowel_logs (user_id, day DESC, logged_at DESC, id DESC);
CREATE INDEX idx_bowel_logs_user_kind ON bowel_logs (user_id, kind, logged_at DESC);

CREATE TABLE bowel_attachments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  storage_key  TEXT    NOT NULL,
  provider     TEXT    NOT NULL DEFAULT 'r2',
  mime         TEXT    NOT NULL,
  size_bytes   INTEGER NOT NULL,
  meta         TEXT    NOT NULL DEFAULT '{}',
  created_at   INTEGER NOT NULL
);

CREATE INDEX idx_bowel_att_user_key ON bowel_attachments (user_id, storage_key);
