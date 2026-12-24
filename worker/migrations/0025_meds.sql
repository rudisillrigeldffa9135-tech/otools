-- 吃药记录：常用药物与每日打卡记录
-- 药物名称、剂量、备注、时段标签等敏感信息使用 AES-GCM 加密存储于 data；
-- 日期、时段键与打卡时间戳明文索引，便于快速查询今日状态与连续打卡统计。

CREATE TABLE med_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  schedule_type TEXT    NOT NULL DEFAULT 'daily', -- daily(每日规律) | prn(按需临时)
  active        INTEGER NOT NULL DEFAULT 1,       -- 1: 在用 | 0: 已停用
  sort          REAL    NOT NULL DEFAULT 0,
  data          TEXT    NOT NULL,                 -- AES-GCM 密文 (MedItemSecret)
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE INDEX idx_med_items_user ON med_items (user_id, active DESC, sort ASC, id DESC);

CREATE TABLE med_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  med_id     INTEGER NOT NULL REFERENCES med_items (id) ON DELETE CASCADE,
  day        TEXT    NOT NULL,                    -- 用户本地日期 'YYYY-MM-DD'
  slot_key   TEXT    NOT NULL DEFAULT '',         -- 时段键（如 morning/noon/evening/bedtime/prn）
  taken_at   INTEGER NOT NULL,                    -- 实际服药时间戳 (UTC 秒)
  data       TEXT    NOT NULL,                    -- AES-GCM 密文 (MedLogSecret)
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_med_logs_user_day ON med_logs (user_id, day DESC, taken_at DESC, id DESC);
CREATE INDEX idx_med_logs_med_time ON med_logs (med_id, taken_at DESC);
