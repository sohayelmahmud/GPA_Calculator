-- Legacy timetable editor: overrides use term='legacy' and synthesised
-- option ids, so FKs to routine_terms/routine_options must go.
CREATE TABLE user_routine_overrides_new (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    term TEXT NOT NULL,
    program TEXT NOT NULL,
    semester_no INTEGER NOT NULL CHECK (semester_no BETWEEN 1 AND 12),
    section_short TEXT NOT NULL,
    course_code TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('added', 'edited', 'dropped')),
    option_id TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, term, program, semester_no, section_short, course_code)
);
INSERT INTO user_routine_overrides_new SELECT * FROM user_routine_overrides;
DROP TABLE user_routine_overrides;
ALTER TABLE user_routine_overrides_new RENAME TO user_routine_overrides;
CREATE INDEX idx_user_routine_overrides_profile
  ON user_routine_overrides(user_id, term, program, semester_no, section_short);
