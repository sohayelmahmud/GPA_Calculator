-- Owner storage/cache settings + provider usage snapshots.
-- Runtime ensure in storageSettings.ts mirrors this; originals
-- always stay in B2, settings govern only the KV cache copy.
CREATE TABLE IF NOT EXISTS storage_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    cache_mode TEXT NOT NULL DEFAULT 'always',
    popularity_threshold INTEGER NOT NULL DEFAULT 3,
    cache_budget_mb INTEGER NOT NULL DEFAULT 800,
    cache_ttl_days INTEGER NOT NULL DEFAULT 30,
    max_upload_mb INTEGER NOT NULL DEFAULT 10,
    updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS usage_snapshots (
    key TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
