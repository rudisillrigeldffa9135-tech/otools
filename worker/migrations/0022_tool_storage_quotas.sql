-- 为文件快传与图床增加多存储后端支持

ALTER TABLE files ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'r2';
ALTER TABLE files ADD COLUMN storage_meta TEXT NOT NULL DEFAULT '';

ALTER TABLE images ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'r2';
ALTER TABLE images ADD COLUMN storage_meta TEXT NOT NULL DEFAULT '';
