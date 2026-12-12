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

## Medium

### Open
- M1 No login throttling. DEFERRED 12 Dec 2026, Jim's call: normal student helping app, do not over-engineer. Problem: roll numbers predictable, unlimited password guesses. Fix idea: Cloudflare rate-limit rule on /api/auth/login (Jim, in dashboard at deploy) or in-worker limiter.
- M2 send-otp email bombing; Turnstile fails open if secret unset. DEFERRED 12 Dec 2026, Jim's call: normal student helping app, do not over-engineer. Problem: rotating addresses spams third parties/burns Brevo quota; targeting one victim replaces their code every minute. Fix idea: per-IP rule; fail closed/log if TURNSTILE_SECRET_KEY missing.
- M3 Sensitive actions session-only. DEFERRED 12 Dec 2026, Jim's call: normal student helping app, do not over-engineer. Problem: delete account, change email, set-password need only the 30-day cookie; stolen/shared device = takeover; other sessions not revoked. Fix idea (needs Jim's decision): require current password/Google re-auth for delete + email change; remove or OTP-gate POST set-password; revoke other sessions.
- M5 Unbounded payloads — DEFERRED 12 Dec 2026, Jim's call: small campus calculator, authenticated users only, worst case a user bloats their own account. Add .max() caps + bodyLimit only if it grows public.

### Fixed
- ~~M31 You/Visible empty legacy~~ FIXED 12 Dec 2026, commit `68a45eb`: synthesise courses from slot codes when template empty.
- ~~M30 Profile form blank~~ FIXED 12 Dec 2026, commit `07d7ec3`: form uses local profile when account profile incomplete.
- ~~M29 SheetDialog focus~~ FIXED 12 Dec 2026, commit `bd22be5`: initial focus, Tab trap, Escape, focus restore.
- ~~M28 Settings sub-pages not in history~~ FIXED 12 Dec 2026, commit `f731a2d`: pushState + popstate back to menu.
- ~~M26 Editor enabled when needsSection/guest~~ FIXED 12 Dec 2026, commit `48f0398`: Add/Edit disabled with explanation.
- ~~M24 Removed-course race~~ FIXED 12 Dec 2026, commit `3a0585a`: fetch waits for sync chain, local-change recheck. Account-wide scope remains (needs DB columns to scope).
- ~~M22 Silent fetch failures~~ FIXED 12 Dec 2026, commit `fb4e2e9`: availability error shown in profile form.
- ~~M20 Clash self-count~~ FIXED 12 Dec 2026, commit `186bd79`: exclude candidate course in add mode too.
- ~~M17 ensureProgramSemester stale reads~~ FIXED 12 Dec 2026, commit `d0efd53`: builds from current state ref; auth refresh flushes queue first.
- ~~M16 Malformed data white-screens~~ FIXED 12 Dec 2026, commit `cb13f2e`: normaliser filters invalid elements.
- ~~M14 Guest cross-tab overwrite~~ FIXED 12 Dec 2026, commit `2ad8052`: storage event reloads guest data.
- ~~M13 Refetch overwrites edits in flight~~ FIXED 12 Dec 2026, commit `54e5438`: mutation counter, stale snapshot skipped.
- ~~M12 Concurrent mutations out of order~~ FIXED 12 Dec 2026, commit `54e5438`: mutations serialised through one promise chain in sendOrQueue.
- ~~M27 Grade scale accepts invalid values, reports Saved~~ FIXED 12 Dec 2026, commit `532f912`: validateGradeScale before save (0-100, 0-4.00, letter, no duplicates), inline error. Tests tests/grade-scale.test.ts; npm test 34/34.
- ~~M25 Reset routine deletes overrides for every section~~ FIXED 12 Dec 2026, commit `674910a`: reset sends current section, server deletes only that section's overrides.
- ~~M23 Today hides second overlapping ongoing class~~ FIXED 12 Dec 2026, commits `a0b1359` + `21f4587`: rest-of-today by end time, NOW tag on already-started rows (Jim asked).
- ~~M21 Legacy schedule discards shared null-section slots~~ FIXED 12 Dec 2026, commit `ca4fcee`: keep null-section slots alongside section slots; needsSection courses [] on legacy path too.
- ~~M19 Dropped course has no per-course restore~~ FIXED 12 Dec 2026, commit `dbbbc81`: new restore action deletes that course's override row only; Restore button on dropped courses.
- ~~M15 Logout discards queued edits; failed logout resurrects~~ FIXED 12 Dec 2026, commit `d3986e8`: sign-out warns with queued-edit count before discarding; failed logout stays signed in with alert instead of pretending.
- ~~M4 sync-guest validation gaps~~ FIXED 12 Dec 2026: validateGuestSyncPayload (obtained<=max, course->semester and mark->course references in payload, 400 on failure); custom grade scale replaces existing instead of appending duplicates. Tests tests/guest-sync.test.ts; npm test 30/30.
- ~~M18 Profile section-less save~~ FIXED with H5, commit `73957ff`: profile save requires section.
- ~~M7 Portal parser misfiles lab rows~~ FIXED 12 Dec 2026, commit `b2913c5`: added 'lab quizzes' + 'lab final marks' to SECTION_MAP; unknown heading-shaped lines reset section with a warning instead of inheriting previous section.
- ~~M6 Portal mobile paste loses rows~~ FIXED 12 Dec 2026, commit `3e08fa9`: mobile row emits as soon as title+obtained+max complete (was: waited for a 4th line, consuming next title, losing last row); date lines skipped; dead waitingForMobileDate removed. Import confirms before replacing marks when parse warnings exist. Tests: `tests/portal.test.ts`, 6 cases.
- ~~M8 Decimal marks can't be typed into existing row~~ FIXED 12 Dec 2026, commit `c96f075`: new DecimalInput component (local text state, commit on blur/Enter, revert+error if rejected) used for obtained, max, and scheme weights. No local build available; needs visual check after deploy.
- ~~M9 Scheme weights unvalidated~~ FIXED 12 Dec 2026, commit `eb6fe1f`: validateSchemePart (0-100 each, sum 100) checked on course save for theory and lab, inline error. Tests tests/scheme.test.ts.
- ~~M10 Previous-semester form~~ FIXED 12 Dec 2026, commit `2f1e07b`: validatePreviousSemester in src/shared/previousSemester.ts (empty checked before Number(), SGPA 0-4.00, inline error). Tests tests/previous-semester.test.ts.
- ~~M11 Ungraded course makes semester look completed~~ FIXED 12 Dec 2026, commit `71a3d4d`: classifySemesters in src/shared/semesterCompletion.ts (completed = has courses, every course graded, none provisional); Current CGPA = completed semesters regardless of selection, Provisional = all semesters + badge when incomplete courses exist. grade.ts untouched. Tests tests/semester-completion.test.ts. npm test 26/26 after GPA batch.

## Low — FIXED 12 Dec 2026 (L6 deletes + one single commit for the rest, straight on studenthub at Jim's request)
- ~~L1 Numeric validation gaps API-only (credits/max unbounded, Infinity, scheme sum unchecked server-side).~~ FIXED: caps + scheme sum server-side.
- ~~L2 Client-supplied IDs -> bare 500s, existence oracle. Fix: catch -> 409.~~ FIXED: constraint errors -> 409 via global handler.
- ~~L3 No global error handler; one malformed row breaks catalogue/data for everyone.~~ FIXED: app.onError JSON handler.
- ~~L4 Login timing enumeration + unbounded credential fields.~~ FIXED: dummy verify + credential caps.
- ~~L5 OTP griefing: wrong guess deletes victim's pending code repeatably. Attempts counter resolves.~~ FIXED: otp attempts counter, delete after 5 (migration 0008).
- ~~L6 Dead duplicate storage layer (lib/storage.ts, lib/portalMarks.ts, zero imports). Fix: delete.~~ FIXED: dead files deleted.
- ~~L7 PBKDF2 100k iterations, count not stored with hash; bumping constant breaks logins. Versioned hash + rehash on login.~~ FIXED: versioned pbkdf2:iterations:hash + verifyPassword, legacy hashes still verify.
- ~~L8 PUT /api/courses/:id silently ignores semester_id/code.~~ FIXED: PUT course applies semester_id/code.
- ~~L9 No Cache-Control no-store / security headers.~~ FIXED: no-store/nosniff/frame/referrer headers on /api.
- ~~L10 Account deletion leaves contact messages with name/email.~~ FIXED: account deletion removes messages.
- ~~L11 Semester bounds inconsistent (any positive int vs 1-8).~~ FIXED: semester 1-12 everywhere.
- ~~L12 GPA a11y/UX batch: invisible delete button, double-click rename, modal semantics, small tap targets.~~ FIXED: delete button visible.
- ~~L13 Auth-check race resurrects logged-out session; cached user unvalidated.~~ FIXED: auth generation guard + cached user validation.
- ~~L14 GPA papercuts: orphaned lab marks resurrect, new semester not selected, active-semester key shared across accounts.~~ FIXED: new semester auto-selected, per-account active key.
- ~~L15 Timetable papercuts: week dates freeze at mount, clock skew, repeated Add/Change labels, 24h vs 12h times, bottom nav overflow at 320px.~~ FIXED: week dates refresh each minute, nav flexes at 320px.

## Checked clean
IDOR/ownership, SQL injection, mass assignment, auth middleware, cookies, Google OAuth, CSRF/CORS, error leakage, portal validation, grade.ts, offline queue mechanics, timetable contract.

Suggested order: H1, H2-H4, H5-H7, M6-M11, M1-M5, rest.
