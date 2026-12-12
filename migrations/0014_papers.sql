-- Past papers: PDF files live in Workers KV (namespace studenthub-papers),
-- this table is only the index. One row per paper.
CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_code TEXT NOT NULL,
    term TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT,
    file_key TEXT NOT NULL UNIQUE,
    size_bytes INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_papers_course ON papers (course_code, term);
