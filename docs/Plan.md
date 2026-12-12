# StudentHub Implementation Plan

**Status:** Proposed dependency-ordered delivery plan. Documentation only; no application implementation is authorized by this file.
**Related:** [PRD](./PRD.md), [AppFlow](./AppFlow.md), [UI Specification](./UI_Spec.md), [TRD](./TRD.md), [Schema](./Schema.md)

## Delivery rules

- Keep work scoped to v1 requirements in [PRD](./PRD.md); do not add standalone Attendance, Past Papers, Tasks, Focus, or Resources modules.
- D1 schema inspection and migration safety precede changes to authentication or user identity.
- Do not claim a migration is live until the remote D1 migration ledger and resulting schema are verified.
- Preserve current calculator calculations and user/guest data.
- Deploy Worker, main frontend, and `admin_cuisb` in coordinated steps because both Workers use the same D1 database.

## Phase 1 — Audit & D1 Migration

**Dependencies:** None.

### Work

1. Inspect remote `gpa-db` migration history using the project’s approved Wrangler workflow; compare against `migrations/0001_init.sql`–`0004_user_removed_courses.sql`.
2. Reconcile local migration files and determine which are already applied, pending, or manually bootstrapped. Back up D1 before structural migration.
3. Reconcile numbered schedule DDL with `ensureProgramSchedule` and admin `ensureTables`; choose one authoritative schema with matching constraints and indexes.
4. Confirm the removed-course table and scoped query behavior. Apply its migration only when safe.
5. Design the email-identity migration for existing accounts. Preserve user-owned GPA data and decide how legacy required `roll` values are handled; do not silently drop or fabricate identifiers.
6. Record provider/Google account-linking persistence as a design decision before implementation. Do not invent identity tables/columns.
7. Decide whether the unmounted admin roll-rule router is in current scope: mount and test it, or remove unsupported frontend links.

### Acceptance criteria

- A schema/migration matrix records **Currently Live in D1**, **Pending Migration**, and **retired/unsupported** based on remote evidence.
- A tested backup and rollback/recovery procedure exists for identity and schedule migrations.
- Runtime and migration DDL agree.
- `user_removed_courses` exists before its API is enabled; its composite key and user cascade are verified.
- Existing user/account mappings and GPA records have a documented preservation path.

## Phase 2 — Auth & Progressive Onboarding

**Dependencies:** Phase 1 identity and schema decisions.

### Work

1. Make normalized email the unique account identifier while preserving a safe migration path for current roll-based accounts.
2. Implement Google sign-in with server-side identity verification and the approved account-linking design. Google skips the Name prompt.
3. Keep Email sign-up's Name prompt first, then email verification/password; remove roll as required identity input.
4. Add configured-choice discovery or an equivalent API based on `course_templates` and `routine_slots`.
5. Implement Program → Semester → Section progressive disclosure and the zero/one/multiple-section rules in [AppFlow](./AppFlow.md).
6. Restrict Guest mode to generic/home tools and local GPA use; remove account/schedule preference controls from guests.

### Acceptance criteria

- Email registration, login, reset, and account uniqueness work without requiring a roll number.
- Google identity is verified server-side, does not prompt for Name, and cannot create duplicate accounts for an existing verified email.
- Program choices and semester choices exactly match configured templates.
- Section is omitted for zero/one options and contains only configured choices for multiple options.
- Guest data remains local unless the user explicitly opts into supported GPA-data transfer; guest course removal and account sync are unavailable.

## Phase 3 — Course Remove/Restore & Safe API Layer

**Dependencies:** Phase 1 D1 verification; Phase 2 authenticated user identity.

### Work

1. Use `user_removed_courses` only for authenticated per-user course-code preferences.
2. Preserve/remove legacy local preference keys through a one-time migration where appropriate.
3. Keep local cache and pending-sync state; serialize/resolve concurrent updates so a stale request cannot clear a newer pending edit.
4. Apply one filtered schedule to Today, Timetable, Visible courses, and derived Teacher info.
5. Remove the redundant local-only Visible/Hidden behavior or make it a separately approved, consistently applied preference; do not let it conflict with Remove/Restore.
6. Standardize safe response parsing based on the existing StudentHub `parseJsonResponse` pattern across the main app and admin client.
7. Ensure non-JSON and invalid JSON responses produce explicit recoverable errors and preserve cached state.

### Acceptance criteria

- User A's removed list never changes or reveals User B's list.
- Remove/restore updates locally immediately and persists after confirmed API sync; offline edits survive reload and sync on reconnect.
- Failed requests retain pending state and do not produce success-shaped fallbacks.
- Removed courses and their slots are absent from all derived views; Restore returns both.
- Guest mode has no course removal or account-preference API calls.
- HTML, empty, malformed, and unexpected JSON response bodies do not trigger uncaught parsing errors in main or admin API clients.

## Phase 4 — Today, Timetable, You UI & Radius Standardization

**Dependencies:** Phases 2 and 3 contracts.

### Work

1. Align primary navigation to Today, Timetable, You; retain GPA as a routed calculator view.
2. Polish Today's active/UP NEXT hero, compact spacing, conditional Rest of today, and GPA link.
3. Polish the timetable day selector and routine rows using configured course/room/instructor data.
4. Polish You academic profile and Visible courses; omit roll number; gate account controls by authentication.
5. Apply the radius and spacing scale in [UI_Spec](./UI_Spec.md); avoid unintended calculator restyling.
6. Add cached/offline/pending/error/empty states without blocking cached data.
7. Remove/promote no Tasks/Exams/Deadlines placeholders into standalone features.

### Acceptance criteria

- Three primary StudentHub tabs only; GPA is reachable and calculator navigation remains usable.
- Today contains no empty Rest of today card when no additional classes remain.
- Today, Timetable, You, and course-derived teacher views stay consistent after remove/restore.
- UI uses `rounded-xl` primary cards, `rounded-lg` secondary cards/boxes, and `rounded-md` controls/chips per spec.
- Cached content remains visible during revalidation; no-cache failure can be retried.
- Keyboard, screen-reader, contrast, safe-area, and mobile-width checks pass.

## Phase 5 — `admin_cuisb` Cleanup

**Dependencies:** Phase 1 schema ownership and supported-route decisions; coordinate with Phase 4 shared-template assumptions.

### Work

1. Audit course-picker tabs, template editors, timetable section controls, import flows, and reset/delete controls.
2. Fix stale form state, inconsistent selection controls, and save/delete feedback.
3. Validate imported JSON/CSV before writes; show field/row-level errors and safe previews.
4. Use safe API parsing for successful and error responses, including HTML deployment errors.
5. Resolve `/api/roll-rules` frontend/server mount mismatch.
6. Verify admin changes affect only intended shared preset/template/slot data and never student-level removals.

### Acceptance criteria

- Each visible admin control maps to a mounted route and has a success/error state.
- Invalid course/template/timetable input is rejected without partial shared-data corruption.
- Admin API failures never crash due to response parsing and do not falsely signal success.
- Template/timetable save, edit, import, and delete remain coherent after changing selected program/semester/section.

## Phase 6 — QA & Deployment

**Dependencies:** Phases 1–5.

### Verification matrix

- **D1:** verify migration ledger and tables/indexes in the target environment; apply pending migrations in order; run rollback/recovery drill where available.
- **Auth:** email sign-up Name-first, email uniqueness, login/reset, Google verification/linking, sign-out/session expiry, guest entry.
- **Onboarding:** configured program/semester/section combinations including no-section, one-section, and multi-section cases.
- **Preferences:** two-user isolation, guest restriction, remove/restore, offline queue, reload, reconnect, out-of-order network responses.
- **Views:** Today hero and empty-rest behavior, timetable weekday selection, Visible courses, derived teachers, GPA route.
- **Offline:** cold offline with/without cache, stale cache plus API failure, queued profile/preferences update, service-worker navigation fallback.
- **Parsing:** JSON success, JSON error, malformed JSON, empty response, and HTML response for main and admin APIs.
- **Calculator:** existing semester/course/mark/grading and SGPA/CGPA regression cases; guest and authenticated data separation.
- **Admin:** preset courses, templates, timetable import/edit/delete, users/messages support, and route mounting.
- **UI:** mobile viewport, keyboard, screen reader names/status, color contrast, safe-area and touch-target checks.

### Release acceptance criteria

- Build/type-check succeeds for both repositories.
- No migration is marked live without remote verification.
- Main app and admin app are deployed against a compatible shared schema.
- Smoke tests pass against a non-production environment before production rollout.
- Offline caches, pending changes, and session behavior are tested on actual supported browsers/devices.
- Release notes distinguish implemented v1 scope from Phase 2 ideas; no out-of-scope standalone modules are shipped.
