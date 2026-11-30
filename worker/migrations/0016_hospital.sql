-- 住院记录：敏感医疗信息（就诊人、医院、科室、诊断、用药、出入量、体征、谈话纪要等）AES-GCM 加密存放在 data；
-- 住院起止日期、状态、记录类型与时间戳明文索引，供时间线排序与 24 小时出入量班次统计。

CREATE TABLE hospital_admissions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status         TEXT    NOT NULL DEFAULT 'admitted', -- admitted(住院中) | discharged(已出院)
  admit_date     TEXT    NOT NULL,                    -- 'YYYY-MM-DD' 入院日期
  discharge_date TEXT    NOT NULL DEFAULT '',         -- 'YYYY-MM-DD' 出院日期，空表示住院中
  surgery_date   TEXT    NOT NULL DEFAULT '',         -- 'YYYY-MM-DD' 手术日期(可选)
  sort           REAL    NOT NULL DEFAULT 0,
  data           TEXT    NOT NULL,                    -- AES-GCM 密文 (HospitalAdmissionSecret)
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE INDEX idx_hosp_admissions_user ON hospital_admissions (user_id, admit_date DESC, id DESC);

CREATE TABLE hospital_entries (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  admission_id INTEGER NOT NULL REFERENCES hospital_admissions (id) ON DELETE CASCADE,
  entry_type   TEXT    NOT NULL,                    -- io | vital | round | talk | nursing | lab | expense
  recorded_at  INTEGER NOT NULL,                    -- 记录发生时间戳(UTC 秒)
  data         TEXT    NOT NULL,                    -- AES-GCM 密文 (HospitalEntryPayload)
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE INDEX idx_hosp_entries_adm_time ON hospital_entries (admission_id, recorded_at DESC, id DESC);
CREATE INDEX idx_hosp_entries_user_type ON hospital_entries (user_id, admission_id, entry_type, recorded_at DESC);

CREATE TABLE hospital_medications (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  admission_id INTEGER NOT NULL REFERENCES hospital_admissions (id) ON DELETE CASCADE,
  order_type   TEXT    NOT NULL DEFAULT 'long',     -- long(长期医嘱) | temp(临时医嘱)
  active       INTEGER NOT NULL DEFAULT 1,          -- 1: 执行中 | 0: 已停用
  start_date   TEXT    NOT NULL,                    -- 'YYYY-MM-DD'
  end_date     TEXT    NOT NULL DEFAULT '',         -- 'YYYY-MM-DD'
  data         TEXT    NOT NULL,                    -- AES-GCM 密文 (HospitalMedicationSecret)
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE INDEX idx_hosp_meds_adm ON hospital_medications (admission_id, active DESC, id DESC);

CREATE TABLE hospital_med_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  admission_id  INTEGER NOT NULL REFERENCES hospital_admissions (id) ON DELETE CASCADE,
  medication_id INTEGER NOT NULL REFERENCES hospital_medications (id) ON DELETE CASCADE,
  taken_at      INTEGER NOT NULL,                   -- 实际给药时间戳(UTC 秒)
  data          TEXT    NOT NULL,                   -- AES-GCM 密文 (HospitalMedLogSecret)
  created_at    INTEGER NOT NULL
);

CREATE INDEX idx_hosp_med_logs_adm_time ON hospital_med_logs (admission_id, taken_at DESC);
