# StudentHub UI Specification

**Status:** Product/design target for v1 alignment; compact card spacing is the implementation standard.
**Related:** [PRD](./PRD.md), [AppFlow](./AppFlow.md), [TRD](./TRD.md), [Plan](./Plan.md)

## 1. Design principles

- Mobile-first, fast to scan, and usable with one hand.
- Schedule information remains legible at a glance and cached content remains visible during refresh.
- Keep layouts tight and compact; standard cards and list rows use `p-2.5` or `px-3 py-2.5` unless a specific exception is named below.
- Use the smooth-squared radius hierarchy defined below across StudentHub pages, cards, and controls, except where circular icon buttons (such as the notification bell icon) are intentionally kept round.
- Use clear states and labels; never imply that an offline change has synced.
- Shared admin data and personal course preferences must look and behave like different data ownership layers.
- Keep v1 to Today, Timetable, You, onboarding, Guest Mode, and the existing GPA & Marks Calculator. See [PRD](./PRD.md) and [AppFlow](./AppFlow.md); do not add standalone modules or navigation items.

## 2. Design tokens

These tokens reflect the current visual palette where possible; compact spacing and radius rules below are the required v1 standard.

| Token | Value / rule | Usage |
|---|---|---|
| Page background | `#f3f4f1` | StudentHub canvas |
| Surface | `#ffffff` | Cards, forms |
| Primary navy | `#16336d` | Primary action, selected state, links |
| Navy hero | `#103274` | Today active/UP NEXT hero |
| Primary text | `#172235` | Headings and key schedule content |
| Body text | `#344054` / `#5e6876` | Body and secondary labels |
| Muted text | `#667085` | Supporting metadata with AA contrast |
| Border | `#e7e8e3` | Card and control boundaries |
| Error | Accessible red on a pale red surface | Error messages and destructive confirmation |
| Success/pending | Accessible green/amber with text or icon | Confirmation and sync state |

### Exact radius hierarchy

These are the permitted corner-radius rules for UI in scope: StudentHub routes (including auth/account/support pages and the GPA & Marks Calculator view) and `admin_cuisb` pages. The admin app may retain its existing dark color palette; the radius hierarchy is shared.

| Radius | Apply to |
|---|---|
| `rounded-xl` | Hero cards and primary schedule/profile cards. |
| `rounded-lg` | Compact/secondary cards, icon boxes, grouped boxes, and weekday selector buttons. |
| `rounded-md` | Badges, chips, inputs, and action buttons, including all button variants below. |

Keep cards and rows compact—use `p-2.5` or `px-3 py-2.5` (10–12px) for standard card interiors and short list rows. Avoid `p-4` or larger on standard cards. The sole page-card padding exception is the Today navy hero, which retains its current `p-4` unchanged. Circular icon buttons (such as the notification bell icon) may remain round (`rounded-full`) when needed, while cards, list rows, inputs, badges, and standard buttons follow the smooth-squared hierarchy above. Do not leave legacy `rounded-2xl` or `rounded-3xl` on cards, rows, or containers.

### Spacing and responsive shell

- Keep internal padding tight across cards, list items, and sub-views: default to `p-2.5` / `px-3 py-2.5`, with `8px` list gaps and `12px–16px` between sections. Do not use generous padding to make short rows appear taller.
- StudentHub content column: maximum width 448px; horizontal page gutter 20px on narrow screens and 24px at the `sm` breakpoint and above.
- Top content inset: `max(16px, env(safe-area-inset-top))`.
- Bottom fixed navigation inset: `max(12px, env(safe-area-inset-bottom))`. Reserve content padding below the final section so the fixed navigation never covers content or actions.
- Keep 44×44px minimum interactive hit areas even where the visible icon/control is smaller. Expand hit targets cleanly without inflating card height or visual padding.
- Do not introduce horizontal scrolling at mobile widths. At wider viewports, retain the narrow reading column rather than stretching schedule rows edge to edge.

### Typography

- Use the current Inter/system sans-serif stack.
- Page title: approximately 22–26px, semibold/bold, tight line-height.
- Card title: approximately 14–17px, semibold.
- Body: 14–16px for primary instructions; 12–14px for schedule metadata.
- Keep line-height compact so metadata and times stay crisp and do not wrap awkwardly. Do not use tiny, low-contrast text for room, time, instructor, loading, or sync state.

## 3. Page structure and spacing

### Shared StudentHub shell

1. Respect the top and bottom safe areas.
2. Keep the content column and gutters consistent on Today, Timetable, You, Visible courses, onboarding, and Guest Mode.
3. Use a single primary navigation with Today, Timetable, and You. The existing Explore tab is not in the v1 navigation target.
4. Keep GPA & Marks Calculator as an existing routed view reachable from Today; it is not a new primary navigation item.
5. On pages with fixed bottom navigation, leave sufficient bottom content padding for the full navigation height plus its safe-area inset.

### Today

Order and spacing:

1. **Greeting/date header:** greeting above date, compact line spacing; 8px bottom gap.
2. **Active/UP NEXT hero:** full-width `rounded-xl` primary card; preserve its current `p-4` padding. The UP NEXT/status label and adjacent time label use the same `text-xs font-bold` typography. Keep course/title, time, and available room/instructor grouped closely.
3. **Rest of today:** render only when there are additional remaining slots after the hero class. Place 8px below the hero; use a `rounded-lg` compact secondary card with `p-2.5` or `px-3 py-2.5` and `8px` between slot rows. Keep time labels legible without awkward wrapping. Do not render an empty card or empty-state placeholder.
4. **GPA & Marks Calculator link:** place 8px–12px after the schedule content with `px-3 py-2.5` compact padding. Use a `rounded-md` Soft/Tinted or Secondary button treatment so it is visible without competing with the hero.

Use compact vertical rhythm throughout Today. If there are no remaining classes, the hero communicates the no-class/caught-up state and the Rest of today card is omitted.

### Timetable

Order and spacing:

1. **Header:** date, Timetable title, and academic profile summary; 12px gap below.
2. **Weekday selector:** one compact row with 8px gaps. Each day button has `rounded-lg`, compact padding, and a minimum 44×44px target. Distinguish selected day and current day without color alone.
3. **Daily slots:** begin 12px below the selector; stack rows with 8px gaps. Each routine row uses `rounded-xl`, `px-3 py-2.5` padding, aligned start/end times, and readable course, room, and instructor metadata.
4. **Empty/error state:** use a `rounded-lg` secondary container with `p-2.5` or `px-3 py-2.5`. When cached slots exist, keep them visible during refresh or API failure.

Do not add schedule editing, alternative-slot selection, or additional timetable tabs in v1.

### You and Visible courses

**You page order and spacing:**

1. Header with page title; 12px below it.
2. Academic profile as a `rounded-xl` primary card with compact padding (`12px–14px`). Show program, semester, and section only; never show a roll number in this user-facing profile.
3. Profile edit fields appear in place with compact spacing (`12px` between field groups and `6px–8px` between label and control).
4. Existing profile subpage shortcuts/actions follow with 8px–12px gaps and `rounded-lg` secondary cards with compact padding. A derived Teacher info view may remain only as an existing subpage; it is not a new top-level tab and must use the filtered schedule.

**Visible courses page order and spacing:**

1. Back control, page title, and visible-course count in one header row; 12px gap between control and title block; 12px below the header.
2. Show actionable preference errors or remove/restore confirmation above the list.
3. Stack course cards with 8px gaps. Use `rounded-lg` compact/secondary cards with `p-2.5` or `px-3 py-2.5` so short items stay crisp and never look bloated.
4. Keep Remove on the course row. Put removed courses in a separate restore area below the visible list; Restore returns the course and its slots to all derived views.
5. Use one persistent remove/restore behavior. Do not combine a view-local Visible/Hidden toggle with a separate persistent Remove action. Keep two-line Teacher info rows at `px-3 py-2.5` with `8px` between rows.
6. For guests, omit course preference actions and account-sync state entirely.

### Onboarding

1. Use a single-column form in the shared content width with 20px mobile gutters and compact vertical spacing.
2. Place the step title/instruction first, then the active field; use 12px between field groups and 6px–8px between each label and input.
3. Reveal Program, then Semester, then Section only after the previous selection is complete. Do not render future fields early as disabled placeholders.
4. Program and Semester options come only from configured database choices. If zero sections exist, omit the selector and store no section; if one exists, select it and omit the selector; if multiple exist, show only those exact values.
5. Place inline validation immediately beside the relevant field. Keep values and current step after network/validation errors.
6. Place the primary continue/save action 16px–20px after the final visible field. Use the 44×44px target and button rules below.

### Guest Mode

1. Show a short Guest/home introduction and a clear way to continue into the existing local GPA & Marks Calculator.
2. Generic/home tools may be shown only when they already exist; do not add standalone Attendance, Past Papers, Tasks, Focus, or Resources modules.
3. Do not show account-only academic schedule choices, course remove/restore controls, or account preference sync status.
4. Keep Guest actions local and clearly identified as local where persistence matters.

## 4. Button variants

All action buttons use `rounded-md` with compact padding, have a minimum 44×44px hit area, and preserve a visible focus indicator.

| Variant | Visual treatment | Use |
|---|---|---|
| **Primary Solid** | `#16336d` fill, white text; hover uses a darker navy. | Main continue/save/confirm action. One dominant primary action per form/section. |
| **Secondary / Outlined** | White surface, 1px neutral/navy border, navy text. | Back, cancel, secondary navigation, and non-destructive alternatives. |
| **Soft / Tinted** | Pale navy-tinted surface, navy text, subtle border where needed. | GPA link, selected supportive action, or low-emphasis navigation. |
| **Destructive / Remove** | Pale red surface or red outline with accessible red text; avoid solid alarming fills for routine removal. | Remove a course or confirm an irreversible destructive action. Provide a clear Restore/Cancel path when reversible. |
| **Disabled / Loading** | Keep the variant's readable contrast; disable hover/active changes and show concise loading text with a progress indicator when applicable. | Prevent duplicate submission while an operation is pending. Expose disabled/busy state semantically; do not rely on opacity alone. |

## 5. Transitions and motion

- Use `120–180ms` with `ease-out` for color, border-color, and box-shadow transitions.
- Avoid heavy motion, bounce/spring effects, scaling, or large position shifts. State changes should remain calm and immediate.
- Provide full `prefers-reduced-motion: reduce` support on every page and shared component:
  - Disable non-essential transitions and animations or reduce them to effectively instant.
  - Do not require motion to communicate selection, loading, success, or error.
  - Respect reduced-motion preference for smooth scrolling and animated navigation as well as CSS transitions.
- Loading indicators may animate only while loading; provide a static accessible state when reduced motion is requested.

## 6. UI states

| State | Required presentation |
|---|---|
| Initial loading, no cache | Stable skeleton/progress indicator with an accessible label; provide an error/retry path if it fails. |
| Refreshing with cache | Keep cached content visible; use a subtle non-blocking refresh indication. |
| Empty schedule | Explain that no schedule is configured for the selected profile; do not imply a network failure. |
| Offline with cache | Keep content usable and identify it as cached/offline. |
| Pending sync | Identify the change as saved on this device and awaiting sync. |
| Sync/API error | Preserve local content, show an actionable message, and allow retry. |
| Remove/restore success | Update schedule-derived views immediately; announce the result with a status message. |
| No remaining classes | Omit the Rest of today card completely. |

## 7. Accessibility and contrast

- Meet WCAG 2.2 AA contrast: 4.5:1 for normal text and 3:1 for large text and meaningful UI graphics.
- Never communicate selected day, error, removal, or sync state through color alone; include text, shape, or accessible labels.
- Preserve visible keyboard focus and logical focus order. Do not remove outlines without a replacement.
- Use semantic headings, buttons, forms, and status/alert regions. Provide accessible names for icon-only controls.
- Keep touch targets at least 44×44 CSS pixels; support zoom and narrow screens without horizontal scrolling.
- Announce async schedule and preference updates to assistive technology without repeatedly announcing background refreshes.
- Honor safe-area insets for the page and fixed navigation; ensure the final focusable control is not obscured.

## 8. Current visual alignment

The current StudentHub palette and mobile content column are suitable foundations. Apply the compact padding standard to StudentHub, calculator, and `admin_cuisb` cards and rows; keep the Today hero at its existing padding and preserve the circular notification bell. The YouTab source is intentionally excluded from this refinement until its upcoming features are implemented; the design target remains documented above. Preserve calculator behavior and calculations; this is a visual consistency requirement, not a calculator redesign.

### GPA & Marks Calculator

- Place `Current CGPA`, active-semester `SGPA`, and `Provisional CGPA` in one compact `rounded-xl` summary card with three equal columns. Current CGPA is the credit-weighted average of completed prior semesters and excludes the active semester; show `—` when no completed prior credits exist. Provisional CGPA combines those prior completed semesters with the active semester.
- Keep summary labels on one line at mobile widths, and show each column's associated credits below its value. Keep provisional badges small and prevent horizontal scrolling.
- Keep the GPA page header and Back button compact. Assessment inputs use `h-9`, `text-sm`, and `rounded-md`; category headers use a compact `+ Add` action with a usable tap target. Keep 6px between assessment rows and 10px between categories.
- Use `p-3` for Theory/Lab containers and keep surrounding expanded course cards compact. Continue to use compact spacing in assessment rows and delete controls.
- Keep calculator card, grouped-container, badge, input, and button radii within `rounded-xl`, `rounded-lg`, and `rounded-md` respectively.
