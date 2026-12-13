CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL CHECK (scope IN ('section','personal')),
  program TEXT, semester INTEGER, section TEXT,
  title TEXT NOT NULL, tag TEXT NOT NULL, tag_color TEXT NOT NULL DEFAULT '#16336d',
  due_at TEXT NOT NULL, place TEXT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_section ON tasks(scope, program, semester, section, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_personal ON tasks(scope, created_by, due_at);
CREATE TABLE IF NOT EXISTS task_done (
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  done_at TEXT NOT NULL,
  PRIMARY KEY (task_id, user_id)
);
CREATE TABLE IF NOT EXISTS task_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL CHECK (scope IN ('section','personal')),
  program TEXT, semester INTEGER, section TEXT,
  title TEXT NOT NULL, color TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE(scope, program, semester, section, title, created_by)
);
