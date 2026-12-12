# StudentHub — round 2 bug hunt (code only, 12 Dec 2026)

After fix-plan #1-#10 merged (PR #1), not yet deployed. Known/fixed items not repeated.
IDOR/ownership clean. grade.ts logic: no bug found.

## High
- ~~H1 OTP~~ Fixed 12 Dec 2026, commit `d14ff0c` on `muse/studenthub-round2`: register now deletes OTP on wrong guess like reset/change-email. Proper purpose+attempts columns still future work. H1 OTP brute-force oracle: register wrong OTP does not delete/count the code (reset does). Request reset OTP for victim, guess via register (400 wrong / 409 correct), recover code, reset victim password. Fix: delete on wrong guess in register now; purpose+attempts columns next.
- ~~H2 Login~~ Fixed 12 Dec 2026: dataOwnerRef guard in useData persist effect. H2 Login overwrites account offline cache with guest data (useData persist effect, no owner guard). A->B switch leaks GPA cache.
- ~~H3 Optimistic~~ Fixed 12 Dec 2026, commit `5e317a2`: 401/408/429 queued for retry in sendOrQueue and kept in flushQueue; other 4xx logged. Sync-error UI still future work. H3 Optimistic edits silently dropped on 401/4xx; no rollback/error shown.
- ~~H4 Guest~~ Fixed 12 Dec 2026, commit `093e9fc`: guest data cleared only if user declined sync or sync response ok. H4 Guest->account sync failure still clears guest data (Auth.tsx) — permanent loss.
- ~~H5 needsSection~~ Fixed 12 Dec 2026: profile save requires section (73957ff, also M18) + server returns no courses when needsSection, dropped excluded (40ecdaa). H5 needsSection returns whole catalogue as "your courses"; dropped groups linger in Visible.
- ~~H6 Cross-programme~~ Fixed 12 Dec 2026: drop with no default option deletes the added override row; 404 only if neither default nor override. H6 Cross-programme added course cannot be dropped (404); only Reset-all.
- H7 Override saved under section key schedule GET never reads; added course never appears.

## Medium (selected)
- M1 No login throttling. M2 send-otp email bombing, Turnstile fails open if secret unset.
- M3 Delete/email-change/set-password session-only, no re-auth; sessions not revoked.
- M4 sync-guest validation gaps: obtained>max, grade scale duplicates on re-sync, unchecked references.
- M5 Unbounded payloads. M6/M7 Portal import parser loses/misfiles rows then destructively replaces marks.
- M8 Decimal marks can't be typed into existing row (0.5 -> 5). M9 Scheme weights unvalidated (300% possible).
- M10 Previous-semester blank SGPA adds 0.00 semester; SGPA 99 accepted.
- M11 Ungraded course makes semester look completed; selected semester excluded from Current CGPA.
- M12-M17 Mutation ordering, refetch overwrites edits, cross-tab guest overwrite, logout discards queue / failed logout resurrects, malformed data white-screens, ensureProgramSemester stale reads.
- M18-M31 Profile section-less save, no per-course restore, clash self-count, legacy null-section slots dropped, silent fetch failures, Today hides overlapping class, removed-course race/scope, reset deletes all sections' overrides, editor enabled when needsSection, grade scale invalid saves, settings back navigation, dialog focus, profile form blank, legacy Visible empty.

## Low
Numeric/API validation gaps, client IDs 500, no global error handler, login timing enumeration, OTP griefing, dead storage layer, PBKDF2 versioning, ignored PUT fields, missing security headers, deletion leaves messages, semester bounds, a11y/UX batches, auth-check race, GPA/timetable papercuts.

## Checked clean
IDOR/ownership, SQL injection, mass assignment, auth middleware, cookies, Google OAuth, CSRF/CORS, error leakage, portal validation, grade.ts, offline queue mechanics, timetable contract.

Suggested order: H1, H2-H4, H5-H7, M6-M11, M1-M5, rest.
