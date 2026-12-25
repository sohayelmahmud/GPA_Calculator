-- Slides PPT/PPTX -> PDF conversion (Jim, 25 Dec 2026).
-- original_key / pdf_key / conversion_status already exist from
-- 0027; this adds which provider converted it, the last failure
-- reason, the per-attempt log behind the owner monitoring
-- section, and the owner's provider routing config (order /
-- disabled / forced provider) so routing changes need no deploy.
-- Runtime ensure in conversion.ts creates/adds the same things,
-- so deploy order never breaks the page; apply this before or
-- with that deploy (SQLite has no ADD COLUMN IF NOT EXISTS, so
-- if the runtime ALTERs land first these two would fail as
-- duplicate columns — same note as 0028).
ALTER TABLE course_materials ADD COLUMN conversion_provider TEXT;
ALTER TABLE course_materials ADD COLUMN conversion_error TEXT;

CREATE TABLE IF NOT EXISTS conversion_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    material_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    credits_remaining INTEGER,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conversion_attempts_provider
    ON conversion_attempts (provider, created_at);

CREATE TABLE IF NOT EXISTS conversion_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    provider_order TEXT NOT NULL,
    disabled_providers TEXT NOT NULL DEFAULT '[]',
    force_provider TEXT,
    updated_at TEXT NOT NULL
);
