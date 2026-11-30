-- 住院记录扩展：自定义预设模板 + 压缩图片附件追踪（防爆 R2 配额与级联清理）

CREATE TABLE hospital_presets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  entry_type TEXT    NOT NULL,          -- io | vital | round | talk | nursing | lab | expense
  data       TEXT    NOT NULL,          -- AES-GCM 密文 (HospitalPresetSecret: name + payload)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_hosp_presets_user ON hospital_presets (user_id, entry_type, id DESC);

CREATE TABLE hospital_attachments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  admission_id INTEGER NOT NULL REFERENCES hospital_admissions (id) ON DELETE CASCADE,
  r2_key       TEXT    NOT NULL UNIQUE, -- hosp/{userId}/{admissionId}/{uuid}.{ext}
  mime         TEXT    NOT NULL,
  size_bytes   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE INDEX idx_hosp_att_user ON hospital_attachments (user_id);
CREATE INDEX idx_hosp_att_adm ON hospital_attachments (admission_id);
