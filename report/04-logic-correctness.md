# 04 — GPA, target, attendance, calendar, tasks and plans

Base: `studenthub` `c00fa04`. Examples below were verified against the shared logic where stated.

## P1 confirmed wrong answers / invisibility

### Target tradeoff contradicts status and separate-pass rule
Course status marks impossible if either part cannot reach target percent (`src/shared/targetGpa.ts:164-165`), while tradeoff/max-reachable use credit-weighted course percent (`:88-109`). Example: theory earned 50/50 remaining, lab earned 0/50 remaining, target A- 80 → status impossible, max reachable 87.5, tradeoff shows feasible pairs.

Tradeoff also ignores separate theory/lab pass floors (`src/shared/grade.ts:149-167`). Example: target D, theory earned 50, lab earned 0 → default tradeoff theory-final 13 + lab-final 11 claims D, but lab is 11% and actual result is F. Every column is below the lab pass floor.

### Attendance zero-held and UTC today
`attendanceWithRemaining(0,0,85,10)` returns exact/can-miss 0/must-attend 0 (`src/shared/attendance.ts:88-93`); correct is must-attend 9, can-miss 1. Attendance defaults today to UTC (`attendance.ts:178`) and caller passes undefined (`AttendancePage.tsx:108`), so 00:00–04:59 PKT uses yesterday. Study plans use PKT today; attendance/calendar/deadlines/exams use UTC or device-local — three definitions of today.

### Section deadlines can become invisible
Slot IDs are recomputed on create/edit; no matching routine slots stores `slot_ids_json=[]`, and ordinary students then cannot see the deadline (`src/worker/routes/tasks.ts:70-89`, `:185-188`, `:234`, `:277-283`). Legacy null stays visible, so an edit can hide a previously visible deadline. This hits CR deadlines added before timetable import or after routine changes.

### Provisional F and false secured targets
Separate-pass F uses provisional percents (`grade.ts:149-167`): theory complete 90%, lab first assignment 0/25 → F/0 points mid-semester. A component counts graded after the first quiz/assignment (`grade.ts:28-42`), so target can report secured while future quizzes can still pull the average down. `complete` has the same flaw and feeds semester completion.

### Credit-split mismatch can exceed 100%
Course percent divides by `course.credits` (`grade.ts:114-123`), target divides by theory+lab credits (`targetGpa.ts:166-172`), and validation does not require equality (`academic.ts:29-41`). Credits 3, theory 3, lab 1, both parts 100% → 133.3%.

### Study-plan unscheduled items report on-track
Undone `scheduledDate:null` items are invisible to overdue/today/upcoming/finish date (`src/shared/studyPlan.ts:209-232`). A plan past target with one unscheduled topic can report on-track with negative days left. Whole-plan PUT is last-write-wins without version, so stale offline devices overwrite newer toggles.

### Preferences merge loses updates
Whole JSON read-modify-write loses concurrent key updates; shallow merge replaces nested taskSettings/attendance/target objects and can wipe keys from another device (`academic.ts:129-132`).

## P2 GPA/target gaps

- Duplicate mid/final marks: first wins, order-dependent; server has no uniqueness. Portal import dedupes, manual/API/MCP do not.
- Grade-scale PUT bypasses scale validation: duplicate/non-monotonic values and no 0% entry are accepted. Target letters cap at 3 chars while scale allows 10.
- Previous-semester credits unbounded and SGPA up to 5; guest-sync IDs/credits/labels unbounded and ID collisions silently ignored.
- `ensure-program` can match a repeated course in a later semester; template scheme/credits are weakly validated; concurrent calls can duplicate semesters.
- One corrupt scheme JSON makes all GPA data 500. Export omits tasks/plans/preferences/attendance.
- Required SGPA with zero semester credits returns achievable; incomplete semesters are ignored in current-before-semester; projected target uses float equality.
- Quiz/assignment component averages ratios rather than total/total; a 1/1 quiz counts like 9/10. This may be intended but is undocumented. Grade-step impact hardcodes 1/3 steps, wrong for custom scales.

## P2 attendance gaps

- No-slot parts return no off-state even under course-wide permanent exception.
- Future permanent-off requires all slots off on the same date, else no remaining count.
- Range-off uses max end date, so a card can stay paused after one slot resumes.
- Remaining sessions include today's session even if already held/counted.
- Makeup type casing variants never match a part.
- Negative/fractional/NaN direct inputs produce nonsense, although stored preference validation guards normal UI values.

## P2 calendar/date/task gaps

- Impossible dates roll over: 2027-02-29 and 2026-02-31 can pass validation in class exceptions/makeup/moved deadlines.
- Exception matching can ignore program/section/course or theory/lab type; same-type ties keep first, not newest.
- Deadline sorting uses string comparison, wrong for mixed offsets. Invalid due dates behave differently on Home, Calendar and own-task groups.
- Exams: null section queries empty section and returns none for single-section programs; bare section letter can form the wrong section short; corrupt rooms JSON 500s; exam today is device-local.
- Task list slugs collide for punctuation/non-Latin/long names and silently merge lists.
- Task PUT full-replace wipes omitted tags/course/place/kind; incomplete section target silently keeps old destination.
- Tag uniqueness with nullable columns does not prevent duplicates in SQLite; recreating a deleted tag can return 201 while staying deleted. Section retag also rewrites whole-semester tasks.
- No pagination/per-user limits; naive due-at without offset is parsed as UTC, shifting MCP local-time deadlines by five hours for PKT.
- Offline queued-op application does not apply kind/list/note changes; queue validation accepts some malformed IDs/bodies.

## P2 study-plan gaps

- Zero topics with past target reports does-not-fit; fractional topics/day fit check disagrees with spread flooring.
- Duplicate rest days can be treated as all-study.
- Duplicate edited topic titles can emit duplicate item IDs and make the server reject the whole plan.
- Validation silently truncates names/titles/tags and accepts unbounded timestamp strings.
- Catchup can schedule past target without signalling it; per-day does not reflect catchup load.
