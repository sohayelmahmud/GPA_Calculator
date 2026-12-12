# StudentHub — course search by name

Tested live 12 Dec 2026 (test account BCS, Semester 2, BCS-2A), then read in source. Two different searches. Index: [README](./README.md).

## Known trade-off (Jim, 12 Dec 2026)

The course catalogue is incomplete — many courses are not listed yet because they could not all be listed. Search not finding a course is expected for now. A custom-course path matters more than catalogue completeness.

## GPA course search — works, scored matching

- Where: `src/web/components/gpa/CourseForm.tsx`. Instant suggestions while typing.
- Matching is scored, not plain substring: exact acronym / alias / code (3) > prefix of acronym / alias / name / code (2) > substring of name / code (1). Top 15 shown. So "OOP" finds Object Oriented Programming via acronym, "Discrete" finds CSC102.
- Data: `GET /api/preset-courses?program=…` (public), cached per programme in module memory; on failure falls back to the bundled BCS catalogue (`src/shared/cuiCourses.ts`, ~109 courses) with an error note.
- Selecting a suggestion auto-fills name, credits, lab split and scheme. Live-verified: "Object Oriented Programming" → CSC241, credits/lab auto-filled.
- Manual add of unlisted courses works — the form says "No catalog match. You can still add this course manually." Earlier live impression of silent failure is the validation path: `submitCourse` returns silently when credits are invalid or theory+lab ≠ total. Fix is an inline error message, not a new feature.
- Gaps: duplicates allowed with no warning (live-verified, no check in UI/API/schema); no typo tolerance ("Objct" finds nothing — substring scoring only); Edit-course dropdown auto-opens over fields.

## Timetable "Add a course" — built, empty without imported options

- Where: `src/web/components/student-hub/schedule/TimetableTab.tsx` editor + `POST/DELETE /api/studenthub/routine-overrides`.
- Design: programme selection auto-adds the section's default options; editor searches all options in the active term by code/title substring, ranks them by clash count against current slots, and saves the choice as a per-user override (added / edited / dropped). Cross-programme and cross-semester options are allowed server-side.
- Live behaviour: "No course groups are configured for this timetable yet." Cause in code: `GET /api/studenthub/schedule` falls back to the legacy template/slots path when there is no active routine term or no options, returning `options: []` and `groups: []`. So on the live deployment the new options data is not imported/active yet (or the test profile hit the legacy path). The feature exists; the data does not.
- Dropped default courses: restore path exists through the editor groups (status `dropped`) once options data is live. Until then, Visible courses Drop/Restore is the working mechanism.

## Suggestions (small, in fix-plan order)

1. Inline validation message in CourseForm instead of silent return.
2. Duplicate-course warning in GPA semester (same code or same normalised name) — warn, don't block, repeats are legitimate.
3. Empty-editor message that says the timetable options are not imported yet, instead of "no course groups configured".
4. One shared search component only if a third search appears — two searches with different data (catalogue vs options) do not justify the abstraction yet. Keep simple.
