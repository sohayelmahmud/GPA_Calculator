-- Round 3 schema record: every table/column/index the Worker
-- creates at runtime (ensure* functions) that had no migration
-- file, plus the ownerless-creator shape for section deadlines.
--
-- No manual step: the runtime ensures stay in code and remain the
-- authority on the existing database (they add anything missing,
-- guarded by PRAGMA checks / try-catch, so duplicate ALTERs
-- cannot fail a request). This file records the final schema so
-- a fresh database built from migrations in order matches what
-- the code creates, and so the schema is reviewable in one place.
--
-- Applying it to the existing database is safe: the CREATEs are
-- IF NOT EXISTS no-ops where runtime code already made the
-- tables, and the tasks/task_tags rebuild below preserves all
-- rows. There are deliberately no bare ALTER TABLE ... ADD
-- COLUMN statements: SQLite has no ADD COLUMN IF NOT EXISTS, and
-- columns the runtime may already have added (user_preferences
-- .version) are added by the guarded runtime ensure instead.
-- The CREATE for user_preferences below includes version, so a
-- fresh database gets the final shape directly.

-- Class exceptions (ensureCrTables, src/worker/cr.ts). 0020
-- recorded the other CR tables but missed this one. group_id /
-- scope are in the runtime CREATE, so they are included here.
CREATE TABLE IF NOT EXISTS class_exceptions (
    id TEXT PRIMARY KEY,
    program TEXT NOT NULL,
    semester INTEGER NOT NULL,
    section TEXT NOT NULL,
    slot_id TEXT NOT NULL,
    course_code TEXT NOT NULL,
    day TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    type TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT,
    permanent INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    link TEXT,
    group_id TEXT,
    scope TEXT,
    created_by TEXT,
    created_at TEXT
);

-- Per-account customization (ensurePreferencesTable,
-- src/worker/routes/academic.ts). version is the compare-and-swap
-- counter that keeps concurrent preference patches from losing
-- each other's keys.
CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT PRIMARY KEY,
    prefs_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 0
);

-- AI access tokens + activity (ensureMcpTables,
-- src/worker/mcpTokens.ts).
CREATE TABLE IF NOT EXISTS mcp_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    token_hint TEXT NOT NULL,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    expires_at INTEGER,
    last_used_at INTEGER,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_activity (
    id TEXT PRIMARY KEY,
    token_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    ok INTEGER NOT NULL,
    detail TEXT,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mcp_activity_token
    ON mcp_activity(token_id, created_at DESC);

-- Ownerless section content: tasks.created_by / task_tags
-- .created_by become nullable and lose ON DELETE CASCADE, so a
-- CR deleting their account leaves section deadlines/tags behind
-- with a null creator instead of cascade-deleting them (account
-- deletion in auth.ts sets the null explicitly; personal rows
-- are deleted explicitly too, so no cascade is relied on).
-- SQLite cannot drop NOT NULL in place: copy into the new shape.
-- All columns named here exist by this point in migration order
-- (0016-0019, 0021, 0024) and on the existing database (runtime
-- ensure adds them). Dropping tasks would cascade-delete
-- task_done, so done marks are backed up and restored below.
-- The runtime ensure (ensureTasksSchema) performs the same
-- rebuild once on databases that never run this migration.
DROP TABLE IF EXISTS task_done_ownerless_backup;
CREATE TABLE task_done_ownerless_backup AS SELECT * FROM task_done;
DROP TABLE IF EXISTS tasks_ownerless;
CREATE TABLE tasks_ownerless (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL,
    program TEXT,
    semester INTEGER,
    section TEXT,
    title TEXT NOT NULL,
    tag TEXT NOT NULL,
    tag_color TEXT NOT NULL DEFAULT '#16336d',
    due_at TEXT NOT NULL,
    place TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    tags_json TEXT,
    course_code TEXT,
    slot_ids_json TEXT,
    kind TEXT,
    client_id TEXT
);
INSERT INTO tasks_ownerless
    (id, scope, program, semester, section, title, tag, tag_color,
     due_at, place, created_by, created_at, tags_json, course_code,
     slot_ids_json, kind, client_id)
SELECT
    id, scope, program, semester, section, title, tag, tag_color,
    due_at, place, created_by, created_at, tags_json, course_code,
    slot_ids_json, kind, client_id
FROM tasks;
DROP TABLE tasks;
ALTER TABLE tasks_ownerless RENAME TO tasks;
CREATE INDEX IF NOT EXISTS idx_tasks_section
    ON tasks(scope, program, semester, section, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_personal
    ON tasks(scope, created_by, due_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_client_id
    ON tasks(created_by, client_id) WHERE client_id IS NOT NULL;
INSERT OR IGNORE INTO task_done SELECT * FROM task_done_ownerless_backup;
DROP TABLE task_done_ownerless_backup;

DROP TABLE IF EXISTS task_tags_ownerless;
CREATE TABLE task_tags_ownerless (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL,
    program TEXT,
    semester INTEGER,
    section TEXT,
    title TEXT NOT NULL,
    color TEXT NOT NULL,
    created_by TEXT,
    base_title TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    UNIQUE(scope, program, semester, section, title, created_by)
);
INSERT INTO task_tags_ownerless
    (id, scope, program, semester, section, title, color,
     created_by, base_title, deleted)
SELECT
    id, scope, program, semester, section, title, color,
    created_by, base_title, deleted
FROM task_tags;
DROP TABLE task_tags;
ALTER TABLE task_tags_ownerless RENAME TO task_tags;
