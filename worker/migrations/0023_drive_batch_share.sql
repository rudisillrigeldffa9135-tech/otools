-- 轻网盘批量分享：支持一次分享多个文件/文件夹，同时兼容存量单节点分享（node_id > 0）

CREATE TABLE drive_share_items (
  share_id INTEGER NOT NULL REFERENCES drive_shares (id) ON DELETE CASCADE,
  node_id  INTEGER NOT NULL REFERENCES drive_nodes (id) ON DELETE CASCADE,
  PRIMARY KEY (share_id, node_id)
);

CREATE INDEX idx_drive_share_items_node ON drive_share_items (node_id);
