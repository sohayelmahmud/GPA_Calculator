-- Study Plans V1 (19 Dec 2026): personal plans + topic items.
-- New tables only; safe to apply before or after deploying the code
-- (the worker also ensures them at runtime, same pattern as tasks).
CREATE TABLE IF NOT EXISTS study_plans (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_date TEXT,
  course_code TEXT,
  topics_per_day INTEGER NOT NULL DEFAULT 2,
  rest_days_json TEXT NOT NULL DEFAULT '[]',
  revision_buffer_days INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_study_plans_user ON study_plans(user_id, archived, updated_at);
CREATE TABLE IF NOT EXISTS study_plan_items (
  id TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  scheduled_date TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  PRIMARY KEY (plan_id, id)
);
CREATE INDEX IF NOT EXISTS idx_study_plan_items_plan ON study_plan_items(plan_id, scheduled_date);
