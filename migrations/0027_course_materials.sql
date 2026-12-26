-- Course materials (Notes section: Slides / Notes / Resources).
-- File bytes live in Backblaze B2 (private bucket, S3 API); this
-- table is only the index, same shape as papers (0014). Papers
-- stay in KV; every new material upload goes to B2 first.
--
-- course_id is the course code (e.g. CSC241), matching how papers
-- key on course_code and preset_courses(code) is the catalogue.
-- No FK to preset_courses: the catalogue is repaired/merged from
-- several sources and a material must survive catalogue edits;
-- the code pattern is validated in the route instead.
--
-- Material is NOT bound to an account: uploader_id is a plain
-- nullable column with no FK and no cascade, so deleting the
-- owner's account leaves the material in place (account deletion
-- only nulls uploader_id). Only the owner (ADMIN_EMAILS) may
-- upload/edit/delete; everyone, guests included, may view.
--
-- original_key / pdf_key / conversion_status are ready for the
-- later PPT/PPTX -> PDF conversion: today storage_key is the PDF
-- itself and conversion_status stays NULL.
--
-- is_cached / last_accessed_at drive the silent KV popularity
-- cache: a file opened by >= 3 distinct signed-in students is
-- copied into the PAPERS KV namespace (key material:<id>, 30-day
-- TTL) and served from there; B2 remains the only durable copy.
CREATE TABLE IF NOT EXISTS course_materials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('slides', 'notes', 'resources')),
    title TEXT NOT NULL,
    label TEXT,
    link_url TEXT,
    storage_provider TEXT NOT NULL DEFAULT 'b2',
    storage_key TEXT,
    original_key TEXT,
    pdf_key TEXT,
    conversion_status TEXT,
    size_bytes INTEGER,
    content_type TEXT,
    is_cached INTEGER NOT NULL DEFAULT 0,
    last_accessed_at TEXT,
    uploader_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_course_materials_course
    ON course_materials (course_id, kind, created_at);

-- Cross-device "recently opened" per student, trimmed to the
-- latest 10 per user in the route. Also the popularity signal:
-- COUNT(DISTINCT user_id) per material. Guests keep recents in
-- localStorage only and never write here. Personal rows: account
-- deletion removes them; deleting a material removes its rows.
CREATE TABLE IF NOT EXISTS user_recent_files (
    user_id TEXT NOT NULL,
    material_id INTEGER NOT NULL,
    opened_at TEXT NOT NULL,
    PRIMARY KEY (user_id, material_id)
);
CREATE INDEX IF NOT EXISTS idx_user_recent_files_material
    ON user_recent_files (material_id);
