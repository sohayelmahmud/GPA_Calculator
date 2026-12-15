-- Phase 1 schema record: tables created at runtime by the Worker
-- (ensureCrTables in src/worker/cr.ts, ensureHiddenCoursesTable in
-- src/worker/routes/academic.ts) that had no migration file.
-- Definitions are copied exactly as the runtime code creates them,
-- including columns the runtime code adds later via ALTER TABLE
-- (makeup_classes.type/note, cr_applications.screenshots are already
-- in the runtime CREATE TABLE statements, so they are included here).
--
-- Safe on an existing database: every statement is IF NOT EXISTS,
-- so applying this where the tables already exist is a no-op.
-- The runtime CREATE TABLE guards in code remain in place for now;
-- this file only records the schema. Do not remove the guards until
-- this migration is confirmed applied (see 0021 for the one column
-- that cannot be made idempotent).

CREATE TABLE IF NOT EXISTS cr_permissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT,
    email TEXT,
    name TEXT,
    program TEXT NOT NULL,
    semester INTEGER NOT NULL,
    section TEXT NOT NULL,
    created_at TEXT
);

CREATE TABLE IF NOT EXISTS makeup_classes (
    id TEXT PRIMARY KEY,
    program TEXT NOT NULL,
    semester INTEGER NOT NULL,
    section TEXT NOT NULL,
    course_code TEXT NOT NULL,
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    room TEXT,
    teacher TEXT,
    type TEXT DEFAULT 'Lecture',
    note TEXT,
    created_by TEXT,
    created_at TEXT
);

CREATE TABLE IF NOT EXISTS cr_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    email TEXT,
    name TEXT,
    program TEXT NOT NULL,
    semester INTEGER NOT NULL,
    section TEXT NOT NULL,
    message TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    screenshots TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_hidden_courses (
    user_id TEXT NOT NULL,
    course_code TEXT NOT NULL,
    PRIMARY KEY (user_id, course_code)
);
