-- 在线影视 & 在线音乐工具表结构

CREATE TABLE movie_sources (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  api_url    TEXT    NOT NULL,
  site_key   TEXT    NOT NULL DEFAULT '',
  enabled    INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_movie_sources_user ON movie_sources (user_id, enabled, sort_order);

CREATE TABLE movie_source_pool (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT    NOT NULL,
  api_url         TEXT    NOT NULL UNIQUE,
  repo_url        TEXT    NOT NULL DEFAULT '',
  status          TEXT    NOT NULL DEFAULT 'pending', -- ok | fail | pending
  latency_ms      INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER NOT NULL DEFAULT 0,
  fail_count      INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);

CREATE TABLE movie_history (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  source_id    INTEGER NOT NULL DEFAULT 0,
  api_url      TEXT    NOT NULL,
  vod_id       TEXT    NOT NULL,
  vod_name     TEXT    NOT NULL,
  vod_pic      TEXT    NOT NULL DEFAULT '',
  episode_name TEXT    NOT NULL DEFAULT '',
  episode_url  TEXT    NOT NULL DEFAULT '',
  progress_sec INTEGER NOT NULL DEFAULT 0,
  updated_at   INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_movie_history_uniq ON movie_history (user_id, api_url, vod_id);

CREATE TABLE music_sources (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  version    TEXT    NOT NULL DEFAULT '',
  author     TEXT    NOT NULL DEFAULT '',
  source_url TEXT    NOT NULL DEFAULT '',
  script     TEXT    NOT NULL DEFAULT '',
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_music_sources_user ON music_sources (user_id, enabled);

CREATE TABLE music_source_pool (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT    NOT NULL,
  version         TEXT    NOT NULL DEFAULT '',
  author          TEXT    NOT NULL DEFAULT '',
  description     TEXT    NOT NULL DEFAULT '',
  raw_url         TEXT    NOT NULL UNIQUE,
  repo_url        TEXT    NOT NULL DEFAULT '',
  status          TEXT    NOT NULL DEFAULT 'pending', -- ok | fail | pending
  latency_ms      INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER NOT NULL DEFAULT 0,
  fail_count      INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);

CREATE TABLE music_playlists (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  source     TEXT    NOT NULL DEFAULT 'lx',
  songs_json TEXT    NOT NULL DEFAULT '[]',
  song_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_music_playlists_user ON music_playlists (user_id, updated_at DESC);
