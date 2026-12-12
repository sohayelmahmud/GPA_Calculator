# Work log

Muse's work on this repo. Newest first. Index: [README](./README.md).

## 12 Dec 2026

- Fix-plan #9 done: sign-out in SettingsMenu now asks `confirm('Sign out of StudentHub?')` first (same pattern as delete-account/clear-guest). Commit `0a72bf1320b89565e71430176ab4de4aecd53ca3`. No build run locally (no `node_modules`).
- Fix-plan #8 checked, NOT fixed: Jim asked to verify with test data first. Default scale values render clean in GradeScaleView inputs (`3.66`), CourseCards `toFixed(2)`, Dashboard `round2(...).toFixed(2)` (test SGPA 56.59/17 = 3.3288… → `3.33`); SQLite REAL and JSON round-trips stay `3.66`. Report artefact `3.660000085830689` matches float32, unused here. Corrected bugs.md/database-code.md/fix-plan.md; no code change.
- Fix-plan #7 done: Teacher info header counts distinct course codes from slots (same source as the list; was `schedule.courses.length`, could show "0 courses" above entries), avatar initial strips Dr/Mr/Mrs/Ms/Miss/Prof title. Commit `4ed47360af11ed79591885082e4c9a5f52f653f4`. No build run locally (no `node_modules`).
- Fix-plan #6 done: CourseForm validation now shows an inline error (empty name, invalid total credits, non-integer theory/lab credits, theory+lab ≠ total with the numbers) instead of silently returning. Commit `8ffae9aa8a2f1946789170e6ab2a70ff3d97fcdf`. No build run locally (no `node_modules`).
- Fix-plan #5 done: `ensureProgramSchedule` cached per isolate (module-level promise, cleared on failure so next request retries). DDL runs once per worker instance instead of ~12 statements per request. Commit `d3762e585f52f6f97d6473559b335a7b62bbb39e`. No build run locally (no `node_modules`).
- Fix-plan #4 done: removed dead duplicate `DELETE /api/account` from `academic.ts` (+ its now-unused `deleteCookie` import). Live handler in `auth.ts` unchanged, so account deletion behaviour is identical. Commit `2218d7c51f06affae50e86604da0c37a856585e3`. No build run locally (no `node_modules`).
- Fix-plan #3 done: notifications bell in TodayTab now toggles a "No notifications yet." empty state (was dead UI, no onClick). Bell/layout kept per UI_Spec. Commit `9207d265729f682e6a7a81c3ee90c6ee5dfa9fa2`. No build run locally (no `node_modules`).
- Fix-plan #2 done: copy fixes in one commit `3163c0028bca26da1ccd92b0c3249ca6c63ff4fb` — "quizzes" plural (was "quizs"), "1 credit" singular in CourseCards + VisibleCourses, "+ Add previous semester" label (was "Add previous SGPA"), empty-programme timetable message, removed duplicated "—" credits line in empty GPA summary, title-cased display name in Today greeting + You tab (`titleCaseName` in shared.tsx; stored name unchanged). No build run locally (no `node_modules`).
- Fix-plan #1 done: removed `minLength={8}` from the login password field in `src/web/pages/Auth.tsx` only — register/reset still enforce 8. Commit `fcd6891e26147dbcef37339953843120a623d7a6` on `muse/studenthub-fixes`, verified by reading the file back from GitHub (2 `minLength` left, both register/reset). No build run locally (no `node_modules` in the snapshot).
- Explored the live app as guest + test account (phone width); wrote the first five reports (overview, bugs, course-search, mobile-ux, database-code) in the Notes repo.
- Annotated reports with Jim's known trade-offs: Explore tab hidden by design, catalogue incomplete on purpose.
- Created branch `muse/studenthub-fixes` from `studenthub`; copied reports into `report/` here; removed them from the Notes repo after verifying the copy. (An earlier `claude/studenthub-fixes` branch at the same commit still exists; Muse's GitHub tools cannot delete branches.)
- Moved `IDEA.md` into `docs/` at Jim's request. It is the original GPA-calculator spec — ignore for StudentHub decisions.
- Read `docs/` blueprints, then the full `studenthub` source. Rewrote/expanded all reports against code reality; corrected the integer-hundredths suggestion (floats are by design) and the "timetable add is dead" finding (editor built, options data not imported live).
- Added `README.md` (index), `codebase-map.md`, `alignment.md`, `fix-plan.md`, `work-log.md`.
- No code changes yet. No deploy. `studenthub` and `main` untouched.
