CREATE TABLE IF NOT EXISTS course_templates (
  id TEXT PRIMARY KEY,
  program TEXT NOT NULL,
  semester INTEGER NOT NULL,
  courses_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (program, semester)
);

CREATE TABLE IF NOT EXISTS routine_slots (
  id TEXT PRIMARY KEY,
  program TEXT NOT NULL,
  semester INTEGER NOT NULL,
  section TEXT,
  course_code TEXT NOT NULL,
  day_of_week TEXT NOT NULL CHECK (day_of_week IN ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat')),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  room TEXT NOT NULL DEFAULT '',
  teacher_name TEXT NOT NULL DEFAULT '',
  slot_type TEXT NOT NULL CHECK (slot_type IN ('Lecture', 'Lab'))
);

ALTER TABLE courses ADD COLUMN code TEXT;

CREATE INDEX IF NOT EXISTS idx_routine_slots_program_semester
  ON routine_slots(program, semester, section, day_of_week, start_time);
CREATE INDEX IF NOT EXISTS idx_courses_code_user
  ON courses(user_id, code);
