CREATE TABLE IF NOT EXISTS catalog_items (
    tmdb_id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    original_title TEXT NOT NULL DEFAULT '',
    overview TEXT NOT NULL DEFAULT '',
    poster_path TEXT,
    first_air_date TEXT NOT NULL DEFAULT '',
    genre_ids_json TEXT NOT NULL DEFAULT '[]',
    origin_countries_json TEXT NOT NULL DEFAULT '[]',
    original_language TEXT NOT NULL DEFAULT '',
    popularity REAL NOT NULL DEFAULT 0,
    rating REAL,
    providers_json TEXT NOT NULL DEFAULT '[]',
    episode_count INTEGER NOT NULL DEFAULT 0,
    seasons_count INTEGER NOT NULL DEFAULT 0,
    runtime_episode_count INTEGER NOT NULL DEFAULT 0,
    estimated_minutes INTEGER,
    runtime_complete INTEGER NOT NULL DEFAULT 0,
    is_sitcom INTEGER NOT NULL DEFAULT 0,
    details_status TEXT NOT NULL DEFAULT 'pending',
    pending_seasons INTEGER NOT NULL DEFAULT 0,
    runtime_total_minutes INTEGER NOT NULL DEFAULT 0,
    detail_attempts INTEGER NOT NULL DEFAULT 0,
    last_synced_at TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS catalog_seasons (
    series_id INTEGER NOT NULL REFERENCES catalog_items(tmdb_id) ON DELETE CASCADE,
    season_number INTEGER NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    episode_count INTEGER NOT NULL DEFAULT 0,
    runtime_episode_count INTEGER NOT NULL DEFAULT 0,
    estimated_minutes INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (series_id, season_number)
);

CREATE TABLE IF NOT EXISTS catalog_sync_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_daily_budget (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    utc_date TEXT NOT NULL,
    catalog_requests INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS catalog_snapshot_chunks (
    version TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    PRIMARY KEY (version, chunk_index)
);

INSERT OR IGNORE INTO catalog_daily_budget (id, utc_date, catalog_requests)
VALUES (1, date('now'), 0);

INSERT OR IGNORE INTO catalog_sync_state (key, value) VALUES
    ('ready', '0'),
    ('first_sync_complete', '0'),
    ('active_stream', 'all'),
    ('page', '1'),
    ('sitcom_keyword_id', ''),
    ('sync_started_at', ''),
    ('sync_in_progress', '0'),
    ('last_sync_at', ''),
    ('next_refresh_at', '0'),
    ('active_snapshot_version', ''),
    ('snapshot_count', '0'),
    ('snapshot_missing_runtime_count', '0');

CREATE INDEX IF NOT EXISTS catalog_items_popularity_idx
    ON catalog_items (popularity DESC, tmdb_id);
CREATE INDEX IF NOT EXISTS catalog_items_first_air_date_idx
    ON catalog_items (first_air_date DESC, tmdb_id);
CREATE INDEX IF NOT EXISTS catalog_items_title_idx
    ON catalog_items (title COLLATE NOCASE, tmdb_id);
CREATE INDEX IF NOT EXISTS catalog_items_duration_idx
    ON catalog_items (runtime_complete, estimated_minutes, popularity DESC);
CREATE INDEX IF NOT EXISTS catalog_items_details_status_idx
    ON catalog_items (details_status, popularity DESC);
CREATE INDEX IF NOT EXISTS catalog_seasons_status_idx
    ON catalog_seasons (status, attempts, series_id);
