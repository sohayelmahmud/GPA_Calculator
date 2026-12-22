# 05 — Data schema, migrations, tests, dependencies and build

Base: `studenthub` `c00fa04`.

## Verification

- Tests: **312/312 pass** on rerun; one loaded run had whole-file failures that passed individually/rerun. No CI exists to distinguish flake from regression.
- Build: pass; main JS about 804 kB, CSS about 90 kB, PDF chunk about 501 kB, PDF worker about 1.27 MB.
- TypeScript build is clean, but `tsconfig.json` includes only `src`; tests are not typechecked.
- `npm audit` was blocked by registry policy 403, so dependency vulnerabilities are unverified.

## P1/P2 schema drift

### Runtime tables without migrations
`class_exceptions`, `mcp_tokens`, `mcp_activity` and `user_preferences` are created only by runtime DDL (`src/worker/routes/cr.ts:45`, `src/worker/mcpTokens.ts:14`, `:28`, `src/worker/routes/academic.ts:102`). `migrations/0020_runtime_tables.sql` claims to record runtime tables but omits these.

### Runtime-created tables may lack constraints forever
Runtime `tasks`/`task_done`/`task_tags`/`study_plans`/`study_plan_items` have no FKs, CHECKs or indexes (`src/worker/routes/tasks.ts:24-28`, `studyPlans.ts:18-21`). If runtime creates them before migrations, `IF NOT EXISTS` migrations never add constraints. Production behaviour, including account deletion, depends on deploy history.

### ALTER migrations can fail on already-touched databases
`0023_study_plan_tags.sql` plainly adds `tags_json`, which runtime ensure also adds (`studyPlans.ts:24`); applying migrations after code has run fails duplicate-column. Similar patterns exist in 0008/0017/0018/0019. Migrations 0020/0021 already carry known production cautions from the work-log; do not apply blindly.

### Constraints and keys are thin
Credits, marks, grade points, dates, due-at and plan dates have almost no CHECK constraints. `exam_slots` primary key can collide across programs/semesters and forbids two exams for one course on one day (`migrations/0013_exam_slots.sql`). Migration 0012 drops/recreates routine slots without restoring a program/semester index. Some migrations are not rerunnable after partial failure. `user_hidden_courses` lacks FK even in migration.

### Runtime ensures swallow failures
Task/plan ensures swallow DDL errors and set ensured=true anyway (`tasks.ts:17-28`, `studyPlans.ts:14-26`); a failed create is not retried in that isolate and the real query 500s without a hint. CR ensure is PRAGMA-checked but uses the same flag pattern.

## Tests

- Route tests use hand-written fake D1 objects pattern-matching SQL strings. SQL syntax, constraints, FK cascades, batch atomicity and migrations are never executed against real SQLite.
- No test applies all migrations to a fresh database, which is how schema drift survives.
- Missing coverage: offline replay races, PKT-midnight timezone matrix, account-deletion completeness, guest-sync ID collisions, target tradeoff pass floor, attendance zero-held, unscheduled plan items, cross-account cache leakage, MCP revoke failure.
- Several tests assert source regexes rather than behaviour; useful as guards, brittle to refactors and blind to runtime failures.
- Test script lists 28 files by hand; a new test file is silently omitted. Currently all 28 are listed.
- No CI, lint or coverage. Tests are excluded from typecheck.

## Dependencies and config

- Wrangler is not a dependency; deploy uses unpinned `npx wrangler`, so deploys are not reproducible and fetch tooling at deploy time.
- No `engines` field, although tests rely on modern Node type-stripping.
- `autoprefixer`/`postcss` appear dead with Tailwind v4 Vite plugin and no PostCSS config. `uuid` is used where `crypto.randomUUID()` already exists elsewhere.
- Service-worker cache name is manually versioned; hashed assets accumulate in shell cache and papers cache is never evicted.
- `_headers` sets cache control only; static HTML lacks CSP/frame protection from worker middleware.
- Beta/test environment shares production D1/KV by design. That is known, but `deploy:test` remains one typo away from production data changes.
- Environment variables beyond Turnstile site key are poorly documented in `.env.example`; sender email is typed required but not set in config.

## Maintainability signals

Largest files: `CrEditPages.tsx` about 1,608 lines, `StudentHub.tsx` about 1,595, worker `cr.ts` about 1,236, `studentHubApi.ts` about 1,215, MCP route about 1,093. About 123 `any` usages exist in `src`. These are not bugs by themselves, but they concentrate state, authorization and sync logic where races above live. Prefer extracting owner-bound sync/cache helpers and route test harnesses before broad refactors.
