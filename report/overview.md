# StudentHub — overview report

Explored 12 Dec 2026 as guest and signed in with the test account, then read against the `studenthub` branch source. Judged as a phone-first app. Index: [README](./README.md).

## What it is

- Single Cloudflare Worker (`src/worker/index.ts`, Hono) serving the React SPA and `/api/*`. D1 database `gpa-db`, binding `gpa_db`.
- Routes: `/` StudentHub shell (Today / Timetable / Explore / You tabs, in-memory tab state), `/gpa` calculator, `/profile` legacy GPA profile, `/auth`. `/settings`, `/contact`, `/privacy`, `/terms` redirect into the You tab. Unknown paths redirect to `/`.
- No landing page. Guests land straight in the app and can use almost everything, including schedule and course removal — broader than the v1 target in `docs/PRD.md` §3.4.
- `admin_cuisb` is a separate app on the same D1 database (not in this repo).

## What works well

- Today: next/active class hero with correct countdown, rest-of-day list only when classes remain.
- Timetable Mon–Sat with real data — times, rooms, teachers, class/lab. Weekday selector with current-week dates.
- Programme picker is database-driven: `/api/studenthub/availability` returns configured programmes, semesters and section choices; saving auto-populates timetable, Visible courses, Teacher info and the GPA semester.
- Visible courses Drop/Restore works and filters Today/Timetable. Removed codes sync per user (`user_removed_courses`) with local pending-sync state.
- Timetable editor is built: add/edit/drop course options with clash detection and per-user overrides (`user_routine_overrides`). It only has data when an active routine term with options is imported — see [course-search](./course-search.md).
- GPA: semesters, courses, theory+lab schemes, marks, import marks from portal text, grade scale editing, previous semesters. Maths verified live (8/10 = 80% = A− 3.66) and `src/shared/grade.ts` is a clean pure implementation of the spec, including the COMSATS pass-theory-and-lab-separately rule.
- Offline: cached user/schedule/profile/GPA render immediately, background revalidation, queued GPA mutations with retry (`src/web/hooks/useData.ts`), service worker caches the shell and bypasses `/api/*`.
- Auth: email OTP + password (PBKDF2, 100k iterations, salted), Google OAuth with server-side verification, Turnstile + honeypot on OTP/contact, OTP rate limiting, 30-day HttpOnly session cookie.

## Weak spots (detail in the other files)

- Dead UI: notifications bell has no handler; Explore tab is hidden by design until ready (Jim, 12 Dec 2026), its placeholder cards are out of v1 scope per PRD §5.
- Catalogue/data quality in live data: duplicate BCS Semester 1 sections, "MTH092-MTH092" with 0 credits, Teacher info "0 courses" above entries. Bundled catalogue (`src/shared/cuiCourses.ts`) is clean — these come from imported DB data.
- Guest data does not carry into the account automatically; transfer exists via `/api/sync-guest` on registration. An account with no programme gets no onboarding prompt yet.
- Docs lag code: migrations now run to `0007`, Google auth was updated 11 Dec 2026, routine options/overrides model is built — `docs/` still describes several of these as planned. See [alignment](./alignment.md).
- No tests anywhere, despite `docs/IDEA.md` definition of done requiring grade-calculation unit tests.

## Priority fixes

Full ordered list with one-commit pieces: [fix-plan](./fix-plan.md). Headlines:

1. Phase 1 D1 audit (Plan.md): verify remote migration ledger before any schema-touching change.
2. Small safe fixes now: login `minLength`, dead bell, copy fixes, duplicate `DELETE /api/account` route.
3. Guest restriction and onboarding prompt to match PRD v1.
4. Grade-calculation unit tests from the IDEA.md test case.

## Test data left behind

- Test account programme was set to BCS, Semester 2, section BCS-2A during exploration (it had none) — still set.
- CSC102 dropped then restored; a duplicate GPA course added then deleted; guest test semester created then deleted. Signed out at the end.
