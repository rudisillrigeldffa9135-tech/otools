-- 订阅与续费：敏感内容（名称、保司、金额明细、比价、权益、备注）AES-GCM 加密存放在 data；
-- 周期与提醒时间戳明文保存，供每 15 分钟定时任务扫描、自动顺延与 iCalendar 订阅生成。

CREATE TABLE subscriptions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  preset           TEXT    NOT NULL DEFAULT 'sub',      -- sub | car_ins | insurance | cloud | utility
  pricing_mode     TEXT    NOT NULL DEFAULT 'fixed',    -- fixed(定额) | variable(浮动需确认)
  renew_mode       TEXT    NOT NULL DEFAULT 'auto',     -- auto(自动扣款) | manual(手动续签)
  cycle_unit       TEXT    NOT NULL DEFAULT 'month',    -- day | week | month | year
  cycle_count      INTEGER NOT NULL DEFAULT 1,          -- 周期步长 (>=1，如 1年 / 3个月 / 2年)
  anchor_day       INTEGER NOT NULL DEFAULT 1,          -- 月/年周期的锚定日(1~31)，防月底日期漂移
  currency         TEXT    NOT NULL DEFAULT 'CNY',      -- ISO 4217 币种代码
  status           TEXT    NOT NULL DEFAULT 'active',   -- trial | active | paused | archived
  start_date       TEXT    NOT NULL,                    -- 'YYYY-MM-DD' 首次起算日
  current_start    TEXT    NOT NULL,                    -- 'YYYY-MM-DD' 当前账期起期
  next_due_date    TEXT    NOT NULL,                    -- 'YYYY-MM-DD' 下次续费/终保次日(倒计时锚点)
  remind_days      TEXT    NOT NULL DEFAULT '[7,1]',    -- 提前提醒天数 JSON 数组，如车险 [30,7,1]
  remind_time      TEXT    NOT NULL DEFAULT '09:00',    -- 'HH:mm' 提醒时刻
  next_remind_at   INTEGER NOT NULL DEFAULT 0,          -- 下一次提醒时间(UTC秒)，0 表示无
  tz_offset        INTEGER NOT NULL DEFAULT -480,       -- 时区偏移(分钟，东八区为 -480)
  whereis_asset_id INTEGER,                             -- 可选软关联 whereis_assets.id
  color            TEXT    NOT NULL DEFAULT '',         -- 卡片色板标识
  pinned           INTEGER NOT NULL DEFAULT 0,
  sort             REAL    NOT NULL DEFAULT 0,
  data             TEXT    NOT NULL,                    -- AES-GCM 密文 (SubSecret)
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);

CREATE INDEX idx_subscriptions_user ON subscriptions (user_id);
CREATE INDEX idx_subscriptions_remind ON subscriptions (next_remind_at) WHERE next_remind_at > 0;
CREATE INDEX idx_subscriptions_auto_due ON subscriptions (status, pricing_mode, renew_mode, next_due_date)
  WHERE status = 'active' AND pricing_mode = 'fixed' AND renew_mode = 'auto';

CREATE TABLE subscription_records (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id   INTEGER NOT NULL REFERENCES subscriptions (id) ON DELETE CASCADE,
  user_id           INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  period_start      TEXT    NOT NULL,                   -- 'YYYY-MM-DD' 本期服务/保障生效起期(含)
  period_end        TEXT    NOT NULL,                   -- 'YYYY-MM-DD' 本期服务/保障终止止期(含)
  paid_date         TEXT    NOT NULL,                   -- 'YYYY-MM-DD' 实际付款日(用于现金流口径)
  currency          TEXT    NOT NULL DEFAULT 'CNY',
  rebate_pending    INTEGER NOT NULL DEFAULT 0,         -- 0: 无返现或已到账 | 1: 返现待到账
  rebate_remind_at  INTEGER NOT NULL DEFAULT 0,         -- 返现待到账追讨提醒时间(UTC秒)，0 表示无
  data              TEXT    NOT NULL,                   -- AES-GCM 密文 (SubRecordSecret)
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE INDEX idx_sub_records_sub ON subscription_records (subscription_id, period_start DESC);
CREATE INDEX idx_sub_records_user ON subscription_records (user_id);
CREATE INDEX idx_sub_records_rebate_remind ON subscription_records (rebate_remind_at) WHERE rebate_remind_at > 0;
