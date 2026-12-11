-- 多存储后端支持：在 drive_nodes 中记录存储提供方与扩展元数据，并新增分片映射表（用于 Telegram 等分片存储）

ALTER TABLE drive_nodes ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'r2';
ALTER TABLE drive_nodes ADD COLUMN storage_meta TEXT NOT NULL DEFAULT '';

CREATE INDEX idx_drive_nodes_provider
  ON drive_nodes (storage_provider, is_dir, trashed_at);

CREATE TABLE storage_chunks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  object_key   TEXT    NOT NULL,
  chunk_index  INTEGER NOT NULL,
  chunk_size   INTEGER NOT NULL,
  offset_start INTEGER NOT NULL,
  offset_end   INTEGER NOT NULL,
  remote_id    TEXT    NOT NULL,
  message_id   INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);

CREATE UNIQUE INDEX idx_storage_chunks_key_idx
  ON storage_chunks (object_key, chunk_index);

CREATE INDEX idx_storage_chunks_key
  ON storage_chunks (object_key);
