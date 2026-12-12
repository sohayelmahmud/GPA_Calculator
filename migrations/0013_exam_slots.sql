CREATE TABLE IF NOT EXISTS exam_terms (
    name TEXT PRIMARY KEY,
    version TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
    created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_exam_terms_single_active ON exam_terms(is_active) WHERE is_active = 1;

CREATE TABLE IF NOT EXISTS exam_slots (
    term TEXT NOT NULL REFERENCES exam_terms(name) ON DELETE CASCADE,
    program TEXT NOT NULL,
    semester_no INTEGER NOT NULL,
    section_short TEXT NOT NULL,
    course_code TEXT NOT NULL,
    course_title TEXT NOT NULL DEFAULT '',
    teacher TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    rooms_json TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (term, section_short, course_code, date)
);
CREATE INDEX IF NOT EXISTS idx_exam_slots_section ON exam_slots(term, program, semester_no, section_short, date);
