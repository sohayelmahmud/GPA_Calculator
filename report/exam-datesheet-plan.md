# Exam datesheet feature — plan

Index: [README](./README.md) · [work-log](./work-log.md)
Status: PLANNED 12 Dec 2026 (Jim supplied `BS_ComputerScience.pdf`, Terminal FA26 v1.3). Not built yet. Work branch: `muse/new-feat`.

## Source data (checked 12 Dec 2026)

- PDF: COMSATS Islamabad, Final Datesheet Terminal FA26 v1.3, 28 pages, ~788 room rows.
- Covers 69 classes: BAI/BCS/BCT/BDS/BSE, semesters 1-8. Exams 31 Dec 2026 - 18 Jan 2027.
- One class-course exam is split across 2-3 room rows (e.g. BCS-2B HUM120 = rooms 109/110/111, AB-II).
- Columns: date, time, block, room, department, class, course code, course title, teacher, class total, in-this-room.
- Verified against Jim's BCS-2B datesheet: EW 31 Dec, Bio 2 Jan, TnW 5 Jan, OOP 8 Jan, DS 13 Jan (+ pre-med MTH092 9 Jan).

## Plan

1. **Parse once, offline.** Script extracts PDF rows, groups by `(class, course, date, time)` into one exam with a room list. Output is a committed seed (`seeds/seed_exams_fa26.sql`-style, like `seeds/seed_routine.sql`). New datesheet version = re-run script, replace seed, no app code change. App never parses PDF.
2. **DB: two tables, mirroring routine design.**
   - `exam_terms`: name (`FA26-terminal`), version, is_active. One active term.
   - `exam_slots`: term, program, semester_no, section_short (e.g. `BCS-2B`), course_code, course_title, teacher, date, start_time, end_time, block, rooms (JSON list).
   - Unique `(term, section_short, course_code, date)` (same class+course can sit twice, e.g. BDS-8A CSC101 on 6 and 9 Jan); index `(term, program, semester_no, section_short, date)`.
   - Migration `0013_exam_slots.sql`.
3. **Sync with existing tables by shared keys, no FKs.** Datesheet and timetable are separate sources; either updates alone. Join logically on `program + semester_no + section_short + course_code` (same keying as `routine_options`). Student exam list = own section's exams minus dropped courses (`user_routine_overrides`), so pre-med-only exams hide for non-pre-meds. Added course from another section: own-section exam first, else same course/date/time in any section.
4. **API:** `GET /api/studenthub/exams?program=BCS&semester=2&section=2B`, public like availability, sorted by date, client retry-on-500 (same as availability fix, PR #5). Guest works from profile alone.
5. **UI:** Today tab "Next exam" card (course, date, days left, time, rooms); tap for full section exam list, past exams greyed. No exams for section = card hidden, no error state. (Restores the exam date box Jim had on the home page; no exam code exists in `studenthub` as of 12 Dec 2026.)
6. **Rollout:** small commits on `muse/new-feat`: migration -> seed script + FA26 seed -> API -> Today card -> exam list. Jim reviews/merges; deploy = git pull + npm run build + npx wrangler deploy.

## Open decision

Seed all 69 CS classes now (recommended; parser handles all anyway) vs BCS only first.
