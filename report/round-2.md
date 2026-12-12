# StudentHub — round 2 bug hunt (code only, 12 Dec 2026)

After fix-plan #1-#10 merged (PR #1), not yet deployed. Known/fixed items not repeated.
IDOR/ownership clean. grade.ts logic: no bug found.

## High

### H1 OTP brute-force oracle — FIXED 12 Dec 2026
- Problem: register wrong OTP did not delete/count the code (reset/change-email did). Attacker requests a reset OTP for a victim, guesses via register (400 wrong / 409 correct, unlimited), recovers the code, resets the victim's password.
- Fix: register deletes the OTP on a wrong guess, same as reset/change-email. One spot in `src/worker/routes/auth.ts`.
- Commit: `d14ff0c` on `muse/studenthub-round2`.
- Remaining: proper `purpose` + `attempts` columns on otp_codes (invalidate after 5) — future work.

### H2 Login overwrites account cache with guest data — FIXED 12 Dec 2026
- Problem: useData persist effect had no owner guard. On login, guest blob was saved into the account's offline cache before account data loaded; failed fetch then showed guest GPA as the account's. A->B account switch leaked cache the same way.
- Fix: `dataOwnerRef` tracks whose data is loaded ('guest' or userId); persist effect refuses to save into a different owner's cache. `src/web/hooks/useData.ts`.
- Commit: `833ee83`.

### H3 Optimistic edits silently dropped on 401/4xx — FIXED 12 Dec 2026
- Problem: session expires while app open -> edits look saved, server 401s, app drops them with no error/rollback. Reload loses the marks.
- Fix: 401/408/429 edits go into the offline queue and retry after sign-in (`sendOrQueue` + `flushQueue`); other 4xx logged. `src/web/hooks/useData.ts`.
- Commit: `5e317a2`.
- Remaining: visible sync-error banner — future work.

### H4 Guest data deleted on failed sync — FIXED 12 Dec 2026
- Problem: register with guest sync on -> sync-guest fails -> status unchecked, `clearGuestData()` ran anyway. Data gone from both places.
- Fix: clear guest data only if user declined sync or sync response is ok. `src/web/pages/Auth.tsx`.
- Commit: `093e9fc`.

### H5 needsSection returns whole catalogue as "your courses" — FIXED 12 Dec 2026
- Problem: no section saved -> schedule `courses` built from every option in the active term (all programmes/semesters). You tab count and Visible Courses listed the whole catalogue. Dropped courses also lingered in Visible.
- Fix (Jim's call, source first): profile save requires a section when sections exist — required select, Save disabled until picked, save-handler guard, null-section choice stays selected (`YouTab.tsx`, `StudentHub.tsx`, commit `73957ff`; also closes M18). Server guard for already-saved section-less profiles: `courses: []` when needsSection, dropped excluded (`routines.ts`, commit `40ecdaa`).

### H6 Cross-programme added course cannot be dropped — FIXED 12 Dec 2026
- Problem: Add allows any programme/semester, Drop only accepted own programme/semester -> 404. Only escape was Reset-all, wiping every override.
- Fix: drop with no default option deletes the `added` override row; 404 only if neither default nor override exists. Default/edited drop unchanged (`dropped` override). `src/worker/routes/routines.ts`.
- Commit: `9d84998`.

### H7 Override saved under section key schedule GET never reads — FIXED 12 Dec 2026
- Problem: active term exists but student's program/semester has no sections imported -> POST stores override under `section_short = "BCS-2"` (canonical no-section key from formatSectionShort), GET bound `section_short = ''`. Added course in DB but never read back; editor reported success.
- Fix: GET falls back to `formatSectionShort(program, semester, null)` instead of `''`; POST rejects a supplied section when no matching choice exists instead of accepting and ignoring it. `src/worker/routes/routines.ts`.
- Commit: `a9f2ad7`.

## Medium (selected)
- M1 No login throttling. M2 send-otp email bombing, Turnstile fails open if secret unset.
- M3 Delete/email-change/set-password session-only, no re-auth; sessions not revoked.
- M4 sync-guest validation gaps: obtained>max, grade scale duplicates on re-sync, unchecked references.
- M5 Unbounded payloads.
- ~~M7 Portal parser misfiles lab rows~~ FIXED 12 Dec 2026, commit `b2913c5`: added 'lab quizzes' + 'lab final marks' to SECTION_MAP; unknown heading-shaped lines reset section with a warning instead of inheriting previous section.
- ~~M6 Portal mobile paste loses rows~~ FIXED 12 Dec 2026, commit `3e08fa9`: mobile row emits as soon as title+obtained+max complete (was: waited for a 4th line, consuming next title, losing last row); date lines skipped; dead waitingForMobileDate removed. Import confirms before replacing marks when parse warnings exist. Tests: `tests/portal.test.ts`, 6 cases, `npm test` 14/14 passing.
- ~~M8 Decimal marks can't be typed into existing row~~ FIXED 12 Dec 2026: new DecimalInput component (local text state, commit on blur/Enter, revert+error if rejected) used for obtained, max, and scheme weights. 0.5/7.5/12.5 now type correctly. No local build available; needs visual check after deploy.
- ~~M9 Scheme weights unvalidated~~ FIXED 12 Dec 2026: validateSchemePart (0-100 each, sum 100) checked on course save for theory and lab, inline error. Tests tests/scheme.test.ts; npm test 22/22.
- ~~M10 Previous-semester form~~ FIXED 12 Dec 2026, commit `2f1e07b`: validatePreviousSemester in src/shared/previousSemester.ts (empty checked before Number(), SGPA 0-4.00, inline error). Tests tests/previous-semester.test.ts; npm test 18/18.
- ~~M11 Ungraded course makes semester look completed~~ FIXED 12 Dec 2026, commit `71a3d4d`: classifySemesters in src/shared/semesterCompletion.ts (completed = has courses, every course graded, none provisional); Current CGPA = completed semesters regardless of selection, Provisional = all semesters + badge when incomplete courses exist. grade.ts untouched. Tests tests/semester-completion.test.ts; npm test 26/26.
- M12-M17 Mutation ordering, refetch overwrites edits, cross-tab guest overwrite, logout discards queue / failed logout resurrects, malformed data white-screens, ensureProgramSemester stale reads.
- M18-M31 Profile section-less save, no per-course restore, clash self-count, legacy null-section slots dropped, silent fetch failures, Today hides overlapping class, removed-course race/scope, reset deletes all sections' overrides, editor enabled when needsSection, grade scale invalid saves, settings back navigation, dialog focus, profile form blank, legacy Visible empty.

## Low
Numeric/API validation gaps, client IDs 500, no global error handler, login timing enumeration, OTP griefing, dead storage layer, PBKDF2 versioning, ignored PUT fields, missing security headers, deletion leaves messages, semester bounds, a11y/UX batches, auth-check race, GPA/timetable papercuts.

## Checked clean
IDOR/ownership, SQL injection, mass assignment, auth middleware, cookies, Google OAuth, CSRF/CORS, error leakage, portal validation, grade.ts, offline queue mechanics, timetable contract.

Suggested order: H1, H2-H4, H5-H7, M6-M11, M1-M5, rest.
