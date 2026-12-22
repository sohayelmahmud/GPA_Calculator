# Round 4 backend — abuse, cache, retention, export

Base `studenthub` `624906f` (shell v60) + error-pages/papers slices.
Scope: report/06-fix-plan.md Round 4 backend items 1, 4, 5
(rate limits/caps, cache headers + JSON 404, retention + export).
Papers/SW frontend items landed separately (`3b4b6b2`).

## Rate limits (`src/worker/rateLimit.ts`)

Fixed-window counters in isolate memory — no D1 write per request,
proportionate to a small campus app. A brake, not a security
boundary: counters reset on isolate recycle and each isolate
counts separately. Durable bounds are the row caps below and the
existing atomic D1 login/OTP throttles (not double-counted).
Limits are loose because a campus can share one NAT address;
signed-in traffic keys on the account, never the shared IP.

- Paper report (unauthenticated insert): 10/hour/IP, plus durable
  dedupe — one identical report per paper+reason per day inserts
  a row, repeats answer ok without inserting.
- Contact: 10/hour/IP (Turnstile already in front).
- CR apply (screenshot uploads): 5/day/account.
- Public reads (preset courses, availability, exams, paper
  list/file): 240/min, account-keyed when signed in, IP for guests.
- Signed-in writes: 120/min/account (offline-queue replay and MCP
  tool calls count toward the owner's budget).
- MCP `/mcp`: 120/min/token, 60/min/IP tokenless; JSON-RPC 429
  (`-32029`) with `Retry-After`. API 429s are `{error}` + header.

MCP write amplification cut: `last_used_at` touches at most every
5 minutes; activity-table prune is sampled 1-in-20 calls instead
of a `DELETE … NOT IN` scan per call (~200 rows/token kept).

## Row caps (409, clear message; edits/replays at cap still work)

- Personal tasks 2,000/account; section deadlines 1,000/section.
  Idempotent offline replay returns the existing task even at cap.
- Tags 200/account or /section (POST and PUT-upsert create paths;
  re-creating an existing tag is a no-op and stays allowed).
- CR per section: timetable slots 300, exams 200/term (upsert edit
  of an existing exam allowed at cap), makeup 500, class
  exceptions 1,000 (bulk checked as existing+fresh, no partial).
- MCP tokens were already capped at 10 active.

## Cache headers / 404 / maintenance (`src/worker/index.ts`)

Private by default: `no-store` unless the handler explicitly
marked a GET response `public` and no `Set-Cookie` is present
(an expired-session clear on a public route forces `no-store`, so
a shared cache can never store a personalised response). The old
blanket `no-store` silently overrode the intended public headers
on preset courses and paper files. Now public (300s): preset
courses, availability, exams, paper list; paper file keeps its
1-day public cache. Schedule stays `no-store` — it merges the
student's own routine overrides. Saved papers/export/tasks etc.
stay `no-store`. Error responses are never publicly cached.

Unknown `/api/*` is JSON 404 signed in or out (route-table check
before auth; previously signed-out unknown routes answered 401 and
before the error-pages slice fell through to SPA HTML 200).
`MAINTENANCE_MODE=1` returns API 503 (error-pages slice; MCP tools
dispatch through `/api`, so they surface the same 503).

Bug found by the new tests: paper report inserted `email = NULL`
into `messages`, whose migration schema is `email NOT NULL` — the
insert failed with a constraint error (409) on a fresh database.
Now inserts `''`.

## Retention (`src/worker/retention.ts`, daily Cron Trigger)

`triggers.crons: ["17 3 * * *"]` in wrangler.jsonc; `scheduled`
handler attached to the Hono app export. Every delete is one
bounded batch (500 rows; 50 CR applications) per run, so a backlog
drains over days. Missing tables count as zero.

- Expired sessions, expired OTP codes.
- Login counters older than a day (window is 15 min); OTP send
  counters past their 24h window (inside the window the cap still
  survives account deletion, on purpose).
- MCP tokens revoked/expired >30 days ago (recent ones kept so
  the AI access page can show their activity); MCP activity
  >90 days.
- Contact/report messages >365 days (see below).
- CR verification screenshots for decided (non-pending)
  applications filed >30 days ago: KV keys deleted (stored keys +
  `cr-verify/<id>/` prefix sweep, same as account deletion), then
  the column is cleared. Pending applications keep screenshots
  however old; the application row (decision record) is kept.
- Contact/report messages older than a year (epoch-ms contact
  rows and ISO-text paper-report rows compared in their own
  type); younger ones are the owner's inbox record and stay.
  Orphan `cr-verify/` KV objects with no
  application row are not swept (bounded prefix listing left for
  a later round if they ever appear).

Deploy note: the cron trigger is created on the next deploy Jim
runs. Beta (`env.test`) shares the production DB/KV; if Wrangler
also registers the trigger there, cleanup is idempotent and the
same rows would be deleted either way.

## Complete account export (`GET /api/export`, exportVersion 2)

Was GPA-only. Now every personal table from the account-deletion
matrix: GPA (semesters/courses/marks/grade scale/previous),
preferences (parsed), hidden/removed courses, own tasks (personal
+ section deadlines created as CR), tags, done marks, study plans
+ items, saved papers (with course/term/type), routine overrides,
own messages, MCP token metadata, CR applications/permissions.
Runtime tables that do not exist yet export empty.

Never included, and asserted absent in tests: password hash/salt,
session ids, OTP codes, MCP token hashes (hint + scopes only),
CR screenshot keys. The payload lists these under `excluded`.

## Tests

`tests/round4-backend.test.ts` (standalone, package.json
untouched): 14/14 — limiter unit, cache public/private, JSON 404,
maintenance 503, report dedupe + 429, CR-apply 429, MCP 429s,
last-used throttle, task/tag/section caps with replay/edit at cap,
CR caps, retention bounds + screenshot rules, export completeness
+ secret absence. Real worker via Vite SSR + real SQLite.
Regression: `npm test` 350/350; round3-backend + qa-round3 +
qa-round1-sensitive-mcp + beta-fixes 62 pass / 0 fail (1 skipped);
`tsc -b` clean. No shell bump (no web assets changed).
