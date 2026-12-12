# StudentHub — mobile UX

Judged as a phone-first app, 12 Dec 2026, against `docs/UI_Spec.md`. Desktop layout not counted (Jim: judge at phone width). Index: [README](./README.md).

## What matches the spec

- Palette and surfaces: bg `#f3f4f1`, navy `#16336d`, hero `#103274`, text `#172235` are used consistently across Today/Timetable/You.
- Radius hierarchy: no `rounded-2xl`/`rounded-3xl` left in `src/web`; primary cards `rounded-xl`, secondary `rounded-lg`, controls `rounded-md`. Bell stays circular per spec.
- Bottom nav with customisable tabs (TabBarCustomizerSheet), 44px-class touch targets on header actions, safe compact cards (`p-2.5` pattern in timetable/teacher lists).
- Today hero: uppercase status badge, countdown, room/teacher line — close to spec layout. Rest-of-day only when classes remain.
- PWA: manifest + service worker + install prompt toast; theme colour matches bg.

## Gaps vs spec / phone issues

- Loading: bare spinner on first load, multi-second picker/Save states, no skeleton. Spec wants clear loading states; cache-first render already covers returning users, first visit is the weak case.
- Bottom nav overlaps GPA form fields while scrolling; Edit-course suggestion dropdown auto-opens over fields.
- Long teacher/course text truncates with no wrap or expand (Teacher info HYBRID entry).
- Dead bell button (no handler) — spec keeps the bell, but a button that does nothing is worse than none until notifications exist.
- Sign-out has no confirmation.
- Tab state is in-memory: reload resets to Today; deep links to tabs do not exist. Spec target is Today/Timetable/You routing — currently `/` shell + state, `/gpa` and `/profile` separate routes with their own nav behaviour (Explore always visible on `/gpa`).
- Guest sees full schedule/remove controls; spec guest is local-GPA-only with a sign-in prompt on Today/Timetable/You.

## Copy issues (phone-visible)

- "No timetable configured for your program Semester ." (no programme set).
- "No quizs/mids/finals", "1 credits", "Add previous SGPA" (adds a previous semester).
- Lowercase stored name shown as-is ("jim").
- Empty GPA summary duplicates "— / —" lines.
