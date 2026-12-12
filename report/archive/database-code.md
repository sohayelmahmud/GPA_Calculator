# StudentHub — database & code structure

Live exploration 12 Dec 2026, then full source read of the `studenthub` branch. Remote D1 was not queried — live-data claims are marked unverified. Index: [README](./README.md).

## Stack as built

- Vite + React 19 + TypeScript + Tailwind 4, React Router 7. Single Cloudflare Worker (Hono 4) serving SPA assets + `/api/*`. D1 (`gpa-db`) with hand-written SQL — no ORM, despite IDEA.md mentioning Drizzle. Hand-rolled auth (PBKDF2 + sessions table) — no Better Auth. Dependencies are minimal: hono, react, react-dom, react-router-dom, uuid, zod.
- Zod validates API input. `parseJsonResponse` pattern in `src/web/lib/studentHubApi.ts` standardises safe JSON handling; non-2xx is never treated as success there. Other fetch sites (App.tsx session check, CourseForm catalogue) hand-roll equivalents.
- Numbers are plain floats (REAL), rounded only for display — deliberate design decision in `docs/IDEA.md`. Grade-scale float artefacts were checked with test data 12 Dec 2026 and are not user-facing (float64 round-trips clean, displays already `toFixed(2)`); no fix needed. (An earlier draft of this report suggested integer hundredths; withdrawn — it conflicts with the design.)

## Data model

Calculator core: `users`, `sessions`, `otp_codes`, `semesters`, `courses` (+ `code` added by 0003/runtime), `marks`, `grade_scale`, `previous_semesters`, `preset_courses` (aliases JSON), `messages`.
Schedule legacy: `course_templates` (UNIQUE program+semester, `courses_json`), `routine_slots` (section nullable = shared).
Schedule current: `routine_terms` (single active), `routine_sections`, `routine_options`, `routine_option_slots`, `user_routine_overrides` (added/edited/dropped per user) — migrations 0006–0007. `user_removed_courses` (0004) holds Visible-course removals.
Runtime-created: `admin_config`, `roll_course_rules` (admin app; `/api/roll-rules` not mounted in this Worker).

## Migrations vs runtime DDL

- Files: `0001` init → `0002` academic profile → `0003` program schedule → `0004` removed courses → `0005` Google/any-email → `0006` routine slot groups → `0007` dynamic program codes (drops the BCS/BSE/BAI/BDS CHECK via table rebuild).
- `docs/Schema.md` only covers up to 0005 and calls 0002–0004 untracked; code and files have moved on. Which migrations are applied to remote D1 is unverified — Plan.md Phase 1 audit still stands.
- `ensureProgramSchedule` (`src/worker/utils/programSchedule.ts`) recreates the schedule tables with `CREATE TABLE IF NOT EXISTS` on every schedule/availability/data request, plus a `PRAGMA table_info` check for `courses.code`. Shape now matches 0006/0007, so drift is smaller than docs claim, but there are still two sources of truth and ~12 DDL statements per request. Cache after first success per isolate; remove once migration state is verified.
- 0007 table rebuild uses backup tables without `IF NOT EXISTS` — re-running it manually would fail; fine for a one-shot migration, worth knowing before any re-apply.

## Code structure

- Worker routes split by domain: `routes/auth.ts` (~33 KB), `routes/academic.ts` (~26 KB), `routes/routines.ts` (~26 KB), `routes/presetCourses.ts`. Readable, but auth/academic/routines each mix several concerns (auth also owns profile + contact + account deletion).
- Duplicate `DELETE /api/account` in auth.ts and academic.ts — auth mounts first and wins; academic copy is dead.
- Frontend: `pages/StudentHub.tsx` (~27 KB) is the shell and state hub; tabs/components split under `components/student-hub/{nav,schedule,settings,you}` and `components/gpa/`. `hooks/useData.ts` owns GPA cache + offline queue. `lib/studentHubApi.ts` owns schedule/profile/removed-courses cache + pending-sync flags. Legacy GPA `Layout`/`Profile` still routed at `/profile`.
- Section label formatting is reimplemented in three places with string prefix logic — source of the BCS-11A class of bug. One shared helper in `src/shared/` plus one canonical stored format.
- Schedule endpoint returns all options for the active term (all programmes/semesters) to any caller including guests — enables cross-programme add; watch payload as catalogue grows.
- No tests, no test script, no CI config in repo. `grade.ts` is pure and directly testable; IDEA.md test case (theory 82.0, lab 78.0, course 81.0%) is the obvious first test.

## Data quality (live, unverified source table)

- Duplicate BCS Semester 1 sections in picker; "MTH092-MTH092" 0 credits; HUM120 without a day. Bundled catalogue is clean, so these are imported rows (`course_templates` / `routine_*`), fixable in admin/import, not code.
- Import scripts: `scripts/import-routine-data.mjs`, `scripts/seed-routine.mjs`; seed SQL files at repo root. Routine import is the path that activates the options model — until an active term with options exists live, the timetable editor stays empty.
