# 03 — Frontend, offline, papers and accessibility

Base: `studenthub` `c00fa04`. Static code audit; animation frames and live service-worker behaviour were not measured here.

## P0/P1 confirmed

### Queued preference sync can execute under the next account
`syncPreferenceKey()` serializes pushes through a global chain but does not recheck that the session still belongs to `ownerId` before `updatePreferences(patch)` (`src/web/lib/studentHubApi.ts:127-140`). Account A can queue target/attendance/grid/onboarding/active-semester sync, sign out, account B signs in, then A's patch writes with B's cookie.

### Global caches leak across accounts
CR status (`studentHubApi.ts:1041-1058`), task lists/order (`src/web/components/tasks/TasksPage.tsx:63-158`), task settings (`taskSettings.ts:7-47`), plan settings (`planSettings.ts:7-44`), recent papers (`PapersPage.tsx:11-31`) and paper page counts/files are global rather than owner-scoped. Logout clears cached user plus GPA cache/queue only (`src/web/App.tsx:88-97`, `src/web/hooks/useData.ts:145-153`). On a shared phone the next account/guest can see prior list names, settings, CR/owner state, application and recent papers; a later persist can upload prior task lists into the new account.

### Guest work merges into the next account silently
Guest study plans and bookmarks merge into whichever account signs in next, then clear, without an explicit merge choice (`StudyPlansPage.tsx:103-132`, `PapersPage.tsx:303-331`). Guest GPA has a registration checkbox but it defaults checked (`Auth.tsx:326-344`). A signed-in user without a profile can fall back to the guest academic profile (`StudyPlansPage.tsx:64-69`).

### Just-created temp tasks can lose actions or resurrect
Online create uses a negative temp ID while POST is in flight, but the create is not queued first (`StudentHub.tsx:1436-1488`, `src/shared/offlineQueue.ts:18-40`). Toggle/edit/delete during that window queues against a nonexistent negative ID and is dropped on replay; delete can reappear. Temp IDs use `-Date.now()`, so same-millisecond creates/tags can collide.

### Replay overwrites newer queued work and is not owner-bound
Task and plan replay snapshot the queue and overwrite storage with the snapshot remainder after each op (`studentHubApi.ts:970-1006`, `src/web/lib/studyPlans.ts:78-110`). A mutation queued during replay can be erased. Global `replayInFlight` means account B can receive account A's replay promise and B's queue does not flush. Queued task create+done is not idempotent: if create succeeds and done fails retryably, replay creates a duplicate.

### MCP revoke can falsely appear successful
Revoke DELETE result is unchecked, errors are swallowed, tokens reload and history backs regardless (`AiAccessView.tsx:301-310`). Offline/server failure leaves the token active while the student believes it was removed.

### Cached identity and stale privilege state
Cached auth user is kept after network/5xx session-check failure; only 401 clears it (`App.tsx:32-70`). Privilege/CR state is not consistently reset on user-ID change (`StudentHub.tsx:318-350`, around `:596-603`), so prior owner/CR UI can persist under another account. Server enforcement should still protect writes, but identity/control leakage is real.

## P1 offline/papers/service worker

### Scrolling papers downloads and permanently caches full PDFs
Each thumbnail fetches the full PDF, renders page 1 with PDF.js, and stores a JPEG data URL in an unbounded memory cache (`PapersPage.tsx:54-88`). The service worker caches every paper file cache-first with no size bound, expiry, logout clearing or account scope (`public/sw.js:36-45`). Costs mobile data, memory and storage; replaced/removed papers remain on device.

### PaperViewer race and memory
Quick paper switching can interleave pages from two papers; cancellation is checked only after renders and documents are not destroyed (`PaperViewer.tsx:39-72`). All pages render simultaneously up to 2x DPR, risking OOM on low-end phones. Fetch status is not checked before `arrayBuffer()`. Canvas-only pages have no text/search/screen-reader layer.

### Service-worker update and cache failures
Worker `skipWaiting()`/`clients.claim()` plus page reload on `controllerchange` can reload over unsaved task/plan/CR/Auth form state (`public/sw.js:11-25`, `src/web/main.tsx:24-39`). Paper cache `cache.put()` is awaited, so quota failure rejects an otherwise successful fetch (`public/sw.js:36-45`). Shell `cache.addAll` fails install if one asset is missing; any OK navigation HTML is cached as `/`, so maintenance/login/error HTML can poison the offline shell.

### Papers state and Saved view
Papers effect returns early on empty course codes without clearing prior papers (`StudentHub.tsx:685-708`). Saved filters only current-course papers, so an off-course bookmark counts in the badge but does not appear in Saved (`PapersPage.tsx:397-405`).

### Logout/queue and optimistic rejection gaps
Logout discards queued GPA edits; retained task/plan/preference queues and caches are not covered by that warning. GPA flush uses one global syncing flag, so a new account can skip flush/server snapshot while prior flush runs. Multi-tab queues use localStorage read-modify-write without locking. GPA/task optimistic 4xx/5xx rejections often only log or silently revert; task mutations queue network errors but not all retryable server failures. Network-error classification can misclassify captive-portal/parse failures.

### Settings/plan write races and portal import
Task/plan settings PUT whole objects without serialization; initial fetch can overwrite a change made before it resolves. Whole-plan snapshots and stale closures can overwrite rapid toggles; storage write failures are swallowed. Mark-label editing sends an update per keystroke. Portal marks import deletes then re-adds section by section, so a failure can leave partial replacement and lost originals; clean imports replace without confirmation.

### Stale async CR responses
CR load functions lack cancellation/target guards (`CrEditPages.tsx:1348-1362` and similar refresh paths). Switching section quickly can let section A data overwrite section B, with section-wide consequences if acted on.

## P2 navigation, forms and accessibility

- Paper-viewer history trap is pushed on every paper change, leaving dead back entries (`StudentHub.tsx:338-351`).
- GPA/Attendance tab/Home navigation pushes `/` instead of popping to seeded Today, so back can return to GPA (`GpaPageLayout.tsx:9-14`).
- Nested form panels and ConfirmDialog lack back layers; phone back can close the whole sheet/dialog underneath and lose drafts or execute stale actions.
- BottomSheet/RightDrawer/ConfirmDialog/Onboarding generally lack focus trap, Escape, focus restoration and background inertness. SheetDialog is the stronger exception.
- Picker label association, listbox keyboard model, Escape propagation, positioning on resize/keyboard, and clipping need work.
- Nested interactive rows/cards break keyboard operation and focus visibility (`TasksCard.tsx:58-76`, `CourseCards.tsx:395-430`).
- TaskForm placeholder-only fields, no labels/form Enter-to-save, weak focus outline, small chip targets, incomplete date/time cancel revert, pointer-oriented time dial.
- Reorder/swipe have no keyboard equivalent; multi-touch can overwrite gesture state.
- Auth OTP state does not reset when email changes; password persists across modes; honeypot autofill and non-live info message are risks.
- `min-width:320px`, small nav text/targets, and sub-16px inputs can cause horizontal scroll, missed taps and iOS focus zoom.

## P3 performance

- Main app routes/tabs are statically imported; guest/Today downloads CR/settings/MCP/GPA/plans/tasks/papers code. Build main chunk is about 804 kB. PDF.js is correctly dynamic.
- Turnstile loads on every route although only Auth/account-email flows need it.
- Glass `backdrop-filter` is broad and may jank long lists on low-end Android; measure before changing the preserved navbar glass design.
- StudentHub central state and minute clock rerender large trees; GPA derived values and mark-label keystrokes are unmemoized. Acceptable at current sizes, but it amplifies list/glass cost.

## Positive patterns

Many caches are owner-scoped; task queue coalescing and desired-state toggles are strong; BottomSheet/RightDrawer preserve router state; SheetDialog focus handling is comparatively good; PDF.js is dynamic; several async flows already have cancellation/owner guards.
