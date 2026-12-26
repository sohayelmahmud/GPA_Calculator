-- Past papers: future uploads go to Backblaze B2 first, like
-- course materials (0027); papers already uploaded stay in KV
-- and are dual-read. Same storage fields as course_materials:
-- storage_provider 'kv' (existing rows, file_key is the KV key)
-- or 'b2' (storage_key is the B2 object key, file_key stays the
-- logical CODE/TERM-TYPE identity re-uploads replace by).
--
-- is_cached / last_accessed_at drive the same silent KV
-- popularity cache as materials: a B2 paper opened by >= 3
-- distinct signed-in students is copied into the PAPERS KV
-- namespace (key paper:<id>, 30-day TTL) and served from there;
-- B2 remains the only durable copy. user_paper_opens is that
-- popularity signal only — the Recent view stays client-side
-- (localStorage), unchanged. Personal rows: account deletion
-- removes them; deleting a paper removes its rows.
--
-- Runtime ensure in papers.ts adds/creates the same things, so
-- deploy order never breaks the page; apply this before or with
-- that deploy (SQLite has no ADD COLUMN IF NOT EXISTS, so if the
-- runtime ALTERs land first these would fail as duplicate
-- columns — same note as 0028/0029).
ALTER TABLE papers ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'kv';
ALTER TABLE papers ADD COLUMN storage_key TEXT;
ALTER TABLE papers ADD COLUMN content_type TEXT;
ALTER TABLE papers ADD COLUMN is_cached INTEGER NOT NULL DEFAULT 0;
ALTER TABLE papers ADD COLUMN last_accessed_at TEXT;

CREATE TABLE IF NOT EXISTS user_paper_opens (
    user_id TEXT NOT NULL,
    paper_id INTEGER NOT NULL,
    opened_at TEXT NOT NULL,
    PRIMARY KEY (user_id, paper_id)
);
CREATE INDEX IF NOT EXISTS idx_user_paper_opens_paper
    ON user_paper_opens (paper_id);
