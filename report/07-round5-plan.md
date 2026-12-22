# 07 — Round 5 plan (UX, accessibility, performance + remaining leftovers)

Plan only, written 22 Dec 2026 after the Rounds 1–4 re-review. Nothing
here is built. Order: student harm first, then daily friction, then
engineering guardrails. Same constraints as before: phone-first, no
over-engineering, Plan form design untouched unless Jim reopens it,
exact signup consent, Jim merges/deploys.

Already decided by Jim — do not reopen in Round 5: MCP expiry options
30/90/1yr/never, no password confirm on MCP token creation, password
change/reset does not revoke MCP tokens, fixed navbar, papers cache
kept guest→login and cleared on logout/account switch.

## 5A — Correctness leftovers outside Rounds 1–4 scope

1. Portal marks import: confirm before replacing, and make the
   delete-then-re-add atomic or restorable, so a mid-import failure
   cannot lose original marks.
2. Duplicate mid/final marks: one uniqueness rule shared by manual,
   API, MCP and portal import (first-wins order dependence today).
3. Settings/plan write races: initial fetch must not overwrite a
   change made before it resolves; mark-label edits debounced instead
   of one update per keystroke.
4. Tag rename/delete retagging in one batch; tag uniqueness with
   nullable columns (recreating a deleted tag can 201 while deleted).
5. Cached ensure promises in Workers (`ensureProgramSchedule`, auth
   DDL): stop awaiting I/O created in another request.
6. Attendance edges: no-slot permanent-off state, range-off resume,
   today's already-held session, makeup type casing.
7. Exam queries: null section for single-section programs, corrupt
   rooms JSON must not 500, PKT exam today everywhere.
8. Task list slug collisions (punctuation/non-Latin/long names
   silently merge lists); naive due-at without offset read as PKT,
   not UTC, for MCP deadlines.

Tests: portal-import failure injection, duplicate-mark matrix,
settings race, tag recreate, attendance edge examples, slug cases.

## 5B — Navigation and back behaviour

1. Back layers for nested panels and confirm dialogs, so phone back
   closes the top layer only and never loses a draft underneath.
2. Paper-viewer history: one trap entry, not one per paper change.
3. GPA/Attendance/Home navigation pops to seeded Today instead of
   pushing `/`, so back does not return to GPA.

Tests: back-stack scenarios at phone width, draft preserved on back.

## 5C — Accessibility and form semantics

1. Focus trap, Escape, focus restoration and background inertness for
   BottomSheet/RightDrawer/ConfirmDialog/Onboarding (SheetDialog is
   the pattern to copy).
2. Picker label association, listbox keyboard model, Escape
   propagation, positioning on resize/keyboard open.
3. Remove nested interactive rows/cards; visible focus everywhere.
4. TaskForm: real labels, Enter-to-save, stronger focus outline,
   date/time cancel revert. (Plan form excluded — Jim's call.)
5. Auth: OTP state resets when email changes; password does not
   persist across modes; live region for info messages.
6. Keyboard equivalents for reorder/swipe; multi-touch gesture guard.
7. Input font ≥16px (iOS zoom), tap targets, remove `min-width:320px`
   horizontal-scroll risk.

Tests: keyboard-only walkthrough of sheets/pickers/forms, screen
reader labels, 360px screenshots.

## 5D — Performance (measure first)

1. Lazy-load routes/tabs (CR, settings, MCP, GPA, plans, papers) —
   main chunk is ~830 kB; guest/Today should not download all of it.
2. Turnstile only on Auth/account-email flows, not every route.
3. Measure glass `backdrop-filter` cost on a low-end phone before any
   visual change; navbar glass stays exactly as Jim approved.
4. Memoize GPA derived values and the minute-clock rerender tree only
   where profiling shows real cost.

Tests: bundle budget in build output, cold load on throttled network,
frame check on a real phone (Jim's).

## 5E — Hardening proportionate to a small campus app

1. Session IDs hashed at rest; OTP hash salted/slowed; password
   maximum length before hashing.
2. Origin/CSRF check on cookie-authenticated writes; CSP/HSTS and
   frame protection on SPA HTML.
3. Paper upload PDF magic-byte check; KV/D1 write ordering so a
   failed upload leaves no stale paper.
4. Send-OTP/change-email account-enumeration wording after Turnstile.
5. Google sign-in roll collision: clear error and recovery path.

## 5F — Engineering guardrails

1. CI: tests + build + typecheck including tests (tests are excluded
   from `tsconfig` today).
2. Pin Wrangler as a dev dependency; declare Node `engines`.
3. Remove dead dependencies (`autoprefixer`/`postcss`, `uuid` where
   `crypto.randomUUID()` exists) only after build verification.
4. `.env.example` documents every variable; sender email typed
   required must be set in config or the type relaxed.
5. Split the largest files only along owner-bound sync/cache seams
   (`CrEditPages`, `StudentHub`, `studentHubApi`, worker `cr.ts`),
   no broad refactor.

## Decisions needed from Jim before building

- Section deadlines: campus-public to any signed-in student (current
  behaviour) or section-scoped reads + mark-done?
- Quiz/assignment average-of-ratios: intended GPA policy or switch to
  total/total?
- Round 5 order: 5A correctness first, or 5B/5C phone-feel first?
- CI provider and whether beta keeps sharing production D1/KV.
