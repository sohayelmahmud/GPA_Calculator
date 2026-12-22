# 02 — Backend, auth, CR, MCP and papers

Base: `studenthub` `c00fa04`. Confirmed means the code path itself shows the failure; risk/trade-off is labelled.

## P1 confirmed

### OTP/login throttles race and use non-canonical keys
OTP verification reads/compares before incrementing attempts (`src/worker/routes/auth.ts:555-567`, `:85-101`), so concurrent guesses can all compare against the live code before the cap lands. Resend after about 60 seconds replaces the row and resets attempts (`auth.ts:211-241`), with no daily per-email/IP cap. Login throttling keys the raw identifier (`auth.ts:490-495`) while roll lookup normalizes punctuation (`auth.ts:502-505`, `src/shared/rollValidation.ts:16-22`); email and punctuation variants are separate budgets for one account. Login is also check-then-record (`auth.ts:493-517`).

Fix direction: atomically claim an OTP attempt before comparison, bind OTPs to purpose/user, cap resends daily, and throttle login by resolved account plus IP with atomic failure counting.

### Session theft can become permanent; recovery does not revoke tokens
MCP token creation needs only a session, accepts all scopes, and defaults to no expiry (`src/worker/routes/mcp.ts:23-68`). Password reset/change revoke sessions but not MCP tokens (`auth.ts:576-587`, `:922-931`). Email change needs an OTP to the new address but not the current password and does not revoke other sessions/tokens (`auth.ts:730-767`). Google-only accounts can set a password with session alone (`auth.ts:828-852`) and delete the account without re-authentication (`auth.ts:601-612`).

Fix direction: re-authenticate token creation, email change, set-password and deletion; default token expiry; revoke tokens on password/email recovery changes.

### Body limit breaks CR screenshots and some legitimate sync payloads
Global API limit is 256 KB except owner paper upload (`src/worker/index.ts:38-43`), while CR apply accepts 1–3 screenshots up to 2 MB each (`src/worker/routes/cr.ts:288-321`). A normal screenshot over 256 KB total is rejected before the handler. Guest sync allows 2,000 marks (`src/worker/routes/academic.ts:645-654`) and plans allow 500 topics, so valid payloads can also exceed 256 KB.

Fix direction: route-specific multipart/payload caps that match each feature's domain limits.

### Account deletion incomplete and schema-dependent
Deletion removes GPA/preferences/sessions/messages/MCP data (`auth.ts:618-634`) but not CR applications/screenshots, CR permissions, hidden courses, login attempts, or creator IDs. CR/owner lookup can match by email (`src/worker/cr.ts:110-131`), so a recreated account with the same email can inherit authority. Tasks/plans/saved papers cascade only if migration-created FKs exist; runtime-created tables have no FKs (`src/worker/routes/tasks.ts:22-28`, `studyPlans.ts:16-24`, `papers.ts:156-158`). One schema orphans personal data; the other can cascade-delete section deadlines/tags created by a CR.

Fix direction: explicit deletion/retention matrix for every table and KV prefix, independent of table-creation source; decide section-content ownership transfer/retention; make email-keyed authority revocation explicit.

## P2 confirmed

### Missing rate limits and caps
Authenticated writes, MCP calls, public schedule/papers/exams reads, contact, CR apply and paper reports have little/no throttling. Tasks/tags, academic rows, CR slots/makeup/exceptions/exams/deadlines are largely uncapped. Paper report is unauthenticated and inserts a row per call (`src/worker/routes/papers.ts:133-150`). Public schedule returns all active options plus duplicated groups each request (`src/worker/routes/routines.ts:295-353`, `:808-821`). MCP auth updates `last_used_at` and every call writes/prunes activity (`src/worker/mcpTokens.ts:115-156`), so a leaked token or buggy client burns D1 writes.

### Client IDs and upsert races
Guest sync `INSERT OR IGNORE` can attach child rows to another user's semester/course ID when IDs collide (`academic.ts:622-714`). Study-plan PUT checks ownership then upserts by ID without a user guard and replaces items (`studyPlans.ts:85-119`); concurrent first writes can overwrite another user's plan content. Direct academic CRUD ID collisions create an existence oracle.

### MCP scope returns extra identifiers
`profile:read` promises name/roll/program/semester/section (`src/shared/mcpScopes.ts:6`) but returns the full auth user including email/internal ID, stripping only `hasPassword` (`mcp.ts:363-380`). Task/deadline payloads expose creator IDs. Schedule/exam overrides are public data, so that part is mainly a description mismatch.

### Secrets at rest
Session IDs are plaintext primary keys (`auth.ts:18`, `:56-64`, `src/worker/middleware/auth.ts:34-51`); a D1 read leak gives live 30-day sessions. OTP hash is fast unsalted SHA-256 of `email:otp` (`src/worker/utils/crypto.ts:45-49`), brute-forceable from a snapshot inside the validity window. PBKDF2 is 100k iterations (`crypto.ts:21-43`); login password has no maximum length, so a huge password forces expensive hashing.

### CR writes can diverge silently
Slot create/update mirrors to imported-term tables inside a catch that logs and still returns success (`cr.ts:533-547`, `:600-617`). Exam PUT authorizes destination but never updates program/semester/section (`cr.ts:748-781`). Bulk exception delete authorizes from the first group row then deletes all rows with the group ID (`cr.ts:1145-1167`); a moved row retaining the group ID is deleted too. Tag rename/delete retags tasks in a separate step (`tasks.ts:393-411`).

### Section deadlines are not section-scoped reads
Tasks GET prefers query program/semester/section over profile (`tasks.ts:31-149`), and mark-done accepts any section task ID (`tasks.ts:241-321`). This may be an acceptable campus-public trade-off, but it is not section-scoped in fact and allows unbounded done rows for other sections.

### Preference and whole-object races
Preferences merge is read-modify-write without version (`academic.ts:128-150`); concurrent theme/task/attendance/target writes can overwrite each other. Task/plan whole-object updates are last-writer-wins.

### Cached ensure promises cross requests
`ensureProgramSchedule` and auth DDL cache module-level promises (`src/worker/utils/programSchedule.ts:5-15`, `auth.ts:84-113`). Tasks code documents why awaiting I/O created in another request is unsafe in Workers (`tasks.ts:10-15`). Cold-isolate concurrent requests are the intermittent-500 risk.

### Cache headers and unknown API routes
Security middleware forces `Cache-Control: no-store` for `/api/*` and `/mcp` (`src/worker/index.ts:27-35`), overriding paper/preset public caching. Unknown `/api/*` falls through to SPA HTML 200 (`index.ts:60-61`) instead of JSON 404.

## P3 risks and validation gaps

- Send-OTP/change-email reveal registered/taken emails after Turnstile; login itself is generic.
- OTP rows have no purpose/requesting-user binding, so a code for one purpose can be used at another endpoint for the same email.
- Several CR/academic strings and IDs lack length caps; impossible dates such as 2026-02-31 roll over and pass validation.
- Course validation does not require theory+lab credits to equal total or a lab scheme when `has_lab` is true.
- Paper upload checks filename/size, not PDF magic bytes; KV-before-D1 and mid-batch failures can leave stale/partial state. Owner-only, so integrity rather than attacker-facing.
- No cleanup for expired sessions/attempts/OTP/messages/revoked tokens/CR screenshots. Export is GPA-only.
- Google sign-in roll collision can lock that path with a generic constraint error. No PKCE/nonce is a hardening note for server-side code flow.
- Cookie posture is mostly reasonable: HttpOnly, SameSite=Lax, Secure on HTTPS, no CORS, MCP Bearer. Residuals: no Origin/CSRF token, no worker CSP/HSTS, SPA HTML lacks the API security headers.

## Sound areas

No SQL injection found. Ownership/CR/MCP authorization is generally strong outside the specific races above. Turnstile fails closed, MCP tokens are hashed, and several multi-row writes use D1 batches.
