# Work log — everything

## 22 Dec 2026 — Plans/Tasks toggle lag fixed (branch `studenthub`, not deployed)

- Jim: Plans and Tasks page toggle is now laggy. Compared main (083bd57) vs studenthub (f1ce4ff): only two commits apart; the transition additions were the opaque top-snapshot gradient, vt-fab named snapshot, and extra html class toggles — on top of glass backdrop blur(24px) saturate(160%) on every card, which profiled as the frame killer (headless Chromium, 4x CPU throttle, 30 glass cards: 50-83ms frame gaps, half the frames over 32ms; 17ms gaps with blur dropped for the transition). Also: history-pop toggle rendered on popstate mid-animation, and every mount refetched (Plans schedule/tasks/exams, Tasks preferences, entering-Tasks refresh) re-rendering during the 550ms spread.
- Fix: `vt-running` class for the transition only drops backdrop blur (navbar pill keeps its blur; cards sit on the flat page gradient so they look the same) and pauses colour transitions; pop toggle waits two frames inside the view-transition update so the pair page renders before snapshot capture; preferences cached 30s + in-flight dedupe (updatePreferences refreshes the cache, own changes never stale); Plans course/exam/tag choices refetch at most once a minute when cached choices exist; entering-Tasks refresh skips state writes when tasks/tags are unchanged. No behaviour, layout, colour, or history changes.
- Verified: profile harness out/in both directions 17ms max frame gap after fix; tests 320/320, build pass (pre-existing chunk warning). Shell cache v54 -> v55.

## 22 Dec 2026 — Pair history flips with default, transition ghost/FAB, toast, Target label (branch `studenthub`, not deployed)

- Jim (video): with Target chosen as the GPA-pair default, toggling from Target landed on Home/Tasks instead of GPA; same class for Plans default. Cause: pair history was hard-coded GPA/Tasks base, Target/Plans upper — a default Target opened from the navbar carried pairLevel 1 with the previous page below it, so toggle "down" popped history. Also from the video: circular-transition ghost fragments (old titles/cards overlapping, red Tasks + on Target GPA), Timer coming-soon toast persisting across navigation, navbar label "Target GPA" squeezed.
- Fix: pair levels flip with the chosen default (`pairDefaultFor`/`pairLevelFor(destination, defaults)` in `secondaryNav.ts`) — default page is base level 0, other page upper level 1. Upper entries carry `pairBase` (the default actually below); toggle pops only when pairBase matches, otherwise replaces, so the toggle always lands on the pair page. Upper route pages reached without the default below (deep link, Attendance -> GPA with Target default) seed the default under them. Tab entries carry flipped level + pairBase; toggle push from a plan detail replaces the detail entry. Navbar label "Target".
- Transition: top snapshot (new spreading out, old shrinking in) gets an opaque page background in its mode (`vt-top-light`/`vt-top-dark` classes from `circularSpread`, dark/light both top-dark), so translucent glass cards cannot ghost the page underneath inside the circle; bottom snapshot untouched. Floating + buttons excluded from both snapshots (`vt-fab` view-transition-name, old/new display none).
- Toast: BottomNavBar coming-soon toast clears before any navigation and on location/tab change (phone back included).
- Tests: nav-tabs flipped-default stack simulations (GPA/Target/Plans defaults, direct upper, video scenario), Target label, toast-clear + opaque-top/FAB guards. Shell cache v53 -> v54.

## 22 Dec 2026 — Navbar customizer: GPA movable, no subtitles, default toggle on title line (branch `studenthub`, not deployed)

- Jim (mock approved): GPA was pinned last only because Explore was; now GPA rearranges like Calendar/Papers/Tasks (Home stays first fixed), subtitles removed, each pair's default toggle sits on the same line as the title, and switching the toggle changes the row title + icon. GPA/Target default is changeable like the other pairs.
- Logic: `NavDefaults` gains `gpa: 'gpa' | 'target'` (old saved defaults without it resolve to GPA; invalid value rejected). `normalizeNavTabs` keeps the saved order of the four movable tabs — old lists with Explore/GPA last stay exactly as they were until the student drags — and appends any missing tab in default order. Slot away from the pair shows the chosen GPA/Target default; toggle spread direction flips with it (Target default: Target -> GPA out, GPA -> Target in). Pair history levels unchanged (GPA base, Target above).
- Customizer: single-line rows, drag grip on every row except Home, segmented default toggle right of the title, title/icon follow the chosen default (Home/Timer, Papers/Notes, Tasks/Plans, GPA/Target). Drag step adjusted to the shorter rows.
- Tests: nav-tabs movable-GPA round trip, GPA/Target default validate/slot/spread, customizer shape guard (no subtitles, only Home pinned, title/icon follow). Shell cache v52 -> v53.

## 22 Dec 2026 — What's New 1.1.0 (branch `gpa-nav-grid-menu`, not deployed)

- Jim: update the What's New page to 1.1.0. Checked history: 1.0.0 landed 15 Dec (Calendar strip, old Study/Personal tasks, CR tools, paper bookmarks), so 1.1.0 covers everything since — Tasks redesign with Personal constant + own lists/tags + long-press tab menu, cancelled/online/classes-off, Target GPA, Attendance, Study Plans, floating navbar with pair toggles, GPA 5th slot + Home grid menu with starred features, reverse circular dark/light, solid pickers, offline shell refresh. Resources/Timer not claimed (coming soon).
- `APP_VERSION` 1.1.0, new entry on top of `WHATS_NEW` in `src/shared/appInfo.ts` (one-line bullets, existing card shape); version pinned in `tests/app-info.test.ts`. Shell cache v51 -> v52.

## 22 Dec 2026 — Spread-out blank after shrink fixed (branch `gpa-nav-grid-menu`, not deployed)

- Jim (video): spreading out now turns the page blank first, then spreads; shrinking inside is okay — the blast fix broke what was already fine. Frames: Tasks -> Plans and GPA -> Target spread over a blank cream page, nav only.
- Cause: the blast fix's `fill: 'forwards'` clip animation is retained by the browser after its transition ends and re-applies to the next transition's snapshot pseudo-element. After a shrink, the retained `circle(0)` clip on `::view-transition-old(root)` kept the next spread-out's old snapshot fully clipped, so only the growing new circle showed over the blank background.
- Fix: track the clip animation (`circularClipAnimation` in `src/web/lib/theme.ts`) and cancel it when the transition finishes (snapshot pseudo-elements already gone, so cancelling cannot blast — fill still holds through teardown) and defensively before a new spread starts. Sequence guard unchanged: only the latest transition cleans up.
- Verified in motion (headless Chromium screencast, actual `theme.ts` bundled, out -> in -> out -> in -> out, frame coverage dark/light/blank): before, every spread-out after a shrink hit 100% blank; after, 0% blank in all five segments, spread-out dark coverage monotonic up over the light page, shrink monotonic down with no blast frame. Guard added in nav-tabs (tracked animation + cancel). Shell cache v50 -> v51.

## 22 Dec 2026 — Reverse circular end blast fixed (branch `gpa-nav-grid-menu`, not deployed)

- Jim: after shrinking inside, it gives a kind of blast — not as smooth as spreading out. Video frames: shrink completes, then the full dark page/menu ghosts back for a frame.
- Cause: the clip animation had no fill. The moment it ended, the clip vanished while the old snapshot still existed (teardown lags the animation), so the unclipped dark page flashed full-screen before the transition finished. Spreading out never showed it because its end state is the final page anyway. Proven in headless Chromium screencast frames: dark coverage shrank 98.9% -> 0.8%, then one frame back at 98.9% (the blast), then light.
- Fix: `fill: 'forwards'` on the circular clip in `circularSpread` — final clip held until the snapshot is torn down, both directions (exact reverse: same 550ms ease-in-out, radius full -> 0). Cleanup also sequence-guarded so a stale transition cannot remove `vt-shrink` during a newer shrink, and a rejected `ready` cleans up too.
- Verified in motion: same screencast with the fix — dark coverage monotonic down to 0.8%, no blast frame. Tests 318/318, build pass (pre-existing chunk warning). Shell cache v49 -> v50.

## 22 Dec 2026 — Reverse circular: light/toggle-back shrinks in (branch `gpa-nav-grid-menu`, not deployed)

- Jim: dark spreads out as now, but turning light on should be the reverse — the dark shrinks back in, not light spreading out. Same for the toggle button: default page -> toggle page spreads out from the toggle button, toggle page -> default page shrinks in reverse to the toggle button.
- Fix: `circularSpread(update, origin, direction)` in `src/web/lib/theme.ts`. 'out' (unchanged): new snapshot on top, clip circle 0 -> full from the button. 'in': `vt-shrink` class swaps view-transition z-indexes so the OLD snapshot sits on top and its clip circle animates full -> 0 into the button, revealing the new page/mode underneath; class removed when the transition finishes. `spreadMode`: dark = out, light = in (grid menu + Settings toggle both go through it). Toggle circle: new `toggleSpreadDirection(current, destination, navDefaults)` in `src/shared/secondaryNav.ts` — pair swap to the student's default page = in, to the toggle page = out (chosen default flips it); unpaired toggles (Attendance -> GPA, Calendar/Settings) keep spreading out. Reduced-motion / no View Transition / no origin still apply instantly.
- Tests: nav-tabs reverse-circular guard (dark out / light in wiring, vt-shrink CSS z-swap, direction for GPA/Tasks pairs, flipped default, unpaired out). Tests 318/318, build pass (pre-existing chunk warning). Shell cache v48 -> v49.

## 22 Dec 2026 — Grid menu: no star in main menu, auto width (branch `gpa-nav-grid-menu`, not deployed)

- Jim (screenshot): no need to show the star in the main grid menu — just show what was starred inside More features; reduce the panel width, do not fix it, it adjusts by the longest name.
- Fix: `featureRow(feature, showStar)` — main-menu starred rows render icon + label only; the star button renders only in the nested More features list, where starring/unstarring still works. Panel `w-[248px]` replaced by `w-max max-w-[calc(100vw-2rem)]` with nowrap labels, so width fits the longest row (e.g. Notifications / More features) and stays contained at phone width; nested list auto-sizes the same way (longest label + star).
- Tests: nav-tabs guards (main rows `featureRow(feature, false)`, nested `featureRow(feature, true)`, `w-max` cap, no fixed 248px). Shell cache v47 -> v48. Screenshots 390px built-CSS harness: main menu no star + narrower auto width, nested list star right.

## 22 Dec 2026 — More features nested list rows + exam card colour audit (branch `gpa-nav-grid-menu`, not deployed)

- Jim (video): "See again" — the nested features view is a list panel, not a grid: tapping "More features" replaces the menu with a back-arrow + "More features" header, then feature rows (icon + label) with the star at the right of each row; starring there pins it into the main menu above More features. Also asked: did any CSS components change? The exam card colour changed.
- Fix: nested 3-column grid + "New Features" row replaced by the video pattern — main row is now "… More features"; tapping it swaps the panel to the nested list (back header returns to main menu, feature rows reuse the starred-row shape, star right, gold when starred). Phone back is layered: nested list -> main menu -> closed. Starred rows still sit above More features in the middle section; Dark/Notifications top, Settings last, flat sections, no cards.
- Exam card audit vs `studenthub` and `main` (both `4c30ff9`): this branch changed no exam CSS (`ExamCard.tsx` untouched; branch `index.css` diff was only the 2-line gold-star rule). Jim was still right that the colour changed — cause was older: the 20 Dec dark-box fix (`d761694`) added `:not([class*="hover:bg-white"])` guards to the Glass frost rules, and that extra attribute selector raised their specificity above the exam-surface rules, so the frost (plain white/navy) painted over the amber in Glass and dark. Restored by strengthening the exam selectors only (`body` + double class, all four theme/mode rules); every colour value byte-identical to studenthub (Classic cream `#fdf8ee`, Glass `rgba(253,246,224,.74)`, dark `#2a2114`, Glass-dark `rgba(42,31,15,.86)`). Guard in `tests/dark-surfaces.test.ts` pins selectors + values. Calendar exam entry shares `exam-surface`, restored with it.
- Tests: nav-tabs guards updated (More features, no nested grid/featureTile, back header, layered back ref, section order). Shell cache v46 -> v47. Screenshots 390px built-CSS harness: main menu + nested list, Glass light/dark, exam card below showing unchanged amber.

## 22 Dec 2026 — Grid menu section order + New Features nested grid (branch `gpa-nav-grid-menu`, not deployed)

- Jim: Dark mode then Notifications top section; new features middle section as a nested grid (Attendance / Resources / Focus Timer), starring there pins it into the main menu above New Features in the middle; Settings last section. Flat sections divided by space, no cards.
- GridMenu reordered: top Dark/Light mode + Notifications; middle starred feature rows (gold star, unstar there too) above a "New Features" row (grid icon + chevron) that expands a nested 3-column grid of every feature (icon + label tiles, star corner toggles); last Settings. `gridMenuSections` now returns favourites + all features (nested grid always lists all, so stars toggle there); favourites preference unchanged. Nested grid resets closed when the menu closes (outside tap, back, grid button). Phone back still closes the whole menu first.
- Tests: nav-tabs section-order guard (Dark < Notifications < starred < New Features < nested grid < Settings) + sections semantics. Tests 316/316, build pass (pre-existing chunk warning). Shell cache v45 -> v46. Screenshots 390px built-CSS harness Glass light/dark (starred Attendance above New Features, nested grid open).

## 22 Dec 2026 — GPA 5th navbar slot, Explore removed, Home grid menu (branch `gpa-nav-grid-menu`, not deployed)

- Jim: give the 5th nav slot to GPA instead of Explore; extra features behind a grid menu (his reference: flat panel, sections divided by space, no cards; star favourites pinned). Toggle stays 2 pages only (GPA ⇄ Target, never Attendance). Home header: grid top-left, greeting + date top-centre, profile top-right (dark toggle + bell inside grid; 4 top buttons too many). GPA card removed from Home and Profile.
- Navbar: fixed five Home/Calendar/Tasks/Papers/GPA, Home + GPA pinned, middle three rearrange (customizer row GPA last fixed). GPA slot is the pair slot: on Target GPA the slot shows Target, circle offers GPA; pair history levels unchanged (back Target -> GPA -> previous). Navbar glass/blur/colours/slider values untouched (diff: only history-state tab name). Old saved tab lists with `Explore` validate and migrate to `Gpa`, middle order kept; stale `Explore` last-tab/history falls back Home, stale `Gpa` tab state redirects to `/gpa`. Target header back = GPA, Attendance header back = Home.
- Grid menu (`GridMenu.tsx`, shared logic `src/shared/gridMenu.ts`): Favourites section (starred, gold filled star) then Attendance/Resources/Focus Timer, space, then Dark/Light mode, Notifications, Settings. Flat `picker-overlay` panel (solid every theme/mode), phone back closes menu first (trap entry), outside tap closes. Resources/Timer/Bell coming-soon toasts; Attendance route; Settings opens You settings subpage. Favourites persist as `gridFavourites` preference key (validated, guest local, account sync with pending flag like other prefs). New `grid` icon in shared.tsx; all icons shared.
- Explore page component deleted; GPA cards removed from TodayTab + YouTab.
- Tests: nav-tabs updated + migration/grid-menu/favourites/wiring guards, back-navigation tab list. Tests 316/316, build pass (pre-existing chunk warning). Shell cache v44 -> v45. Screenshots 390px built-CSS harness Glass light/dark (grid left, greeting centre, profile right, flat menu, GPA slot selected, target toggle circle).

## 22 Dec 2026 — Tag colour picker clipped outside settings drawer (branch `studenthub`, not deployed)

- Jim screenshot: in Task settings -> Manage tags -> New, the colour circles were clipped at the drawer's left edge with huge overlap over the Tag name input. Placement per Jim: picker just left side of the colour circle button, contained.
- Cause: the popover used `right-full`, but the relative parent was the whole input row, so the 3x3 grid landed left of the row — outside the drawer (drawer `overflow-y-auto` clips it there).
- Fix: colour button wrapped in its own `relative shrink-0` anchor; popover `right-full top-1/2 -translate-y-1/2` from that wrapper, fixed 124px 3x3 grid, so it opens left of the circle and stays inside the drawer. Shared `ManageTagsPanel`, so Plan settings gets the same fix. `picker-overlay` background unchanged (solid every theme/mode).
- Tests: guard in `tests/picker-opaque.test.ts` (wrapper anchor + left-side placement). Tests 313/313, build pass (pre-existing chunk warning). Shell cache v43 -> v44. Screenshot harness (built CSS, 390px): Glass/Classic light+dark, grid contained left of circle.

## 21 Dec 2026 — Personal constant: custom default removed (branch `studenthub`, not deployed)

- Jim (video): custom default kept bugging — Personal was not becoming default again for a bit. Decision: Personal always constant, no delete/rename/reorder/make-default for Personal; its long-press menu shows only Reorder (reorders the other lists). Default list option removed from Task settings entirely.
- Cause: three sources of default truth raced — cached settings, account settings load, and `pinnedDefault` — plus tab order storing Personal movable, so making Personal default again could be reverted by a late load/reorder persist.
- Fix: custom-default concept removed, not patched. Personal always first and the list Tasks opens on (`displayTaskListTabs` forces Personal first whatever the saved order says; custom lists keep relative order, none dropped). `resolveTaskSettings` forces a stored custom `defaultList` back to `personal` (old stored values still validate, settings not wiped). Menu: Personal shows only Reorder; custom lists Rename/Reorder/Delete (former default now deletable like any custom list). Settings drawer: Default list section gone; Manage lists always labels Personal "Default". Guards: rename/delete/reorder of Personal itself all refused in code. A former default missing from storage is recovered as a normal custom tab from the stored slug — never lost, never default again.
- Tests: `tests/task-lists.test.ts` rewritten for the constant model (stale custom-default order, Personal swap refused, manage reorder, stored default resolves to Personal, source guards incl. no Default list settings section); deadlines/back-navigation/picker/icons guards updated. Tests 312/312, build pass (pre-existing chunk warning). Shell cache v42 -> v43. Screenshot harness (built CSS): Personal menu Reorder only, custom menu Rename/Reorder/Delete, settings without Default list.

## 21 Dec 2026 — Serious bug: reordering Personal deleted the custom default list (branch `studenthub`, not deployed)

- Jim: make another list default, then reorder the Personal tab with something — the current default deleted automatically and Personal became default again.
- Cause: tab-drag reorder persisted custom names derived from the movable tabs only (`displayTabs.slice(1)`, pinned default excluded). With a custom default pinned first, its name was dropped from `taskGroups` storage on the first swap; the empty default list vanished and Personal fell back to first/default. Personal's own position also could not persist (built-in, absent from `taskGroups`).
- Fix: pure helpers in `src/shared/taskLists.ts` (`displayTaskListTabs`/`swapTaskListTab`/`customNamesForTabs`/`manageReorderTabOrder`); every reorder path persists from the full display order, default included. New `taskListOrder` preference (slugs incl. Personal, validated in `preferences.ts`) stores tab order; guest local cache + account sync in one patch with `taskGroups`. Manage-lists reorder keeps Personal's slot; make-default (menu + settings close) pins first keeping other order; rename moves default/tab-order slug with the list; delete guards pinned + settings default; `persistGroups` no longer truncates; a reorder before the account copy loads wins and syncs after load instead of being overwritten. A default slug already missing from storage is recovered as a tab (name from slug) and re-saved on next persist, so a list lost to this bug comes back. Manage-lists Personal row shows "Default" only when it is.
- Tests: `tests/task-lists.test.ts` (Jim's exact scenario, every movable swap both directions for three pinned choices, manage reorder, preference round-trip, source guards). Tests 312/312, build pass (pre-existing chunk warning). Shell cache v41 -> v42. Package.json test-line only.

## 21 Dec 2026 — Reorder tab chips top outline clipped (branch `studenthub`, not deployed)

- Jim screenshot: in reorder jiggle state the list tab chips' top outline was a bit truncated; rest perfect, touch nothing else.
- Cause: the tab row is `overflow-x-auto` (which clips vertically too) with only `pb-1` bottom padding, so the dashed ring + jiggle rotation at the chips' top edge clipped against the container top.
- Fix (CSS only, reorder mode only): tab row gets `pt-1` top room with `-mt-1 -mb-1` margin compensation, so chip position and surrounding layout are unchanged and non-reorder rendering is untouched. Guard assertion added to the jiggle test. Shell cache v40 -> v41.
- Same commit (Jim): Tasks + button glow removed — now exactly the Plan page + style (flat red squircle, no shadow, default plus stroke).

## 21 Dec 2026 — Tab menu / reorder back navigation + plain Done (branch `studenthub`, not deployed)

- Jim: with the tab menu open only outside touch closed it — phone back went Home. Back should close only the menu; in reorder mode back should act as Done; next back normal (Home). Done button plain text, no outline/icon.
- Fix: menu and reorder are one back layer above Tasks — a single trap history entry (same pattern as BottomSheet/RightDrawer, router state kept via `historyStateWith`). Phone back pops the trap and closes only the menu / exits reorder (drag state cleared); menu -> Reorder keeps the same entry, so back exits reorder instead of returning to the menu. Closing any other way (outside tap, Done, Make it default, Delete) pops the trap, so repeated open/close stacks no dead entries. Rename opens the settings drawer above the trap; when the drawer closes and lands back on the trap with no layer open, the trap pops itself and stays on Tasks. Navbar tap out of reorder replaces/pops the trap entry itself, so unmount cleanup skips (marker no longer current).
- Pure layer rules in `src/shared/backNavigation.ts` (`tabLayerTrapAction`/`tabLayerBackAction`); history-stack simulation tests: menu back -> Tasks, next back -> Home; reorder back = Done, next back -> Home; 5x open/outside-close/Done/back with stack depth constant. Source guard: trap wiring present, Done has no pill background/outline/icon.
- Done button: navy plain text, check icon and pill removed. Reorder mode: movable tabs jiggle slightly iOS-style (`tab-jiggle`, alternate tabs half-cycle out of phase), dragging tab excluded so it stays stable, `prefers-reduced-motion` turns jiggle off. Shell cache v38 -> v40. Tests 306/306, build pass. Screenshot harness (built CSS): menu + reorder with plain Done, visually checked.

## 21 Dec 2026 — Tab menu Delete red restored (branch `studenthub`, not deployed)

- Jim: after the picker-overlay fix the tab menu looked a bit smaller and Delete was no longer whole red — default colour.
- Cause: `.picker-overlay > button` option-row colour is `!important` (#172235 light / #e6ebf2 dark), so it painted over the row's `text-red-600`; the trash icon inherits button colour, so text + icon both went default in every theme. Icon/text sizes were never changed (Jim's `h-4 w-4` icons, `text-sm` rows, diff vs `0e1e393` confirms) — smaller look was the lost red weight.
- Fix: danger-row exception in index.css — `.picker-overlay > button.text-red-600` stays #dc2626 in all themes/modes, hover/active red-50 (dark: #2a1a22). Other menu rows unchanged. Guard test asserts the exception + Jim's exact row/icon classes. Shell cache v37 → v38. Tests 300/300, build pass. Compare harness (Jim original vs broken vs fixed, built CSS) saved; PNG render blocked in this environment (Chrome WebGL policy), live check Jim's after beta deploy.

## 21 Dec 2026 — Tab long-press menu: instant close + translucent background (branch `studenthub`, not deployed)

- Jim's commit `0e1e393` (tab menu: Make it default / Rename / Reorder / Delete) closed immediately and its background was not solid.
- Cause 1 (close): the menu opens at 350ms with the finger still down, so the release click/contextmenu lands on the menu's own full-screen backdrop. Jim's 400ms time guard only saved a short hold; holding longer than ~750ms total meant the release arrived after the guard expired and closed the menu. Fix: `tabMenuReleasePending` — backdrop ignores click/contextmenu until the opening press has fully ended (window pointerup/cancel + 50ms for the trailing click), however long the hold.
- Cause 2 (background): the menu panel was hand-rolled `bg-white`, which Glass frosts translucent (`[class*="bg-white"]` rule) — same defect as the MCP picker on 20 Dec. Why it keeps recurring: every new popup starts from a plain div with bg-white instead of the established pattern, and the picker-opaque guard only covered absolute anchored dropdowns, so a fixed panel slipped past. Fix: panel now uses `picker-overlay` (per-theme opaque background, content underneath unreadable, no bg-white class), and the guard now also covers fixed rounded-2xl shadow-xl panels plus asserts the release-pending guard (no time-based close guard).
- Jim's menu logic/icons untouched. Shell cache v36 → v37. Tests 299/299, build pass. Screenshots: menu over page text, Glass/Classic light/dark 390px (built-CSS harness, visually checked — no bleed).

## 21 Dec 2026 — All inline SVG icons centralised into Icon (branch `studenthub`, not deployed)

- Jim: refactor every inline `<svg>` into the central `<Icon>` (`src/web/components/shared.tsx`), add missing icons incl. star for "Make it default", consistent style/strokeWidth, list final IconName values.
- Audit: 35 inline `<svg>` across 14 files (CourseCards, Dashboard, StatCards, TimetableTab, AccountSecurityView, CourseSearchPicker, Layout, OverlayPicker, PlanCard, TaskForm, TasksPage, CrEditPages, YouTab, Auth) — all replaced with `<Icon name="..."/>`. `<svg>` now exists only in shared.tsx (62 cases). Public favicon `public/icons/studenthub.svg` is an asset, untouched.
- New IconName values: x, chevron-down, chevron-left, caret-down, calendar-day, eye, eye-off, eye-alt, eye-off-alt, details, tag, keyboard, clock-outline, upload, crown, google, progress-ring, download-inbox, trash-bin. Star already existed centrally (kept). Jim's exact plan/target paths unchanged. Distinct inline paths kept distinct (eye variants, TaskForm clock r=9 as clock-outline, download/trash variants) so no visual change; colours/sizes/strokeWidths passed through at each call site.
- `Icon` name prop now typed `IconName` (exported union, 62 values); dynamic callers typed/cast (BottomNavBar, TabBarCustomizerSheet, SettingsMenu, YouTab). Explicit strokeWidth is now honoured exactly for back/close/check/plus/minus/grip/more/bookmark (defaults unchanged when unset); BottomNavBar passes check 3/3.2 to keep its old rendered stroke. Progress ring takes `percent` prop.
- Guard: `tests/icons.test.ts` (no `<svg>` outside shared.tsx, union=cases in sync, star present, exact plan/target paths). Shell cache v35 → v36. Tests 297/297, build pass. Icon-sheet screenshot light/dark visually checked.

## 20 Dec 2026 — Plan detail back + layout + shared tag CRUD (branch `studenthub`, not deployed)

- Jim's 7 notes fixed in one patch: (1) plan detail is now a history entry above All plans — phone back goes All plans first, next back leaves Plans; Plans navbar tap inside a plan pops to All plans, other navbar taps collapse past it, Tasks toggle from inside a plan pops two levels; refresh inside a plan restores it. (2) Upcoming/Done/Archived expand inside their own card. (3) + button only on All plans. (4) Plan cards full width, same height. (5) Calendar TASKS/STUDY PLANS title gap fixed (sections all mb-4). (6) Empty Tasks/Study Plans sections hide entirely on Calendar; Home Tasks/Study Plans cards hide when nothing to show (Deadlines card unchanged). (7) Plan settings: Manage plans removed; Manage tags is now the shared ManageTagsPanel with full CRUD — same panel and same personal-tags DB table as Task settings, so edits show in both (Priority fixed rows stay Tasks-only).
- Shell cache v21 → v22. Tests 293/293, typecheck + build pass. Live phone check still Jim's after beta deploy.

## 20 Dec 2026 — Picker/popup transparency: solid opaque everywhere (branch `studenthub`, not deployed)

- Problem (Jim screenshot): MCP permission simple picker showed the rows underneath through it. Cause: picker containers still carried `bg-white`, and the Glass frosted `[class*="bg-white"]:not([class*="hover:bg-white"])` rule out-specified `.picker-overlay`, painting them rgba(255,255,255,.42). Same defect on Target GPA picker, Tasks tag-colour popups (x2) and Home-count picker; CourseForm course dropdown and Study Plans tag/course panels had no `picker-overlay` at all; BottomSheet/RightDrawer/Tasks panels carried `bg-[#f7f8f5]`, defeated the same way in Glass.
- Fix: removed frosted bg classes from every picker/popup container, added `picker-overlay` (+ z-[60]) to CourseForm and Study Plans panels and the install toast, and strengthened `.picker-overlay`/`.app-popup`/`.task-popup` CSS to double-class selectors so no Glass frost rule can win in any theme/mode. Option rows solid too (selected/pressed states kept; colour swatches and tag chips untouched). Audit: every anchored absolute dropdown now uses `picker-overlay`; dialogs/sheets/drawers already solid via app-popup/task-popup, now specificity-proof.
- Guard: `tests/picker-opaque.test.ts` (no overlay container with bg-white/bg-[#f7f8f5], every anchored dropdown uses picker-overlay, double-class CSS present, no translucent picker background). Shell cache v20 → v21. Tests 291/291, build pass. Screenshots MCP picker + overlay picker + sheet, Glass/Classic light/dark 390 + Glass light 320 (built-CSS harness, visually checked — no bleed).

## 20 Dec 2026 — Pair toggle back stack corrected: two fixed levels (branch `study-plan`, not deployed)

- Jim exact model: prev page -> GPA (level 3) -> Target (level 4); back Target -> GPA -> prev, however many times he toggled. The replace-every-toggle entry below was wrong (back from Target skipped GPA).
- Fix: `pairToggleMode`/`pairLevelFor` in `secondaryNav.ts`. Toggle up (GPA -> Target, Tasks -> Plans) pushes the upper page with `pairLevel: 1` history state; toggle down pops to the base entry below (no duplicate entries). Target reached directly (Explore card/deep link) seeds a GPA entry under it before paint, so the pair always sits GPA under Target. Plans reached directly toggles down by replacing with Tasks, then holds two levels. Navbar tap from Plans collapses the pair (pop to Today, push tapped tab) so back still goes Home; refresh on Plans counts depth 2 for the Home entry.
- Shell cache v19 → v20. Tests 288/288 (history-stack simulation: 5 toggles each pair, depth capped, backs Target -> GPA -> Explore and Plans -> Tasks -> Home, direct-entry case), build pass.

## 20 Dec 2026 — Pair toggle back stack: replace, not push (branch `study-plan`, not deployed)

- Problem (Jim): GPA <-> Target toggle pushed a history entry every tap, so phone back walked every toggle instead of leaving the pair.
- Fix: `toggleReplacesHistory(current, destination)` in `secondaryNav.ts` — true only for GPA <-> Target GPA and Tasks <-> Plans. BottomNavBar toggle circle passes it through: route destinations navigate with `replace`, tab destinations call `onTabSelect(tab, replace)` and StudentHub `selectTab` forces replace mode (Tasks/Plans already replaced as navbar pages; now explicit). Back from Target/GPA lands on the page before the pair; back from Plans/Tasks lands Home. Normal navbar taps and unpaired toggles (Attendance -> GPA, Explore -> Settings) still push unchanged.
- Shell cache v18 → v19. Tests 288/288 (pair-replace unit + source guards, Tasks/Plans tabHistoryMode replace assertions), build pass.

## 20 Dec 2026 — Curved toggle title removed (branch `study-plan`, not deployed)

- Jim: remove the round text in the toggle circle, it looks odd.
- Fix: curved destination title (`textPath` bottom arc) and the icon's 7px upward shift removed from `BottomNavBar.tsx`; icon now centred in the round 58×58 circle. Destination name kept for accessibility/hover via `aria-label="Switch to …"` + `title`. No other nav values changed.
- Shell cache v17 → v18. Guard test updated (no textPath/arc/translate, aria + title present). Tests/build pass; screenshot toggle circle light/dark (harness).

## 20 Dec 2026 — Navbar slider re-added only (branch `study-plan`, not deployed)

- Jim: navbar values stay exactly as main, but the slider from the first floating-pill commit was good — re-add only that one.
- Fix: selected-tab capsule is back as a real sliding element (`.nav-slider`) behind the five slots in `BottomNavBar.tsx` — absolute, one slot wide, `translateX(selectedIndex × 100%)`, 320ms `cubic-bezier(0.4,0,0.2,1)` (main's old nav-active-line easing). Buttons raised `relative z-10`. Pages with no slot (GPA/Target/Settings…) fade the capsule out in place; it slides from its last slot on return. Reduced-motion global rule already makes it instant.
- Only re-added value is the capsule fill per theme/mode from that commit's theme pass: Classic light `#e8edf7`, Glass light `rgba(255,255,255,.55)`, dark `rgba(147,178,255,.16)`, Glass dark `rgba(147,178,255,.22)`. Pill/circle glass, blur, border, shadow and text values untouched — still exactly main `da8f933`.
- Shell cache v16 → v17. Tests 287/287 (new nav-slider guard), build pass. Screenshots Classic light (Home / mid-slide / Explore), Glass dark, Classic dark (built-CSS harness).

## 20 Dec 2026 — Navbar pair swap: slot shows current page (branch `study-plan`, not deployed)

- Problem (Jim): tapping the toggle circle to Plans changed only the circle to the Tasks icon; the main nav slot still showed Tasks. Both must swap — nav slot = current page, circle = destination.
- Cause: `slotDestination` always rendered the saved pair default, ignoring the current page.
- Fix: `slotDestination(tab, defaults, current)` returns the current page when it belongs to that slot's pair (Home/Timer, Tasks/Plans, Papers/Notes); away from the pair it falls back to the saved default. BottomNavBar passes the current destination, so the slot also gets the selected styling. GPA/Target GPA have no main slot — Explore stays Explore so it stays reachable, and the circle already swaps GPA <-> Target. Timer/Notes are still coming-soon, so their swap applies once built.
- Shell cache v15 → v16. Tests 286/286 (new pair-swap guard), build pass. Screenshot both states (harness).

## 20 Dec 2026 — Exact Plan + Target SVGs from Jim (branch `study-plan`, not deployed)

- Jim: use these exact SVGs, no new hand-made icons. Plan icon replaced with his exact clipboard-pencil paths (`viewBox 0 0 24 24`, stroke `currentColor`, width 2); Target icon replaced with his exact `target-dart` path (`viewBox 0 0 16 16`, fill `currentColor`, evenodd). Shared `Icon` component now renders the target as a fill icon with its own viewBox; paths unchanged.
- Same icon names, so both land everywhere already used (Plans nav/toggle/settings, Explore Target card, Target page, GPA toggle). Shell cache v14 → v15. Guard tests updated to assert the exact paths.

## 20 Dec 2026 — Plan icon pencil clipboard + curved toggle title (branch `study-plan`, not deployed)

- Jim chose the pencil-clipboard image for Plans over the bold checklist (too Tasks-like). Hand-authored simplified SVG in the shared icon set (`shared.tsx`, `plan`): clipboard with clip, two checks + line (not three), thick diagonal pencil with tip and eraser bands, board edges broken where the pencil crosses, `viewBox 0 0 24 24`, stroke `currentColor`, 1.95 lines for small-size clarity. No raster copied.
- Same icon name, so it lands on the Plans navbar slot, Tasks⇄Plans toggle circle, navbar-edit pair picker and Plans empty state; Plan settings drawer header now shows it too.
- Toggle circle try (Jim): destination title curved along the bottom arc via SVG `textPath`, uppercase, icon shifted up 7px, circle stays round 58×58 (no oval); long titles (SETTINGS, TARGET GPA) shrink font + tighten letter-spacing to fit the arc.
- Shell cache v13 → v14. Guard test: clip/check/pencil paths present, toggle + settings use `plan`, curved-title arc/uppercase/long-title sizing. Screenshots light/dark at large, nav and toggle-circle sizes (harness).

## 20 Dec 2026 — Target icon redrawn from Jim's image (branch `study-plan`, not deployed)

- Jim supplied a target-with-arrow image and asked for that SVG. Hand-authored clean paths in the shared icon set (`shared.tsx`, `target`): two concentric rings broken at the top-right, hollow centre, thick arrow shaft hitting the centre with a notched fletching at the NE tail (Jim's second image, clearer at small size), `viewBox 0 0 24 24`, stroke/fill `currentColor` so theme colour stays constant. No raster copied.
- Same icon name, so it lands everywhere `target` is used: Explore Target GPA card, Target GPA page header, and the GPA toggle circle (secondary destination `target`).
- Shell cache v12 → v13. Guard test: broken-ring/arrow paths present, Explore card + GPA toggle use `target`. Screenshot light/dark at large, card and toggle-circle sizes (harness).

## 20 Dec 2026 — Circular toggle transition + GPA cycle without Attendance (branch `study-plan`, not deployed)

- Jim: navbar toggle circle page change uses the same transition as the dark toggle — new page spreads circularly from the button to the whole page. Fix: dark/theme spread extracted into shared `circularSpread(update, origin)` in `theme.ts` (View Transition + clip-path circle, 550ms ease-in-out, identical values); `spreadMode`/`spreadTheme` now call it. BottomNavBar circle tap runs the page change (`flushSync` so the new page renders inside the transition snapshot) through `circularSpread` from the button centre. Coming-soon toasts stay instant. Fallback: no View Transition support, no origin, or `prefers-reduced-motion: reduce` applies instantly with no animation (dark toggle gains the reduced-motion fallback too).
- GPA toggle cycle: Attendance removed — GPA → Target GPA → GPA only. Attendance Explore card unchanged; from the Attendance page the circle returns to GPA.
- Shell cache v11 → v12. Tests: cycle mapping updated + guard that circle reuses `circularSpread` with reduced-motion fallback (283/283), build pass. Screenshots mid-spread light/dark (CSS harness simulating the clip circle; live animation check still needed on beta).

## 20 Dec 2026 — Dark-mode solid boxes fixed + Grading & Attendance rename (branch `study-plan`, not deployed)

- Problem (Jim screenshots, light vs dark): GPA +Add / × buttons and the Attendance pill number input (incl. Default attendance editor) showed solid dark square boxes in dark mode; light blended clean.
- Cause: pale-surface dark rules use substring selectors `[class*="bg-red-50"]`, which also match `hover:bg-red-50` — hover-only buttons painted solid at rest. Attendance input: global dark `input` background out-specified the `bg-transparent` utility.
- Fix: every `[class*="bg-X"]` selector now excludes its `hover:bg-X` variant (73 selectors, same pattern audited across Glass/Classic); `.attendance-pill input` transparent/inherit in dark, plus generic dark `input/select/textarea.bg-transparent` guard. Light values unchanged.
- Rename: Settings "Grade Scale" → "Grading & Attendance", detail "Grade scale · attendance required" (one line, no wrap); page title + subtitle updated to match.
- Tests: new `tests/dark-surfaces.test.ts` guard (282/282), build pass. Screenshots GPA/Attendance/settings Glass+Classic light/dark + 320 (CSS harness with built CSS).

## 20 Dec 2026 — MCP permission rows reordered (branch `study-plan`, not deployed)

- Jim: Study plans row was added at the bottom; arrange the rows. New order: Profile, Schedule, Deadlines, My tasks, Study plans, Exams, GPA & courses, Past papers (CR rows unchanged after). Same picker drives create, edit-permissions and token detail, so all three show the new order.

## 20 Dec 2026 — MCP token form: Study Plans permission row (branch `study-plan`, not deployed)

- Problem (Jim screenshot): New token form had no Study Plans option — `plans:read`/`plans:write` scopes and tools existed, but the `AREAS` list driving the permission picker in `AiAccessView.tsx` never got a Plans row, so the scope could not be granted at all.
- Fix: Study plans row (No access / Read / Read + Write) added after Past papers. Same picker drives create, edit-permissions and the token detail list, so an existing token can gain Plans by editing its permissions — no new token needed. GPA & courses detail now mentions attendance + target GPA (they ride the GPA scope).
- Tests: new guard that every scope id appears in the token form (279/279). Build pass (pre-existing chunk warning). Token-form CSS harness saved; headless Chrome screenshot blocked in this environment (WebGL domain policy).

## 20 Dec 2026 — Navbar values restored exactly to main (branch `study-plan`, not deployed)

- Problem (Jim): navbar redesign changed theme values (always-dark pill, then theme-following overrides with new selected backgrounds/blur). Directive: keep exactly the same values — blur, glass, colour, everything — as main/studenthub `da8f933`.
- Fix: appended navbar override block removed from `index.css`; pill + toggle circle carry the original container classes (`border-[#e7e8e3] bg-[#f7f8f6]/95 shadow-[0_8px_30px_rgba(31,41,55,0.16)] backdrop-blur-md`), buttons original `text-[#667085]` / selected `text-[#16336d]`, no selected background. Only shape differs: floating pill, separate circle, `border-radius: 999px` shape rule. Diff vs `da8f933` in `index.css` has zero navbar colour/blur/glass lines.
- Tests/build pass. Screenshots Classic/Glass × light/dark (CSS harness with built CSS).

## 20 Dec 2026 — Study Plans major-nav page + Plan settings (branch `study-plan`, not deployed)

- Problem (Jim video): Plans opened with the Explore sub-page header (back arrow + small title). Fix: Plans is a major navbar tab inside StudentHub like Tasks — title header, no back, + button, settings lines top-right. Pair toggle swaps Tasks/Plans tabs (no route); old `/study-plans` route redirects to the Plans tab. Navbar-edit guard no longer kicks Plans/You to Home.
- Plan settings drawer shares the Task settings structure: first section Manage only (Manage plans — edit/archive/+ Plan; Manage tags — shared with Tasks, edit in Task settings), second section Show on Home / Show done / Show on Calendar, no third section.
- Toggles are real, stored as `planSettings` in `user_preferences` (defaults mirror Tasks: Home/Calendar off, done on; guest local cache + account sync): Show on Home adds a Study Plans card on Home (today + missed topics, tickable); Show done off hides done topics, completed and archived plans (Manage plans still lists all); Show on Calendar adds emerald dots + a Study Plans section on the selected day (tickable).
- Explore toggle settings icon: broken gear replaced with the Profile page (YouTab) settings SVG in the shared icon set. Shell cache v10 → v11.
- Tests: 278/278 (new: Plans tab pair mapping, planSettings defaults/validation/preference round-trip). Build pass (pre-existing chunk warning). Screenshots Plans/settings/Explore light+dark, Plans 320 (CSS harness with built CSS).

## 20 Dec 2026 — Navbar corrections (branch `study-plan`, not deployed)

- Problem (Jim screenshots): Profile avatar / Bell / Dark toggle showed on every page; pill was always dark in light theme; Explore toggle circle opened GPA.
- Fix: top-right trio only on Home (TodayTab header, its original place) — the injected trio row on other tabs removed, other pages keep original headers. Pill + toggle circle colours follow theme as before: Classic light light pill/navy selected, Glass frosted, Dark dark pill/light-blue selected, Glass dark frosted dark. Explore circle = Settings (You tab, settings icon) instead of GPA; academics cycle unchanged. Shell cache v9 → v10.
- Explore: Tasks + Study Plans cards removed (commented, both in navbar pair); GPA/Target/Attendance/Timer/Resources kept.
- Tests: secondary mapping updated (explore → settings). Screenshots Home/Tasks/Explore light, Home dark, Explore 320 (CSS harness).

## 20 Dec 2026 — Navbar redesign (branch `study-plan`, not deployed)

- Floating dark pill (icons + labels, selected capsule) with a separate round toggle circle at the right, outside the pill. Five fixed slots Home / Calendar / Tasks / Papers / Explore; Home first and Explore last pinned, middle three rearrange only in Edit navbar — nothing can be unchecked, old saved lists migrate to the fixed five keeping middle order.
- Pair defaults in Edit navbar (Home/Timer, Tasks/Plans, Papers/Notes): the main slot shows the chosen default's icon/label/destination and the circle shows the opposite page. Timer/Notes are coming-soon toasts. Academics cycle GPA → Target GPA → Attendance → GPA on the circle; Calendar circle shows the Home-pair opposite, Explore circle enters at GPA, You circle returns to the Home default.
- Top-right from the right: Profile avatar (opens You), Bell (coming-soon toast), Dark toggle. No nested menu, no search. Contextual + buttons unchanged, no glow; content bottom padding already clears the pill.
- Storage: order stays `navTabs`, defaults are a new `navDefaults` key in `user_preferences` (guest local, signed-in sync/offline retry with the existing pending flag). Shell cache bumped v8 → v9 for the layout change.
- Tests: fixed-five normalize/migration, defaults validation, slot + secondary mapping incl. academics cycle. Screenshots Home/Tasks/Plans/settings light, Home dark, Home 320 (CSS harness with built CSS); Calendar label fits at 320.

## 20 Dec 2026 — Study plan tags + MCP attendance/target/plans (branch `study-plan`, not deployed)

- Form (Jim mock): Course (optional) chips row removed. + tag / + course like the task form — selected chips with ×, anchored pickers under the row. Tags imported from the Tasks page (own Personal tags, cached then fresh); plan stores tags + course (`tags_json`, migration `0023_study_plan_tags.sql`, runtime ensure adds the column). Grid/detail show tag chips. Target date input shorter (58% width).
- MCP: Attendance + Target GPA ride the existing GPA scope, no new option — `get_attendance`, `update_attendance` (set or increment), `set_attendance_target`, `get_target_gpa`, `set_target_gpa`, with can-miss/must-attend and required SGPA/projected/required marks calculated by the shared pure logic. Preference keys validated, token user's own row only; internal dispatch allowlist adds preferences under GPA scopes (tools only touch those two keys, theme/navbar unexposed).
- MCP: Study Plans get their own option — `plans:read` / `plans:write` scopes, tools list/get/create/update/tick/rebalance/archive/delete, ownership + 50-plan cap via the existing study-plans API. Navbar/theme prefs and class-off/makeup MCP left as Jim directed.
- Tests: MCP scope gating (GPA read vs write, plans separate from GPA, read-only denied, other-user denied), attendance set/increment/target, target GPA set/read, plan lifecycle; study-plan tag validation. Screenshots form/grid light/dark/320 (CSS harness).

## 19 Dec 2026 — Study Plans V1 (branch `study-plan`, not deployed)

- Problem: no answer to "what do I study today, and am I still on track?" before exams; note plans went stale after one missed day.
- Fix: Explore card opens `/study-plans` (back to Explore). Grid of plan cards (name, status chip, target/days left, %, today topic), tap for detail (Today tick list, Missed with rebalance, Upcoming/Done collapsed). Create/edit bottom sheet: name, optional course link (chips from timetable, "Use exam date" from datesheet), optional target date, topics pasted one per line (bullets/numbers/duplicates cleaned), topics/day pill stepper (timer handles minutes later), revision buffer days before target, rest-day chips. Capacity warning before save with real numbers (40 topics / 10 study days / 2 per day → needs 4/day, one-tap fix), save-anyway allowed, plan shows Behind. Missed-day rebalance three ways with finish dates: spread remaining, catch up on top of next 3 study days, keep dates. Target move re-spreads undone only, done untouched (confirm first). Dropped course keeps plan with badge. Archive/delete (confirm). + button like Tasks page, flat, no glow. Spaced revision passes and timer are later bucket items.
- Data: new tables `study_plans` + `study_plan_items` (migration `0022_study_plans.sql`, not applied by Muse; worker also ensures them at runtime like tasks, so deploy order is safe). Whole-plan upsert API (`GET/PUT/DELETE /api/studenthub/study-plans`), client-made ids, ownership checked, caps 50 plans / 500 topics. Local cache is the working copy, guest plans local-only and merge up on sign-in, signed-in changes queue offline and replay (latest snapshot wins, delete cancels upsert), PKT date-only math.
- Tests: `tests/study-plan.test.ts` date edges/PKT, paste cleaning + 100 topics, rest-day spread, capacity impossible/needed, revision buffer, stats/behind, exam-move respread, rebalance spread/catchup/keep, edit merge, validation, offline queue. Package.json test-line only. Screenshots grid/detail/create light/dark/320 (CSS harness); long names clamp, status chip moved off the name row after 320px squeeze.

## 19 Dec 2026 — Attendance calculator (branch `attendance`, not deployed)

- Problem: students could not tell how many classes they can miss or must attend to keep required attendance.
- Fix: Explore card opens `/attendance` (back to Explore). Course cards from timetable, hybrid skipped, lab separate, dropped skipped, hidden kept. Attended/Missed pill stepper (grey pill, white round −/+, centre editable input). Default required 85%, editable in Settings → Grade scale page (new Default attendance required section). Can-miss/must-attend/exact/no-classes lines, percent chip green/red. Makeup counts as attended (manual +), cancelled does not count held, semester total unknown so no total claim. Storage: one `attendance` key in `user_preferences` {targetPercent, entries}, guest local, signed-in sync/offline retry; calculated values never stored.
- Class off: permanently-off part moves to collapsed Classes off section (counts kept, Class off badge, no pressure line); range off shows Paused until date; future permanent-off counts exact remaining scheduled sessions from weekly timetable until off date (cancelled/off dates excluded, makeup added) and shows classes left + secured/impossible/can-miss/must-attend within remaining.
- Tests: `tests/attendance.test.ts` formulas, 100/0 edges, hybrid/lab/dropped cards, permanent/range/future off, date counting, validator. Package.json test-line only.
- Follow-up (Jim, 19 Dec): cards concise — Attended/Missed pill steppers side by side in one row (labels above each half, compact full-width pill, smaller buttons/input), result as a plain bold line instead of a filled box, tighter gaps. Title/code/part/target + percent chip, editable input, class-off/paused/remaining lines unchanged. 320px checked, numbers no wrap.
- Follow-up (Jim, 19 Dec): Expository Writing (HUM120) hybrid card still showed — live slot is `slot_type: "online"`, `teacher_name: "HYBRID"`, no day/time, and only `slot_type` containing "hybrid" was checked. Fix: any hybrid signal skips that part (type hybrid/online, teacher HYBRID, or no day+start+end); hybrid theory with a real lab slot still shows the lab card; no-slot (hidden) course keeps its theory card. Tests: live EW shape + each signal alone, mixed hybrid-theory/lab, normal theory.

## 19 Dec 2026 — Target GPA (branch `terget-gpa`, not deployed)

- Problem: students could calculate current GPA but not the SGPA or final marks needed for a target.
- Fix: Explore card opens `/target-gpa` (back to Explore). Required SGPA from completed credits + selected semester credits, per-course target grade from the user's grade scale, required average/final marks per theory/lab part, Secured/On track/Impossible states, projected SGPA/CGPA footer. Pure logic in `src/shared/targetGpa.ts` reusing `grade.ts` unchanged. Targets stored as one `targetGpa` key in `user_preferences` (no new table/columns; clean shape for later migration), guest local-only, signed-in cache/sync/offline retry.
- Tests: `tests/target-gpa.test.ts` (required 3.92, impossible 4.12/max 3.94, OOP 78.7% then 39/50, secured, lab split, custom scale, validation). Suite 252/252, build pass. Phone screenshots light/dark (CSS harness).
- Follow-up (Jim, 19 Dec): required lines show marks numbers with percentage in brackets — e.g. `Theory: Mid 20/25 (80%) · Final 39.5/50 (79%)`. Mid defaults /25, Final /50, entered mark totals override; before mid both expected numbers show, after mid exact Final number. Theory/lab separate, ceil to 0.5.
- Follow-up (Jim, 19 Dec): lab courses with Final as sole remaining unknown in both parts show a 2-row tradeoff table instead of fixed lines — Theory Final x (6 values, step 1, centred on current required), Lab Final y needed for target, tap column selects, caption marks + bracket %. Lab `>50` impossible, `0` secured. Theory/lab-only and before-mid courses keep fixed lines.
- Follow-up (Jim, 19 Dec): projected summary moved from the bottom card into a combined hero (no sticky floating card) — Current CGPA + credits done | Target CGPA input, Required SGPA big number + Achievable/Secured/Impossible status, then "If every target is hit" with Projected SGPA / New CGPA / Buffer columns (green +, red −) and meets/below line. Bottom duplicate card removed; semester picker stays under the hero summary. Projection shows when computable even without a target CGPA (Buffer `—`); partial targets show targeted-credits note in hero. Tests 254/254, build pass, hero screenshots light/dark/320 (CSS harness).
- Follow-up (Jim, 19 Dec): transforming header — when the hero scrolls out, a navy mini summary card replaces the idle page header (fixed overlay, no layout jump, GPA page header untouched): strictly 2 lines, PROJECTED / NEW CGPA / BUFFER titles on top, values below, buffer green/red, live-updates as course targets change below. No back arrow inside (wastes space; phone back still returns to Explore). IntersectionObserver on the hero; only when a projection is computable, otherwise the normal header stays. Scrolling back to the top restores header + hero. Tests 254/254, build pass, top/scrolled screenshots light/dark/320 (CSS harness).
- Follow-up (Jim, 19 Dec): hero card compacted to a three-column top — Current CGPA + credits done | Target CGPA input (tap to edit) | Required SGPA + Achievable/Secured/Impossible — then divider and "If every target is hit" Projected/New CGPA/Buffer columns; Meets line dropped (Buffer says it); semester picker moved outside the hero as its own row below. Tighter padding/gaps, smaller numbers, target input and semester picker 44→36px tall, labels nowrap/shrink at 320px. Mini transforming header unchanged. Harness before/after heights in screenshots, light/dark/320 checked.

- Follow-up (Jim, 19 Dec): tradeoff table default highlight is now the column where the difference between Theory Final and Lab Final is minimum (most balanced pair, e.g. OOP 43 / 44.5 diff 1.5 instead of the same-% 45 / 38.5); caption follows that column, tap still selects any column. Impossible lab columns are excluded from the default while a feasible column exists; ties take the first column from the left. Window generation unchanged. Highlight has no bold outline — soft tint column (rounded top/bottom cells joining as one, stronger in dark) with bold navy numbers only.
- Follow-up (Jim, 19 Dec): tradeoff window now shifts around the balanced point (theoryFinal ≈ labNeed, solved from the lab-need line) so the highlighted min-difference column lands 3rd or 4th, closer to the middle. Candidate windows scored: highlight in column 3/4 first, then fewer impossible columns — OOP window 46..41 (highlight 43 / 44.5 fourth, one impossible 41 / 50.5) instead of 45..40 (third but two impossible) or the old 47..42 (fifth). Near the 0/max edges the clamp can leave the highlight nearer an end (balanced 49/49 stays second in 50..45; balanced 1/1 stays fifth in 5..0) — unavoidable there. Soft tint/no outline and tap-to-select unchanged. Tests 255/255, build pass, screenshot light/dark (CSS harness).
## 19 Dec 2026 — dropped-course deadlines hidden for Owner too (branch `studenthub`, not deployed)

- Problem: Owner dropped Pre-Calculus (MTH092) but its deadlines, created by him for the section, still showed on his Home — the Owner/creator/CR exception in the tasks response overrode the dropped-course filter.
- Fix: tasks response checks `user_removed_courses` first — dropped-course section deadlines leave every student view (Home/Calendar/Tasks/MCP) for Owner/creator/CR too, legacy no-slot rows included; hidden-course deadlines stay; CR manage list (`/cr/deadlines`) still shows everything. Client also filters cached section tasks by dropped codes so they vanish instantly on drop. Old exception logic kept commented in `src/worker/routes/tasks.ts`.
- Tests: MCP dropped/hidden test extended — Owner-created legacy dropped deadline absent from `list_deadlines`, hidden-course deadline present, Owner CR list still contains it.

## 18 Dec 2026 — Mark day / classes gold action card (branch `new-feat`, not deployed)

- Problem: the bulk entry card looked like another white class entry, so it was easy to miss above the slot list.
- Fix: visual only — muted-gold surface matching the CR card colour family (`.cr-bulk-card`, Glass/Classic light/dark), calendar SVG icon in a light translucent squircle, subtitle "Whole day or classes off period", chevron right. Click behaviour, form and bulk groups unchanged.

## 18 Dec 2026 — whole-day / classes-off bulk class changes (branch `new-feat`, not deployed)

- Problem: university closed or all-online for a day meant editing every class one by one; a section-wide break had no single mark.
- Fix: CR timetable gets **Mark day / classes** — same bottom-sheet form as the per-class change (segmented Cancelled/Online/Class off, From/Until native dates, permanent toggle, note/link, same Save placement) with a Whole day / Classes off scope switch. Whole day applies to every regular class on that date (hybrid/no-day excluded); classes off applies to every dated class for a From–Until range or permanent, past history stays. Stored as one `class_exceptions` row per affected slot sharing `group_id`/`scope`, so student display, hero-skip, offline cache and per-class removal reuse the single-class logic; exact duplicates are skipped with created/skipped counts reported, and the group lists on the CR page with one-tap remove. CR own section only, Owner any.
- Tests: bulk slot selection (whole-day weekday only, hybrid excluded, classes-off all dated), online times kept, range/permanent forward-only in `tests/cr.test.ts`; bulk create/delete authorization (own/other/student/Owner) and dedupe counts in `tests/cr-authz.test.ts`. Suite 248/248, build pass. Phone-width screenshots checked light/dark (CSS harness).

## 18 Dec 2026 — class changes: cancelled / online / class off (branch `new-feat`, not deployed)

- Problem: a cancelled, online, or permanently-off class could only be handled by deleting the timetable slot by hand, losing history and giving students no signal.
- Fix: new runtime table `class_exceptions` (section + slot identity + type + start/end/permanent + note/link), CR CRUD at `/api/studenthub/cr/class-exceptions` (own section only, Owner any), merged into the schedule response so Home/Calendar/offline cache share it. Cancelled needs no replacement date (makeup stays separate), online keeps day/time with room "Online" plus optional note/link, class off takes a date range or permanent and hides forward only. CR timetable entries are now tap-to-edit like Tasks, with class-change options and Delete inside the form. Student cards: cancelled greyed/strikethrough with red CANCELLED tag and hero skips it, online blue ONLINE tag. MCP `get_schedule` exposes explicit `classExceptions`.
- Tests: pure logic (range, permanent, hero skip, online room, shared-slot match, priority, validation) in `tests/cr.test.ts`, authorization create/edit/delete/move in `tests/cr-authz.test.ts`. Suite 235/235, build pass. Phone-width screenshots checked light/dark.

- 12 Dec 2026 evening: PR #3 (leak fixes H3/H4/M18 + round-3 worth-fixing + batch 2), PR #4 (live UX batch, Today hero night rule, profile card, availability Retry), PR #5 (availability auto-retry on 5xx; root cause intermittent endpoint 500s from D1 contention, not user network) merged and deployed, verified live 21:56 PKT. Deploy lesson: wrangler neither pulls nor builds. Feature branch is now `muse/new-feat`; first commit removes You Settings tile, GPA becomes full-width horizontal card. Exam datesheet feature planned from Jim's Terminal FA26 v1.3 PDF — see exam-datesheet-plan.md. Archived round-3.md and course-db-plan.md (done) into report/archive/.


All Muse work on StudentHub, newest first. Index: [README](./README.md) · Detail: [round-2](./archive/round-2.md) · [fix-plan](./archive/fix-plan.md) · [bugs](./archive/bugs.md) · [overview](./archive/overview.md)

## 12 Dec 2026 — connected catalogue implemented

- Dead tables removed after code check: `admin_config`, `roll_course_rules` (migration 0011).
- Shared search `src/shared/courseSearch.ts` (code/name/alias, tests added, 37 total) used by GPA form + timetable Add.
- Timetable options join `preset_courses` for title/credits/aliases; preset wins in `/api/preset-courses`; safe alias parsing.
- FK migration 0012: `routine_slots`/`routine_options.course_code` → `preset_courses(code)`, 571 slots verified intact.
- Deployed; live options 270, 0 `CODE - CODE` titles, `oop` alias on CSC241. Commit `004856b`.

## 12 Dec 2026 — course DB plan

- Jim found Add search shows `CODE - CODE`, name search fails; GPA form alias search (`oop`) is the standard. Plan written: [course-db-plan.md](./course-db-plan.md) — preset as single catalogue, FK from slots/options, shared search, templates retired. Live DB checked: preset 133, slots 571, 0 orphans. Plan only, nothing changed.

## 12 Dec 2026 — round 3 report

- Round 3 bug hunt done, report only: [round-3.md](./round-3.md) — High 7, Medium 16, Low 12. Worst: parallel OTP guessing (H1), login throttle variants (H2), cache-miss login data leak (H3), mutation backlog into next account (H4). Nothing fixed yet, Jim picks.

## 12 Dec 2026 — deploy + Add Course + report cleanup

- Report reorganised: [README](./README.md) is current status (first look), this log stays at root with everything, old reports moved to [archive/](./archive/) with hyperlinks. Commit `6f0217e` + archive moves.
- Sign-out fix live-tested: inline Confirm/Cancel instead of `confirm()` popup, commit `e26c347`, redeployed, sign-out verified in browser.
- Add Course live-tested signed in: add CSC103 BDS-1 → appeared in editor/timetable → drop → back to 7 courses. First attempt failed "That record already exists" — overrides FKs rejected legacy term/option ids; fixed DB + [migration 0010](../migrations/0010_legacy_overrides.sql), commit `f2ba7c6`.
- Deployed updated webapp via Cloudflare connector API (wrangler unauthenticated in VM; normal deploy is `npx wrangler deploy`): build passed after type fixes (`420a437`), migrations 0008/0009 applied to remote D1, `TURNSTILE_SECRET_KEY` set from existing widget, assets + worker uploaded. Live schedule: `term=legacy`, 270 options.
- Add Course made functional without imported term: options synthesised from legacy `routine_slots`, overrides `term='legacy'`, commit `ef9b36d`. Detail: [README](./README.md#add-course--how-it-works-now).
- Deferred Medium M1/M2/M3/M5 fixed in one commit `42a4ba1`: login throttling, Turnstile fail-closed, delete-account re-auth, payload caps. Detail: [round-2](./archive/round-2.md).
- Low L1–L15 fixed: L6 dead storage deleted (`d946a9b`, `bd91171`), rest one commit `f9c6c14`. Detail: [round-2](./archive/round-2.md).
- PR #2 merged by Jim 10:17 PKT (round 2 High 7/7, Medium 27/31 at merge). Jim: no new branch after this, work straight on `studenthub`.
- Round 2 remaining Medium fixed (M12–M14, M16, M17, M20, M22, M24, M26, M28–M31), student-hurt batch (M15, M19, M21, M23, M25, M27), GPA batch (M6–M11), M4 guest-sync validation. Tests grew to 34/34. Detail: [round-2](./archive/round-2.md).
- Round 2 High H1–H7 fixed, one commit each. Detail: [round-2](./archive/round-2.md).
- Round 2 code-only bug hunt: IDOR clean, `grade.ts` no bug, one account-takeover hole (H1), several data-loss paths.

## 12 Dec 2026 — round 1


- Round 2 code hunt done (see round-2.md). H1 OTP oracle fixed on new branch `muse/studenthub-round2` from `studenthub`, commit `d14ff0c`. PR #1 (#1-#10) merged by Jim 12 Dec 09:21 PKT, not yet deployed (no Cloudflare device handy).
- Fix-plan #10 done: `tests/grade.test.ts` (Node built-in test runner, no new dependency; outside `src/` so build typecheck is untouched) + `npm test` script. 8 tests, all passing locally: IDEA case adapted to current scale (81% = 3.66/A-), provisional without final, no assignments, max-100 exams, pass theory/lab separately, SGPA weighting, CGPA with previous semesters, round2. Commit `b8840fe1f6bea4c35b9714decc4c686d97867bd1`.
- Fix-plan #9 done: sign-out in SettingsMenu now asks `confirm('Sign out of StudentHub?')` first (same pattern as delete-account/clear-guest). Commit `0a72bf1320b89565e71430176ab4de4aecd53ca3`. No build run locally (no `node_modules`).
- Fix-plan #8 checked, NOT fixed: Jim asked to verify with test data first. Default scale values render clean in GradeScaleView inputs (`3.66`), CourseCards `toFixed(2)`, Dashboard `round2(...).toFixed(2)` (test SGPA 56.59/17 = 3.3288… → `3.33`); SQLite REAL and JSON round-trips stay `3.66`. Report artefact `3.660000085830689` matches float32, unused here. Corrected bugs.md/database-code.md/fix-plan.md; no code change.
- Fix-plan #7 done: Teacher info header counts distinct course codes from slots (same source as the list; was `schedule.courses.length`, could show "0 courses" above entries), avatar initial strips Dr/Mr/Mrs/Ms/Miss/Prof title. Commit `4ed47360af11ed79591885082e4c9a5f52f653f4`. No build run locally (no `node_modules`).
- Fix-plan #6 done: CourseForm validation now shows an inline error (empty name, invalid total credits, non-integer theory/lab credits, theory+lab ≠ total with the numbers) instead of silently returning. Commit `8ffae9aa8a2f1946789170e6ab2a70ff3d97fcdf`. No build run locally (no `node_modules`).
- Fix-plan #5 done: `ensureProgramSchedule` cached per isolate (module-level promise, cleared on failure so next request retries). DDL runs once per worker instance instead of ~12 statements per request. Commit `d3762e585f52f6f97d6473559b335a7b62bbb39e`. No build run locally (no `node_modules`).
- Fix-plan #4 done: removed dead duplicate `DELETE /api/account` from `academic.ts` (+ its now-unused `deleteCookie` import). Live handler in `auth.ts` unchanged, so account deletion behaviour is identical. Commit `2218d7c51f06affae50e86604da0c37a856585e3`. No build run locally (no `node_modules`).
- Fix-plan #3 done: notifications bell in TodayTab now toggles a "No notifications yet." empty state (was dead UI, no onClick). Bell/layout kept per UI_Spec. Commit `9207d265729f682e6a7a81c3ee90c6ee5dfa9fa2`. No build run locally (no `node_modules`).
- Fix-plan #2 done: copy fixes in one commit `3163c0028bca26da1ccd92b0c3249ca6c63ff4fb` — "quizzes" plural (was "quizs"), "1 credit" singular in CourseCards + VisibleCourses, "+ Add previous semester" label (was "Add previous SGPA"), empty-programme timetable message, removed duplicated "—" credits line in empty GPA summary, title-cased display name in Today greeting + You tab (`titleCaseName` in shared.tsx; stored name unchanged). No build run locally (no `node_modules`).
- Fix-plan #1 done: removed `minLength={8}` from the login password field in `src/web/pages/Auth.tsx` only — register/reset still enforce 8. Commit `fcd6891e26147dbcef37339953843120a623d7a6` on `muse/studenthub-fixes`, verified by reading the file back from GitHub (2 `minLength` left, both register/reset). No build run locally (no `node_modules` in the snapshot).
- Explored the live app as guest + test account (phone width); wrote the first five reports (overview, bugs, course-search, mobile-ux, database-code) in the Notes repo.
- Annotated reports with Jim's known trade-offs: Explore tab hidden by design, catalogue incomplete on purpose.
- Created branch `muse/studenthub-fixes` from `studenthub`; copied reports into `report/` here; removed them from the Notes repo after verifying the copy. (An earlier `claude/studenthub-fixes` branch at the same commit still exists; Muse's GitHub tools cannot delete branches.)
- Moved `IDEA.md` into `docs/` at Jim's request. It is the original GPA-calculator spec — ignore for StudentHub decisions.
- Read `docs/` blueprints, then the full `studenthub` source. Rewrote/expanded all reports against code reality; corrected the integer-hundredths suggestion (floats are by design) and the "timetable add is dead" finding (editor built, options data not imported live).
- Added `README.md` (index), `codebase-map.md`, `alignment.md`, `fix-plan.md`, `work-log.md`.
- No code changes yet. No deploy. `studenthub` and `main` untouched.
