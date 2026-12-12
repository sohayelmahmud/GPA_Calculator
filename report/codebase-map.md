# StudentHub — codebase map

`studenthub` branch, read 12 Dec 2026. Index: [README](./README.md).

## Layout

```
src/
  shared/    grade.ts (pure calc), types.ts, cuiCourses.ts (bundled catalogue), rollValidation.ts
  utils/     portalMarksParser.ts (import marks from portal text)
  web/       React SPA
    App.tsx  routes + cached-user session bootstrap
    pages/   StudentHub.tsx (shell), Auth.tsx, Dashboard/GpaPage/Profile (re-exports)
    hooks/   useData.ts (GPA cache + offline mutation queue)
    lib/     studentHubApi.ts (schedule/profile cache, pending-sync), storage.ts, portalMarks.ts
    components/
      Layout.tsx, TurnstileWidget.tsx
      gpa/           Dashboard, CourseCards, CourseForm, StatCards, Profile, GpaPageLayout
      student-hub/   ExploreTab, FloatingInstallToast, shared.tsx
        nav/         BottomNavBar, SheetDialog, TabBarCustomizerSheet
        schedule/    TodayTab, TimetableTab (incl. options editor)
        settings/    SettingsMenu, AccountSecurityView, ContactView, GradeScaleView, PrivacyView, TermsView
        you/         YouTab, TeacherInfoPage, VisibleCoursesPage
  worker/    Cloudflare Worker (Hono)
    index.ts         mount routes, SPA fallback
    middleware/      auth.ts (session cookie, public prefixes)
    routes/          auth.ts, academic.ts, routines.ts, presetCourses.ts
    utils/           crypto.ts (PBKDF2, OTP, Brevo, Turnstile), programSchedule.ts (runtime DDL)
migrations/  0001–0007 (see database-code.md)
scripts/     import-routine-data.mjs, seed-routine.mjs
public/      sw.js, manifest.webmanifest, icons/
docs/        PRD, TRD, Schema, AppFlow, Plan, UI_Spec, IDEA (original calculator spec)
report/      this folder
```

## API routes

Public (no session): `POST /api/auth/send-otp`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/reset-password`, `POST /api/auth/logout`, `GET /api/auth/google`, `GET /api/auth/google/callback`, `POST /api/contact`, `GET /api/preset-courses`, `GET /api/studenthub/availability`, `GET /api/studenthub/schedule` (overrides applied when a session cookie is present).

Authenticated: `GET /api/auth/me`, `GET /api/auth/security`, `PUT /api/auth/email`, `PUT /api/auth/password`, `PUT /api/auth/password/set`, `POST /api/auth/set-password`, `PUT /api/auth/profile`, `PATCH /api/user/academic-profile`, `DELETE /api/account` (defined twice — auth.ts wins), `GET /api/data`, `POST /api/semesters/ensure-program`, `POST/PUT/DELETE /api/semesters[/:id]`, `POST/PUT/DELETE /api/courses[/:id]`, `POST/PUT/DELETE /api/marks[/:id]`, `PUT/DELETE /api/grade-scale`, `PUT /api/previous-semesters`, `POST /api/sync-guest`, `GET /api/export`, `GET/PUT /api/user/removed-courses`, `POST/DELETE /api/studenthub/routine-overrides`.

## Data flow

- Launch: cached user + cached schedule/profile/GPA render immediately; `GET /api/auth/me` revalidates in background; 401 clears cache, network error keeps it.
- Schedule: `GET /api/studenthub/schedule?program&semester&section` → options model when an active term with options exists, else legacy template/slots. Response carries courses, slots, all term options, groups with override status, section choices, needsSection.
- GPA mutations: optimistic local state + queued ops (`gpa_calc_queue_<userId>`) flushed to REST endpoints; guest data in `gpa_calc_guest_v1`, transferred on registration via `/api/sync-guest`.
- Removed courses / academic profile: local-first with pending-sync flags, PUT/PATCH when online.
- Grade calculation is client-side only (`src/shared/grade.ts`); server stores rows, never computes grades.

## localStorage keys (preserve)

`gpa_calc_auth_user_v1`, `gpa_calc_guest_v1`, `gpa_calc_user_<id>`, `gpa_calc_queue_<id>`, `studenthub_academic_profile_v1`, `studenthub_install_dismissed_v1`, `studenthub_app_installed_v1`, plus schedule/dropped-course keys from `studentHubApi.ts`.
