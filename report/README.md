# StudentHub — current status

Last updated: 12 Dec 2026. Live: https://studenthub.cuisb.workers.dev
Repo: `sohayelmahmud/GPA_Calculator`, branch `studenthub` (work goes straight here, no PR branch).
Full history: [work-log.md](./work-log.md) · Latest hunt: [round-3.md](./round-3.md) (High 7, Medium 16, Low 12, report only) · Plan: [course-db-plan.md](./course-db-plan.md). Old reports are in [`archive/`](./archive/) — nothing deleted, full detail kept there.

## First look — where things stand

- **Deployed and live** (12 Dec 2026): round 1 + round 2 + Low + deferred Medium + Add Course + sign-out fix.
- **Bug hunt complete:** High 7/7, Medium 31/31, Low 15/15, round-1 fix-plan 10/10 (9 fixed, 1 checked not a bug).
- **Tests:** 34/34 (`npm test`, Node built-in runner, no extra dependency). Build passes (`tsc -b && vite build`).
- **Live-tested signed in:** login, timetable, GPA tab, Add Course (add CSC103 → appeared → drop → restored), sign-out.
- **`grade.ts` untouched** — Jim's calculator logic, verified with test data, no bug found.

## How deploy works

- Cloudflare is **not** connected to GitHub. Deploy is manual.
- Normal way: `npm run build` then `npx wrangler deploy` (worker `studenthub`, D1 `gpa-db`).
- Build needs `VITE_TURNSTILE_SITE_KEY` set, worker needs `TURNSTILE_SECRET_KEY` secret (set 12 Dec 2026 from existing Turnstile widget).
- Migrations applied to remote D1 up to `0010_legacy_overrides.sql`.

## Add Course — how it works now

- No routine term imported, so editor options are built from legacy `routine_slots` (270 options live).
- Overrides save with `term='legacy'`; migration 0010 removed FKs that rejected them.
- Add / Edit / Drop / Restore all work, including courses from other programmes/semesters.
- When a real term is imported later, code switches to `routine_options` automatically.

## What was fixed (summary, detail in archive)

- Round 1 (`archive/fix-plan.md`, `archive/work-log.md`): login minLength, copy/plurals, notifications bell, duplicate DELETE route, DDL caching, CourseForm validation, teacher counts, float check (not a bug), sign-out confirm, grade tests.
- Round 2 (`archive/round-2.md`, Problem / Fix / Commit per item): OTP brute-force oracle, guest data loss, cache overwrite, dropped edits, catalogue-as-your-courses, cross-programme drop, section-key bug, portal parser, decimal input, scheme/previous-semester/semester-completion validation, timetable clash/restore/reset, grade-scale validation, auth hardening (login throttling, Turnstile fail-closed, delete re-auth, payload caps), Low batch (headers, PBKDF2 versioning, OTP attempts, etc.).
- After deploy: build type fixes, legacy Add Course, migration 0010, inline sign-out confirmation.

## Known trade-offs (Jim's decisions, not bugs)

- Explore tab hidden by design until it works.
- Course catalogue incomplete on purpose — not all courses listed.
- No over-engineering: fix what hurts students (data loss, wrong GPA, broken timetable), skip polish.

## Parked / not done

- Course/DB maintenance redesign (single source of truth, CSV import) — parked until Jim reopens. Original routine source format still unknown.
- Live catalogue data cleanup: duplicate BCS-1 sections, `MTH092-MTH092` 0 credits, HUM120 missing day.
- Decision items: guest restriction to local GPA, duplicate GPA course warn vs block, nav target changes.
- Small leftovers: OTP `purpose` column, visible sync-error banner, removed-course scoping by programme/semester.
- Later v1: first-sign-in onboarding, guest-to-account transfer, offline routine sync, loading skeletons.

## Archive index

| File | Contents |
|---|---|
| [archive/overview.md](./archive/overview.md) | What existed, what worked, priority fixes (12 Dec exploration) |
| [archive/bugs.md](./archive/bugs.md) | Round-1 reproducible bugs with code locations |
| [archive/course-search.md](./archive/course-search.md) | Course search by name, GPA and timetable |
| [archive/mobile-ux.md](./archive/mobile-ux.md) | Phone UX against UI_Spec |
| [archive/database-code.md](./archive/database-code.md) | Data model, migrations, code structure |
| [archive/codebase-map.md](./archive/codebase-map.md) | File map, API routes, data flow |
| [archive/alignment.md](./archive/alignment.md) | Docs target vs code reality, by Plan phase |
| [archive/fix-plan.md](./archive/fix-plan.md) | Round-1 fix pieces, ordered |
| [work-log.md](./work-log.md) | Full log of everything, newest first (root, not archived) |
| [archive/round-2.md](./archive/round-2.md) | Round-2 High/Medium/Low: problem, fix, commit |
| [archive/README.md](./archive/README.md) | Original report index |

Boundary: `docs/` is the target blueprint (PRD, TRD, Schema, AppFlow, Plan, UI_Spec). `report/` is what code and live app actually do, plus fix log. Blueprint is not rewritten to match.
