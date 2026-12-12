# StudentHub Technical Requirements

**Status:** Architecture and API blueprint grounded in the inspected source trees.
**Related:** [PRD](./PRD.md), [AppFlow](./AppFlow.md), [UI Specification](./UI_Spec.md), [Schema](./Schema.md), [Plan](./Plan.md)

## 1. System architecture

### StudentHub / GPA Calculator

- Frontend: React + TypeScript + Vite, Tailwind CSS, React Router.
- Backend: Cloudflare Worker at `src/worker/index.ts`, using Hono.
- Persistence: Cloudflare D1 binding `gpa_db`, configured in `wrangler.jsonc` for database `gpa-db`.
- Local persistence: `localStorage` for guest data, user cache, schedule/profile caches, and queued/pending edits.
- PWA shell: `public/sw.js` caches the app shell and navigational fallback. It deliberately bypasses `/api/*`; API/offline behavior is handled by local caches.

### Admin

- Separate React + TypeScript + Vite frontend and Hono Worker in the `admin_cuisb` repository.
- `admin_cuisb/wrangler.jsonc` binds the same named D1 database as the GPA/StudentHub Worker.
- Admin uses a Bearer token held in `sessionStorage`; its API middleware verifies a stored password hash or configured `ADMIN_SECRET`.
- Do not couple StudentHub client code to admin-only APIs. Shared D1 tables are data boundaries, not a shared frontend API contract.

## 2. Data and cache boundaries

- Shared academic source: `course_templates` and `routine_slots`, maintained by admin.
- User profile: current `users.program`, `users.semester`, and `users.section`, with local per-user cache.
- User removed-course preferences: `user_removed_courses` keyed by user and normalized course code; `localStorage` is a cache/pending-sync layer, not the source of truth when an authenticated sync succeeds.
- Guest GPA data remains local and is not an authenticated user record.
- Do not write a student's removed courses into shared template JSON or routine slots.

Existing storage keys include `gpa_calc_guest_v1`, `gpa_calc_user_<id>`, `gpa_calc_queue_<id>`, `gpa_calc_active_semester_v1`, StudentHub schedule/profile keys, and removed-course preference/pending-sync keys. Treat keys as implementation details and preserve existing data during migrations.

### Cache-first lifecycle

1. Load and validate local cached values before awaiting network requests.
2. Render cached schedule/profile/GPA state immediately.
3. Revalidate schedule/profile from the Worker in the background when online.
4. Write successful refreshed data to local cache.
5. Persist user edits locally before sending them. Keep pending state when offline or when the API fails; retry on connectivity restoration.
6. Do not overwrite a newer local edit with an older in-flight response.
7. Never replace valid cached data with empty data merely because a refresh failed.

The current GPA `useData` hook already has cache/queue behavior. StudentHub schedule/profile/preference helpers have local caching and pending-sync behavior in the inspected tree. Cache timestamps/retention and an explicit stale indicator should be specified during implementation; they are not database fields today.

## 3. StudentHub API contracts

The paths below are current contracts only where noted. Planned discovery/auth contracts must be finalized before implementation; do not present them as existing endpoints.

### Current routes

| Method and path | Access | Current request/response notes |
|---|---|---|
| `GET /api/studenthub/schedule?program=...&semester=...&section=...` | Public | Validates program, semester 1–8, and optional A–D section. Returns `{ courses, slots }`; reads the selected template and routine slots. Exact-section rows take precedence when present, otherwise shared rows are used. |
| `GET /api/user/removed-courses` | Authenticated | Returns `{ courseCodes: string[] }` from `user_removed_courses`. Requires migration 0004 to be applied. |
| `PUT /api/user/removed-courses` | Authenticated | Body `{ courseCodes: string[] }`; validates/normalizes and replaces only the current user's list. Requires migration 0004. |
| `PATCH /api/user/academic-profile` | Authenticated | Body `{ program, semester, section }`; updates user profile and returns `{ user }`. Current validation uses fixed enums and does not verify configured program/semester/section availability. |
| `GET /api/auth/me` | Authenticated | Returns `{ user }` for the session. |
| `POST /api/auth/send-otp` | Public | Sends registration/reset OTP to any valid email. Local development logs OTPs when Brevo is not configured. |
| `POST /api/auth/register` | Public | Body includes `name`, `email`, `otp`, and `password`; roll is nullable and derived only for a valid CUI student email. |
| `POST /api/auth/login` | Public | Current body `{ identifier, password }`; `identifier` may be email or roll. |
| `POST /api/auth/reset-password` | Public | Current body `{ email, otp, newPassword }`. |
| `GET /api/auth/google`, `GET /api/auth/google/callback` | Public | OAuth 2.0 state validation, verified Google profile lookup, email linking, and application session creation. Requires `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. |
| `POST /api/auth/logout` | Public middleware exception | Deletes the session when a cookie is supplied. |
| `PUT /api/auth/profile`, `PUT /api/auth/password` | Authenticated | Update account name or password. |
| `GET /api/data` | Authenticated | Returns the GPA bundle: semesters, courses, marks, grade scale, and previous semesters. |
| `POST /api/semesters/ensure-program` | Authenticated | Current template-to-GPA semester helper. |
| `POST /api/sync-guest` | Authenticated | Accepts guest GPA data during account creation/sync. |

### Planned API needs

- Progressive onboarding needs a discovery contract that returns only configured program/semester choices and the exact sections for a selected program/semester. Current fixed enums are insufficient.
- No new attendance, papers, tasks, focus, or resources endpoints are in v1.

## 4. `admin_cuisb` API surface

Mounted by `admin_cuisb/src/index.ts` and protected by its Bearer-password middleware:

| Method and path | Purpose |
|---|---|
| `POST /api/auth/password` | Change the admin password. |
| `GET /api/stats` | Admin overview counts. |
| `GET/POST /api/courses`, `GET /api/courses/presets`, `PATCH /api/courses/:id`, `DELETE /api/courses/:code` | Manage preset/course records. |
| `GET /api/users`, `GET /api/users/:id`, `DELETE /api/users/:id` | Search, inspect, and delete accounts. |
| `POST /api/users/:id/reset-password`, `DELETE /api/users/:userId/semesters/:semesterId` | User support operations. |
| `GET /api/messages`, `DELETE /api/messages/:id` | Review/delete contact messages. |
| `GET/POST /api/course-templates`, `DELETE /api/course-templates/:id` | Maintain shared templates. |
| `GET /api/timetable`, `POST /api/timetable`, `POST /api/timetable/import`, `DELETE /api/timetable/:id` | Read/manage/import shared routine slots. |

The frontend also calls `/api/roll-rules`, but the inspected admin Worker entry point does not import or mount `rollRuleRoutes`. Resolve this mismatch before counting roll-rule UI as supported.

## 5. Safe JSON and error handling

The StudentHub API client currently defines `parseJsonResponse(response, fallbackMessage)`: read response text once, parse JSON inside a guarded block, include a bounded non-JSON/status diagnostic, check `response.ok`, and reject invalid success payloads.

Standardize this pattern across:

- Main app authentication/session calls, `useData` requests, profile/export, and course preset calls.
- Admin `api<T>` success and failure paths.
- JSON imports (which should continue to validate their domain-specific shape separately).

Requirements:

- HTML, empty, malformed, and unexpected-type responses must produce a typed/actionable error, not an uncaught `response.json()` exception.
- Non-2xx errors must not be converted into success-shaped empty objects or silently ignored.
- Preserve cached data and show the sync/API failure state.
- Validate the expected response shape after parsing; a valid JSON object is not automatically a valid schedule/profile.

## 6. Authentication and security

### Current StudentHub session

- `requireAuth` protects `/api/*` except explicit public paths.
- Authenticated requests use a `session_id` cookie configured `HttpOnly`, `Secure`, `SameSite=Lax`, path `/`, and a 30-day max age.
- Worker middleware looks up session expiry and user data in D1; expired sessions are deleted and the cookie is cleared.
- Current registration is constrained to an official CUI email and derives a roll number. The database currently requires unique `roll`; email is nullable unique.
- OTP delivery uses configured email service and optional Turnstile verification; OTP expiry is 15 minutes.

### Target constraints

- Email must become the unique account identity; roll number must not be required for identity.
- Google identity must be verified server-side. Do not trust a client-supplied email or profile.
- Keep session secrets out of localStorage. Do not put credentials/OTP/passwords in cache or logs.
- Validate all user-controlled route/body fields at the Worker boundary and scope D1 writes with `user.id`.
- Removed-course queries and updates must always bind to the authenticated user; never accept a client-supplied user id as the owner.
- Admin authorization remains separate from student session authorization. Avoid treating the shared admin password as a student role.

## 7. Data source and D1 caveats

- Schema details and exact current migration definitions are in [Schema](./Schema.md).
- Files `0002_academic_profile.sql`, `0003_program_schedule.sql`, and `0004_user_removed_courses.sql` exist in the inspected worktree but are untracked. The remote D1 migration ledger was not queried; their live status is unknown.
- Schedule tables also have runtime `CREATE TABLE IF NOT EXISTS` bootstrapping in both Workers, with schema differences from numbered migrations. Reconcile this before considering the D1 model final.
- `user_removed_courses` has no runtime bootstrap; the endpoint will fail if the migration has not been applied.
