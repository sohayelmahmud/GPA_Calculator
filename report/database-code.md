# StudentHub — database & code structure

Observed from the outside, 12 Dec 2026 — no code was read. Companion: [[overview]], [[bugs]].

## What the data model looks like

- Users: name (stored lowercase, "jim"), email, roll number, hashed password, optional Google sign-in.
- Programmes / semesters / sections: BAI, BCS, BCT, BDS, BSE × semesters 1–8 × sections.
- Course catalogue: code, name, credit hours split theory+lab (e.g. 4(3+1)).
- Timetable entries: day, time, room, teacher, class/lab.
- Teachers: name, email, office, consultation hours.
- User course visibility, including a dropped state.
- GPA: semesters → courses → assessments (assignments/quizzes/mid/final) with weightings, theory and lab separately.
- Privacy policy states Cloudflare hosting/database, Brevo for email codes, guest data in local storage — consistent with Workers + D1/KV.
- No IDs in URLs; routing is only `/`, `/gpa`, `/auth` — a SPA with in-memory tab state.

## Signs the data layer needs guardrails

- Duplicate sections (BCS-1A/BCS-1B twice) → no unique constraint on (programme, semester, section).
- "MTH092-MTH092" as a course name with 0 credits → catalogue seed/import accepts bad rows silently.
- Grade point stored as 3.660000085830689 → floats persisted without rounding.
- Duplicate course allowed in one GPA semester → no unique constraint on (user, semester, course).
- "BCS-11A" label → semester and section concatenated as strings somewhere instead of kept as separate fields.
- Teacher info "0 courses" above 8 entries → count stored or computed separately from the list it labels.

## Keeping the database manageable

- Put unique constraints in the schema, not just the UI: (programme, semester, section), (user, GPA semester, course code), course code as primary key in the catalogue.
- Validate seed/import data with a script before it lands: every course has a name ≠ code, credits > 0, a day or an explicit "hybrid/no fixed day" flag. Fail loudly on bad rows instead of shipping them.
- Store grade points as integer hundredths (366) or round to 2 decimals on write. Same for percentages and SGPA/CGPA — compute from integers, format at display.
- Keep semester and section as separate fields everywhere; build labels like "BCS-2A" only at display time.
- Derive counts from the list being shown (`list.length`), never from a separate counter that can drift.
- Migrations + seed files in the repo, versioned, so the catalogue can be rebuilt from scratch. Foreign keys on; index user-owned tables by user id.
- Keep the dropped-course pattern (visibility flag, not deletion) — it already works well. Apply the same soft-state idea elsewhere instead of hard deletes.
- One display format for courses everywhere: "CSC241 · Object Oriented Programming". Timetable codes-only and GPA names-only will keep confusing users and future code.

## Keeping the code manageable

- Real routes for tabs (`/today`, `/timetable`, `/explore`, `/you`) so reload, back button and deep links work; add a 404 page instead of silently redirecting unknown paths to `/`.
- One shared course-search component for GPA and Timetable (see [[course-search]]) — two implementations already behave differently.
- Validate on both sides: client for fast feedback, server as the source of truth (marks obtained ≤ total, weightings sum to 100, no duplicate course). Never fail silently — every rejected action returns a message the UI shows.
- Remove `minlength=8` from the login form; enforce password rules on sign-up/reset only.
- Guest → account migration: on sign-in, offer to import local-storage guest data (programme, GPA semesters) instead of dropping it.
- Onboarding: an account with no programme should be prompted to pick one, not left on empty screens.
- Hide unfinished UI behind a feature flag until it works — dead buttons read as bugs. (Explore tab already does this: hidden by design until ready. The notifications bell does not.)
- Cache programme/semester/section lists client-side after first fetch; they rarely change and currently cost multi-second waits.
- A short smoke-test checklist for the critical flows (sign up, pick programme, drop/restore course, add GPA course, enter marks, sign out/in) run before each deploy would catch most of [[bugs]].
