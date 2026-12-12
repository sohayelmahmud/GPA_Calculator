CREATE TABLE routine_option_slots_backup AS
SELECT id, option_id, slot_order, day, from_time, to_time, slot_type, room
FROM routine_option_slots;

CREATE TABLE user_routine_overrides_backup AS
SELECT user_id, term, program, semester_no, section_short, course_code, action, option_id, updated_at
FROM user_routine_overrides;

CREATE TABLE routine_sections_new (
  term TEXT NOT NULL REFERENCES routine_terms(name) ON DELETE CASCADE,
  program TEXT NOT NULL,
  semester_no INTEGER NOT NULL CHECK (semester_no BETWEEN 1 AND 8),
  section_short TEXT NOT NULL,
  section_code TEXT,
  is_split INTEGER NOT NULL CHECK (is_split IN (0, 1)),
  PRIMARY KEY (term, program, semester_no, section_short),
  UNIQUE (term, program, semester_no, section_code)
);

INSERT INTO routine_sections_new (term, program, semester_no, section_short, section_code, is_split)
SELECT term, program, semester_no, section_short, section_code, is_split
FROM routine_sections;

CREATE TABLE routine_options_new (
  id TEXT PRIMARY KEY,
  term TEXT NOT NULL REFERENCES routine_terms(name) ON DELETE CASCADE,
  course_code TEXT NOT NULL,
  course_title TEXT NOT NULL,
  credit_hours TEXT NOT NULL,
  section_short TEXT NOT NULL,
  program TEXT NOT NULL,
  semester_no INTEGER NOT NULL CHECK (semester_no BETWEEN 1 AND 8),
  theory_instructor TEXT NOT NULL DEFAULT '',
  lab_instructor TEXT NOT NULL DEFAULT '',
  weekly_slot_count INTEGER NOT NULL CHECK (weekly_slot_count > 0),
  UNIQUE (term, program, semester_no, course_code, section_short),
  FOREIGN KEY (term, program, semester_no, section_short)
    REFERENCES routine_sections_new(term, program, semester_no, section_short)
    ON UPDATE CASCADE ON DELETE CASCADE
);

INSERT INTO routine_options_new (
  id, term, course_code, course_title, credit_hours, section_short, program,
  semester_no, theory_instructor, lab_instructor, weekly_slot_count
)
SELECT
  id, term, course_code, course_title, credit_hours, section_short, program,
  semester_no, theory_instructor, lab_instructor, weekly_slot_count
FROM routine_options;

DROP TABLE routine_option_slots;
DROP TABLE user_routine_overrides;
DROP TABLE routine_options;
DROP TABLE routine_sections;

ALTER TABLE routine_sections_new RENAME TO routine_sections;
ALTER TABLE routine_options_new RENAME TO routine_options;

CREATE TABLE routine_option_slots (
  id TEXT PRIMARY KEY,
  option_id TEXT NOT NULL REFERENCES routine_options(id) ON DELETE CASCADE,
  slot_order INTEGER NOT NULL,
  day TEXT NOT NULL CHECK (day IN ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday')),
  from_time TEXT NOT NULL,
  to_time TEXT NOT NULL,
  slot_type TEXT NOT NULL,
  room TEXT NOT NULL DEFAULT '',
  UNIQUE (option_id, slot_order)
);

INSERT INTO routine_option_slots (id, option_id, slot_order, day, from_time, to_time, slot_type, room)
SELECT id, option_id, slot_order, day, from_time, to_time, slot_type, room
FROM routine_option_slots_backup;

CREATE TABLE user_routine_overrides (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term TEXT NOT NULL REFERENCES routine_terms(name) ON DELETE CASCADE,
  program TEXT NOT NULL,
  semester_no INTEGER NOT NULL CHECK (semester_no BETWEEN 1 AND 8),
  section_short TEXT NOT NULL,
  course_code TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('added', 'edited', 'dropped')),
  option_id TEXT REFERENCES routine_options(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, term, program, semester_no, section_short, course_code)
);

INSERT INTO user_routine_overrides (
  user_id, term, program, semester_no, section_short, course_code, action, option_id, updated_at
)
SELECT
  user_id, term, program, semester_no, section_short, course_code, action, option_id, updated_at
FROM user_routine_overrides_backup;

DROP TABLE routine_option_slots_backup;
DROP TABLE user_routine_overrides_backup;

CREATE INDEX idx_routine_sections_program_semester
  ON routine_sections(term, program, semester_no, section_code);
CREATE INDEX idx_routine_options_course
  ON routine_options(term, program, semester_no, course_code);
CREATE INDEX idx_routine_options_section
  ON routine_options(term, program, semester_no, section_short, course_code);
CREATE INDEX idx_routine_option_slots_option
  ON routine_option_slots(option_id, slot_order);
CREATE INDEX idx_user_routine_overrides_profile
  ON user_routine_overrides(user_id, term, program, semester_no, section_short);
