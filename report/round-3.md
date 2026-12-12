# StudentHub — round 3 bug hunt (12 Dec 2026)

Report only, nothing fixed yet. Index: [README](./README.md) · [work-log](./work-log.md) · [round-2](./archive/round-2.md)
Known/fixed/parked round-1/2 items not re-reported. Tests 34/34. `grade.ts` verified with test data — no bug.

Score: **High 7, Medium 16, Low 12.**

## High

### H1 OTP 5-attempt cap bypassable with parallel guesses — OPEN
- Problem: verify reads hash, compares, increments attempts only after wrong guess. Parallel requests all read same hash before 5 wrong delete it. No throttle on verify endpoints.
- Example: request reset code for victim, fire 2,000 parallel attempts — correct code in batch succeeds. Account takeover.
- Fix idea: atomically reserve attempt before comparing (`UPDATE ... attempts=attempts+1 WHERE attempts<5 RETURNING otp_hash`).

### H2 Login throttling bypassable via identifier variants — OPEN
- Problem: rate key is raw identifier, DB lookup uses normalized roll. `SP26-BCS-114`, `sp26bcs114`, `SP26.BCS.114` are separate buckets for same account. Parallel burst also passes check-then-record.
- Fix idea: canonical key (normalized roll/email or user id + IP), reserve attempt atomically.

### H3 Cache-miss login shows previous owner's data — OPEN
- Problem: owner flips to new user, data only replaced if cache exists. First login / re-login after logout → guest/previous courses shown as account's, edit saves them into account cache, real data skipped.
- Fix idea: on owner change always set data to cache or empty.

### H4 Mutation backlog writes into next account — OPEN
- Problem: queued/in-flight edits not bound to owner; sign-out warning counts only queued. Sign out, another student signs in, remaining edits execute under new session. Replace-all ops can overwrite their data.
- Fix idea: tag ops with owner, check before sending; count in-flight in warning.

### H5 GET vs POST/DELETE term disagreement — OPEN
- Problem: GET serves legacy when active term has no options; POST/DELETE use active term. Editor shows, Add/Edit/Drop 404, Restore/Reset silently no-op.
- Fix idea: one shared effective-term resolver.

### H6 Shared-only course missing from default timetable — OPEN
- Problem: course with only shared (null-section) slots never in sectioned student's defaults. Invisible unless manually Added; Reset then removes a default course.
- Fix idea: no-section legacy options are defaults for every section, or fan out per section.

### H7 Phantom "no section" choice empties timetable — OPEN
- Problem: section list includes null → `BCS-2` offered beside BCS-2A/B. Picking it → blank timetable, editor disabled.
- Fix idea: drop null choice when real sections exist.

## Medium

- **M1 Session-only sensitive actions:** change-email OTP goes to new address, no current-password proof, other sessions stay valid; set-password session-only; Google-only delete skips re-auth. Borrowed phone → lock owner out / wipe account.
- **M2 Current-password oracle unthrottled:** change-password/delete checks unlimited parallel guesses.
- **M3 Turnstile misconfig bricks OTP:** fail-closed server, but build doesn't require site key, widget no timeout. Deploy without key / blocked script → register/reset/contact dead.
- **M4 send-otp abuse:** cooldown tied to OTP row; delete row via 5 wrong guesses → resend immediately. Email-bomb / Brevo quota burn.
- **M5 Sign-out deletes retained guest data:** unconditional clear, warning doesn't mention it.
- **M6 Legacy `/profile` delete broken:** sends no password, discards error; Google-only single confirm wipes.
- **M7 Payload-cap gaps:** grade-scale/previous-semesters arrays uncapped; sync-guest repeatable accumulation, no per-user ceiling.
- **M8 Term import orphans legacy overrides:** any term options → legacy ignored for everyone; partial import empties other programmes; adds/edits vanish.
- **M9 Legacy title/credits fallback 0:** cross-programme Add shows title=code, 0 credits, name search fails.
- **M10 Legacy codes assumed uppercase:** mixed-case slot data → Add/Edit/Drop 404.
- **M11 Legacy teachers conflated:** lab instructor never set, first-seen teacher everywhere.
- **M12 No per-course undo for edit; Reset no confirmation:** one tap loses all customisations.
- **M13 Retryable failure overtaken by later edits:** queued POST, chained PUT 404 dropped silently, mark lost.
- **M14 Client/server validation mismatch:** blank previous-semester name "(optional)" → server 400 silent, entry gone, CGPA changes. Grade-scale letter >10 chars → "Saved." lies.
- **M15 Active-semester key mismatch:** profile semester selection never applies, marks can go to wrong semester.
- **M16 Portal parser cascade:** absent `-` row desyncs mobile rows; `Quizzes:` colon heading → 0 marks, 0 warnings, silent.

## Low

- **L1** PBKDF2 rehash-on-login doesn't exist; absurd stored iteration counts throw/hang.
- **L2** `login_attempts` grows forever; shared campus NAT lockout cycles.
- **L3** Runtime DDL cached failure latent 500s; uncapped credential fields.
- **L4** Stale inline sign-out confirmation persists across navigation.
- **L5** Stale override option_id silent, hides Reset.
- **L6** `ensureProgramSchedule` DDL drift vs migration 0010 — fresh DB breaks legacy overrides.
- **L7** Drop-added retry after failed refresh 404s for successful drop.
- **L8** `has_lab` without lab scheme counts theory-only, semester looks completed.
- **L9** `PUT /api/courses/:id` semester_id no ownership check, orphans course.
- **L10** GradeScaleView unsaved edits wiped by refetch.
- **L11** DecimalInput max integer-only vs portal decimal max; invalid text reverts silently.
- **L12** Malformed `aliases` JSON 500s preset-courses for everyone.

## Checked clean

Routines auth/ownership, bound params, migration 0010 schema, cross-programme add/drop/restore/reset when term agrees, Turnstile fail-closed paths, OTP serial path, login serial throttle, bodyLimit, PBKDF2 verify, inline sign-out, useData owner guard when cache exists, portal known format, scheme/previous-semester/semester-completion validation, `grade.ts`, academic IDOR except L9.
