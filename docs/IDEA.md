## Role and goal

You are building a small, minimalistic web app that lets students enter their courses and marks, then automatically calculates course grades, semester GPA (SGPA) and cumulative GPA (CGPA). It starts as a personal tool, but other students will use it too, so every user logs in and sees only their own data.

**Guiding principle: keep it simple.** Prefer the fewest files, tables, dependencies and abstractions that get the job done. Do not add features that are not listed here. If something is ambiguous, choose the simpler option and note the assumption in the README.

---

## Tech stack (fixed)

| Layer | Choice |
|---|---|
| Hosting | Cloudflare, **a single Worker** that serves both the static frontend and the `/api/*` routes (Workers Static Assets) |
| API framework | Hono |
| Database | Cloudflare D1 (SQLite) with Drizzle ORM and `wrangler d1 migrations` |
| Frontend | Vite + React + TypeScript + Tailwind CSS (shadcn/ui only if a component is genuinely needed) |
| Validation | zod, on API input only |
| Auth | Google sign-in via Better Auth (D1 + Drizzle adapter), or an equally simple library if Better Auth fails on Workers. No hand-rolled password handling. |
| State | Plain React state. No Zustand, no react-hook-form. |

Do **not** use Next.js, a separate frontend deployment, or a mock-data phase. Build against the real API from the start.

---

## Core design decisions

1. **Numbers are plain floats.** Store marks, credits and grade points as `REAL`. Round only for display (2 decimals). There is no integer ×100 storage scheme.
2. **Grade calculation is one pure TypeScript function in `/shared/grade.ts`**, imported by the frontend (and by the Worker if ever needed). The UI recomputes instantly as the user types. There are no `/grade` or `/gpa` API endpoints. The server only stores data.
3. **The API returns all user data in one call** (`GET /api/data`). The dataset per user is tiny, so the client holds everything and computes everything.
4. **Every row is scoped by `user_id`.** Every query must filter by the authenticated user. A user must never be able to read or write another user's rows by guessing an id.

---

## Data model (D1)

Auth tables are managed by the auth library. Add these:

```sql
CREATE TABLE semesters (
  id          TEXT PRIMARY KEY,           -- UUID
  user_id     TEXT NOT NULL,
  name        TEXT NOT NULL,              -- e.g. "Fall 2026"
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE courses (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  semester_id    TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  credits        REAL NOT NULL,           -- total credits
  has_lab        INTEGER NOT NULL DEFAULT 0,
  theory_credits REAL,                    -- null when has_lab = 0
  lab_credits    REAL,                    -- null when has_lab = 0
  scheme         TEXT NOT NULL            -- JSON, see "Grading scheme" below
);

CREATE TABLE marks (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  course_id   TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  part        TEXT NOT NULL CHECK (part IN ('theory','lab')),
  kind        TEXT NOT NULL CHECK (kind IN ('assignment','quiz','mid','final')),
  label       TEXT,                       -- e.g. "Quiz 2"
  obtained    REAL,                       -- NULL = not taken yet
  max         REAL NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE grade_scale (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  min_percent REAL NOT NULL,
  grade_point REAL NOT NULL,
  letter      TEXT NOT NULL
);
```

Notes:
- Enable `PRAGMA foreign_keys = ON`.
- Add indexes on `user_id` and on `marks(course_id)`.
- On a user's first login, seed their `grade_scale` with the default scale below. Users can edit it afterwards.
- Lab marks reuse the same `kind` values with `part = 'lab'`.

### Default grade scale

| Min % | Grade point | Letter |
|---|---|---|
| 85 | 4.00 | A |
| 80 | 3.66 | A- |
| 75 | 3.33 | B+ |
| 70 | 3.00 | B |
| 68 | 2.66 | B- |
| 64 | 2.33 | C+ |
| 60 | 2.00 | C |
| 58 | 1.67 | C- |
| 54 | 1.33 | D+ |
| 50 | 1.00 | D |
| 0 | 0.00 | F |

---

## Grading scheme (per course, editable)

The `scheme` column stores weights as JSON. Each part's weights sum to 100.

```json
{
  "theory": { "assignment": 10, "quiz": 15, "mid": 25, "final": 50 },
  "lab":    { "assignment": 25, "quiz": 0,  "mid": 25, "final": 50 }
}
```

Provide these presets in the course form, and let the user edit every number:

- **Standard theory:** assignment 10, quiz 15, mid 25, final 50
- **No assignment/quiz:** assignment 0, quiz 0, mid 25, final 75
- **Standard lab:** assignment 25, quiz 0, mid 25, final 50

---

## Calculation spec (`/shared/grade.ts`)

### Per-component score

- **Assignment and quiz groups:** each item has `obtained` and `max`. Compute each item's ratio `obtained / max`, then average the ratios of the items that have been entered (`obtained != null`). Items with `obtained = null` are skipped. The group score is `avgRatio × weight`.
- **Mid and final:** ratio is `obtained / max`; score is `ratio × weight`.
- Because everything is a ratio, exams with different max marks (50, 100, etc.) work automatically.

### Part percentage (theory or lab)

- A component is **graded** if it has at least one entered item and its weight is greater than 0.
- `earned = sum of scores of graded components`
- `possible = sum of weights of graded components`
- `partPercent = earned / possible × 100`
- If nothing is graded yet, the part has no percentage.
- A part is **complete** when every component with weight > 0 is graded; otherwise it is **partial** (still in progress).

### Course percentage

- No lab: `coursePercent = theoryPercent`
- With lab: `coursePercent = theoryPercent × (theoryCredits / credits) + labPercent × (labCredits / credits)`. If one part has no percentage yet, use only the other part.
- The course is marked **provisional** while any part is partial.

### Grade point

- Round `coursePercent` to 2 decimals, then pick the highest `min_percent` in the user's grade scale that is `<=` it.

### SGPA and CGPA

- `SGPA = sum(gradePoint × credits) / sum(credits)` over the semester's courses that have a course percentage.
- `CGPA` is the same formula over all of the user's semesters.
- Show a "provisional" tag when any included course is provisional.

### Test case (write unit tests for this)

Course: 4 credits (3 theory + 1 lab), standard schemes.

- Theory: assignments 8.5/10 and 9/10, quizzes 7/10 and 8/10, mid 22/25, final 40/50
  - assignment = 8.75, quiz = 11.25, mid = 22, final = 40, **theory = 82.0**
- Lab: assignment 20/25, mid 18/25, final 40/50
  - 20 + 18 + 40 = **lab = 78.0**
- Course = 82.0 × 0.75 + 78.0 × 0.25 = **81.0%**, so grade point **4.00**, letter **A+**

Also test: a course with the final not yet entered (partial), a course with no assignments, and exams with a max of 100.

---

## API

All routes are under `/api`, require authentication, and are scoped to the current user. Validate request bodies with zod. Return JSON.

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/data` | Everything for the user: `{ semesters, courses, marks, gradeScale }` |
| POST / PUT / DELETE | `/api/semesters`, `/api/semesters/:id` | Manage semesters |
| POST / PUT / DELETE | `/api/courses`, `/api/courses/:id` | Manage courses (includes `scheme`) |
| POST / PUT / DELETE | `/api/marks`, `/api/marks/:id` | Manage individual mark items |
| PUT | `/api/grade-scale` | Replace the user's whole grade scale |
| GET | `/api/export` | Download the user's data as JSON |
| DELETE | `/api/account` | Delete the user and all their data |

Rules:
- Every write verifies that the target row's `user_id` equals the current user.
- When creating a mark or course, verify the parent belongs to the current user.
- Return 401 when unauthenticated and 404 (not 403) for rows that belong to someone else.

---

## UI

Keep it clean, minimal and mobile-friendly. Light theme is enough; dark mode is optional.

**Pages**
1. **Login:** one "Continue with Google" button.
2. **Dashboard (`/`):** a semester selector, SGPA for the selected semester, overall CGPA, total credits, a grid of course cards (name, credits, percent, grade point, letter), and "Add course" and "Add semester" actions.
3. **Course detail (`/courses/:id`):** a Theory section and a Lab section (hidden when there is no lab). Each section lists mark items grouped by assignments, quizzes, mid and final, with inline editing of `obtained / max`, add and delete buttons, the part total and the final course percent with grade point. Show a "provisional" badge when applicable.
4. **Course form:** name, credits, lab toggle with theory/lab credit split (auto-calculated from credits, manually overridable), and scheme weights with presets.
5. **Settings:** edit the grade scale, export data, delete account.

**What-if mode (important feature):** on the course detail page, let the user type hypothetical marks into mark items that have not been taken yet. These are held in client state only, are visually marked as "projected", are never sent to the server, and instantly update the projected percent, grade point and SGPA. Provide a "Reset projections" button.

**States:** skeleton while loading, toast on errors, friendly placeholders ("No assignments added yet").

---

## Project structure

```
/cgpa-calculator
  /src
    /worker        # Hono app, routes, auth, db (Drizzle)
    /web           # Vite + React frontend
    /shared        # grade.ts, types.ts (used by both)
  /migrations      # 0001_init.sql, etc.
  wrangler.toml
  README.md
```

---

## Build order

1. Project scaffold: Vite + React + Tailwind, Hono Worker with static assets, `wrangler.toml`, D1 binding.
2. `shared/grade.ts` with types and unit tests (use the test case above). Get this right first.
3. D1 migrations and Drizzle schema.
4. Auth (Google sign-in), including seeding the default grade scale on first login.
5. API routes with ownership checks.
6. Frontend: dashboard, course detail, course form, settings.
7. What-if mode.
8. Export and account deletion.
9. README with local dev instructions (`wrangler dev`, applying migrations locally and remotely) and deploy steps.

## Definition of done

- Unit tests for the grade calculation pass, including the test case above.
- A new user can sign in, add a semester and a course, enter marks, and see correct course grade, SGPA and CGPA.
- Two different accounts cannot see or modify each other's data (verify with a test or manual check).
- The app deploys to Cloudflare with one `wrangler deploy`.
- No unused dependencies or dead code.

## Out of scope (do not build)

Teacher or admin roles, drop-lowest-quiz rules, charts, notifications, multiple grading systems per university, a mock-data layer, and any payment features.