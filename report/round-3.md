# StudentHub — round 3 bug hunt, updated 12 Dec 2026

Report only, nothing fixed in this pass. Index: [README](./README.md) · [work-log](./work-log.md) · [round-2](./archive/round-2.md)
Re-verified against current `studenthub` source (migrations 0001–0012, PWA install card, new shared validators). Tests 37/37. `grade.ts` clean.
H1/H2: owner decision 12 Dec 2026 — skip entirely, not a bank account. Marked WON'T-FIX, not re-analysed.

Score: **High 7** (3 OPEN, 2 PARTIAL, 2 WON'T-FIX) · **Medium 16** (11 OPEN, 5 PARTIAL) **+ 2 NEW** · **Low 12** (9 OPEN, 2 PARTIAL, 1 FIXED) **+ 7 NEW**.

## High

### H1 OTP 5-attempt cap bypassable with parallel guesses — WON'T-FIX
Owner decision 12 Dec 2026: skip entirely.

### H2 Login throttling bypassable via identifier variants — WON'T-FIX
Owner decision 12 Dec 2026: skip entirely.

### H3 Cache-miss login shows previous owner's data — FIXED 12 Dec 2026 (login always replaces data, cache or empty)
`useData.ts` login effect still only `if (cached) setData(cached)`; no empty reset on owner change. Owner guard stops the persist effect, but the previous blob still displays, an edit in that window saves it into the new account's cache, and the mutation-count guard then skips the real fetch result.

### H4 Mutation backlog writes into next account — FIXED 12 Dec 2026 (edits owner-bound; account switch parks them in owner queue)
`QueuedOp` still has no owner tag; stored queue is per-user keyed, but in-flight `mutationChainRef` closures and a running `flushQueue` loop execute under whatever session is current after sign-out/in. Sign-out warning (`SettingsMenu.tsx`) still counts only stored queue, not in-flight.

### H5 GET vs POST/DELETE term disagreement — FIXED 12 Dec 2026 (shared resolveEffectiveTerm in availability/schedule/POST/DELETE)
GET now synthesises legacy options (`loadLegacyOptions`, `effectiveTerm`) when no term/options. POST/DELETE still use `activeTerm ?? LEGACY_TERM`: active term existing with zero options → GET legacy, POST/DELETE active term → Add/Edit/Drop 404, Restore/Reset no-op. Section choices also resolved against different terms.

### H6 Shared-only course missing from default timetable — FIXED 12 Dec 2026 (shared-only options are defaults for every section, GET + POST)
Shared (null-section) slots now merge into matching section options in `loadLegacyOptions`. A course with only shared slots still gets a no-section option (`BCS-2`), which the defaults filter (`sectionShort === BCS-2A`) excludes — invisible unless manually Added.

### H7 Phantom "no section" choice empties timetable — FIXED 12 Dec 2026 (no-section choice dropped when real sections exist)
`getSectionChoices` legacy path still returns the null-section row as `BCS-2` beside BCS-2A/B; picking it gives blank timetable, editor disabled. No filtering when real sections exist.

## Medium

- **M1 Session-only sensitive actions — OPEN:** `PUT /api/auth/email` needs only OTP to the new address, no current-password proof, other sessions stay valid; `POST /api/auth/set-password` session-only, no OTP; Google-only delete skips re-auth (`auth.ts`).
- **M2 Current-password oracle unthrottled — OPEN:** change-password and delete-account verify with no throttle or attempt cap.
- **M3 Turnstile misconfig bricks OTP — FIXED 12 Dec 2026 (10s load timeout + visible error, missing-key message; server still fail-closed):** server fails closed, widget polls forever with no timeout/error state, build doesn't require the site key; missing key or blocked script kills register/reset/contact silently.
- **M4 send-otp abuse — OPEN:** cooldown still tied to the OTP row's expiry; deleting the row via 5 wrong guesses allows immediate resend. Email-bomb / Brevo quota burn.
- **M5 Sign-out deletes retained guest data — FIXED 12 Dec 2026 (logout no longer clears guest data):** `App.tsx` `handleLogout` still calls `clearGuestData()` unconditionally; warning mentions only queued edits.
- **M6 Legacy `/profile` delete broken — FIXED 12 Dec 2026 (password prompt + server error shown):** `Profile.tsx` sends no password (password accounts always fail, server message discarded for a generic error); Google-only account wipes on a single `confirm()`.
- **M7 Payload-cap gaps — FIXED 12 Dec 2026 (grade-scale max 30, previous-semesters max 20; sync-guest repeatability left):** sync-guest payload now capped (20/200/2000/20/30) and grade-scale re-sync replaces. But `PUT /api/grade-scale` and `PUT /api/previous-semesters` arrays still uncapped (256 KB body limit only), and sync-guest is repeatable with fresh IDs — no per-user ceiling.
- **M8 Term import orphans legacy overrides — OPEN:** any active-term options switch GET to the term model for everyone; programmes not yet imported get empty defaults and legacy overrides/adds vanish.
- **M9 Legacy title/credits fallback 0 — FIXED 12 Dec 2026 (built-in catalogue fallback, e.g. MTH092):** `loadLegacyOptions` now fills title/credits/aliases from `preset_courses`, then template JSON. Course in neither still shows title=code, 0 credits, name search fails.
- **M10 Legacy codes assumed uppercase — FIXED 12 Dec 2026 (codes/program normalised uppercase in legacy + term loaders, UPPER() in SQL lookups):** preset lookup uppercases, but template-info key and option `courseCode` keep raw DB case while POST uppercases the request code — mixed-case slot data still 404s Add/Edit/Drop and loses template title/credits.
- **M11 Legacy teachers conflated — FIXED 12 Dec 2026 (lab slots set labInstructor):** `loadLegacyOptions.addSlot` only ever sets `theoryInstructor` (first teacher seen); `labInstructor` never set, so lab slots show the theory/first teacher.
- **M12 No per-course undo for edit; Reset no confirmation — PARTIAL, Reset confirm FIXED 12 Dec 2026 (restore buttons not built):** per-course Restore exists in API and UI, but UI only offers it for `dropped` groups — edited/added courses have no restore-to-default button. Reset still one tap, no confirmation.
- **M13 Retryable failure overtaken by later edits — FIXED 12 Dec 2026 (chained edits queue behind queued failure):** direct sends are serialised by `mutationChainRef`, but a retryable failure is enqueued after the fact while the already-chained next edit (e.g. PUT on a not-yet-created mark) runs immediately, 404s, and is dropped silently.
- **M14 Client/server validation mismatch — FIXED 12 Dec 2026 (default semester name, letter max 10 client-side):** previous-semester name is "(optional)" in UI, blank name still sent and rejected by server `min(1)`; the 4xx is dropped by `sendOrQueue` with only a console error, entry vanishes on refetch. `validateGradeScale` has no letter-length check vs server `max(10)`; "Saved." shows immediately regardless.
- **M15 Active-semester key mismatch — FIXED 12 Dec 2026 (per-owner key unified):** `useData.selectSemester` writes `gpa_calc_active_semester_v1` and fires an event nobody listens to; `Dashboard.tsx` reads `gpa_calc_active_semester_v1_<userId|guest>`. Profile programme/semester selection still never applies to GPA.
- **M16 Portal parser cascade — FIXED 12 Dec 2026 (colon-suffixed headings recognised, test added; missing `-` row still warns):** unknown headings and incomplete rows now warn instead of silently misfiling. But `Quizzes:` (colon) still isn't recognised as a heading — rows under it are skipped or inherit the previous section with no warning; a missing `-` row still desyncs the mobile title/obtained/max cycle (now with warnings).

- **NEW M17 Service worker sticks broken deploys to devices — FIXED 12 Dec 2026 (cache v4, stale-while-revalidate, update check + reload on controller change):** cache-first for non-navigation GETs with hardcoded cache name (`studenthub-shell-v1`; `public/sw.js` not in snapshot, behaviour confirmed live 12 Dec) and `main.tsx` registers with no update check or reload on controller change. A bad deploy (e.g. JS served as octet-stream) is served from cache indefinitely under the same asset URL. Needs cache-version bump per shell deploy.
- **NEW M18 Removed-courses sync not owner-bound — FIXED 12 Dec 2026 (owner check before PUT):** `syncRemovedCourses` chain in `StudentHub.tsx` PUTs the full removed list with no owner check — sign out/in during the chain and the previous account's list overwrites the next account's. Same class as H4.

## Low

- **L1 OPEN** — No rehash-on-login; `verifyPassword` trusts the stored iteration count unbounded (`crypto.ts`) — absurd stored value hangs/throws on login.
- **L2 OPEN** — `login_attempts` rows never cleaned up; key includes IP, so shared campus NAT still cycles lockouts per account+IP.
- **L3 PARTIAL** — `ensureProgramSchedule` promise now cleared on failure. But OTP-attempts/login-attempts runtime DDL promises swallow errors and cache forever: one transient failure means every later wrong-OTP/login path 500s. Login password field still uncapped (`min(1)`, no max).
- **L4 FIXED 12 Dec 2026 (confirm reset on settings navigation) — was OPEN:** — `confirmingLogout` in `SettingsMenu.tsx` never reset on sub-page navigation; return to menu and the button is still armed "Confirm sign out".
- **L5 FIXED 12 Dec 2026 (stale override keeps status + hasOverrides flag, Reset reachable)** — Stale override `option_id` silently falls back to default with status `default`; `hasOverrides` false, so Reset stays hidden and the stale row is unreachable from UI.
- **L6 OPEN** — `ensureProgramSchedule` runtime DDL still creates pre-0010 overrides table (FK to `routine_terms`/`routine_options`, semester 1–8) vs migration 0010 (no FKs, 1–12). Fresh DB: legacy overrides (`term='legacy'`) violate FK.
- **L7 FIXED 12 Dec 2026 (drop idempotent success) — was OPEN:** — Drop-added deletes the override row; retry after a failed refresh finds no override and 404s for a drop that already succeeded.
- **L8 FIXED 12 Dec 2026 (has_lab without lab scheme stays provisional, test added)** — `has_lab` with no lab scheme: `grade.ts` counts theory-only, non-provisional when theory complete; `isSemesterCompleted` then calls the semester finished.
- **L9 FIXED 12 Dec 2026 (semester ownership check on PUT course) — was OPEN:** — `PUT /api/courses/:id` still doesn't ownership-check `semester_id` (POST does); course can be moved into another user's/nonexistent semester and orphaned.
- **L10 FIXED 12 Dec 2026 (dirty guard on grade-scale edits) — was OPEN:** — `GradeScaleView` `useEffect` overwrites local edits on every `data.gradeScale` identity change, including background refetch.
- **L11 FIXED 12 Dec 2026 (decimal max allowed add + edit) — was PARTIAL:** — Invalid max now shows a field error instead of silent revert. Max still integer-only in add and edit vs portal decimal max values.
- **L12 FIXED** — `parseAliases` in `presetCourses.ts` (and `parsePresetAliases` in `routines.ts`) try/catch malformed `aliases` JSON and return `[]`.

- **NEW L13 FIXED 12 Dec 2026 (prompt refire clears installed flag)** — `appInstalled` flag is permanent: uninstall the PWA and the You install card + toast never return; `beforeinstallprompt` handler also `preventDefault()`s before the flag check, suppressing the browser's own prompt too.
- **NEW L14 FIXED 12 Dec 2026 (prompt captured at app load in studentHubApi)** — `beforeinstallprompt` listener lives only in `StudentHub.tsx`; landing first on `/gpa` or `/auth` misses the event, install card falls back to manual steps until a reload on `/`.
- **NEW L15 FIXED 12 Dec 2026 (templateCourses try/catch)** — Malformed `courses_json` 500s preset-courses for everyone: `templateCourses` in `presetCourses.ts` does unguarded `JSON.parse` (L12's sibling, one table over).
- **NEW L16 FIXED 12 Dec 2026 (onClose ref, scroll lock)** — `SheetDialog` focus effect depends on `onClose` identity; callers pass inline arrows, so any parent re-render re-runs it — focus jumps back to the first element and the "opener" becomes an element inside the dialog. No background scroll lock.
- **NEW L17** — Migrations 0010/0012 rebuild tables with `INSERT ... SELECT *` (column-order fragile); 0012 drops `routine_options` while `routine_option_slots` FK-cascades from it — safe only while FK enforcement is off during migration.
- **NEW L18 FIXED 12 Dec 2026 (client cap aligned to 5)** — `validateGradeScale` caps grade_point at 4.00 while server allows 5; a scale saved via API/guest-sync with >4 points can't be re-saved from the UI.
- **NEW L19** — `SettingsMenu` hand-rolled history: `pushedPagesRef` decrements on any `popstate` and page is set from `event.state.settingsPage` even for router navigations while mounted — browser-back can desync settings page vs URL.

Note, not counted: install card and floating toast can both show on the You tab (duplicate Install buttons). Owner decision 12 Dec 2026: keep the toast.

## Checked clean

Routines auth/ownership, bound params, migration 0010 schema, cross-programme add/drop/restore/reset when term agrees, Turnstile fail-closed paths, OTP serial path, login serial throttle, bodyLimit (256 KB), PBKDF2 verify, inline sign-out, useData owner guard when cache exists, portal known format, scheme/previous-semester/semester-completion validation, `grade.ts`, academic IDOR except L9, preset aliases parsing, install-card detection (standalone + iOS standalone + phone UA; hidden completely when installed, per owner), tests 37/37.

## Live website check (12 Dec 2026, ~14:41 PKT, read-only)

App renders, reload-safe, bell opens "No notifications yet" panel, timetable editor live with options/clash warnings, settings clean. No data changed; signed out at end.

- **LIVE-1 You tiles inconsistent:** first signed-in open showed six tiles (Teacher info, Visible courses, GPA, Appearance, Notifications, Sign out); later (after /gpa, reload, fresh sign-in) only Teacher info + Visible courses remained — sign-out only via Settings. Persisted across re-observation.
- **LIVE-2 Today hero misleading:** Saturday classes ended 14:30, at 14:42 hero said "NO CLASSES" (only the small "No classes remain today" is accurate); no next-day preview.
- **LIVE-3 GPA data:** MTH092 listed with code as name, 0 credits; summary all "—", no previous semesters in Semester 2; OOP Lab "Quiz 0%" weighting; title truncation.
- **LIVE-4 Editor markers missing:** Change offers current section with "Switch" and no current marking; Add lists enrolled courses with no enrolled marker. Catalogue copy: CSC210/CSC410 both "Professional Practices", "Advance Database Systems", inconsistent capitalisation.
- **LIVE-5 Unlabelled duplicates:** Thu OOP / Fri BIO310 twice (theory/lab) with no Lab label; Fri first BIO310 has "(Class)" suffix; Wed = Sat identical.
- **LIVE-6 /gpa reload highlights Explore** in bottom nav, not GPA/You.
- **LIVE-7 Guest:** Add/Edit disabled with no explanation; timetable silently defaults BCS-1A.

## Live UX batch + final sweep (12 Dec 2026)

- You-tab tiles: always four (Teacher info, Visible courses, GPA calculator, Settings & sign out / Settings). Six-tile sighting was an older deploy; current code rendered only two, sign-out buried in Settings — now a labelled tile opens Settings (server sign-out + confirm flow stays there).
- Today hero: after today's classes end (or none today), hero previews next class this week ("NEXT CLASS · TOMORROW/WED", course, time, room, teacher) instead of bare "NO CLASSES".
- Editor markers: Change list badges the current section "Current" and disables its Switch; Add catalogue badges already-enrolled courses "Enrolled".
- Guest: sign-in hint already present in this snapshot; added "Guest view" badge beside the profile line. No BCS-1A default exists in code — that was a saved local profile / older deploy.
- Catalogue copy: "Advance Database Systems" → "Advanced Database Systems" in cuiCourses.ts. CSC410 "Professional Practices" and "Knowledge representation and reasoning" are preset_courses DB rows, not in this snapshot — fix in DB data; CSC210/CSC410 may genuinely share the name across curriculum versions.
- Timetable slots now label Class/Lab so theory/lab duplicates are distinguishable (LIVE-5).
- Sweep fixes: slot times sorted numerically not lexically (Today/Timetable/Teacher info; "8:30" vs "11:30" lexical order was wrong if DB times aren't zero-padded); Teacher info class times formatted 12-hour like everywhere else; Explore placeholder cards labelled "Coming soon" so they don't look tappable-dead.
- Deliberately left: H1/H2, M1/M2/M4 (owner: not a bank account), M8 (term-import design call), L1/L2/L3/L6/L17/L19 (infra hardening, no user impact at campus scale), Explore tab itself (hidden by design), /gpa bottom-nav highlight (not present in current code — older deploy).

### Live UX fixes (12 Dec 2026 evening re-check; undeployed fixes not yet live, so errors from those ignored)

- **LIVE-6 FIXED** — `/gpa` bottom nav highlighted Explore (hardcoded); nav active state is now nullable and `/gpa` highlights nothing.
- Editor Change/Add option times were 24-hour while Timetable is 12-hour — option and clash times now use `formatStudentHubTime`.
- Add catalogue (and Edit/options) lists ran underneath the bottom navigation — lists now scroll in a capped area with bottom padding so last rows clear the nav.
- Sign-out confirmation: warning question now appears above Confirm/Cancel, not below the confirm button.
- Teacher info: tile/header/row counts disagreed and "HYBRID" listed as a teacher — HYBRID excluded from teacher list and tile count, header counts listed teachers and notes hybrid course(s), multiple courses list one per line.
- Visible courses: section label now uses `section_short` (BCS-2A style, matching elsewhere); courses with no days show "Hybrid" instead of blank.
- Guest GPA empty state: one-line hint distinguishing "+ Semester" (current, courses/marks) from "Add previous semester" (finished, credits/SGPA for CGPA).
- Not fixing, by design: title truncation at phone width; desktop narrow column (phone-focused app).
