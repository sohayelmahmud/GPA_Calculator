-- Phase 1 schema record: tasks.kind, added at runtime by
-- ensureTables in src/worker/routes/tasks.ts
-- (ALTER TABLE tasks ADD COLUMN kind TEXT, try/catch in code).
-- It was the only runtime-added column with no migration file;
-- tags_json/course_code are in 0017, task_tags base_title/deleted
-- in 0018, slot_ids_json in 0019.
--
-- WARNING: SQLite has no ADD COLUMN IF NOT EXISTS, and wrangler
-- tracks applied migrations in its ledger, so this plain ALTER is
-- correct for a FRESH database built from migrations in order.
-- On the EXISTING production database the column already exists
-- (runtime code added it), so applying this file there will FAIL
-- with "duplicate column name: kind". Do not run it against the
-- existing DB as-is; either mark it applied in the ledger without
-- executing, or skip it there. It exists so a fresh DB reproduces
-- the real schema.

ALTER TABLE tasks ADD COLUMN kind TEXT;
