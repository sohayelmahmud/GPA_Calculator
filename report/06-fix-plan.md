# 06 — Suggested fix plan

No fixes were made in this audit. Order is by student harm and dependency, keeping safeguards proportionate to a small campus app.

## Round 1 — account safety and silent data loss

1. Owner-bind preference sync, task/plan/GPA replay and every account-derived cache; clear/quarantine global caches on logout/account change.
2. Explicit guest merge choice for plans/bookmarks/GPA; do not merge into the next account silently.
3. Queue task creates immediately with stable temp/idempotency IDs; rewrite temp actions to real IDs; merge replay progress with current queue instead of snapshot overwrite.
4. MCP revoke: only navigate after successful DELETE; show retryable error otherwise.
5. Atomic OTP attempt claim + purpose/user binding + resend/daily caps; canonical login throttle by resolved account/IP.
6. Re-authenticate MCP token creation, email change, set-password and account deletion; default token expiry; revoke tokens on password/email recovery.

Tests: shared-phone account A→B scenarios, replay-during-mutation, temp-task actions, revoke offline, parallel OTP/login bursts.

## Round 2 — wrong numbers and invisible deadlines

1. Target tradeoff/status: one consistent course-percent model plus separate theory/lab pass floors in every column.
2. Attendance zero-held remaining math; one PKT today helper for attendance/calendar/deadlines/exams where campus date is intended.
3. Deadline slot lookup: empty slot list must not hide a deadline; distinguish unknown slots from no matching slots and surface CR warning.
4. Provisional GPA: do not apply final separate-pass F until enough of the part is graded, or label/exclude it from SGPA clearly. Define secured/complete with future quiz/assignment risk.
5. Validate theory+lab credits, lab scheme and grade scale; reject or normalize inconsistent templates.

Tests: verified examples in `04-logic-correctness.md`, PKT midnight matrix, deadline before timetable import.

## Round 3 — broken flows and deletion/schema

1. Route-specific body limits for CR screenshots, guest sync and study plans.
2. Account-deletion matrix for every table/KV prefix; section-content retention/transfer; explicit email-keyed authority revocation.
3. Migration that records runtime tables and reconciles FK/index differences after diffing production schema; guard ALTER migrations.
4. CR mirror failures must return an error or retry state, not success. Fix exam move and bulk exception group deletion.
5. Ownership-guarded guest-sync/plan upserts; preference version/merge that cannot lose concurrent keys.

Tests: real SQLite fresh-migration run, deletion matrix, screenshot-size multipart, concurrent upserts.

## Round 4 — abuse, cost and papers

1. Rate limits/caps for paper reports, tasks/tags, academic rows, CR entities, public reads and MCP calls. Reduce MCP last-used/activity write amplification.
2. Papers: thumbnail concurrency/cap, document destroy, lazy/virtualized viewer, bounded paper cache with logout/account policy, best-effort cache writes.
3. Service worker: defer reload while forms are dirty; install shell assets independently; cache only recognizable app-shell navigation.
4. Restore intended public cache headers where safe; unknown API routes return JSON 404.
5. Retention cleanup for expired sessions/attempts/messages/revoked tokens/screenshots; complete account export.

## Round 5 — UX, accessibility and performance

1. Back layers for nested panels/confirm dialogs; fix paper-viewer and GPA history stacking.
2. Focus trap/inert/Escape/restore for sheets and dialogs; picker semantics; remove nested interactive elements; labels and visible focus.
3. Auth OTP reset on email change; keyboard equivalents for reorder/swipe; input font/target fixes.
4. Lazy-load routes/tabs and Turnstile; measure glass on a low-end phone before visual changes.

## Round 6 — engineering guardrails

1. CI running tests/build/typecheck including tests.
2. Glob test files instead of hand-listing; pin Wrangler; declare Node engine.
3. Real SQLite route/migration tests for constraints, cascades, batches and deletion.
4. Remove dead dependencies only after build verification.

## Decisions needed before some fixes

- Are section deadlines campus-public to any signed-in student, or section-scoped?
- When a CR deletes their account, do section deadlines/tags transfer, stay ownerless, or delete?
- Should guest work merge automatically, ask, or stay device-only?
- Is quiz/assignment average-of-ratios intended GPA policy?
- How long should opened papers remain cached after logout on a shared phone?
