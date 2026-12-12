# StudentHub Product Requirements

**Status:** Blueprint for v1 alignment; this document does not claim that planned behavior is implemented.
**Product:** StudentHub (`studenthub.cuisb`)
**Repository:** `GPA_Calculator`
**Related blueprints:** [AppFlow](./AppFlow.md), [UI Specification](./UI_Spec.md), [Technical Requirements](./TRD.md), [D1 Schema](./Schema.md), [Implementation Plan](./Plan.md)

## 1. Product vision

StudentHub is a mobile-first student workspace for checking a configured class schedule, managing an academic profile, and calculating marks and GPA. It should work from locally cached data when connectivity is unavailable, while keeping centrally managed timetable templates consistent for everyone.

The value proposition is a single, dependable place to see the next class and the rest of the day, navigate the weekly routine, keep a student-specific view of courses, and use the existing GPA and marks calculator. Administrative tools maintain shared course templates and timetable data; they must not be used to store an individual student's removed-course choices.

## 2. Target personas

| Persona | Need | v1 relationship to StudentHub |
|---|---|---|
| Student | Quickly see classes, manage their academic profile and course visibility, and calculate marks/GPA. | Primary authenticated user. Removed-course choices are private to the account and synced to D1. |
| Class Representative (CR) | Help ensure section/course timetable data is accurate. | A stakeholder in the schedule-data workflow, not a current application role. No CR login or permissions are implied. |
| `admin_cuisb` Admin | Maintain preset courses, program/semester templates, timetable slots, and student support workflows. | Uses the separate password-protected `admin_cuisb` application and its shared D1 database. |
| Guest | Try generic StudentHub tools without creating an account. | Uses local GPA data. Must not receive account-synced preferences or course hide/remove controls. |

## 3. In-scope v1 requirements

### 3.1 StudentHub navigation and Today

- The primary StudentHub navigation is **Today**, **Timetable**, and **You**. GPA & Marks Calculator is reached from Today and is a view/route, not another StudentHub tab.
- Today presents the current greeting and date, an active-class or **UP NEXT** hero, and **Rest of today** only when additional classes remain.
- Today shows course, time, room, and instructor when available. It includes a direct route to the existing GPA & Marks Calculator.
- Removed courses must not appear in the hero or the remaining schedule.
- Avoid promoting placeholders into new modules. The current Tasks/Exams/Deadlines placeholder copy is not a request to build those products.

### 3.2 Timetable

- Show a week-day selector and the selected day's configured routine slots.
- Slots come from the shared `routine_slots` schedule data and show course name/code, time, room, and instructor where present.
- Section-specific slots take precedence over shared (`section IS NULL`) slots according to the existing schedule API behavior.
- Removed courses are filtered from this student's timetable view without altering the shared schedule.

### 3.3 You and academic profile

- The authenticated student's profile contains program, semester, and section when configured. Do not display a roll number in a user-facing academic profile.
- `Visible courses` provides course removal and restoration. For signed-in users, removed course codes are user-owned D1 data with a local cache and pending-sync state.
- The same removed-course set filters Today, Timetable, Visible courses, and derived teacher/course lists.
- Guest users do not receive course removal/hide controls or account preference synchronization.

### 3.4 Authentication, onboarding, and Guest Mode

- Supported entry modes are **Email**, **Google**, and **Guest**.
- Email is the unique account identifier. Roll number is not required for sign-in, registration, or identity and must not be treated as the primary student identity.
- Email sign-up presents the Name prompt first. Google sign-in must not prompt for a name; use the verified identity's available name as appropriate.
- After authentication, progressively reveal **Program → Semester → Section**. Available choices must come from configured database data for the preceding selection:
  - Programs and semesters come from configured `course_templates`.
  - Sections come from exact, non-null `routine_slots.section` values for the selected program and semester.
  - Do not offer a Section selector when there is zero or one configured section. For exactly one section, use it without asking; for multiple sections, show only the exact configured values.
  - Do not reveal the next choice before the preceding choice is made.
- Guest Mode exposes Home/generic tools and the existing GPA calculator using local storage. Do not add a new attendance tracker, past-papers repository, or other standalone module as part of this requirement.

### 3.5 Existing GPA & Marks Calculator

Retain the current calculator capabilities: semester and course management, marks and grading schemes, grade-scale handling, prior-semester results, and SGPA/CGPA calculation. StudentHub work must not regress these flows or their existing offline data handling.

### 3.6 Offline and synchronization behavior

- Render cached schedule, academic profile, and preferences immediately when available; do not block the UI on a network request.
- Revalidate from the API/D1 in the background when online. Preserve usable cached data when refresh fails.
- Persist user changes locally before attempting synchronization. Keep a pending-sync marker until the server confirms the update.
- Clearly distinguish stale/cached content, sync pending, and an unrecoverable empty/error state.

### 3.7 `admin_cuisb` cleanup

- Make course selection, program-template, and timetable controls consistent and understandable.
- Handle malformed JSON, HTML error pages, and non-success responses without exposing raw parser exceptions or silently reporting success.
- Shared templates and slots remain centrally managed; student removal preferences are never written into them.
- `admin_cuisb` is a separate app backed by the same configured `gpa-db` D1 binding. Its current workflows and route gaps are recorded in [AppFlow](./AppFlow.md) and [Technical Requirements](./TRD.md).

## 4. Future / Phase 2

- Allow a student to add an additional or repeat course to their own schedule.
- Allow searching a course and selecting an alternative teacher or slot, then displaying that user-owned addition in Today and Timetable.
- Implement these as user-specific overlays/records. Do not mutate `course_templates` or shared `routine_slots` for an individual student.
- Any supporting schema or API is a separate design and migration decision; no such feature or schema is assumed by this v1 blueprint.

## 5. Explicitly out of scope for v1

- A standalone Attendance system or tracker.
- A Past Papers repository.
- A Tasks manager, Focus timer, Resources hub, or equivalent standalone module.
- Extra top- or bottom-level tab-bar items beyond Today, Timetable, and You.
- Student-specific edits to shared semester/section course templates or routine slots.
- A CR account role or new role/permission system unless separately approved.
- Redesigning or replacing the existing GPA calculation engine.

## 6. Current-state alignment notes

These are audit findings, not claims that the target requirements are already met:

- The current primary navigation contains Today, Timetable, Explore, and You. The v1 target is the three named StudentHub areas; do not add further navigation items.
- Email registration accepts any valid email with OTP verification; a CUI roll is optional when derivable. Login accepts email or roll, and Google sign-in is available.
- Current program/semester/section controls use fixed program, semester, and section choices rather than a database-discovered progressive flow.
- The current Guest experience exposes StudentHub schedule and course-removal UI; this must be restricted to the v1 Guest Mode described above.
- The current tree contains a `user_removed_courses` migration and GET/PUT API implementation, but migration files `0002`–`0004` are untracked in the inspected worktree and no remote D1 migration state was queried. See [Schema](./Schema.md); deployment state is **unverified**.
- The StudentHub API client contains a safe `parseJsonResponse` helper, but parsing is not consistent across the main app and admin client.
- The `admin_cuisb` frontend calls `/api/roll-rules`, but the inspected Worker entry point does not mount the roll-rule router.

## 7. Product acceptance summary

V1 is acceptable when the three primary StudentHub areas work for authenticated users; Guest Mode is restricted to local generic/calculator tools; configured onboarding choices reflect D1 data; removed courses are isolated per user and never alter shared templates; cached use and background synchronization behave predictably; existing GPA behavior remains intact; and admin workflows return actionable errors for invalid or unexpected API responses.
