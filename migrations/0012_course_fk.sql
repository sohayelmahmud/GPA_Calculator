-- Connected catalogue: slots/options reference preset_courses(code).
-- Verified before apply: 0 orphan slot codes, 0 duplicate preset codes.
CREATE TABLE routine_slots_new (
    id TEXT PRIMARY KEY, program TEXT NOT NULL, semester INTEGER NOT NULL, section TEXT,
    course_code TEXT NOT NULL REFERENCES preset_courses(code) ON UPDATE CASCADE ON DELETE RESTRICT,
    day_of_week TEXT NOT NULL, start_time TEXT NOT NULL,
    end_time TEXT NOT NULL, room TEXT NOT NULL DEFAULT '', teacher_name TEXT NOT NULL DEFAULT '',
    slot_type TEXT NOT NULL
);
INSERT INTO routine_slots_new SELECT * FROM routine_slots;
DROP TABLE routine_slots;
ALTER TABLE routine_slots_new RENAME TO routine_slots;

CREATE TABLE routine_options_new (
        id TEXT PRIMARY KEY,
        term TEXT NOT NULL REFERENCES routine_terms(name) ON DELETE CASCADE,
        course_code TEXT NOT NULL REFERENCES preset_courses(code) ON UPDATE CASCADE ON DELETE RESTRICT,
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
          REFERENCES routine_sections(term, program, semester_no, section_short)
          ON UPDATE CASCADE ON DELETE CASCADE
    );
INSERT INTO routine_options_new SELECT * FROM routine_options;
DROP TABLE routine_options;
ALTER TABLE routine_options_new RENAME TO routine_options;
CREATE INDEX idx_routine_options_course ON routine_options(term, program, semester_no, course_code);
CREATE INDEX idx_routine_options_section ON routine_options(term, program, semester_no, section_short, course_code);
