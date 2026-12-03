-- 站点配置：存储管理域名（admin_origin）与外链域名（share_origin）等全局设置
CREATE TABLE site_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
