# StudentHub — fix plan

Small pieces, one commit each, on `muse/studenthub-fixes`. Jim reviews and merges. Keep it simple — campus-scale app, no over-engineering. Index: [README](./README.md).

## Safe now (no schema, no data dependency)

1. ~~Login password: drop `minLength` on the login form only (`Auth.tsx`).~~ Done 12 Dec 2026, commit `fcd6891`.
2. ~~Copy fixes in one commit:~~ Done 12 Dec 2026, commit `3163c00`. Copy fixes were: "quizs" pluralisation, "1 credits", "Add previous SGPA" label, empty-programme message, duplicated empty GPA summary lines, title-case display name.
3. ~~Dead bell:~~ Done 12 Dec 2026, commit `9207d26` (empty-state toggle). Dead bell was: remove the button until notifications exist, or point it at a real empty state. (UI_Spec keeps the bell shape when it returns.)
4. ~~Delete the dead duplicate~~ Done 12 Dec 2026, commit `2218d7c`. Delete the dead duplicate `DELETE /api/account` in `academic.ts` (auth.ts handler is the live one).
5. ~~Cache `ensureProgramSchedule`~~ Done 12 Dec 2026, commit `d3762e5`. Cache `ensureProgramSchedule` per isolate after first success.
6. ~~CourseForm:~~ Done 12 Dec 2026, commit `8ffae9a`. CourseForm: inline error message instead of silent validation return.
7. ~~Teacher info:~~ Done 12 Dec 2026, commit `4ed4736`. Teacher info: count from slots-derived courses so header matches entries; strip Dr/Mr/Ms from avatar initial.
8. ~~Grade-scale display rounding (float artefacts) at input/display boundary.~~ Checked 12 Dec 2026 with test data: not a real problem, no code change. See bugs.md.
9. ~~Sign-out confirmation.~~ Done 12 Dec 2026, commit `0a72bf1`.
10. ~~Grade-calc unit tests~~ Done 12 Dec 2026, commit `b8840fe`, 8/8 passing. Grade-calc unit tests from the IDEA.md test case + provisional/pass-separately cases; add `test` script.

## Needs Jim's decision

- Guest restriction to PRD v1 (local GPA only) — behaviour change for current guest users.
- Duplicate GPA course: warn-only (recommended) vs block.
- Nav target: remove Explore from default tabs / GPA entry from Today (Phase 4).
- Empty timetable-editor message wording once options import is scheduled.

## Blocked on data / Phase 1 audit

- Import routine options + set active term → timetable editor goes live; then verify add/edit/drop/restore end to end.
- Fix live catalogue rows: duplicate BCS-1 sections, "MTH092-MTH092" 0 credits, HUM120 missing day (admin/import side).
- Verify remote D1 migration ledger (0001–0007), then remove runtime DDL from `ensureProgramSchedule`.
- Section label canonicalisation (BCS-11A class): one stored format + shared formatter; needs a data check first to know existing stored values.

## Later (v1 alignment, bigger pieces)

- First-sign-in onboarding prompt (Program → Semester → Section) for programme-less accounts.
- Guest-to-existing-account data transfer offer.
- Offline pending-sync for routine overrides.
- Loading skeletons for first visit / pickers.
