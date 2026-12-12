# StudentHub — docs vs code alignment

Target: `docs/` blueprints. Reality: `studenthub` branch + live app, 12 Dec 2026. Index: [README](./README.md).

Docs lag code in several places — Google auth was updated 11 Dec 2026 and migrations 0006–0007 landed after Schema.md was written. Stale doc lines are known lag (Jim, 12 Dec 2026), not errors to fix unasked. `docs/IDEA.md` is the original GPA-calculator spec; ignore it for StudentHub decisions.

## Already built beyond the docs

- Database-driven onboarding data: `/api/studenthub/availability` returns configured programmes/semesters/sections; profile validation accepts dynamic programme codes (0007 removed the fixed BCS/BSE/BAI/BDS CHECK). PRD/TRD still describe fixed enums as current state.
- Routine options + per-user overrides (add/edit/drop with clash ranking) — PRD Phase 2 scope, already in schema (0006), API and UI. Live data not yet imported/active, so the editor is empty in production.
- Google sign-in working with server-side verification and account linking (`google_sub`, set-password flow for OAuth users).
- Safe JSON parsing (`parseJsonResponse`) in the StudentHub API layer.

## Still short of v1 target

- Guest scope: guests see schedule, timetable and course removal. PRD §3.4 target is local GPA only + sign-in prompt.
- Onboarding prompt: account with no programme gets no guided Program → Semester → Section flow on first sign-in.
- Navigation: Today/Timetable/Explore/You in-memory tabs on `/`, GPA at `/gpa`, legacy `/profile`. Target is Today/Timetable/You with GPA as a routed view from Today. Explore hidden by design until ready (Jim).
- Guest-to-account transfer is registration-time only (`/api/sync-guest`); signing into an existing account does not offer transfer.
- Removed-course sync exists; routine overrides have no offline pending-sync (online only).
- `/api/roll-rules` still not mounted in this Worker (admin frontend calls it, per TRD).

## Plan.md phase status (from code, remote D1 unverified)

- Phase 1 Audit & D1 migration: still open. Migration files now tracked to 0007 in repo; remote ledger, backup and runtime-DDL reconciliation unverified. Runtime DDL shape matches 0006/0007.
- Phase 2 Auth & onboarding: mostly built (email OTP, Google, dynamic programmes, availability API). Remaining: guest restriction, first-sign-in onboarding prompt, docs refresh.
- Phase 3 Remove/restore & safe API: built (removed courses + overrides + safe JSON). Remaining: offline pending-sync for overrides.
- Phase 4 Today/Timetable/You UI: largely built to UI_Spec tokens/radius. Remaining: nav target (drop Explore from default, GPA from Today), loading skeletons, dead bell decision.
- Phase 5 Admin cleanup: cannot assess from this repo (separate app).
- Phase 6 QA/deployment: no tests, no CI in repo. Grade-calc unit tests are the first step.
