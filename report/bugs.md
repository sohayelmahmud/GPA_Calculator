# StudentHub — bugs

Found live 12 Dec 2026 (guest + test account), then located in the `studenthub` branch source. Index: [README](./README.md).

## Known / by design (Jim, 12 Dec 2026)

- Explore tab is hidden on purpose — not working yet, planned for later. Its placeholder cards (Tasks, Focus Timer, Resources) are out of v1 scope (PRD §5), not bugs.
- The course catalogue is incomplete — many courses are not listed yet. Search not finding a course is expected for now.
- Several findings below are trade-offs Jim intentionally ignores for users; he will mark which ones.

## Dead UI

- Notifications bell does nothing: button with `aria-label="Notifications"` and no `onClick` (`src/web/components/student-hub/schedule/TodayTab.tsx`). UI_Spec keeps the circular bell, so either wire it to something real or remove it until notifications exist (out of v1 scope).
- Timetable class cards are not tappable.
- Edit timetable / Add a course showed "No course groups are configured…" live. The editor is built (`TimetableTab.tsx`, clash detection, overrides API) — it is empty because the schedule response had no routine options, i.e. no active term with imported options, so the legacy fallback returned `options: []`. Data/deployment state, not missing code. The empty message should say that plainly.

## Programme picker / labels

- BCS Semester 1 listed sections BCS-1A and BCS-1B twice each live. Picker data comes from `/api/studenthub/availability` → `routine_sections` / legacy `routine_slots` DISTINCT. Duplicates mean duplicate rows in one of those sources (live data, unverified which).
- Guest section label mutated "BCS-1A" → "BCS-11A" after visiting GPA and reloading. Section formatting is string-based in three places (`formatProfileLine` in `StudentHub.tsx`, `formatSectionShort` in `routines.ts`, section slicing in schedule slots) — semester prefix handling differs between stored values like `A`, `1A`, `BCS-1A`. One shared formatter + one stored format would kill this class of bug.
- Teacher info header said "0 courses" above 8 entries (guest BCS-1A). Count is `schedule.courses.length` (`TeacherInfoPage.tsx`) while entries derive from `schedule.slots`; legacy schedule path can return slots with an empty/filtered courses list, so the two disagree.
- Avatar initials use titles: M for Ms/Mr, D for Dr — initial is `teacher.slice(0, 1)` including the title prefix.
- BCS-2A Teacher info shows 6 entries for 7 courses — HYBRID slot merges HUM102 + HUM120. Long text truncates with no wrap.

## Catalogue data (live DB, not bundled code)

- "MTH092-MTH092" as a course name with 0 credits (Today, timetable, Visible, GPA). Bundled catalogue has it correct (`src/shared/cuiCourses.ts`: Pre-Calculus II, 3 credits) — bad row in imported template/options data.
- HUM120 has no day: "· Section 2A".
- "1 credits" grammar (`CourseCards.tsx` renders `{credits} credits` unconditionally).
- Inconsistent display: timetable codes only, GPA names only, Visible both.

## Copy / spacing

- "Good morning,Jim" seen live, but JSX is `{greeting}, {name}` with the space (`TodayTab.tsx`) — not reproduced from code; verify visually before fixing. Name stored lowercase ("jim") is real: display name is not title-cased anywhere.
- "No timetable configured for your program Semester ." when no programme is set.
- "No quizs/mids/finals" (pluralisation by appending s).
- GPA summary shows duplicated "— / —" lines when empty.
- "Add previous SGPA" button (`StatCards.tsx`) actually adds a named previous semester — label misleads.

## GPA validation

- Entering obtained 15/10 truncated the value to 1, showed a validation message, recalculated to 10% / F instead of rejecting or clamping cleanly.
- Lab Quiz at 0% weight is still addable.
- Course form validation fails silently: `submitCourse` in `CourseForm.tsx` returns with no message when credits are non-integer/negative or theory+lab ≠ total credits. Manual add of unlisted courses works, but the user gets no feedback when it refuses.
- Duplicate course in one GPA semester is allowed with no warning (live-verified). No unique check in UI, API (`POST /api/courses`), or schema.
- Edit-course suggestion dropdown auto-opens and overlaps fields; bottom nav overlaps form fields while scrolling.
- Nested buttons inside expandable course rows (invalid HTML / accessibility).
- ~~Grade Scale values show float artefacts (3.660000085830689)~~ — checked with test data 12 Dec 2026 at Jim's request: NOT a user-facing problem, no fix made. JS/SQLite-REAL/JSON round-trips of 3.66 all stay `3.66`; every display path already uses `toFixed(2)`/`round2`; GradeScaleView input value renders `3.66`. The artefact value matches float32 (`Math.fround(3.66)`), which nothing in this stack uses.

## Auth

- Login password field enforces `minLength={8}` (`src/web/pages/Auth.tsx`, login form) with the browser's default message. Any account with a shorter password can never submit. Register/reset correctly enforce it; `AccountSecurityView.tsx` already exempts current-password — login should too.
- Sign-out has no confirmation and lands on `/auth`.
- Register/reset OTP errors reveal whether an account exists (409 already registered / 404 no account). Common trade-off; note only.

## Code-level duplicates / drift

- `DELETE /api/account` is defined twice: `routes/auth.ts` (deletes all user data explicitly) and `routes/academic.ts` (deletes only the user row, relying on FK cascade). Auth mounts first, so its handler wins; the academic one is dead code and a maintenance trap.
- `ensureProgramSchedule` runs ~12 DDL statements on every schedule/availability/data request (`src/worker/utils/programSchedule.ts`). Cache it per isolate after first success.
- Schedule response returns every routine option for the active term across all programmes/semesters to any caller, including guests. Needed for cross-programme add, but payload grows with catalogue size.
- No tests in the repo; no test script in `package.json`.

## Loading / navigation

- Programme/semester/section pickers and Save show multi-second loading states; initial load is a bare spinner (App.tsx) with no skeleton.
- No Sunday in the timetable, no week navigation (weekday selector shows current week dates only).
- Reload resets to Today tab; unknown URLs redirect to `/` with no 404. `/gpa` bottom nav always shows Explore even when hidden on `/`.
