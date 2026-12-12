# StudentHub — bugs

All reproducible on 12 Dec 2026, guest and test account. Companion: [[overview]].

## Known / by design (Jim, 12 Dec 2026)

- Explore tab is hidden on purpose — not working yet, planned to be made available later. Its placeholder cards (Tasks, Focus Timer, Resources) are not bugs.
- The course catalogue is incomplete — many courses are not listed yet. Search not finding a course is expected for now.
- Several other findings below are trade-offs Jim intentionally ignores for users; he will mark which ones.

## Dead UI

- Notifications bell does nothing (guest and logged in).
- Timetable class cards are not tappable.
- Edit timetable: "No course groups are configured for your program and semester yet." — shown even with 7 courses configured.

## Programme picker / labels

- BCS Semester 1 lists sections BCS-1A and BCS-1B twice each. Semester 2 was fine.
- Guest section label mutated from "BCS-1A" to "BCS-11A" after visiting GPA and reloading — semester concatenated into the section string.
- Teacher info header said "0 courses" above 8 entries (guest BCS-1A).
- BCS-2A Teacher info shows 6 entries for 7 courses — HYBRID merges HUM102 + HUM120.
- Avatar initials use titles: M for Ms/Mr, D for Dr.

## Catalogue data

- "MTH092-MTH092" appears as a course name (Today, timetable, Visible, GPA) with 0 credits.
- HUM120 has no day: "· Section 2A".
- "1 credits" grammar.
- Inconsistent display: timetable shows codes only, GPA names only, Visible shows both.

## Copy / spacing

- "Good morning,Jim" — missing space. Name also stored lowercase ("jim").
- "No timetable configured for your program Semester ." when no programme is set.
- "No quizs/mids/finals".
- GPA summary shows duplicated "— / —" lines when empty.
- "Add previous SGPA" button actually adds a named semester.

## GPA validation

- Entering obtained 15/10 truncated the value to 1, showed a validation message, and recalculated to 10% / F instead of rejecting or clamping cleanly.
- Lab Quiz at 0% weight is still addable.
- Edit-course suggestion dropdown auto-opens and overlaps fields.
- Bottom nav overlaps form fields while scrolling.
- Nested buttons inside expandable course rows (invalid HTML / accessibility).
- Grade Scale underlying values show float artefacts (3.660000085830689); display rounds, stored value does not.

## Auth

- Login password field enforces `minlength=8` with the browser's default message ("Please lengthen this text to 8 characters or more…"). Any account with a shorter password can never submit the form. Enforce length on sign-up only, not login.
- Sign-out has no confirmation and lands on `/auth`.

## Loading / navigation

- Programme/semester/section pickers and Save show multi-second "Loading available semesters and sections…" / "Saving…" states.
- Initial load is a bare spinner.
- No Sunday in the timetable, no week navigation.
- Reload always resets to the Today tab; unknown URLs silently redirect to `/` (no 404).
- `/gpa` bottom nav always shows Explore, even when Explore is hidden on `/`.
