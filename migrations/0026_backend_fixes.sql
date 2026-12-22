-- Backend fixes round (after 0025): complete the fresh-database
-- schema record for tables/columns the runtime ensures create, so
-- a database built from migrations alone matches the code without
-- waiting for the first request's runtime ensure.
--
-- Safe on the existing database: CREATEs are IF NOT EXISTS, the
-- tag dedupe only removes exact ownerless duplicates, and the
-- decided_at column is added by the guarded runtime ensure when
-- this file has not run yet (SQLite has no ADD COLUMN IF NOT
-- EXISTS, so that one ALTER is deliberately not repeated here;
-- cr_applications is created with decided_at by ensureCrTables on
-- fresh databases, and this file records the column).

-- Study-plan 409 remap record (ensure in routes/studyPlans.ts):
-- original conflicting plan id -> the one stable replacement id.
CREATE TABLE IF NOT EXISTS study_plan_remaps (
    user_id TEXT NOT NULL,
    from_id TEXT NOT NULL,
    to_id TEXT NOT NULL,
    PRIMARY KEY (user_id, from_id)
);

-- Programme registry tables read (guarded) by routines/auth/
-- academic: recorded so a fresh database has them; empty is fine,
-- availability falls back to the routine tables.
CREATE TABLE IF NOT EXISTS programs (
    code TEXT PRIMARY KEY,
    semesters INTEGER NOT NULL DEFAULT 8
);
CREATE TABLE IF NOT EXISTS program_sections (
    program TEXT NOT NULL,
    semester INTEGER NOT NULL,
    section TEXT NOT NULL,
    PRIMARY KEY (program, semester, section)
);

-- Ownerless section tags: the task_tags UNIQUE includes
-- created_by, and NULL creators never conflict in SQLite, so
-- tags left ownerless by account deletion could duplicate.
-- Dedupe exact ownerless duplicates (keep oldest; tasks reference
-- tags by title, not id), then guard the shape with a partial
-- unique index. Same statements run in ensureTasksSchema.
DELETE FROM task_tags WHERE created_by IS NULL AND id NOT IN (
    SELECT MIN(id) FROM task_tags WHERE created_by IS NULL
    GROUP BY scope, COALESCE(program, ''), COALESCE(semester, -1),
             COALESCE(section, ''), lower(title)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_tags_ownerless
    ON task_tags(scope, COALESCE(program, ''), COALESCE(semester, -1),
                 COALESCE(section, ''), lower(title))
    WHERE created_by IS NULL;

-- cr_applications.decided_at (TEXT, ISO): when the application was
-- approved/rejected. Screenshot retention deletes 30 days after
-- this, not after filing. Added by ensureCrTables' guarded ALTER
-- on existing databases; recorded here for schema review.
