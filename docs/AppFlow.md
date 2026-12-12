# StudentHub App Flow

**Status:** Blueprint for v1 alignment. See [PRD](./PRD.md) for scope, [UI Specification](./UI_Spec.md) for presentation, [TRD](./TRD.md) for interfaces, [Schema](./Schema.md) for D1 state, and [Plan](./Plan.md) for sequencing.

## 1. First entry and launch

1. Load the app shell. The service worker caches the application shell, not `/api/*` responses.
2. Read a cached authenticated user when present and render without waiting for session revalidation. Request `/api/auth/me` in the background; retain cached state on network failure, and clear it when a successful response confirms no valid session.
3. Hydrate the relevant local schedule, academic profile, and preference cache before making refresh requests. If a cache exists, keep it visible while API/D1 revalidation runs.
4. If there is no account session, offer Guest or authentication entry. Do not show course preference controls to a guest.

**Current alignment:** `App.tsx` caches the user and revalidates the session. `useData.ts` caches GPA data and queues authenticated mutations. StudentHub's primary navigation currently includes Explore as a fourth tab and Guest currently sees schedule functionality; see [PRD](./PRD.md).

## 2. Guest Mode

1. Choose **Continue as Guest**.
2. Open the guest Home/generic tool experience and existing GPA & Marks Calculator.
3. Store GPA semesters, courses, marks, grading scale, and previous-semester data locally.
4. Do not offer academic course-template selection, course hide/remove/restore, account-level removed-course preferences, or a schedule requiring an account profile.
5. If the guest later chooses Email sign-up, offer the existing GPA guest-data transfer as an explicit opt-in. Do not implicitly sync schedule preferences.

Attendance and Past Papers are examples of generic future tools in the product request, not approval to build either as a standalone module in v1. Only expose capabilities that already exist or are separately approved.

**Current alignment:** Guest GPA data is local and can be offered for transfer during registration. Current StudentHub guest controls are broader than the target and must be restricted.

## 3. Email authentication and account creation

### Sign in

1. Choose Email sign-in.
2. Enter email and password.
3. The server verifies credentials, issues the existing session cookie, and returns the account.
4. Revalidate profile and GPA data when connected; use cached values while offline.

### Sign up

1. Choose Email sign-up.
2. Ask for **Name first**, then email verification and password. Name is required only on this flow.
3. Verify the email and create/find the account using normalized, unique email identity.
4. Do not require a roll number or derive account identity from one.
5. If guest GPA data exists, ask whether to transfer it; make the choice explicit.
6. Continue to progressive academic onboarding.

**Current alignment:** Email registration accepts any valid email, requires name/OTP/password, and derives a roll only when the email matches a valid CUI student address. Roll is optional; login accepts email or a present roll number. Google sign-in verifies the provider profile server-side and links by Google subject or verified email.

## 4. Google authentication

1. Choose **Continue with Google**.
2. Authenticate through `/api/auth/google`; Google redirects to `/api/auth/google/callback` on the request origin.
3. Validate OAuth state, fetch the verified Google profile on the server, and associate the account by Google subject or verified email.
4. Do not ask for Name during Google sign-in; use provider profile data where available.
5. Establish the same application session and continue to profile revalidation/onboarding.

Configure `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as Worker bindings, and authorize each deployment's `/api/auth/google/callback` URI in Google Cloud.

## 5. Progressive academic onboarding

1. **Program:** show only programs represented by configured `course_templates`.
2. After a program is selected, **Semester:** show only configured semesters for that program.
3. After semester selection, query the configured section values for that `(program, semester)` from `routine_slots`.
4. If zero sections are configured, set `section = null` and omit the selector. If exactly one is configured, select it automatically and omit the selector. If more than one exists, show only those exact sections.
5. Save the profile locally first, then sync the authenticated profile to `/api/user/academic-profile`. Mark failed/offline changes pending and retry when connectivity returns.
6. Fetch/cache the schedule for that profile. Do not display a loading screen over valid cached schedule data.

The current profile API accepts a fixed enum (`BCS/BSE/BAI/BDS`, semesters 1–8, sections A–D) and does not check whether the selected combination exists in schedule data. A database-backed discovery API or equivalent contract is required before this flow can be implemented correctly; see [TRD](./TRD.md).

## 6. StudentHub daily and weekly use

### Today

1. Display the greeting/date and nearest active or next class from the student's filtered schedule.
2. Display the remaining classes card only when there are additional classes after the hero class.
3. Open the existing GPA & Marks Calculator from the Today link and return to StudentHub without adding a separate primary tab.

### Timetable

1. Select a weekday.
2. Display matching routine slots, ordered by start time.
3. For each slot, show course name/code, time, room, and instructor when configured.
4. Apply the student's removed-course set before rendering.

### You and Visible courses

1. Show academic profile without exposing roll number in the user-facing profile.
2. Open **Visible courses** to review configured courses.
3. Choose Remove. Update the local preference immediately; for an authenticated user, mark the operation pending and PUT the normalized code set to `/api/user/removed-courses`.
4. After server confirmation, clear pending state. On failure/offline, retain local state and retry on the next online event.
5. Remove the course's slots from Today and Timetable and from derived teacher/course lists. Show the course under Removed courses with a Restore action.
6. Restore performs the inverse update and re-applies the schedule consistently.
7. Guest mode does not expose this flow.

The `user_removed_courses` API and local pending-sync implementation exist in the inspected source tree, but migration `0004` is untracked and remote D1 application is not verified. Do not treat successful client code compilation as proof that the table exists in production.

## 7. GPA & Marks Calculator

1. Open from the Today link or existing route.
2. Select or create a semester.
3. Add/edit courses and their grading schemes; enter/update marks.
4. Review calculated SGPA/CGPA and previous-semester contribution.
5. Persist guest data in local storage; authenticated edits use local cache plus the existing API mutation queue.
6. Preserve current calculations and account/guest data isolation.

## 8. `admin_cuisb` workflows

### Current visible workflows

1. Admin enters the shared administrator password.
2. Admin uses Overview, Preset Courses, Users, Messages, Program Templates, and Timetable/Routine.
3. Admin edits/imports preset courses; maintains program/semester templates; imports or manages timetable slots; reviews users/messages; and uses available password management.
4. A CR may provide corrected program/semester/section schedule information to the admin, but no CR account or direct editing workflow currently exists.

### Alignment work

- Validate changes before mutating shared course templates or timetable data.
- Ensure course pickers, import previews, mode switches, and controls retain valid state and report save/delete failures.
- Parse both successful and error responses defensively, including HTML/non-JSON payloads.
- `RollRulesTab` and its frontend requests exist, but `/api/roll-rules` is not mounted by the inspected `admin_cuisb/src/index.ts`; decide whether to mount and support it or remove the unsupported UI. Do not describe it as a working current flow.

## 9. Offline and recovery transitions

| Event | Expected transition |
|---|---|
| Launch offline with cache | Render cached profile, schedule, and GPA data immediately; show cached/offline status. |
| Refresh fails with cache | Keep cached data usable; do not replace it with an empty state. |
| Authenticated preference edit offline | Persist locally, retain pending marker, and filter the UI immediately. |
| Network returns | Revalidate schedule/profile and flush pending user preferences; only clear pending after success. |
| Invalid JSON/HTML API response | Show a bounded actionable error; keep cached data; do not expose an uncaught parser exception. |
| No cache and API failure | Show a recoverable error and retry path rather than a permanent spinner. |
