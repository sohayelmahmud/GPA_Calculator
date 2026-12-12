# StudentHub D1 Schema

**Status:** Source-grounded inventory. This is not a live database dump.
**Database:** Cloudflare D1 binding `gpa_db`, database name `gpa-db` in both inspected Wrangler configs.
**Related:** [TRD](./TRD.md), [PRD](./PRD.md), [Plan](./Plan.md)

## 1. Migration and live-state status

No remote D1 query or migration-history inspection was performed. Therefore **the live D1 state is unverified**; do not infer that a local migration has been applied just because a Worker route references its schema.

| Source | Status in inspected repository | D1 status |
|---|---|---|
| `migrations/0001_init.sql` | Tracked baseline migration defining core GPA/auth tables. | Presence in live D1 not verified here. |
| `migrations/0002_academic_profile.sql` | Present locally; adds `users.program`, `users.semester`, `users.section`. File is untracked in inspected worktree. | **Planned / Pending Migration** until the D1 migration ledger is checked. |
| `migrations/0003_program_schedule.sql` | Present locally; creates schedule tables, adds `courses.code`, and indexes. File is untracked. | **Planned / Pending Migration** until verified. Runtime bootstrap also exists but is not equivalent to this constrained schema. |
| `migrations/0004_user_removed_courses.sql` | Present locally; creates `user_removed_courses`. File is untracked. | **Planned / Pending Migration** until verified. The API currently assumes this table exists. |
| `migrations/0005_google_and_any_email_auth.sql` | Present locally; makes roll/password credentials nullable and adds Google identity storage. | Applied to local D1 during this task; remote D1 state is unverified. |
| `admin_config` | Created at runtime by `admin_cuisb/src/auth/password.ts`. | No numbered migration; live status must be checked at runtime. |
| `roll_course_rules` | Created at runtime by `admin_cuisb/src/routes/rollRules.ts` if that route is invoked. | No numbered migration; router is not mounted by the inspected admin Worker entry point. |
| `d1_migrations` | Cloudflare D1 migration bookkeeping, not created by application migrations in these repositories. | Provider-managed; inspect with Wrangler rather than application SQL. Do not write application data into it. |

## 2. Core tables from `migrations/0001_init.sql`

### `users`

| Column | Definition |
|---|---|
| `id` | `TEXT PRIMARY KEY` |
| `name` | `TEXT NOT NULL` |
| `roll` | `TEXT UNIQUE` (nullable; retained as an optional identifier) |
| `email` | `TEXT UNIQUE` (nullable in SQLite because it is not declared `NOT NULL`) |
| `password_hash` | `TEXT` (nullable for Google-only accounts) |
| `salt` | `TEXT` (nullable for Google-only accounts) |
| `created_at` | `INTEGER NOT NULL` |
| `google_sub` | `TEXT` (nullable; unique when present) |

`0002_academic_profile.sql` adds nullable `program TEXT`, `semester INTEGER`, and `section TEXT`; it backfills `program` from the existing roll format for recognized codes. Migration 0005 preserves existing user rows while allowing email/password and Google-only account combinations.

Email remains unique when present, roll is optional, and the partial unique index `idx_users_google_sub` prevents multiple accounts from linking to the same Google subject.

### `sessions`

- `id TEXT PRIMARY KEY`
- `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `expires_at INTEGER NOT NULL`

### `otp_codes`

- `email TEXT PRIMARY KEY`
- `otp_hash TEXT NOT NULL`
- `expires_at INTEGER NOT NULL`

### `semesters`

- `id TEXT PRIMARY KEY`
- `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `name TEXT NOT NULL`
- `sort_order INTEGER NOT NULL DEFAULT 0`

### `courses`

Core columns:

- `id TEXT PRIMARY KEY`
- `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE`
- `name TEXT NOT NULL`
- `credits REAL NOT NULL`
- `has_lab INTEGER NOT NULL DEFAULT 0`
- `theory_credits REAL`
- `lab_credits REAL`
- `scheme TEXT NOT NULL`

`0003_program_schedule.sql` adds `code TEXT`; `idx_courses_code_user` is on `(user_id, code)`.

### `marks`

- `id TEXT PRIMARY KEY`
- `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE`
- `part TEXT NOT NULL CHECK (part IN ('theory', 'lab'))`
- `kind TEXT NOT NULL CHECK (kind IN ('assignment', 'quiz', 'mid', 'final'))`
- `label TEXT`
- `obtained REAL`
- `max REAL NOT NULL`
- `sort_order INTEGER NOT NULL DEFAULT 0`

### `grade_scale`

- `id TEXT PRIMARY KEY`
- `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `min_percent REAL NOT NULL`
- `grade_point REAL NOT NULL`
- `letter TEXT NOT NULL`

### `previous_semesters`

- `id TEXT PRIMARY KEY`
- `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `name TEXT NOT NULL`
- `credits REAL NOT NULL`
- `sgpa REAL NOT NULL`

### `preset_courses`

- `code TEXT PRIMARY KEY`
- `name TEXT NOT NULL`
- `credits INTEGER NOT NULL`
- `has_lab INTEGER NOT NULL DEFAULT 0`
- `theory_credits INTEGER NOT NULL`
- `lab_credits INTEGER NOT NULL DEFAULT 0`
- `aliases TEXT DEFAULT '[]'`
- `approved INTEGER NOT NULL DEFAULT 1`

### `messages`

- `id TEXT PRIMARY KEY`
- `user_id TEXT` (nullable; the baseline does not declare a foreign key)
- `name TEXT NOT NULL`
- `email TEXT NOT NULL`
- `message TEXT NOT NULL`
- `created_at INTEGER NOT NULL`

## 3. Program schedule tables

### `course_templates`

As defined in `migrations/0003_program_schedule.sql`:

- `id TEXT PRIMARY KEY`
- `program TEXT NOT NULL`
- `semester INTEGER NOT NULL`
- `courses_json TEXT NOT NULL`
- `created_at INTEGER NOT NULL`
- `UNIQUE (program, semester)`

`courses_json` contains template course objects. It is not a normalized child-course table.

### `routine_slots`

As defined in the migration:

- `id TEXT PRIMARY KEY`
- `program TEXT NOT NULL`
- `semester INTEGER NOT NULL`
- `section TEXT` (nullable to represent shared slots)
- `course_code TEXT NOT NULL`
- `day_of_week TEXT NOT NULL CHECK (day_of_week IN ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'))`
- `start_time TEXT NOT NULL`
- `end_time TEXT NOT NULL`
- `room TEXT NOT NULL DEFAULT ''`
- `teacher_name TEXT NOT NULL DEFAULT ''`
- `slot_type TEXT NOT NULL CHECK (slot_type IN ('Lecture', 'Lab'))`

The migration adds `idx_routine_slots_program_semester` on `(program, semester, section, day_of_week, start_time)`. No course-code foreign key is declared; API code matches codes to template JSON.

### Runtime schema drift

`src/worker/utils/programSchedule.ts` and admin route-local `ensureTables` functions create `course_templates` and `routine_slots` without the migration's `CHECK` constraints and do not always create the same indexes. The GPA Worker also adds `courses.code` conditionally at runtime. Reconcile runtime DDL with numbered migrations and verify the actual remote schema before treating migration files as authoritative.

## 4. User-level removed courses

### `user_removed_courses` — Planned / Pending Migration

Specified schema in local `migrations/0004_user_removed_courses.sql`:

```sql
CREATE TABLE IF NOT EXISTS user_removed_courses (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_code TEXT NOT NULL,
  PRIMARY KEY (user_id, course_code)
);
```

The composite key provides one normalized course-code preference per user. D1 stores preferences independently from shared `course_templates` and `routine_slots`. Authenticated clients cache the code list and a pending-sync marker in `localStorage`; guests must not get course remove/restore controls in v1.

**Do not label as Currently Live in D1 until migration history and table presence have been checked.** The current `/api/user/removed-courses` Worker route does not create the table at runtime.

## 5. Admin-created tables

### `admin_config`

Created dynamically by `admin_cuisb/src/auth/password.ts`:

- `key TEXT PRIMARY KEY`
- `value TEXT NOT NULL`

The current password-change flow stores a hash under key `password_hash`. No migration file in the inspected repositories defines this table.

### `roll_course_rules`

Created dynamically by `admin_cuisb/src/routes/rollRules.ts`:

- `id TEXT PRIMARY KEY`
- `roll_prefix TEXT NOT NULL`
- `semester_name TEXT NOT NULL`
- `courses_json TEXT NOT NULL`
- `created_at INTEGER NOT NULL`

The inspected `admin_cuisb/src/index.ts` does not mount the route module that creates/uses this table. Frontend references therefore do not prove a live workflow or live table.

## 6. Indexes in numbered migrations

`0001_init.sql` defines:

- `idx_sessions_user ON sessions(user_id)`
- `idx_semesters_user ON semesters(user_id)`
- `idx_courses_user ON courses(user_id)`
- `idx_marks_user ON marks(user_id)`
- `idx_marks_course ON marks(course_id)`
- `idx_grade_scale_user ON grade_scale(user_id)`
- `idx_prev_sem_user ON previous_semesters(user_id)`
- `idx_preset_courses_approved ON preset_courses(approved, code)`

`0003_program_schedule.sql` defines:

- `idx_routine_slots_program_semester ON routine_slots(program, semester, section, day_of_week, start_time)`
- `idx_courses_code_user ON courses(user_id, code)`

No index for removed-course preferences is required beyond their composite primary key for current lookups by user. If query patterns change, measure before adding indexes.

## 7. Schema alignment gaps

1. Email is nullable unique, while roll is required unique; this conflicts with the target email identity.
2. Profile fields, course code, schedule tables, and removed-course table are in untracked local migration files and their remote D1 status is unknown.
3. `routine_slots` is the only inspected source for section-specific schedule options; user profile validation currently accepts A–D without checking configured values.
4. Runtime-created schedule tables can differ from migration constraints/indexes.
5. Google identity persistence is absent and requires an approved design.
6. `d1_migrations` is migration metadata, not an application-owned table to edit.
