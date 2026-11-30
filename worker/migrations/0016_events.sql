-- 事件记录与多视角分析：
-- 1. event_categories: 自定义记录项目与动态字段 Schema
-- 2. event_records: 事件实例（title/tags/location/payload/notes 由 VAULT_KEY AES-GCM 加密存放在 data，起止日期明文用于时间轴与窗口查询）
-- 3. event_metrics: 从 payload 抽取的数值/评分指标索引，支撑时间序列与聚合分析
-- 4. event_relations: 事件间显式因果/关联关系

CREATE TABLE event_categories (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  description   TEXT    NOT NULL DEFAULT '',
  icon          TEXT    NOT NULL DEFAULT 'i-carbon-flag',
  color         TEXT    NOT NULL DEFAULT '#3b82f6',
  event_mode    TEXT    NOT NULL DEFAULT 'both',      -- point | range | both
  fields_schema TEXT    NOT NULL DEFAULT '[]',        -- JSON array of EventFieldDefinition
  sort          REAL    NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE INDEX idx_event_categories_user ON event_categories (user_id, sort);

CREATE TABLE event_records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category_id   INTEGER NOT NULL REFERENCES event_categories (id) ON DELETE CASCADE,
  start_date    TEXT    NOT NULL,                     -- 'YYYY-MM-DD'
  end_date      TEXT,                                 -- 'YYYY-MM-DD' or NULL
  start_time    TEXT    NOT NULL DEFAULT '',          -- 'HH:mm' or ''
  end_time      TEXT    NOT NULL DEFAULT '',          -- 'HH:mm' or ''
  rating        INTEGER,                              -- 1..5 or NULL
  data          TEXT    NOT NULL,                     -- AES-GCM 密文 (EventRecordSecret)
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE INDEX idx_event_records_user_date ON event_records (user_id, start_date);
CREATE INDEX idx_event_records_user_cat_date ON event_records (user_id, category_id, start_date);

CREATE TABLE event_metrics (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id     INTEGER NOT NULL REFERENCES event_records (id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category_id   INTEGER NOT NULL REFERENCES event_categories (id) ON DELETE CASCADE,
  field_key     TEXT    NOT NULL,
  num_value     REAL    NOT NULL,
  unit          TEXT    NOT NULL DEFAULT '',
  recorded_date TEXT    NOT NULL                      -- 'YYYY-MM-DD'
);

CREATE INDEX idx_event_metrics_lookup ON event_metrics (user_id, category_id, field_key, recorded_date);
CREATE INDEX idx_event_metrics_record ON event_metrics (record_id);

CREATE TABLE event_relations (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  source_record_id INTEGER NOT NULL REFERENCES event_records (id) ON DELETE CASCADE,
  target_record_id INTEGER NOT NULL REFERENCES event_records (id) ON DELETE CASCADE,
  relation_type    TEXT    NOT NULL DEFAULT 'related', -- caused_by | related | follow_up
  note             TEXT    NOT NULL DEFAULT '',
  created_at       INTEGER NOT NULL
);

CREATE INDEX idx_event_relations_source ON event_relations (user_id, source_record_id);
CREATE INDEX idx_event_relations_target ON event_relations (user_id, target_record_id);
