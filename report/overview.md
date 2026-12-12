# StudentHub — overview report

Explored 12 Dec 2026, as guest and signed in with the test account. Judged as a phone-first app.

Companion reports: [[bugs]], [[course-search]], [[mobile-ux]], [[database-code]].

## What it is

- Single-page app at `/` with bottom tabs: Today / Timetable / Explore / You.
- `/gpa` — GPA & Marks Calculator. `/auth` — Login / Create Account / Forgot password.
- Everything else is in-app panels: Settings, Grade Scale, Account & security, Contact, Terms, Privacy, Teacher info, Visible courses, Edit tabs, programme changer, Add/Edit timetable sheets.
- No landing page. Guests land straight in the app and can use almost everything.

## What works well

- Today: next class with a correct countdown, rest-of-day list.
- Timetable Mon–Sat with real data — times, rooms, teachers, class/lab.
- Programme picker (BAI/BCS/BCT/BDS/BSE, semesters 1–8, sections). Saving auto-populates timetable, Visible courses, Teacher info and the GPA semester.
- Visible courses Drop/Restore works and updates the timetable.
- Teacher info expands: email, office, consultation hours, "Email teacher".
- GPA: add semester/course, theory+lab assessment breakdown (assignments/quizzes/mid/final), marks entry, import marks, grade scale thresholds. SGPA/CGPA maths verified: 8/10 = 80% = A− (3.66).
- Auth: email or roll number + password, Google sign-in, sign-up, forgot-password email OTP. Session persists after reload. Sign-out works.
- Guest data persists in local storage and reappears after sign-out.

## Weak spots (detail in the other files)

- Dead UI: notifications bell does nothing; timetable class cards are not tappable. (Explore tab is hidden by design — not ready yet, planned for later. Jim, 12 Dec 2026.)
- Edit timetable and timetable "Add a course" are dead ends — see [[course-search]].
- Guest data does not carry into the account on sign-in, and an account with no programme gets no onboarding prompt.
- Catalogue data quality: duplicate sections, "MTH092-MTH092" as a course name, 0-credit courses.
- No real routes for tabs: reload always resets to Today, no deep links, unknown paths silently redirect to `/` with no 404.

## Priority fixes

1. Fix timetable Add-a-course search (include dropped/non-added courses, correct the empty message).
2. Remove or implement the dead notifications bell.
3. Fix duplicate sections in the programme picker and the "BCS-11A" section label.
4. Clean catalogue data: MTH092 name/credits, HUM120 missing day.
5. Prevent duplicate courses in a GPA semester; replace silent failures with validation messages.
6. Give tabs real routes; add a 404 page.
7. Onboarding when an account has no programme; offer to import guest data on sign-in.

## Test data left behind

- Test account programme was set to BCS, Semester 2, section BCS-2A (it had none) — still set.
- CSC102 was dropped in Visible courses, then restored. A duplicate OOP course added in GPA was deleted. A guest test GPA semester was created and deleted.
- No other pre-existing data was changed. Signed out at the end.
