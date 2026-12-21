# 01 — Repository audit summary

Audit date: 22 Dec 2026. Base: `studenthub` at `c00fa04`. Method: work-log first, repository map, risky-pattern searches, critical-path reading (auth, GPA, tasks/deadlines, plans, offline, MCP, papers, CR), tests and build. No code was changed for this audit.

## Checks run

- `npm test`: **312/312 pass** on rerun. One loaded parallel run had whole-file failures that passed individually and on rerun; treat as flakiness/resource sensitivity, and note there is no CI.
- `npm run build`: pass. Main JS chunk about **804 kB** (224 kB gzip); PDF chunk about 501 kB and PDF worker about 1.27 MB are separate.
- `npm audit`: could not run because the package registry policy returned 403. Dependency vulnerabilities are therefore **unverified**, not clean.
- Live phone animation, production database schema, and real account data were not inspected. Findings below are code-confirmed unless marked risk/trade-off.

## Priority order

### P0/P1 — fix first

1. **Cross-account leakage/writes on a shared phone.** Queued preference sync can run under the next account; CR status, task lists/order/settings, plan settings and recent papers use global caches; guest plans/bookmarks merge into the next account without an explicit choice. See `03-frontend-offline.md`.
2. **Auth throttles can be bypassed.** OTP guesses and login failures are check-then-record, so parallel bursts race the counters; login throttle keys do not canonicalize roll punctuation/email. See `02-backend-security.md`.
3. **A stolen session can become permanent access.** MCP tokens can be minted with session alone, default to no expiry, and survive password reset/change; email change and some account actions lack re-authentication.
4. **Offline queues can lose work.** Replay overwrites mutations queued during replay, replay is not owner-bound, just-created temp tasks can lose toggle/edit/delete, and task-create replay is not idempotent.
5. **Wrong numbers students act on.** Target-GPA tradeoff can recommend marks that still fail the separate theory/lab pass rule and can contradict course status; attendance remaining-session math is wrong at zero held classes and uses UTC today before 5am PKT.
6. **Section deadlines can disappear.** If slot lookup finds no routine slots, `slot_ids_json=[]` hides a deadline from ordinary students; editing can hide a previously visible deadline.
7. **CR screenshots mostly fail.** The global 256 KB API body limit rejects normal screenshots before the CR handler's 2 MB/file rule can apply. Large legitimate guest-sync/study-plan payloads can also hit the same limit.
8. **Account deletion is incomplete and schema-dependent.** Depending on whether migrations or runtime DDL created tables, deletion can orphan personal data or cascade-delete section deadlines/tags. Email-keyed CR/owner authority can be inherited by a recreated account with the same email.
9. **MCP revoke can falsely look successful** when the DELETE fails or the device is offline.

### P2 — next

- Rate limits/caps are missing for most writes, public reads, paper reports and MCP calls; MCP authentication/activity writes amplify D1 usage.
- Client-supplied IDs and whole-object upserts create ownership races in guest sync and study plans; preferences read-modify-write loses concurrent updates.
- Provisional GPA applies the final separate-pass F too early; credit-split validation allows percents above 100.
- Papers thumbnails download/cache full PDFs while scrolling; the paper cache is unbounded and survives logout. PaperViewer can interleave pages and render every page at once.
- Service-worker update reload can discard unsaved form state; a full paper cache can make a successful paper fetch fail.
- CR slot mirroring failures return success; exam section move does not move; bulk exception deletion can delete a moved row.
- Cache headers overwrite intended public caching; unknown API routes return SPA HTML 200.
- Migration/runtime schema drift: several tables have no migration, runtime tables may lack FKs/indexes, and some ALTER migrations fail on databases already touched by runtime ensures.

### P3 — polish / proportionate hardening

- Accessibility: modal focus traps, picker semantics, nested interactive elements, placeholder-only task fields, small targets, iOS input zoom.
- Performance: route/tab code splitting, lazy Turnstile, measured glass cost on a low-end phone.
- Tests: real SQLite migration/route tests, CI, typechecking tests, globbed test list, pinned Wrangler.
- Retention/export: expired sessions/attempts/messages/tokens/screenshots have no cleanup; export is GPA-only.

## What looked sound

- No SQL injection found; values are bound and interpolated fragments are placeholders/fixed names.
- Academic ownership checks, CR source+destination authorization, and MCP scope checks are generally well constructed; the problems are specific races and overrides.
- Turnstile fails closed; MCP tokens are hashed; password reset/change revoke sessions.
- Many caches are correctly owner-scoped, task queue coalescing/desired-state toggles are well designed, and PDF.js is dynamically imported.
- Fixed navbar order/defaults are now code constants; stale navbar preference keys are ignored/dropped.

## Reports

- `02-backend-security.md` — auth, CR, MCP, papers, D1, validation, limits.
- `03-frontend-offline.md` — account leakage, queues, service worker, papers, navigation, accessibility, performance.
- `04-logic-correctness.md` — GPA, target, attendance, calendar, tasks, study plans.
- `05-data-tests-build.md` — schema/migrations, tests, dependencies, build/config.
- `06-fix-plan.md` — suggested fix rounds in dependency order.
