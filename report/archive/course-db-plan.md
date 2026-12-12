# Course DB plan — one catalogue, connected tables

Index: [README](./README.md) · [work-log](./work-log.md) · [round-3](./round-3.md)
Status: IMPLEMENTED 12 Dec 2026 (steps 1-3 + dead tables), deployed live. Remaining: templates drop after one release, import upsert, user-course FK.

## Problem (seen live)

Timetable Add shows `AIC270 - AIC270` (code repeated), searching `p` for Programming
Fundamentals finds nothing. GPA course form searches fine (`oop` → Object Oriented
Programming). Reason: GPA form reads `preset_courses` (name + aliases); timetable Add
reads legacy options built from `routine_slots` + `course_templates`, title falls back
to code. Two catalogues, disconnected.

## Current DB (checked live 12 Dec 2026)

| Table | Rows | Key facts |
|---|---|---|
| `preset_courses` | 133 | `code` PRIMARY KEY, name, credits, has_lab, theory/lab credits, `aliases` JSON, approved |
| `routine_slots` | 571 | program, semester, section, `course_code` (no FK), day/time/room/teacher/type |
| `course_templates` | 1 | courses as JSON blob — cannot FK, source of title fallback |
| `routine_options` | 0 | imported-term editor data, empty |
| `courses` (user GPA) | 33 | user copy: name/credits/code, no FK to preset |

Checked: **0 orphan slot codes** (every slot code exists in preset), **0 duplicate preset codes**.
Data is already clean enough to connect.

## Target design

`preset_courses` is the single catalogue. Everything else references `code`.

- `routine_slots.course_code` → FK `preset_courses(code)` ON UPDATE CASCADE, ON DELETE RESTRICT.
- `routine_options.course_code` → same FK; drop copied `course_title`/`credit_hours`, read from preset.
- User `courses.code` → FK preset, nullable (custom courses allowed); name/credits stay as user snapshot so GPA history doesn't change if preset edited.
- `course_templates` retired: programme/semester course list = DISTINCT codes from slots for that programme/semester/section.
- Search/display shared: one server search over preset (code, name, aliases) used by GPA form and timetable Add. Display `CODE - Name` everywhere. After click each does its job: GPA adds to marks; timetable Add shows sections/slots for that code.
- CRUD propagation: edit name/credits/aliases in preset → timetable, Add search, teacher/visible lists update automatically (they join preset, no copies).
- New course flow: adding a slot with unknown code first inserts preset row (code, name, credits, aliases), then slot. No orphan, no `CODE - CODE`.
- Delete: preset course with slots cannot be deleted (RESTRICT) until slots removed.

## Migration steps (in order, each verifiable)

1. **Read path first (no schema change):** legacy options join `preset_courses` for title/credits/aliases; Add search matches code+name+aliases. Fixes live `CODE - CODE` and `p` search immediately. (Round-3 M9 + this.)
2. **Backfill check:** assert 0 orphans, 0 duplicates, codes uppercase/trimmed (round-3 M10). Fix `MTH092-MTH092` style rows in preset if present.
3. **FK migration:** rebuild `routine_slots` and `routine_options` with FK to preset (SQLite table rebuild, copy data, verify counts 571/0, indexes recreated). D1 foreign_keys on.
4. **Retire templates:** schedule/courses built from slots+preset; stop reading `course_templates`; keep table one release, then drop.
5. **Write path:** admin/import slot creation upserts preset first in same batch; import script validates code exists or creates preset row from CSV name/credits.
6. **User courses link:** add FK nullable, backfill code match where exact; GPA add-from-preset stores code.
7. **Verify:** tests + live check — search `oop`, `tnw`, `p`, `programming`; Add shows name; edit preset alias, search finds it; slot with new code creates preset row (test account, then clean).

## Risks / decisions for Jim

- Preset credits INTEGER vs user credits REAL — keep, convert on copy.
- Alias JSON in preset: keep (works), validate on write (round-3 L12 malformed JSON 500).
- Custom user courses not in preset: allowed, code NULL, no alias search.
- Term import later: options join preset same way; legacy overrides migration on activation still open (round-3 M8).

## Not in scope

Explore tab, catalogue completeness (adding missing courses is data entry, Jim's list),
guest restriction, duplicate GPA course warn/block.
