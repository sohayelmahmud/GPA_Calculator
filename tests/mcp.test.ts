import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Hono } from 'hono';
import { requireAuth } from '../src/worker/middleware/auth.ts';
import { authRoutes } from '../src/worker/routes/auth.ts';
import { taskRoutes } from '../src/worker/routes/tasks.ts';
import { crRoutes } from '../src/worker/routes/cr.ts';
import { examRoutes } from '../src/worker/routes/exams.ts';
import { academicRoutes } from '../src/worker/routes/academic.ts';
import { routineRoutes } from '../src/worker/routes/routines.ts';
import { paperRoutes } from '../src/worker/routes/papers.ts';
import { studyPlanRoutes } from '../src/worker/routes/studyPlans.ts';
import { mcpRoutes, setMcpDispatcher } from '../src/worker/routes/mcp.ts';
import { hashMcpToken } from '../src/worker/mcpTokens.ts';
import { parseMcpScopes, MCP_SCOPE_IDS } from '../src/shared/mcpScopes.ts';

// MCP: token scopes gate tools, CR appointment still gates CR
// writes, revoked/expired tokens die, and a token alone cannot
// call the REST API from outside.

const USERS: Record<string, any> = {
  cr1: { id: 'cr1', name: 'CR', roll: null, email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B', password_hash: null },
  u1: { id: 'u1', name: 'Stu', roll: null, email: 'u1@x.test', program: 'BCS', semester: 2, section: '2B', password_hash: null },
  own1: { id: 'own1', name: 'Owner', roll: null, email: 'owner@x.test', program: 'BCS', semester: 2, section: '2B', password_hash: null },
};

function fakeDb() {
  const state = {
    tokens: [] as any[],
    crs: [{ user_id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' }] as any[],
    tasks: [
      { id: 11, scope: 'section', kind: 'deadline', program: 'BCS', semester: 2, section: '2B', title: 'Quiz 4', tag: '', tag_color: '#16336d', tags_json: '[]', course_code: null, slot_ids_json: null, due_at: '2026-12-20T00:00:00.000Z', place: null, created_by: 'cr1', done: 0 },
      { id: 12, scope: 'personal', kind: 'study', program: null, semester: null, section: null, title: 'Revise DS', tag: '', tag_color: '#16336d', tags_json: '[]', course_code: null, slot_ids_json: null, due_at: '2026-12-21T00:00:00.000Z', place: null, created_by: 'cr1', done: 0 },
      { id: 13, scope: 'section', kind: 'deadline', program: 'BCS', semester: 2, section: '2A', title: 'Quiz 2A', tag: '', tag_color: '#16336d', tags_json: '[]', course_code: null, slot_ids_json: null, due_at: '2026-12-20T00:00:00.000Z', place: null, created_by: 'other-cr', done: 0 },
      { id: 14, scope: 'personal', kind: 'personal', program: null, semester: null, section: null, title: 'Stu task', tag: 'Focus', tag_color: '#7c3aed', tags_json: '[{"title":"Focus","color":"#7c3aed","group":"Personal"}]', course_code: null, slot_ids_json: null, due_at: '2026-12-22T00:00:00.000Z', place: null, created_by: 'u1', done: 0 },
    ] as any[],
    tags: [
      { id: 21, scope: 'personal', program: null, semester: null, section: null, title: 'Focus', color: '#7c3aed', base_title: null, deleted: 0, created_by: 'u1' },
      { id: 22, scope: 'personal', program: null, semester: null, section: null, title: 'Secret', color: '#db2777', base_title: null, deleted: 0, created_by: 'cr1' },
      { id: 23, scope: 'section', program: 'BCS', semester: 2, section: '2B', title: 'Quiz', color: '#2563eb', base_title: null, deleted: 0, created_by: 'cr1' },
    ] as any[],
    nextTagId: 30,
    slots: [
      { id: 'slot-2b', program: 'BCS', semester: 2, section: '2B', course_code: 'CSC241', day_of_week: 'Thu', start_time: '14:30', end_time: '16:00', room: '107', teacher_name: 'Dr Yasir', slot_type: 'Lecture', course_name: 'Object Oriented Programming' },
      { id: 'slot-2a', program: 'BCS', semester: 2, section: '2A', course_code: 'CSC102', day_of_week: 'Sat', start_time: '11:30', end_time: '13:00', room: '111', teacher_name: 'Mr Haseeb', slot_type: 'Lecture', course_name: 'Discrete Structures' },
    ] as any[],
    exams: [
      { term: 'FA26', program: 'BCS', semester_no: 2, section_short: 'BCS-2B', course_code: 'CSC241', course_title: 'Object Oriented Programming', teacher: 'Dr Yasir', date: '2027-01-08', start_time: '08:30', end_time: '11:30', rooms_json: '["106"]' },
      { term: 'FA26', program: 'BCS', semester_no: 2, section_short: 'BCS-2A', course_code: 'CSC102', course_title: 'Discrete Structures', teacher: 'Mr Haseeb', date: '2027-01-13', start_time: '08:30', end_time: '11:30', rooms_json: '["107"]' },
    ] as any[],
    makeups: [
      { id: 'makeup-2b', program: 'BCS', semester: 2, section: '2B', course_code: 'CSC241', date: '2099-01-01', start_time: '10:00', end_time: '11:30', room: '107', teacher: 'Dr Yasir', type: 'Lecture', note: '', course_name: 'Object Oriented Programming' },
      { id: 'makeup-2a', program: 'BCS', semester: 2, section: '2A', course_code: 'CSC102', date: '2099-01-02', start_time: '10:00', end_time: '11:30', room: '111', teacher: 'Mr Haseeb', type: 'Lecture', note: '', course_name: 'Discrete Structures' },
    ] as any[],
    papers: [
      { id: 1, course_code: 'CSC241', term: 'FA25', type: 'Mid', title: null, size_bytes: 123 },
      { id: 2, course_code: 'CSC102', term: 'FA25', type: 'Final', title: null, size_bytes: 456 },
    ] as any[],
    savedPapers: [
      { user_id: 'u1', paper_id: 1 },
      { user_id: 'cr1', paper_id: 2 },
    ] as any[],
    semesters: [
      { id: 'sem-u1', user_id: 'u1', name: 'Semester 2', sort_order: 1 },
      { id: 'sem-cr', user_id: 'cr1', name: 'Semester 2', sort_order: 1 },
    ] as any[],
    courses: [
      { id: 'course-u1', user_id: 'u1', semester_id: 'sem-u1', code: 'CSC241', name: 'OOP', credits: 4, has_lab: 1, theory_credits: 3, lab_credits: 1, scheme: '{}' },
      { id: 'course-cr', user_id: 'cr1', semester_id: 'sem-cr', code: 'CSC102', name: 'DS', credits: 3, has_lab: 0, theory_credits: null, lab_credits: null, scheme: '{}' },
    ] as any[],
    marks: [{ id: 'mark-u1', user_id: 'u1', course_id: 'course-u1', part: 'theory', kind: 'mid', label: null, sort_order: 1, obtained: 80, max: 100 }, { id: 'mark-cr', user_id: 'cr1', course_id: 'course-cr', part: 'theory', kind: 'final', label: null, sort_order: 1, obtained: 70, max: 100 }] as any[],
    gradeScale: [{ id: 'gs-u1', user_id: 'u1', min_percent: 85, grade_point: 4, letter: 'A' }] as any[],
    previousSemesters: [{ id: 'prev-u1', user_id: 'u1', name: 'Semester 1', credits: 17, sgpa: 3.88 }] as any[],
    done: [] as any[],
    removedCourses: [] as any[],
    hiddenCourses: [] as any[],
    overrides: [] as any[],
    nextTaskId: 100,
    preferences: [] as any[],
    studyPlans: [] as any[],
    studyPlanItems: [] as any[],
    activity: [] as any[],
  };
  const stmt = (sql: string, args: any[] = []): any => ({
    sql, args,
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes('FROM sessions')) {
        const user = USERS[String(args[0]).replace('sess-', '')];
        return user ? { ...user, expires_at: Date.now() + 86_400_000 } : null;
      }
      if (sql.includes('FROM mcp_tokens t JOIN users')) {
        const token = state.tokens.find((t) => t.token_hash === args[0]);
        if (!token) return null;
        const user = USERS[token.user_id];
        return { token_id: token.id, scopes_json: token.scopes_json, expires_at: token.expires_at, revoked_at: token.revoked_at, ...user };
      }
      if (sql.includes('COUNT(*) AS n FROM mcp_tokens')) {
        return { n: state.tokens.filter((t) => t.user_id === args[0] && !t.revoked_at).length };
      }
      if (sql.includes('FROM mcp_tokens WHERE id = ? AND user_id')) {
        return state.tokens.find((t) => t.id === args[0] && t.user_id === args[1]) ?? null;
      }
      if (sql.includes('FROM mcp_tokens WHERE id')) return state.tokens.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('FROM preset_courses')) {
        const code = String(args[0] ?? 'CSC241').toUpperCase();
        return { code, name: code === 'CSC102' ? 'Discrete Structures' : 'Object Oriented Programming', credits: 4 };
      }
      if (sql.includes('FROM routine_terms')) return null;
      if (sql.includes('FROM exam_terms')) return { name: 'FA26' };
      if (sql.includes('FROM routine_option_slots')) return null;
      if (sql.includes('FROM routine_slots WHERE id')) return state.slots.find((s) => s.id === args[0]) ?? null;
      if (sql.includes('FROM routine_slots')) {
        return state.slots.find((x) => !args[0] || x.course_code === String(args[0]).toUpperCase()) ?? null;
      }
      if (sql.includes('SELECT scope FROM tasks')) return state.tasks.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('FROM tasks WHERE id')) return state.tasks.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('FROM makeup_classes WHERE id')) return state.makeups.find((m) => m.id === args[0]) ?? null;
      if (sql.includes('FROM task_tags WHERE id')) return state.tags.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('FROM task_tags') && sql.includes('base_title')) {
        return state.tags.find((t) => t.scope === 'personal' && t.created_by === args[0]
          && String(t.base_title).toLowerCase() === String(args[1]).toLowerCase()) ?? null;
      }
      if (sql.includes('FROM task_done')) return state.done.find((d) => d.task_id === args[0] && d.user_id === args[1]) ?? null;
      if (sql.includes('COUNT(*) as cnt FROM semesters')) return { cnt: state.semesters.filter((r) => r.user_id === args[0]).length };
      if (sql.includes('FROM semesters WHERE id')) return state.semesters.find((r) => r.id === args[0] && r.user_id === args[1]) ?? null;
      if (sql.includes('COUNT(*) as cnt FROM marks')) return { cnt: state.marks.filter((r) => r.course_id === args[0] && r.user_id === args[1]).length };
      if (sql.includes('FROM courses WHERE id')) return state.courses.find((r) => r.id === args[0] && r.user_id === args[1]) ?? null;
      if (sql.includes('FROM marks WHERE id')) return state.marks.find((r) => r.id === args[0] && r.user_id === args[1]) ?? null;
      if (sql.includes('FROM user_preferences')) return state.preferences.find((r) => r.user_id === args[0]) ?? null;
      if (sql.includes('FROM user_nav_tabs')) return null;
      if (sql.includes('SELECT user_id, created_at FROM study_plans')) return state.studyPlans.find((r) => r.id === args[0]) ?? null;
      if (sql.includes('COUNT(*) AS n FROM study_plans')) return { n: state.studyPlans.filter((r) => r.user_id === args[0]).length };
      return null;
    },
    all: async () => {
      if (sql.startsWith('PRAGMA')) return { results: [{ name: 'screenshots' }, { name: 'type' }, { name: 'note' }, { name: 'group_id' }, { name: 'scope' }, { name: 'version' }] };
      if (sql.includes('FROM mcp_activity')) {
        return { results: state.activity
          .map((a, i) => ({ a, i }))
          .filter(({ a }) => a.token_id === args[0] && a.user_id === args[1])
          .sort((x, y) => y.a.created_at - x.a.created_at || y.i - x.i)
          .map(({ a }) => a) };
      }
      if (sql.includes('FROM mcp_tokens WHERE user_id')) {
        return { results: state.tokens.filter((t) => t.user_id === args[0]) };
      }
      if (sql.includes('FROM cr_permissions')) {
        return { results: state.crs.filter((r) => r.user_id === args[0] || r.email.toLowerCase() === String(args[1]).toLowerCase()) };
      }
      if (sql.includes('DISTINCT program')) return { results: [{ program: 'BCS' }] };
      if (sql.includes('DISTINCT semester')) return { results: [{ semester: 2 }] };
      if (sql.includes('FROM programs') || sql.includes('FROM program_sections')) return { results: [] };
      if (sql.includes('FROM routine_sections')) return { results: [] };
      if (sql.includes('DISTINCT section')) {
        const sections = [...new Set(state.slots
          .filter((x) => x.program === args[0] && x.semester === args[1])
          .map((x) => x.section))];
        return { results: sections.map((section) => ({ section })) };
      }
      if (sql.includes('FROM preset_courses')) {
        return { results: [
          { code: 'CSC241', name: 'Object Oriented Programming', credits: 4, aliases: null },
          { code: 'CSC102', name: 'Discrete Structures', credits: 3, aliases: null },
        ] };
      }
      if (sql.includes('FROM course_templates')) return { results: [] };
      if (sql.includes('FROM user_routine_overrides')) {
        return { results: state.overrides.filter((r) => r.user_id === args[0]) };
      }
      if (sql.includes('FROM user_removed_courses')) {
        return { results: state.removedCourses.filter((r) => r.user_id === args[0]) };
      }
      if (sql.includes('FROM user_hidden_courses')) {
        return { results: state.hiddenCourses.filter((r) => r.user_id === args[0]) };
      }
      if (sql.includes('FROM task_tags')) {
        return { results: state.tags
          .filter((t) => (t.scope === 'personal' && t.created_by === args[0])
            || (t.scope === 'section' && t.program === args[1] && t.semester === args[2]))
          .map((t) => ({ ...t, baseTitle: t.base_title })) };
      }
      if (sql.includes('SELECT id,tag,tag_color,tags_json FROM tasks')) {
        return { results: state.tasks.filter((t) => sql.includes("scope='personal'")
          ? t.scope === 'personal' && t.created_by === args[0] : t.scope === 'section') };
      }
      if (sql.includes('FROM tasks t')) {
        const withDone = (rows: any[], userId: any) => rows.map((t) => ({
          ...t, done: state.done.some((d) => d.task_id === t.id && d.user_id === userId) ? 1 : 0,
        }));
        if (sql.includes("t.scope='section' AND UPPER(t.program)")) {
          const variants = args.slice(3).map((v: any) => String(v).toUpperCase());
          return { results: withDone(state.tasks.filter((t) =>
            t.scope === 'section' && t.program === args[1] && t.semester === args[2]
            && variants.includes(String(t.section).toUpperCase())), args[0]) };
        }
        return { results: withDone(state.tasks.filter((t) =>
          t.scope === 'section' || t.created_by === args[0]), args[0]) };
      }
      if (sql.includes('FROM exam_slots')) {
        return { results: state.exams.filter((e) =>
          e.term === args[0] && e.program === args[1] && e.semester_no === args[2]
          && e.section_short === args[3]) };
      }
      if (sql.includes('FROM makeup_classes m')) {
        return { results: state.makeups.filter((m) => m.program === args[0] && m.semester === args[1]) };
      }
      if (sql.includes('FROM routine_slots s')) {
        const variants = args.slice(2).map((v: any) => String(v).toUpperCase());
        return { results: state.slots.filter((x) =>
          x.program === args[0] && x.semester === args[1]
          && variants.includes(String(x.section).toUpperCase())) };
      }
      if (sql.includes('FROM routine_slots')) return { results: state.slots };
      if (sql.includes('GROUP BY course_code')) {
        const counts = new Map<string, number>();
        for (const paper of state.papers) counts.set(paper.course_code, (counts.get(paper.course_code) ?? 0) + 1);
        return { results: [...counts].map(([course_code, n]) => ({ course_code, n })) };
      }
      if (sql.includes('FROM papers WHERE course_code IN')) {
        return { results: state.papers.filter((paper) => args.includes(paper.course_code)) };
      }
      if (sql.includes('FROM user_saved_papers')) {
        return { results: state.savedPapers.filter((r) => r.user_id === args[0]) };
      }
      if (sql.includes('FROM semesters')) return { results: state.semesters.filter((r) => r.user_id === args[0]) };
      if (sql.includes('FROM courses')) return { results: state.courses.filter((r) => r.user_id === args[0]) };
      if (sql.includes('FROM marks')) return { results: state.marks.filter((r) => r.user_id === args[0]) };
      if (sql.includes('FROM grade_scale')) return { results: state.gradeScale.filter((r) => r.user_id === args[0]) };
      if (sql.includes('FROM previous_semesters')) return { results: state.previousSemesters.filter((r) => r.user_id === args[0]) };
      if (sql.includes('FROM study_plans')) return { results: state.studyPlans.filter((r) => r.user_id === args[0]) };
      if (sql.includes('FROM study_plan_items')) return { results: state.studyPlanItems.filter((r) => args.includes(r.plan_id)) };
      return { results: [] };
    },
    run: async () => {
      let changes = 1;
      if (sql.startsWith('INSERT INTO mcp_activity')) {
        state.activity.push({ id: args[0], token_id: args[1], user_id: args[2], tool: args[3], ok: args[4], detail: args[5], created_at: args[6] });
      } else if (sql.startsWith('DELETE FROM mcp_activity')) {
        // prune-to-200: keep newest 200 for the token
        const mine = state.activity.filter((a) => a.token_id === args[0])
          .sort((a, b) => b.created_at - a.created_at).slice(0, 200);
        state.activity = [...state.activity.filter((a) => a.token_id !== args[0]), ...mine];
      } else if (sql.startsWith('INSERT INTO mcp_tokens')) {
        state.tokens.push({ id: args[0], user_id: args[1], name: args[2], token_hash: args[3], token_hint: args[4], scopes_json: args[5], expires_at: args[6], created_at: args[7], last_used_at: null, revoked_at: null });
      } else if (sql.includes('SET last_used_at')) {
        const t = state.tokens.find((x) => x.id === args[1]); if (t) t.last_used_at = args[0];
      } else if (sql.includes('SET revoked_at')) {
        const t = state.tokens.find((x) => x.id === args[1] && x.user_id === args[2] && !x.revoked_at);
        if (t) t.revoked_at = args[0]; else changes = 0;
      } else if (sql.startsWith('UPDATE mcp_tokens SET name')) {
        const t = state.tokens.find((x) => x.id === args[3] && x.user_id === args[4]);
        if (t) { t.name = args[0]; t.scopes_json = args[1]; t.expires_at = args[2]; } else changes = 0;
      } else if (sql.startsWith('INSERT INTO tasks')) {
        state.tasks.push({ id: state.nextTaskId, scope: args[0], kind: args[1], program: args[2], semester: args[3], section: args[4], title: args[5], tag: args[6], tag_color: args[7], tags_json: args[8], course_code: args[9], slot_ids_json: args[10], due_at: args[11], place: args[12], created_by: args[13], done: 0 });
        return { meta: { last_row_id: state.nextTaskId++, changes } };
      } else if (sql.startsWith('INSERT OR IGNORE INTO task_tags')) {
        if (!state.tags.some((t) => t.scope === args[0] && t.created_by === args[6]
          && t.title.toLowerCase() === String(args[4]).toLowerCase())) {
          state.tags.push({ id: state.nextTagId++, scope: args[0], program: args[1], semester: args[2], section: args[3], title: args[4], color: args[5], base_title: null, deleted: 0, created_by: args[6] });
        } else changes = 0;
      } else if (sql.startsWith('INSERT INTO task_tags')) {
        state.tags.push({ id: state.nextTagId++, scope: args[0], program: args[1], semester: args[2], section: args[3], title: args[4], color: args[5], created_by: args[6], base_title: args[7], deleted: args[8] });
      } else if (sql.startsWith('UPDATE task_tags SET title')) {
        const t = state.tags.find((x) => x.id === args[2]);
        if (t) { t.title = args[0]; t.color = args[1]; t.deleted = 0; } else changes = 0;
      } else if (sql.startsWith('UPDATE task_tags SET deleted')) {
        const t = state.tags.find((x) => x.id === args[0]);
        if (t) t.deleted = 1; else changes = 0;
      } else if (sql.startsWith('DELETE FROM task_tags')) {
        const before = state.tags.length;
        state.tags = state.tags.filter((x) => x.id !== args[0]);
        changes = before - state.tags.length;
      } else if (sql.includes('UPDATE tasks SET tag=?,tag_color=?,tags_json=?')) {
        const t = state.tasks.find((x) => x.id === args[3]);
        if (t) { t.tag = args[0]; t.tag_color = args[1]; t.tags_json = args[2]; } else changes = 0;
      } else if (sql.startsWith('UPDATE tasks SET')) {
        const t = state.tasks.find((x) => x.id === args[args.length - 1]);
        if (t) {
          [t.title, t.tag, t.tag_color, t.tags_json, t.course_code, t.slot_ids_json,
            t.due_at, t.place, t.program, t.semester, t.section, t.kind] = args;
        } else changes = 0;
      } else if (sql.startsWith('DELETE FROM task_done')) {
        const before = state.done.length;
        state.done = state.done.filter((d) => !(d.task_id === args[0] && (args[1] === undefined || d.user_id === args[1])));
        changes = before - state.done.length;
      } else if (sql.startsWith('INSERT OR IGNORE INTO task_done') || sql.startsWith('INSERT INTO task_done')) {
        if (!state.done.some((d) => d.task_id === args[0] && d.user_id === args[1])) {
          state.done.push({ task_id: args[0], user_id: args[1], done_at: args[2] });
        } else changes = 0;
      } else if (sql.startsWith('DELETE FROM tasks')) {
        const before = state.tasks.length;
        state.tasks = state.tasks.filter((x) => x.id !== args[0]);
        changes = before - state.tasks.length;
      } else if (sql.startsWith('UPDATE routine_slots SET')) {
        const slot = state.slots.find((x) => x.id === args[args.length - 1]);
        if (slot) {
          [slot.program, slot.semester, slot.section, slot.course_code, slot.day_of_week,
            slot.start_time, slot.end_time, slot.room, slot.teacher_name, slot.slot_type] = args;
        } else changes = 0;
      } else if (sql.startsWith('DELETE FROM routine_slots')) {
        const before = state.slots.length;
        state.slots = state.slots.filter((x) => x.id !== args[0]);
        changes = before - state.slots.length;
      } else if (sql.startsWith('UPDATE makeup_classes SET')) {
        const makeup = state.makeups.find((x) => x.id === args[args.length - 1]);
        if (makeup) {
          [makeup.program, makeup.semester, makeup.section, makeup.course_code, makeup.date,
            makeup.start_time, makeup.end_time, makeup.room, makeup.teacher, makeup.type, makeup.note] = args;
        } else changes = 0;
      } else if (sql.startsWith('DELETE FROM makeup_classes')) {
        const before = state.makeups.length;
        state.makeups = state.makeups.filter((x) => x.id !== args[0]);
        changes = before - state.makeups.length;
      } else if (sql.startsWith('UPDATE exam_slots SET')) {
        const exam = state.exams.find((x) => x.term === args[10] && x.program === args[11]
          && x.semester_no === args[12] && x.section_short === args[13]
          && x.course_code === args[14] && x.date === args[15]);
        if (exam) {
          [exam.program, exam.semester_no, exam.section_short, exam.course_code,
            exam.course_title, exam.teacher, exam.date,
            exam.start_time, exam.end_time, exam.rooms_json] = args;
        } else changes = 0;
      } else if (sql.startsWith('DELETE FROM exam_slots')) {
        const before = state.exams.length;
        state.exams = state.exams.filter((x) => !(x.term === args[0] && x.section_short === args[1]
          && x.course_code === args[2] && x.date === args[3]));
        changes = before - state.exams.length;
      } else if (sql.startsWith('INSERT INTO routine_slots')) {
        state.slots.push({ id: args[0], program: args[1], semester: args[2], section: args[3], course_code: args[4], day_of_week: args[5], start_time: args[6], end_time: args[7], room: args[8], teacher_name: args[9], slot_type: args[10] });
      } else if (sql.startsWith('INSERT INTO exam_slots')) {
        state.exams = state.exams.filter((x) => !(x.term === args[0] && x.section_short === args[3]
          && x.course_code === args[4] && x.date === args[7]));
        state.exams.push({ term: args[0], program: args[1], semester_no: args[2], section_short: args[3], course_code: args[4], course_title: args[5], teacher: args[6], date: args[7], start_time: args[8], end_time: args[9], rooms_json: args[10] });
      } else if (sql.startsWith('INSERT INTO makeup_classes')) {
        state.makeups.push({ id: args[0], program: args[1], semester: args[2], section: args[3], course_code: args[4], date: args[5], start_time: args[6], end_time: args[7], room: args[8], teacher: args[9], type: args[10], note: args[11] });
      } else if (sql.startsWith('INSERT INTO semesters')) {
        state.semesters.push({ id: args[0], user_id: args[1], name: args[2], sort_order: args[3] });
      } else if (sql.startsWith('UPDATE semesters SET')) {
        const row = state.semesters.find((x) => x.id === args[1] && x.user_id === args[2]);
        if (row) row.name = args[0]; else changes = 0;
      } else if (sql.startsWith('DELETE FROM semesters')) {
        const row = state.semesters.find((x) => x.id === args[0] && x.user_id === args[1]);
        if (!row) changes = 0;
        else {
          const courseIds = state.courses.filter((x) => x.semester_id === row.id).map((x) => x.id);
          state.marks = state.marks.filter((x) => !courseIds.includes(x.course_id));
          state.courses = state.courses.filter((x) => x.semester_id !== row.id);
          state.semesters = state.semesters.filter((x) => x.id !== row.id);
        }
      } else if (sql.startsWith('INSERT INTO courses')) {
        state.courses.push({ id: args[0], user_id: args[1], semester_id: args[2], code: args[3], name: args[4], credits: args[5], has_lab: args[6], theory_credits: args[7], lab_credits: args[8], scheme: args[9] });
      } else if (sql.startsWith('UPDATE courses')) {
        const row = state.courses.find((x) => x.id === args[8] && x.user_id === args[9]);
        if (row) {
          [row.semester_id, row.code, row.name, row.credits, row.has_lab,
            row.theory_credits, row.lab_credits, row.scheme] = args;
        } else changes = 0;
      } else if (sql.startsWith('DELETE FROM courses')) {
        const row = state.courses.find((x) => x.id === args[0] && x.user_id === args[1]);
        if (!row) changes = 0;
        else {
          state.marks = state.marks.filter((x) => x.course_id !== row.id);
          state.courses = state.courses.filter((x) => x.id !== row.id);
        }
      } else if (sql.startsWith('INSERT INTO marks')) {
        state.marks.push({ id: args[0], user_id: args[1], course_id: args[2], part: args[3], kind: args[4], label: args[5], obtained: args[6], max: args[7], sort_order: args[8] });
      } else if (sql.startsWith('UPDATE marks SET')) {
        const row = state.marks.find((x) => x.id === args[3] && x.user_id === args[4]);
        if (row) { row.label = args[0]; row.obtained = args[1]; row.max = args[2]; } else changes = 0;
      } else if (sql.startsWith('INSERT INTO user_preferences')) {
        // ON CONFLICT DO NOTHING: first-write only, version starts at 1.
        const row = state.preferences.find((r) => r.user_id === args[0]);
        if (row) changes = 0;
        else state.preferences.push({ user_id: args[0], prefs_json: args[1], updated_at: args[2], version: 1 });
      } else if (sql.startsWith('UPDATE user_preferences')) {
        // Compare-and-swap on version.
        const row = state.preferences.find((r) => r.user_id === args[2]);
        if (row && (row.version ?? 0) === args[3]) {
          row.prefs_json = args[0]; row.updated_at = args[1]; row.version = args[3] + 1;
        } else changes = 0;
      } else if (sql.startsWith('INSERT INTO study_plans')) {
        const row = { id: args[0], user_id: args[1], name: args[2], target_date: args[3], course_code: args[4], topics_per_day: args[5], rest_days_json: args[6], revision_buffer_days: args[7], tags_json: args[8], archived: args[9], created_at: args[10], updated_at: args[11] };
        const existing = state.studyPlans.findIndex((r) => r.id === row.id);
        if (existing >= 0 && state.studyPlans[existing].user_id !== row.user_id) changes = 0;
        else if (existing >= 0) state.studyPlans[existing] = { ...state.studyPlans[existing], ...row, created_at: state.studyPlans[existing].created_at };
        else state.studyPlans.push(row);
      } else if (sql.startsWith('DELETE FROM study_plan_items')) {
        if (sql.includes('SELECT id FROM study_plans')) {
          // Guarded replace binds (planId, planId, userId); the
          // delete-plan route binds (planId, userId).
          const owned = sql.includes('EXISTS')
            ? state.studyPlans.some((r) => r.id === args[1] && r.user_id === args[2])
            : state.studyPlans.some((r) => r.id === args[0] && r.user_id === args[1]);
          if (owned) state.studyPlanItems = state.studyPlanItems.filter((r) => r.plan_id !== args[0]);
          else changes = 0;
        } else state.studyPlanItems = state.studyPlanItems.filter((r) => r.plan_id !== args[0]);
      } else if (sql.startsWith('INSERT INTO study_plan_items')) {
        state.studyPlanItems.push({ id: args[0], plan_id: args[1], title: args[2], sort_order: args[3], scheduled_date: args[4], done: args[5], done_at: args[6] });
      } else if (sql.startsWith('DELETE FROM study_plans')) {
        state.studyPlans = state.studyPlans.filter((r) => !(r.id === args[0] && r.user_id === args[1]));
      } else if (sql.startsWith('DELETE FROM marks')) {
        const before = state.marks.length;
        state.marks = state.marks.filter((x) => !(x.id === args[0] && x.user_id === args[1]));
        changes = before - state.marks.length;
      }
      return { meta: { last_row_id: state.nextTaskId - 1, changes } };
    },
  });
  const db = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => {
      const out = [];
      for (const s of stmts) {
        out.push(/^\s*(SELECT|PRAGMA)/i.test(s.sql) ? await s.all() : await s.run());
      }
      return out;
    },
  };
  return { db, state };
}

function makeApp() {
  const app = new Hono<any>();
  app.use('/api/*', requireAuth);
  app.route('/', authRoutes);
  app.route('/', taskRoutes);
  app.route('/', crRoutes);
  app.route('/', examRoutes);
  app.route('/', paperRoutes);
  app.route('/', academicRoutes);
  app.route('/', routineRoutes);
  app.route('/', studyPlanRoutes);
  app.route('/', mcpRoutes);
  setMcpDispatcher((request, env) => app.request(request, undefined, env));
  return app;
}
const env = (db: any) => ({ gpa_db: db, ADMIN_EMAILS: 'owner@x.test', ASSETS: { fetch: async () => new Response('spa') } });

async function createToken(app: any, db: any, userId: string, scopes: string[], extra: any = {}) {
  const res = await app.request('/api/user/mcp-tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: `session_id=sess-${userId}` },
    body: JSON.stringify({ name: 'Assistant', scopes, expiryDays: 90, ...extra }),
  }, env(db));
  assert.equal(res.status, 201, await res.clone().text());
  return res.json() as Promise<any>;
}

async function rpc(app: any, db: any, token: string | null, method: string, params?: any) {
  const res = await app.request('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }, env(db));
  return { status: res.status, body: await res.json().catch(() => null) as any };
}
const callTool = (app: any, db: any, token: string, name: string, args: any = {}) =>
  rpc(app, db, token, 'tools/call', { name, arguments: args });

test('scope validation rejects unknown scopes', () => {
  assert.deepEqual(parseMcpScopes(['tasks:read', 'tasks:read']), ['tasks:read']);
  assert.equal(parseMcpScopes(['theme:read']), null);
  assert.equal(parseMcpScopes('tasks:read'), null);
});

test('token form offers every scope, incl. study plans under its own row', () => {
  // The create/edit permission picker is driven by AREAS in
  // AiAccessView; a scope missing there can never be granted.
  const view = readFileSync(new URL('../src/web/components/settings/AiAccessView.tsx', import.meta.url), 'utf8');
  for (const id of MCP_SCOPE_IDS) assert.ok(view.includes(`'${id}'`), `token form missing ${id}`);
  assert.ok(view.includes("label: 'Study plans'"));
  assert.ok(view.includes('attendance, target GPA'), 'GPA row mentions attendance + target');
});

test('token created once, stored hashed, listed without secret', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const created = await createToken(app, db, 'u1', ['tasks:read']);
  assert.match(created.token, /^sh_mcp_[0-9a-f]{64}$/);
  assert.equal(state.tokens[0].token_hash, await hashMcpToken(created.token));
  assert.notEqual(state.tokens[0].token_hash, created.token);

  const list = await app.request('/api/user/mcp-tokens', {
    headers: { Cookie: 'session_id=sess-u1' },
  }, env(db));
  const data = await list.json() as any;
  assert.equal(data.tokens.length, 1);
  assert.equal(data.tokens[0].token, undefined);
  assert.equal(data.tokens[0].token_hash, undefined);
  assert.deepEqual(data.tokens[0].scopes, ['tasks:read']);
});

test('initialize + tools/list only shows scoped tools; no token is 401', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', ['tasks:read', 'deadlines:read']);
  const init = await rpc(app, db, token, 'initialize', { protocolVersion: '2025-03-26' });
  assert.equal(init.body.result.serverInfo.name, 'studenthub');
  const list = await rpc(app, db, token, 'tools/list');
  assert.deepEqual(list.body.result.tools.map((t: any) => t.name), ['list_deadlines', 'list_tasks', 'list_tags']);
  const anon = await rpc(app, db, null, 'tools/list');
  assert.equal(anon.status, 401);
});

test('read tools filter tasks vs deadlines; write without scope is denied', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'cr1', ['tasks:read', 'deadlines:read']);
  const tasks = await callTool(app, db, token, 'list_tasks');
  assert.deepEqual(tasks.body.result.structuredContent.tasks.map((t: any) => t.title), ['Revise DS']);
  const deadlines = await callTool(app, db, token, 'list_deadlines');
  assert.deepEqual(deadlines.body.result.structuredContent.deadlines.map((t: any) => t.title), ['Quiz 4']);
  const denied = await callTool(app, db, token, 'create_task', { title: 'X', dueAt: '2026-12-22T00:00:00Z' });
  assert.equal(denied.body.result.isError, true);
  assert.match(denied.body.result.content[0].text, /tasks:write/);
  const gpa = await callTool(app, db, token, 'get_gpa');
  assert.equal(gpa.body.result.isError, true);
});

test('editing scopes on the same token grants write without a new token', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const created = await createToken(app, db, 'u1', ['tasks:read']);
  const put = await app.request(`/api/user/mcp-tokens/${created.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: 'session_id=sess-u1' },
    body: JSON.stringify({ scopes: ['tasks:read', 'tasks:write'] }),
  }, env(db));
  assert.equal(put.status, 200, await put.clone().text());
  const made = await callTool(app, db, created.token, 'create_task', { title: 'New', dueAt: '2026-12-22T00:00:00Z', kind: 'study' });
  assert.equal(made.body.result.isError, undefined, JSON.stringify(made.body));
  assert.equal(made.body.result.structuredContent.task.title, 'New');
});

test('revoked and expired tokens are 401; last used is recorded', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const created = await createToken(app, db, 'u1', ['profile:read']);
  const ok = await callTool(app, db, created.token, 'get_profile');
  assert.equal(ok.body.result.structuredContent.email, undefined, 'profile:read must not leak email');
  assert.ok(state.tokens[0].last_used_at > 0);

  state.tokens[0].expires_at = Date.now() - 1000;
  assert.equal((await rpc(app, db, created.token, 'tools/list')).status, 401);

  state.tokens[0].expires_at = Date.now() + 86_400_000;
  const revoke = await app.request(`/api/user/mcp-tokens/${created.id}`, {
    method: 'DELETE', headers: { Cookie: 'session_id=sess-u1' },
  }, env(db));
  assert.equal(revoke.status, 200);
  assert.equal((await rpc(app, db, created.token, 'tools/list')).status, 401);
});

test('another user cannot edit or revoke your token', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const created = await createToken(app, db, 'u1', ['tasks:read']);
  const put = await app.request(`/api/user/mcp-tokens/${created.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: 'session_id=sess-cr1' },
    body: JSON.stringify({ scopes: ['tasks:write'] }),
  }, env(db));
  assert.equal(put.status, 404);
  const del = await app.request(`/api/user/mcp-tokens/${created.id}`, {
    method: 'DELETE', headers: { Cookie: 'session_id=sess-cr1' },
  }, env(db));
  assert.equal(del.status, 404);
});

test('token alone cannot call the REST API from outside', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', ['tasks:read', 'tasks:write']);
  const res = await app.request('/api/studenthub/tasks', {
    headers: { Authorization: `Bearer ${token}` },
  }, env(db));
  assert.equal(res.status, 401);
});

const CR_SCOPES = ['cr:deadlines:write', 'cr:makeup:write', 'cr:timetable:write', 'cr:exams:write'];
const crCalls: Array<[string, any]> = [
  ['cr_create_deadline', { title: 'Quiz 5', dueAt: '2026-12-23T00:00:00Z' }],
  ['cr_create_makeup', { courseCode: 'CSC241', date: '2026-12-23', start: '10:00', end: '11:30', type: 'Lecture' }],
  ['cr_create_timetable_slot', { courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture' }],
  ['cr_create_exam', { courseCode: 'CSC102', date: '2027-01-13', start: '08:30', end: '11:30', rooms: ['107'] }],
];

test('CR tools: own section succeeds, other section is forbidden', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'cr1', CR_SCOPES);
  for (const [name, args] of crCalls) {
    const own = await callTool(app, db, token, name, { program: 'BCS', semester: 2, section: '2B', ...args });
    assert.equal(own.body.result.isError, undefined, `${name} own: ${JSON.stringify(own.body)}`);
    const other = await callTool(app, db, token, name, { program: 'BCS', semester: 2, section: '2A', ...args });
    assert.equal(other.body.result.isError, true, `${name} other should fail`);
    assert.match(other.body.result.content[0].text, /Forbidden|Only the section CR/);
  }
});

test('CR scope without appointment still cannot write; Owner can write any section', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const student = await createToken(app, db, 'u1', CR_SCOPES);
  const denied = await callTool(app, db, student.token, 'cr_create_deadline',
    { program: 'BCS', semester: 2, section: '2B', title: 'Quiz', dueAt: '2026-12-23T00:00:00Z' });
  assert.equal(denied.body.result.isError, true);

  const owner = await createToken(app, db, 'own1', CR_SCOPES);
  const allowed = await callTool(app, db, owner.token, 'cr_create_deadline',
    { program: 'BCS', semester: 2, section: '2A', title: 'Quiz', dueAt: '2026-12-23T00:00:00Z' });
  assert.equal(allowed.body.result.isError, undefined, JSON.stringify(allowed.body));
});

test('unknown tool and bad expiry are rejected', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', ['tasks:read']);
  const unknown = await callTool(app, db, token, 'get_theme');
  assert.equal(unknown.body.error.code, -32602);
  const bad = await app.request('/api/user/mcp-tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'session_id=sess-u1' },
    body: JSON.stringify({ name: 'X', scopes: [], expiryDays: 9999 }),
  }, env(db));
  assert.equal(bad.status, 400);
});

// ─── Full tool coverage: every tool, every area ───

const READ_SCOPES = ['profile:read', 'schedule:read', 'deadlines:read', 'tasks:read', 'exams:read', 'gpa:read', 'papers:read', 'notes:read', 'plans:read'];
const ALL_TOOLS = [
  'get_profile', 'get_schedule', 'list_deadlines', 'list_tasks',
  'create_task', 'update_task', 'delete_task', 'mark_task_done',
  'list_tags', 'create_tag', 'update_tag', 'delete_tag',
  'list_exams', 'get_gpa',
  'create_semester', 'update_semester', 'delete_semester',
  'create_course', 'update_course', 'delete_course',
  'create_mark', 'update_mark', 'delete_mark',
  'get_attendance', 'update_attendance', 'set_attendance_target',
  'get_target_gpa', 'set_target_gpa',
  'list_study_plans', 'get_study_plan', 'create_study_plan', 'update_study_plan',
  'tick_study_plan_topic', 'rebalance_study_plan', 'archive_study_plan', 'delete_study_plan',
  'list_papers', 'list_materials', 'get_material',
  'cr_list_deadlines', 'cr_create_deadline', 'cr_update_deadline', 'cr_delete_deadline',
  'cr_list_makeup', 'cr_create_makeup', 'cr_update_makeup', 'cr_delete_makeup',
  'cr_list_timetable', 'cr_create_timetable_slot', 'cr_update_timetable_slot', 'cr_delete_timetable_slot',
  'cr_list_exams', 'cr_create_exam', 'cr_update_exam', 'cr_delete_exam',
];
const OWN = { program: 'BCS', semester: 2, section: '2B' };
const OTHER = { program: 'BCS', semester: 2, section: '2A' };
const ok = (res: any, label: string) =>
  assert.equal(res.body.result.isError, undefined, `${label}: ${JSON.stringify(res.body)}`);
const denied = (res: any, label: string) =>
  assert.equal(res.body.result.isError, true, `${label} should be denied: ${JSON.stringify(res.body)}`);

test('tools/list with every scope lists every tool; no scopes lists none', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const all = await createToken(app, db, 'u1', [...MCP_SCOPE_IDS]);
  const list = await rpc(app, db, all.token, 'tools/list');
  assert.deepEqual(list.body.result.tools.map((t: any) => t.name), ALL_TOOLS);
  const none = await createToken(app, db, 'u1', []);
  const empty = await rpc(app, db, none.token, 'tools/list');
  assert.deepEqual(empty.body.result.tools, []);
});

test('every read tool: happy path with scope, denied without', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', READ_SCOPES);
  const noScope = await createToken(app, db, 'u1', []);

  const profile = await callTool(app, db, token, 'get_profile');
  ok(profile, 'get_profile');
  assert.equal(profile.body.result.structuredContent.email, undefined, 'profile:read must not leak email');
  assert.equal(profile.body.result.structuredContent.id, undefined, 'profile:read must not leak internal id');
  assert.equal(profile.body.result.structuredContent.section, '2B');
  assert.equal(profile.body.result.structuredContent.hasPassword, undefined);
  // Explicit role flags: normal student is neither CR nor Owner.
  assert.equal(profile.body.result.structuredContent.isCr, false);
  assert.deepEqual(profile.body.result.structuredContent.crSections, []);
  assert.equal(profile.body.result.structuredContent.isOwner, false);

  const schedule = await callTool(app, db, token, 'get_schedule');
  ok(schedule, 'get_schedule');
  assert.deepEqual(schedule.body.result.structuredContent.slots.map((s: any) => s.course_code), ['CSC241']);
  assert.deepEqual(schedule.body.result.structuredContent.makeupClasses.map((m: any) => m.id), ['makeup-2b']);

  const deadlines = await callTool(app, db, token, 'list_deadlines');
  ok(deadlines, 'list_deadlines');
  assert.deepEqual(deadlines.body.result.structuredContent.deadlines.map((t: any) => t.title), ['Quiz 4']);

  const tasks = await callTool(app, db, token, 'list_tasks');
  ok(tasks, 'list_tasks');
  assert.deepEqual(tasks.body.result.structuredContent.tasks.map((t: any) => t.title), ['Stu task']);

  const tags = await callTool(app, db, token, 'list_tags');
  ok(tags, 'list_tags');
  assert.deepEqual(tags.body.result.structuredContent.tags.map((t: any) => [t.title, t.group, t.editable]),
    [['High', 'Priority', false], ['Mid', 'Priority', false], ['Low', 'Priority', false], ['Focus', 'Personal', true]]);
  assert.equal(tags.body.result.structuredContent.tags[3].id, 21);

  const exams = await callTool(app, db, token, 'list_exams');
  ok(exams, 'list_exams');
  assert.deepEqual(exams.body.result.structuredContent.exams.map((e: any) => e.courseCode), ['CSC241']);
  assert.deepEqual(exams.body.result.structuredContent.exams[0].rooms, ['106']);

  const gpa = await callTool(app, db, token, 'get_gpa');
  ok(gpa, 'get_gpa');
  assert.deepEqual(gpa.body.result.structuredContent.semesters.map((s: any) => s.id), ['sem-u1']);
  assert.deepEqual(gpa.body.result.structuredContent.courses.map((c: any) => c.code), ['CSC241']);
  assert.equal(gpa.body.result.structuredContent.marks.length, 1);
  assert.equal(gpa.body.result.structuredContent.gradeScale[0].letter, 'A');
  assert.equal(gpa.body.result.structuredContent.previousSemesters[0].sgpa, 3.88);

  const papers = await callTool(app, db, token, 'list_papers', { courseCodes: ['CSC241'] });
  ok(papers, 'list_papers');
  assert.deepEqual(papers.body.result.structuredContent.papers.map((p: any) => p.id), [1]);
  assert.deepEqual(papers.body.result.structuredContent.savedPaperIds, [1]);
  assert.equal(papers.body.result.structuredContent.allCourses.length, 2);

  for (const name of ['get_profile', 'get_schedule', 'list_deadlines', 'list_tasks', 'list_tags', 'list_exams', 'get_gpa', 'list_papers']) {
    const res = await callTool(app, db, noScope.token, name);
    denied(res, `${name} without scope`);
    assert.match(res.body.result.content[0].text, /permission/);
  }
});

test('task lifecycle: create, update, mark done/undo, delete', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', ['tasks:read', 'tasks:write']);

  const made = await callTool(app, db, token, 'create_task',
    { title: 'Draft', dueAt: '2026-12-24T00:00:00Z', kind: 'study' });
  ok(made, 'create_task');
  const id = made.body.result.structuredContent.task.id;

  const updated = await callTool(app, db, token, 'update_task',
    { id, title: 'Draft v2', dueAt: '2026-12-25T00:00:00Z' });
  ok(updated, 'update_task');
  assert.equal(state.tasks.find((t) => t.id === id).title, 'Draft v2');

  const done = await callTool(app, db, token, 'mark_task_done', { id, done: true });
  ok(done, 'mark_task_done true');
  assert.equal(done.body.result.structuredContent.done, true);
  let list = await callTool(app, db, token, 'list_tasks');
  assert.equal(list.body.result.structuredContent.tasks.find((t: any) => t.id === id).done, true);

  const undo = await callTool(app, db, token, 'mark_task_done', { id, done: false });
  ok(undo, 'mark_task_done false');
  list = await callTool(app, db, token, 'list_tasks');
  assert.equal(list.body.result.structuredContent.tasks.find((t: any) => t.id === id).done, false);

  // Marking a section deadline submitted is the student's own state.
  const submitted = await callTool(app, db, token, 'mark_task_done', { id: 11, done: true });
  ok(submitted, 'mark deadline submitted');

  const deleted = await callTool(app, db, token, 'delete_task', { id });
  ok(deleted, 'delete_task');
  assert.equal(state.tasks.some((t) => t.id === id), false);
});

test('task edits without write scope, and on other people\u2019s rows, are denied', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const readOnly = await createToken(app, db, 'u1', ['tasks:read', 'deadlines:read']);
  for (const [name, args] of [
    ['create_task', { title: 'X', dueAt: '2026-12-24T00:00:00Z' }],
    ['update_task', { id: 14, title: 'Hacked' }],
    ['delete_task', { id: 14 }],
    ['mark_task_done', { id: 14, done: true }],
  ] as Array<[string, any]>) {
    denied(await callTool(app, db, readOnly.token, name, args), `${name} read-only`);
  }
  assert.equal(state.tasks.find((t) => t.id === 14).title, 'Stu task');
  assert.equal(state.done.length, 0);

  // Write scope alone (no read) still edits own tasks…
  const writeOnly = await createToken(app, db, 'u1', ['tasks:write']);
  ok(await callTool(app, db, writeOnly.token, 'update_task', { id: 14, title: 'Stu task v2' }), 'write-only update');
  denied(await callTool(app, db, writeOnly.token, 'list_tasks'), 'write-only list');

  // …but never another user's personal task or a section deadline.
  denied(await callTool(app, db, writeOnly.token, 'update_task', { id: 12, title: 'Hacked' }), 'update other personal');
  denied(await callTool(app, db, writeOnly.token, 'delete_task', { id: 12 }), 'delete other personal');
  denied(await callTool(app, db, writeOnly.token, 'mark_task_done', { id: 12, done: true }), 'mark other personal');
  denied(await callTool(app, db, writeOnly.token, 'update_task', { id: 11, title: 'Hacked' }), 'update deadline via task tool');
  denied(await callTool(app, db, writeOnly.token, 'delete_task', { id: 11 }), 'delete deadline via task tool');
  assert.equal(state.tasks.find((t) => t.id === 12).title, 'Revise DS');
  assert.equal(state.tasks.find((t) => t.id === 11).title, 'Quiz 4');
});

test('CR deadlines CRUD: own section works, other section and no-scope denied', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'cr1', ['cr:deadlines:write']);

  const list = await callTool(app, db, token, 'cr_list_deadlines', OWN);
  ok(list, 'cr_list_deadlines own');
  assert.deepEqual(list.body.result.structuredContent.tasks.map((t: any) => t.title), ['Quiz 4']);
  denied(await callTool(app, db, token, 'cr_list_deadlines', OTHER), 'cr_list_deadlines other');

  const made = await callTool(app, db, token, 'cr_create_deadline',
    { ...OWN, title: 'Quiz 5', dueAt: '2026-12-23T00:00:00Z' });
  ok(made, 'cr_create_deadline own');
  const id = made.body.result.structuredContent.task.id;
  denied(await callTool(app, db, token, 'cr_create_deadline',
    { ...OTHER, title: 'Quiz X', dueAt: '2026-12-23T00:00:00Z' }), 'cr_create_deadline other');

  ok(await callTool(app, db, token, 'cr_update_deadline', { ...OWN, id, title: 'Quiz 5 v2' }), 'cr_update_deadline own');
  assert.equal(state.tasks.find((t) => t.id === id).title, 'Quiz 5 v2');
  denied(await callTool(app, db, token, 'cr_update_deadline', { ...OTHER, id, title: 'Moved' }), 'move deadline to other');
  denied(await callTool(app, db, token, 'cr_update_deadline', { ...OWN, id: 13, title: 'Hacked' }), 'update other deadline');
  assert.equal(state.tasks.find((t) => t.id === 13).title, 'Quiz 2A');

  denied(await callTool(app, db, token, 'cr_delete_deadline', { id: 13 }), 'delete other deadline');
  ok(await callTool(app, db, token, 'cr_delete_deadline', { id }), 'cr_delete_deadline own');
  assert.equal(state.tasks.some((t) => t.id === id), false);

  const noScope = await createToken(app, db, 'cr1', ['deadlines:read']);
  for (const [name, args] of [
    ['cr_list_deadlines', OWN],
    ['cr_create_deadline', { ...OWN, title: 'X', dueAt: '2026-12-23T00:00:00Z' }],
    ['cr_update_deadline', { ...OWN, id: 11, title: 'X' }],
    ['cr_delete_deadline', { id: 11 }],
  ] as Array<[string, any]>) {
    denied(await callTool(app, db, noScope.token, name, args), `${name} without scope`);
  }
});

test('CR makeup CRUD: own section works, other section and no-scope denied', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'cr1', ['cr:makeup:write']);

  const list = await callTool(app, db, token, 'cr_list_makeup', OWN);
  ok(list, 'cr_list_makeup own');
  assert.deepEqual(list.body.result.structuredContent.makeupClasses.map((m: any) => m.id), ['makeup-2b']);
  denied(await callTool(app, db, token, 'cr_list_makeup', OTHER), 'cr_list_makeup other');

  const made = await callTool(app, db, token, 'cr_create_makeup',
    { ...OWN, courseCode: 'CSC102', date: '2099-01-03', start: '10:00', end: '11:30', type: 'Lab', room: 'CL-8' });
  ok(made, 'cr_create_makeup own');
  const id = made.body.result.structuredContent.id;
  denied(await callTool(app, db, token, 'cr_create_makeup',
    { ...OTHER, courseCode: 'CSC102', date: '2099-01-03', start: '10:00', end: '11:30' }), 'cr_create_makeup other');

  ok(await callTool(app, db, token, 'cr_update_makeup', { ...OWN, id, room: 'CL-14' }), 'cr_update_makeup own');
  assert.equal(state.makeups.find((m) => m.id === id).room, 'CL-14');
  denied(await callTool(app, db, token, 'cr_update_makeup', { ...OTHER, id, room: 'X' }), 'move makeup to other');
  denied(await callTool(app, db, token, 'cr_update_makeup', { ...OWN, id: 'makeup-2a', room: 'X' }), 'update other makeup');
  assert.equal(state.makeups.find((m) => m.id === 'makeup-2a').room, '111');

  denied(await callTool(app, db, token, 'cr_delete_makeup', { id: 'makeup-2a' }), 'delete other makeup');
  ok(await callTool(app, db, token, 'cr_delete_makeup', { id }), 'cr_delete_makeup own');
  assert.equal(state.makeups.some((m) => m.id === id), false);

  const noScope = await createToken(app, db, 'cr1', ['schedule:read']);
  for (const [name, args] of [
    ['cr_list_makeup', OWN],
    ['cr_create_makeup', { ...OWN, courseCode: 'CSC241', date: '2099-01-03', start: '10:00', end: '11:30' }],
    ['cr_update_makeup', { ...OWN, id: 'makeup-2b', room: 'X' }],
    ['cr_delete_makeup', { id: 'makeup-2b' }],
  ] as Array<[string, any]>) {
    denied(await callTool(app, db, noScope.token, name, args), `${name} without scope`);
  }
});

test('CR timetable CRUD: own section works, other section and no-scope denied', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'cr1', ['cr:timetable:write']);

  const list = await callTool(app, db, token, 'cr_list_timetable', OWN);
  ok(list, 'cr_list_timetable own');
  assert.deepEqual(list.body.result.structuredContent.slots.map((s: any) => s.id), ['slot-2b']);
  denied(await callTool(app, db, token, 'cr_list_timetable', OTHER), 'cr_list_timetable other');

  const made = await callTool(app, db, token, 'cr_create_timetable_slot',
    { ...OWN, courseCode: 'CSC102', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture', room: '107' });
  ok(made, 'cr_create_timetable_slot own');
  const id = made.body.result.structuredContent.id;
  denied(await callTool(app, db, token, 'cr_create_timetable_slot',
    { ...OTHER, courseCode: 'CSC102', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture' }), 'create slot other');

  ok(await callTool(app, db, token, 'cr_update_timetable_slot', { ...OWN, id, room: '110' }), 'update slot own');
  assert.equal(state.slots.find((s) => s.id === id).room, '110');
  denied(await callTool(app, db, token, 'cr_update_timetable_slot', { ...OTHER, id, room: 'X' }), 'move slot to other');
  denied(await callTool(app, db, token, 'cr_update_timetable_slot', { ...OWN, id: 'slot-2a', room: 'X' }), 'update other slot');
  assert.equal(state.slots.find((s) => s.id === 'slot-2a').room, '111');

  denied(await callTool(app, db, token, 'cr_delete_timetable_slot', { id: 'slot-2a' }), 'delete other slot');
  ok(await callTool(app, db, token, 'cr_delete_timetable_slot', { id }), 'delete slot own');
  assert.equal(state.slots.some((s) => s.id === id), false);

  const noScope = await createToken(app, db, 'cr1', ['schedule:read']);
  for (const [name, args] of [
    ['cr_list_timetable', OWN],
    ['cr_create_timetable_slot', { ...OWN, courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture' }],
    ['cr_update_timetable_slot', { ...OWN, id: 'slot-2b', room: 'X' }],
    ['cr_delete_timetable_slot', { id: 'slot-2b' }],
  ] as Array<[string, any]>) {
    denied(await callTool(app, db, noScope.token, name, args), `${name} without scope`);
  }
});

test('CR exams CRUD: own section works, other section and no-scope denied', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'cr1', ['cr:exams:write']);

  const list = await callTool(app, db, token, 'cr_list_exams', OWN);
  ok(list, 'cr_list_exams own');
  assert.deepEqual(list.body.result.structuredContent.exams.map((e: any) => e.courseCode), ['CSC241']);
  denied(await callTool(app, db, token, 'cr_list_exams', OTHER), 'cr_list_exams other');

  ok(await callTool(app, db, token, 'cr_create_exam',
    { ...OWN, courseCode: 'CSC102', date: '2027-01-13', start: '08:30', end: '11:30', rooms: ['107'] }), 'create exam own');
  denied(await callTool(app, db, token, 'cr_create_exam',
    { ...OTHER, courseCode: 'CSC241', date: '2027-01-08', start: '08:30', end: '11:30' }), 'create exam other');

  ok(await callTool(app, db, token, 'cr_update_exam',
    { ...OWN, courseCode: 'CSC102', date: '2027-01-13', start: '09:00', end: '12:00', rooms: ['110'],
      originalCourseCode: 'CSC102', originalDate: '2027-01-13' }), 'update exam own');
  assert.equal(state.exams.find((e) => e.section_short === 'BCS-2B' && e.course_code === 'CSC102').start_time, '09:00');
  denied(await callTool(app, db, token, 'cr_update_exam',
    { ...OTHER, courseCode: 'CSC102', date: '2027-01-13', start: '09:00', end: '12:00',
      originalCourseCode: 'CSC102', originalDate: '2027-01-13' }), 'update exam other');
  // Moving own exam to a new date must not touch the other
  // section's same-course exam on the original date.
  ok(await callTool(app, db, token, 'cr_update_exam',
    { ...OWN, courseCode: 'CSC102', date: '2027-01-14', start: '09:00', end: '12:00',
      originalCourseCode: 'CSC102', originalDate: '2027-01-13' }), 'move own exam date');
  assert.equal(state.exams.find((e) => e.section_short === 'BCS-2A').start_time, '08:30');

  denied(await callTool(app, db, token, 'cr_delete_exam',
    { ...OTHER, courseCode: 'CSC102', date: '2027-01-13' }), 'delete exam other');
  ok(await callTool(app, db, token, 'cr_delete_exam',
    { ...OWN, courseCode: 'CSC102', date: '2027-01-14' }), 'delete exam own');
  assert.equal(state.exams.some((e) => e.section_short === 'BCS-2B' && e.course_code === 'CSC102'), false);
  assert.equal(state.exams.some((e) => e.section_short === 'BCS-2A'), true);

  const noScope = await createToken(app, db, 'cr1', ['exams:read']);
  for (const [name, args] of [
    ['cr_list_exams', OWN],
    ['cr_create_exam', { ...OWN, courseCode: 'CSC102', date: '2027-01-13', start: '08:30', end: '11:30' }],
    ['cr_update_exam', { ...OWN, courseCode: 'CSC241', date: '2027-01-08', start: '09:00', end: '12:00', originalCourseCode: 'CSC241', originalDate: '2027-01-08' }],
    ['cr_delete_exam', { ...OWN, courseCode: 'CSC241', date: '2027-01-08' }],
  ] as Array<[string, any]>) {
    denied(await callTool(app, db, noScope.token, name, args), `${name} without scope`);
  }
});

test('every write tool is denied on a read-only token, state untouched', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'cr1', READ_SCOPES);
  const before = JSON.stringify([state.tasks, state.slots, state.exams, state.makeups, state.done, state.semesters, state.courses, state.marks]);
  const attempts: Array<[string, any]> = [
    ['create_task', { title: 'X', dueAt: '2026-12-24T00:00:00Z' }],
    ['update_task', { id: 12, title: 'X' }],
    ['delete_task', { id: 12 }],
    ['mark_task_done', { id: 12, done: true }],
    ['create_semester', { name: 'Semester 9' }],
    ['update_semester', { id: 'sem-cr', name: 'Hacked' }],
    ['delete_semester', { id: 'sem-cr' }],
    ['create_course', { semesterId: 'sem-cr', name: 'X', credits: 3 }],
    ['update_course', { id: 'course-cr', name: 'Hacked' }],
    ['delete_course', { id: 'course-cr' }],
    ['create_mark', { courseId: 'course-cr', part: 'theory', kind: 'quiz', obtained: 1, max: 10 }],
    ['update_mark', { id: 'mark-cr', obtained: 0 }],
    ['delete_mark', { id: 'mark-cr' }],
    ['cr_list_deadlines', OWN],
    ['cr_create_deadline', { ...OWN, title: 'X', dueAt: '2026-12-24T00:00:00Z' }],
    ['cr_update_deadline', { ...OWN, id: 11, title: 'X' }],
    ['cr_delete_deadline', { id: 11 }],
    ['cr_list_makeup', OWN],
    ['cr_create_makeup', { ...OWN, courseCode: 'CSC241', date: '2099-01-03', start: '10:00', end: '11:30' }],
    ['cr_update_makeup', { ...OWN, id: 'makeup-2b', room: 'X' }],
    ['cr_delete_makeup', { id: 'makeup-2b' }],
    ['cr_list_timetable', OWN],
    ['cr_create_timetable_slot', { ...OWN, courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture' }],
    ['cr_update_timetable_slot', { ...OWN, id: 'slot-2b', room: 'X' }],
    ['cr_delete_timetable_slot', { id: 'slot-2b' }],
    ['cr_list_exams', OWN],
    ['cr_create_exam', { ...OWN, courseCode: 'CSC102', date: '2027-01-13', start: '08:30', end: '11:30' }],
    ['cr_update_exam', { ...OWN, courseCode: 'CSC241', date: '2027-01-08', start: '09:00', end: '12:00', originalCourseCode: 'CSC241', originalDate: '2027-01-08' }],
    ['cr_delete_exam', { ...OWN, courseCode: 'CSC241', date: '2027-01-08' }],
  ];
  for (const [name, args] of attempts) {
    const res = await callTool(app, db, token, name, args);
    denied(res, `${name} on read-only token`);
    assert.match(res.body.result.content[0].text, /permission/, name);
  }
  assert.equal(JSON.stringify([state.tasks, state.slots, state.exams, state.makeups, state.done, state.semesters, state.courses, state.marks]), before);
});

test('normal user with every CR scope still cannot use any CR tool', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', CR_SCOPES);
  const before = JSON.stringify([state.tasks, state.slots, state.exams, state.makeups]);
  const attempts: Array<[string, any]> = [
    ['cr_list_deadlines', OWN],
    ['cr_create_deadline', { ...OWN, title: 'X', dueAt: '2026-12-24T00:00:00Z' }],
    ['cr_update_deadline', { ...OWN, id: 11, title: 'X' }],
    ['cr_delete_deadline', { id: 11 }],
    ['cr_list_makeup', OWN],
    ['cr_create_makeup', { ...OWN, courseCode: 'CSC241', date: '2099-01-03', start: '10:00', end: '11:30' }],
    ['cr_update_makeup', { ...OWN, id: 'makeup-2b', room: 'X' }],
    ['cr_delete_makeup', { id: 'makeup-2b' }],
    ['cr_list_timetable', OWN],
    ['cr_create_timetable_slot', { ...OWN, courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture' }],
    ['cr_update_timetable_slot', { ...OWN, id: 'slot-2b', room: 'X' }],
    ['cr_delete_timetable_slot', { id: 'slot-2b' }],
    ['cr_list_exams', OWN],
    ['cr_create_exam', { ...OWN, courseCode: 'CSC102', date: '2027-01-13', start: '08:30', end: '11:30' }],
    ['cr_update_exam', { ...OWN, courseCode: 'CSC241', date: '2027-01-08', start: '09:00', end: '12:00', originalCourseCode: 'CSC241', originalDate: '2027-01-08' }],
    ['cr_delete_exam', { ...OWN, courseCode: 'CSC241', date: '2027-01-08' }],
  ];
  for (const [name, args] of attempts) {
    denied(await callTool(app, db, token, name, args), `${name} as normal user`);
  }
  assert.equal(JSON.stringify([state.tasks, state.slots, state.exams, state.makeups]), before);
});

test('owner CR tools work on any section, list included', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'own1', CR_SCOPES);
  const deadlines = await callTool(app, db, token, 'cr_list_deadlines', OTHER);
  ok(deadlines, 'owner cr_list_deadlines other');
  assert.deepEqual(deadlines.body.result.structuredContent.tasks.map((t: any) => t.title), ['Quiz 2A']);
  const exams = await callTool(app, db, token, 'cr_list_exams', OTHER);
  ok(exams, 'owner cr_list_exams other');
  assert.deepEqual(exams.body.result.structuredContent.exams.map((e: any) => e.courseCode), ['CSC102']);
  ok(await callTool(app, db, token, 'cr_delete_makeup', { id: 'makeup-2a' }), 'owner delete makeup other');
  ok(await callTool(app, db, token, 'cr_delete_timetable_slot', { id: 'slot-2a' }), 'owner delete slot other');
});

test('GPA write: semester/course/mark lifecycle on own data only', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', ['gpa:read', 'gpa:write']);

  const sem = await callTool(app, db, token, 'create_semester', { name: 'Semester 3' });
  ok(sem, 'create_semester');
  const semesterId = sem.body.result.structuredContent.id;
  ok(await callTool(app, db, token, 'update_semester', { id: semesterId, name: 'Semester 3 v2' }), 'update_semester');
  assert.equal(state.semesters.find((r) => r.id === semesterId).name, 'Semester 3 v2');

  const course = await callTool(app, db, token, 'create_course', {
    semesterId, name: 'Data Structures', code: 'CSC102', credits: 3,
  });
  ok(course, 'create_course');
  const courseId = course.body.result.structuredContent.id;
  const storedCourse = state.courses.find((r) => r.id === courseId);
  assert.equal(storedCourse.user_id, 'u1');
  assert.deepEqual(JSON.parse(storedCourse.scheme).theory, { assignment: 10, quiz: 15, mid: 25, final: 50 });

  const labCourse = await callTool(app, db, token, 'create_course', {
    semesterId, name: 'OOP', code: 'CSC241', credits: 4, hasLab: true, theoryCredits: 3, labCredits: 1,
  });
  ok(labCourse, 'create_course with lab');
  assert.deepEqual(
    JSON.parse(state.courses.find((r) => r.id === labCourse.body.result.structuredContent.id).scheme).lab,
    { assignment: 25, quiz: 0, mid: 25, final: 50 },
  );
  denied(await callTool(app, db, token, 'create_course', {
    semesterId, name: 'No split', credits: 4, hasLab: true,
  }), 'lab course without credit split');
  denied(await callTool(app, db, token, 'create_course', {
    semesterId, name: 'Bad scheme', credits: 3,
    scheme: { theory: { assignment: 10, quiz: 10, mid: 10, final: 10 } },
  }), 'course scheme not adding to 100');

  ok(await callTool(app, db, token, 'update_course', { id: courseId, name: 'DS v2', credits: 4 }), 'update_course');
  assert.equal(state.courses.find((r) => r.id === courseId).name, 'DS v2');
  assert.equal(state.courses.find((r) => r.id === courseId).code, 'CSC102');

  const mark = await callTool(app, db, token, 'create_mark', {
    courseId, part: 'theory', kind: 'quiz', label: 'Quiz 1', obtained: 8, max: 10,
  });
  ok(mark, 'create_mark');
  const markId = mark.body.result.structuredContent.id;
  ok(await callTool(app, db, token, 'update_mark', { id: markId, obtained: 9 }), 'update_mark');
  assert.equal(state.marks.find((r) => r.id === markId).obtained, 9);
  assert.equal(state.marks.find((r) => r.id === markId).label, 'Quiz 1');
  denied(await callTool(app, db, token, 'update_mark', { id: markId, obtained: 11 }), 'obtained above max');

  ok(await callTool(app, db, token, 'delete_mark', { id: markId }), 'delete_mark');
  ok(await callTool(app, db, token, 'delete_course', { id: courseId }), 'delete_course');
  ok(await callTool(app, db, token, 'delete_semester', { id: semesterId }), 'delete_semester');
  assert.equal(state.semesters.some((r) => r.id === semesterId), false);
  // Lab course inside the deleted semester cascaded away.
  assert.equal(state.courses.some((r) => r.semester_id === semesterId), false);
});

test('GPA write: read-only and other-user rows are denied, state untouched', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const readOnly = await createToken(app, db, 'u1', ['gpa:read']);
  const write = await createToken(app, db, 'u1', ['gpa:write']);
  const before = JSON.stringify([state.semesters, state.courses, state.marks]);
  const attempts: Array<[string, any]> = [
    ['create_semester', { name: 'Semester 9' }],
    ['update_semester', { id: 'sem-u1', name: 'Hacked' }],
    ['delete_semester', { id: 'sem-u1' }],
    ['create_course', { semesterId: 'sem-u1', name: 'X', credits: 3 }],
    ['update_course', { id: 'course-u1', name: 'Hacked' }],
    ['delete_course', { id: 'course-u1' }],
    ['create_mark', { courseId: 'course-u1', part: 'theory', kind: 'quiz', obtained: 1, max: 10 }],
    ['update_mark', { id: 'mark-u1', obtained: 0 }],
    ['delete_mark', { id: 'mark-u1' }],
  ];
  for (const [name, args] of attempts) {
    const res = await callTool(app, db, readOnly.token, name, args);
    denied(res, `${name} read-only`);
    assert.match(res.body.result.content[0].text, /gpa:write/, name);
  }
  // Write-only token cannot read GPA data.
  denied(await callTool(app, db, write.token, 'get_gpa'), 'get_gpa write-only');
  // Another user's semester/course/mark: create-into, update, delete all denied.
  for (const [name, args] of [
    ['update_semester', { id: 'sem-cr', name: 'Hacked' }],
    ['delete_semester', { id: 'sem-cr' }],
    ['create_course', { semesterId: 'sem-cr', name: 'X', credits: 3 }],
    ['update_course', { id: 'course-cr', name: 'Hacked' }],
    ['update_course', { id: 'course-u1', semesterId: 'sem-cr' }],
    ['delete_course', { id: 'course-cr' }],
    ['create_mark', { courseId: 'course-cr', part: 'theory', kind: 'quiz', obtained: 1, max: 10 }],
    ['update_mark', { id: 'mark-cr', obtained: 0 }],
    ['delete_mark', { id: 'mark-cr' }],
  ] as Array<[string, any]>) {
    denied(await callTool(app, db, write.token, name, args), `${name} other user`);
  }
  assert.equal(JSON.stringify([state.semesters, state.courses, state.marks]), before);
});

test('dropped/hidden courses do not leak into schedule, exams, makeup or deadlines', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  // MTH092 dropped by u1 (Jim's Pre-Calculus case), CSC241 hidden.
  state.slots.push({ id: 'slot-2b-math', program: 'BCS', semester: 2, section: '2B', course_code: 'MTH092', day_of_week: 'Sat', start_time: '08:30', end_time: '11:30', room: '207', teacher_name: 'Dr Tariq', slot_type: 'Lecture', course_name: 'Pre-Calculus II' });
  state.exams.push({ term: 'FA26', program: 'BCS', semester_no: 2, section_short: 'BCS-2B', course_code: 'MTH092', course_title: 'Pre-Calculus II', teacher: 'Dr Tariq', date: '2027-01-09', start_time: '11:45', end_time: '14:45', rooms_json: '["G-06"]' });
  state.makeups.push({ id: 'makeup-2b-math', program: 'BCS', semester: 2, section: '2B', course_code: 'MTH092', date: '2099-01-03', start_time: '10:00', end_time: '11:30', room: '207', teacher: 'Dr Tariq', type: 'Lecture', note: '', course_name: 'Pre-Calculus II' });
  state.tasks.push(
    { id: 15, scope: 'section', kind: 'deadline', program: 'BCS', semester: 2, section: '2B', title: 'Math assignment', tag: '', tag_color: '#16336d', tags_json: '[]', course_code: 'MTH092', slot_ids_json: '["slot-2b-math"]', due_at: '2026-12-20T00:00:00.000Z', place: null, created_by: 'cr1', done: 0 },
    { id: 16, scope: 'section', kind: 'deadline', program: 'BCS', semester: 2, section: '2B', title: 'OOP assignment', tag: '', tag_color: '#16336d', tags_json: '[]', course_code: 'CSC241', slot_ids_json: '["slot-2b"]', due_at: '2026-12-20T00:00:00.000Z', place: null, created_by: 'cr1', done: 0 },
  );
  state.removedCourses.push({ user_id: 'u1', course_code: 'MTH092' }, { user_id: 'cr1', course_code: 'CSC241' });
  state.hiddenCourses.push({ user_id: 'u1', course_code: 'CSC241' });

  const { token } = await createToken(app, db, 'u1', ['schedule:read', 'deadlines:read', 'exams:read']);
  const schedule = await callTool(app, db, token, 'get_schedule');
  ok(schedule, 'get_schedule dropped/hidden');
  // Dropped course gone entirely; hidden course stays, its slot/makeup go.
  assert.deepEqual(schedule.body.result.structuredContent.courses.map((c: any) => c.code), ['CSC241']);
  // Explicit, self-describing fields: no guessing hidden vs hybrid.
  assert.equal(schedule.body.result.structuredContent.courses[0].status, 'hidden');
  assert.deepEqual(schedule.body.result.structuredContent.droppedCourses, ['MTH092']);
  assert.deepEqual(schedule.body.result.structuredContent.slots, []);
  assert.deepEqual(schedule.body.result.structuredContent.makeupClasses, []);

  const exams = await callTool(app, db, token, 'list_exams');
  ok(exams, 'list_exams dropped/hidden');
  assert.deepEqual(exams.body.result.structuredContent.exams.map((e: any) => e.courseCode), ['CSC241']);

  // Deadlines-only token (no schedule scope) still gets slot filtering:
  // dropped-course deadline gone, hidden-course and section-wide stay.
  const deadlinesOnly = await createToken(app, db, 'u1', ['deadlines:read']);
  const deadlines = await callTool(app, db, deadlinesOnly.token, 'list_deadlines');
  ok(deadlines, 'list_deadlines dropped/hidden');
  assert.deepEqual(
    deadlines.body.result.structuredContent.deadlines.map((t: any) => t.title).sort(),
    ['OOP assignment', 'Quiz 4'],
  );

  // Another user's dropped list does not affect the CR's own view,
  // and CR tools stay unfiltered (CR manages the whole section).
  const cr = await createToken(app, db, 'cr1', ['cr:deadlines:write', 'cr:exams:write']);
  const crDeadlines = await callTool(app, db, cr.token, 'cr_list_deadlines');
  ok(crDeadlines, 'cr_list_deadlines unfiltered');
  assert.ok(crDeadlines.body.result.structuredContent.tasks.some((t: any) => t.title === 'Math assignment'));

  // Owner who created a dropped-course deadline for others (legacy
  // row, no slot ids) must not see it in student views either;
  // hidden-course deadline stays, CR manage list still shows all.
  state.tasks.push({ id: 17, scope: 'section', kind: 'deadline', program: 'BCS', semester: 2, section: '2B', title: 'Math quiz legacy', tag: '', tag_color: '#16336d', tags_json: '[]', course_code: 'MTH092', slot_ids_json: null, due_at: '2026-12-20T00:00:00.000Z', place: null, created_by: 'own1', done: 0 });
  state.removedCourses.push({ user_id: 'own1', course_code: 'MTH092' });
  state.hiddenCourses.push({ user_id: 'own1', course_code: 'CSC241' });
  const owner = await createToken(app, db, 'own1', ['deadlines:read', 'cr:deadlines:write']);
  const ownerDeadlines = await callTool(app, db, owner.token, 'list_deadlines');
  ok(ownerDeadlines, 'owner list_deadlines dropped');
  assert.deepEqual(
    ownerDeadlines.body.result.structuredContent.deadlines.map((t: any) => t.title).sort(),
    ['OOP assignment', 'Quiz 2A', 'Quiz 4'],
  );
  const ownerCrList = await callTool(app, db, owner.token, 'cr_list_deadlines');
  ok(ownerCrList, 'owner cr_list_deadlines unfiltered');
  assert.ok(ownerCrList.body.result.structuredContent.tasks.some((t: any) => t.title === 'Math quiz legacy'));
});

test('routine-override drop applies over MCP (no session cookie)', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  state.overrides.push({ user_id: 'u1', course_code: 'CSC241', action: 'dropped', option_id: null });
  const { token } = await createToken(app, db, 'u1', ['schedule:read']);
  const schedule = await callTool(app, db, token, 'get_schedule');
  ok(schedule, 'get_schedule override dropped');
  assert.deepEqual(schedule.body.result.structuredContent.courses, []);
  assert.deepEqual(schedule.body.result.structuredContent.slots, []);
});

test('explicit fields: visible status, empty dropped list, CR and Owner profile flags', async () => {
  const { db } = fakeDb();
  const app = makeApp();

  const normal = await createToken(app, db, 'u1', ['schedule:read']);
  const schedule = await callTool(app, db, normal.token, 'get_schedule');
  ok(schedule, 'get_schedule visible');
  assert.equal(schedule.body.result.structuredContent.courses[0].status, 'visible');
  assert.deepEqual(schedule.body.result.structuredContent.droppedCourses, []);

  const cr = await createToken(app, db, 'cr1', ['profile:read']);
  const crProfile = await callTool(app, db, cr.token, 'get_profile');
  ok(crProfile, 'get_profile CR');
  assert.equal(crProfile.body.result.structuredContent.isCr, true);
  assert.deepEqual(crProfile.body.result.structuredContent.crSections,
    [{ program: 'BCS', semester: 2, section: '2B' }]);
  assert.equal(crProfile.body.result.structuredContent.isOwner, false);

  const owner = await createToken(app, db, 'own1', ['profile:read']);
  const ownerProfile = await callTool(app, db, owner.token, 'get_profile');
  ok(ownerProfile, 'get_profile Owner');
  assert.equal(ownerProfile.body.result.structuredContent.isOwner, true);

  // Tool descriptions explain the fields to any assistant.
  const list = await rpc(app, db, normal.token, 'tools/list');
  assert.match(list.body.result.tools[0].description, /status "visible" or "hidden"/);
  assert.match(list.body.result.tools[0].description, /droppedCourses/);
});

test('note field: returned as note+place, accepted on create/update, tags settable', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  state.tasks.find((t: any) => t.id === 14).place = 'Bring calculator';
  const { token } = await createToken(app, db, 'u1', ['tasks:read', 'tasks:write', 'deadlines:read']);
  const listed = await callTool(app, db, token, 'list_tasks');
  ok(listed, 'list_tasks note');
  const mine = listed.body.result.structuredContent.tasks.find((t: any) => t.id === 14);
  assert.equal(mine.note, 'Bring calculator');
  assert.equal(mine.place, 'Bring calculator');

  const created = await callTool(app, db, token, 'create_task', {
    title: 'Note task', dueAt: '2026-12-20T23:59:00+05:00', note: 'Chapter 4 only',
    tags: [{ title: 'Urgent', color: '#dc2626', group: 'Priority' }],
  });
  ok(created, 'create_task note');
  assert.equal(created.body.result.structuredContent.task.note, 'Chapter 4 only');
  assert.equal(created.body.result.structuredContent.task.place, 'Chapter 4 only');
  assert.deepEqual(created.body.result.structuredContent.task.tags,
    [{ title: 'Urgent', color: '#dc2626', group: 'Priority' }]);
  const id = created.body.result.structuredContent.task.id;

  const updated = await callTool(app, db, token, 'update_task', { id, note: 'Chapter 5 too' });
  ok(updated, 'update_task note');
  const relisted = await callTool(app, db, token, 'list_tasks');
  const after = relisted.body.result.structuredContent.tasks.find((t: any) => t.id === id);
  assert.equal(after.note, 'Chapter 5 too');
  assert.equal(after.tags[0].title, 'Urgent'); // omitted tags preserved

  // CR deadline note round-trips the same way.
  const cr = await createToken(app, db, 'cr1', ['cr:deadlines:write', 'deadlines:read']);
  const deadline = await callTool(app, db, cr.token, 'cr_create_deadline', {
    title: 'Lab report', dueAt: '2026-12-21T23:59:00+05:00', note: 'Printed, in class',
  });
  ok(deadline, 'cr_create_deadline note');
  assert.equal(deadline.body.result.structuredContent.task.note, 'Printed, in class');
  const dlId = deadline.body.result.structuredContent.task.id;
  const dlUpdated = await callTool(app, db, cr.token, 'cr_update_deadline', { id: dlId, note: 'MS Teams instead' });
  ok(dlUpdated, 'cr_update_deadline note');
  const deadlines = await callTool(app, db, cr.token, 'list_deadlines');
  const dl = deadlines.body.result.structuredContent.deadlines.find((t: any) => t.id === dlId);
  assert.equal(dl.note, 'MS Teams instead');
  assert.equal(dl.place, 'MS Teams instead');
});

test('tag CRUD: own tags only, priority fixed, scopes enforced', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', ['tasks:read', 'tasks:write']);

  const made = await callTool(app, db, token, 'create_tag', { title: 'Revision', color: '#0891b2' });
  ok(made, 'create_tag');
  const id = made.body.result.structuredContent.tag.id;
  assert.equal(made.body.result.structuredContent.tag.group, 'Personal');
  let list = await callTool(app, db, token, 'list_tags');
  assert.deepEqual(list.body.result.structuredContent.tags.map((t: any) => t.title),
    ['High', 'Mid', 'Low', 'Focus', 'Revision']);
  // Other user's and section tags never listed.
  assert.equal(list.body.result.structuredContent.tags.some((t: any) => t.title === 'Secret' || t.title === 'Quiz'), false);

  // Rename own tag: tasks carrying it are retagged.
  ok(await callTool(app, db, token, 'update_tag', { id: 21, title: 'Deep focus' }), 'update_tag own');
  assert.equal(state.tags.find((t: any) => t.id === 21).title, 'Deep focus');
  assert.match(state.tasks.find((t: any) => t.id === 14).tags_json, /Deep focus/);

  ok(await callTool(app, db, token, 'delete_tag', { id }), 'delete_tag own');
  assert.equal(state.tags.some((t: any) => t.id === id), false);

  // Priority tags are fixed: cannot create, rename to, or delete.
  denied(await callTool(app, db, token, 'create_tag', { title: 'High' }), 'create priority');
  denied(await callTool(app, db, token, 'update_tag', { id: 21, title: 'Low' }), 'rename to priority');
  denied(await callTool(app, db, token, 'create_tag', { title: 'Bad', color: 'red' }), 'bad colour');

  // Other user's tag and section tag: update/delete denied, unchanged.
  denied(await callTool(app, db, token, 'update_tag', { id: 22, title: 'Hacked' }), 'update other tag');
  denied(await callTool(app, db, token, 'delete_tag', { id: 22 }), 'delete other tag');
  denied(await callTool(app, db, token, 'update_tag', { id: 23, title: 'Hacked' }), 'update section tag');
  denied(await callTool(app, db, token, 'delete_tag', { id: 23 }), 'delete section tag');
  assert.equal(state.tags.find((t: any) => t.id === 22).title, 'Secret');
  assert.equal(state.tags.find((t: any) => t.id === 23).title, 'Quiz');

  // Read-only: list works, writes denied. Write-only: writes work, list denied.
  const readOnly = await createToken(app, db, 'u1', ['tasks:read']);
  ok(await callTool(app, db, readOnly.token, 'list_tags'), 'read-only list_tags');
  denied(await callTool(app, db, readOnly.token, 'create_tag', { title: 'Nope' }), 'read-only create_tag');
  denied(await callTool(app, db, readOnly.token, 'update_tag', { id: 21, title: 'Nope' }), 'read-only update_tag');
  denied(await callTool(app, db, readOnly.token, 'delete_tag', { id: 21 }), 'read-only delete_tag');
  const writeOnly = await createToken(app, db, 'u1', ['tasks:write']);
  denied(await callTool(app, db, writeOnly.token, 'list_tags'), 'write-only list_tags');
  ok(await callTool(app, db, writeOnly.token, 'create_tag', { title: 'WriteOnly' }), 'write-only create_tag');
  list = await callTool(app, db, token, 'list_tags');
  assert.equal(list.body.result.structuredContent.tags.some((t: any) => t.title === 'WriteOnly'), true);
});


test('activity log: success, denied and unknown calls recorded, own token only', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const created = await createToken(app, db, 'u1', ['tasks:read']);
  await rpc(app, db, created.token, 'tools/list');
  const ok = await callTool(app, db, created.token, 'list_tasks');
  assert.equal(ok.body.result.isError, undefined);
  const denied = await callTool(app, db, created.token, 'create_task', { title: 'X', dueAt: '2026-12-22T00:00:00Z' });
  assert.equal(denied.body.result.isError, true);
  const unknown = await callTool(app, db, created.token, 'nope_tool');
  assert.equal(unknown.body.error.code, -32602);

  const res = await app.request(`/api/user/mcp-tokens/${created.id}/activity`, {
    headers: { Cookie: 'session_id=sess-u1' },
  }, env(db));
  assert.equal(res.status, 200, await res.clone().text());
  const data = await res.json() as any;
  assert.deepEqual(data.activity.map((a: any) => [a.tool, a.ok]), [
    ['nope_tool', false], ['create_task', false], ['list_tasks', true], ['tools/list', true],
  ]);
  assert.match(data.activity[1].detail, /Denied/);

  // Another user cannot read this token's activity.
  const other = await app.request(`/api/user/mcp-tokens/${created.id}/activity`, {
    headers: { Cookie: 'session_id=sess-cr1' },
  }, env(db));
  assert.equal(other.status, 404);
});


test('attendance + target GPA ride the GPA scope, no new scope', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const read = await createToken(app, db, 'u1', ['gpa:read']);
  const write = await createToken(app, db, 'u1', ['gpa:read', 'gpa:write']);
  const none = await createToken(app, db, 'u1', []);
  // tools/list: GPA read shows reads only, write adds writes.
  const readTools = (await rpc(app, db, read.token, 'tools/list')).body.result.tools.map((t: any) => t.name);
  assert.ok(readTools.includes('get_attendance') && readTools.includes('get_target_gpa'));
  assert.ok(!readTools.includes('update_attendance') && !readTools.includes('set_target_gpa'));
  denied(await callTool(app, db, none.token, 'get_attendance'), 'attendance no scope');
  denied(await callTool(app, db, read.token, 'update_attendance', { courseCode: 'CSC241', part: 'theory', attended: 23, missed: 2 }), 'attendance read-only');
  const set = await callTool(app, db, write.token, 'update_attendance', { courseCode: 'CSC241', part: 'theory', attended: 23, missed: 2 });
  ok(set, 'update_attendance');
  assert.equal(set.body.result.structuredContent.targetPercent, 85);
  assert.equal(set.body.result.structuredContent.entries[0].canMiss, 2);
  const inc = await callTool(app, db, write.token, 'update_attendance', { courseCode: 'CSC241', part: 'theory', incrementMissed: 1 });
  assert.equal(inc.body.result.structuredContent.entries[0].missed, 3);
  const target = await callTool(app, db, write.token, 'set_attendance_target', { targetPercent: 75 });
  assert.equal(target.body.result.structuredContent.targetPercent, 75);
  denied(await callTool(app, db, write.token, 'update_attendance', { courseCode: 'CSC241', part: 'theory', attended: -1 }), 'attendance invalid');
  const setTarget = await callTool(app, db, write.token, 'set_target_gpa', { cgpa: 3.9, semesterId: 'sem-u1', courseTargets: { 'course-u1': 'A' } });
  ok(setTarget, 'set_target_gpa');
  assert.equal(setTarget.body.result.structuredContent.cgpa, 3.9);
  assert.equal(setTarget.body.result.structuredContent.calculated.courses[0].targetGrade, 'A');
  assert.ok(setTarget.body.result.structuredContent.calculated.requiredSgpa);
  const got = await callTool(app, db, read.token, 'get_target_gpa');
  assert.equal(got.body.result.structuredContent.courseTargets['course-u1'], 'A');
  // Other user sees own empty prefs, not u1's.
  const other = await createToken(app, db, 'cr1', ['gpa:read']);
  const otherAtt = await callTool(app, db, other.token, 'get_attendance');
  assert.deepEqual(otherAtt.body.result.structuredContent.entries, []);
});

test('study plans MCP: separate scope, lifecycle, ownership', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const read = await createToken(app, db, 'u1', ['plans:read']);
  const write = await createToken(app, db, 'u1', ['plans:read', 'plans:write']);
  const gpaOnly = await createToken(app, db, 'u1', ['gpa:read', 'gpa:write']);
  denied(await callTool(app, db, gpaOnly.token, 'list_study_plans'), 'plans under gpa scope');
  denied(await callTool(app, db, read.token, 'create_study_plan', { name: 'DS', topics: ['Sets'] }), 'plans read-only');
  const created = await callTool(app, db, write.token, 'create_study_plan', {
    name: 'DS Final', courseCode: 'CSC102', tags: [{ title: 'Focus', color: '#7c3aed', group: 'Personal' }],
    topics: ['Sets', 'Functions', 'Recurrence'], topicsPerDay: 2,
  });
  ok(created, 'create_study_plan');
  const plan = created.body.result.structuredContent;
  assert.equal(plan.tags[0].title, 'Focus');
  assert.equal(plan.stats.total, 3);
  assert.equal(plan.stats.todayItems.length, 2);
  const ticked = await callTool(app, db, write.token, 'tick_study_plan_topic', { planId: plan.id, title: 'Sets' });
  assert.equal(ticked.body.result.structuredContent.stats.doneCount, 1);
  const updated = await callTool(app, db, write.token, 'update_study_plan', { id: plan.id, topicsPerDay: 1 });
  ok(updated, 'update_study_plan');
  const rebalanced = await callTool(app, db, write.token, 'rebalance_study_plan', { planId: plan.id, mode: 'spread' });
  ok(rebalanced, 'rebalance_study_plan');
  const archived = await callTool(app, db, write.token, 'archive_study_plan', { planId: plan.id });
  assert.equal(archived.body.result.structuredContent.archived, true);
  const listed = await callTool(app, db, read.token, 'list_study_plans', { includeArchived: false });
  assert.deepEqual(listed.body.result.structuredContent.plans, []);
  // Other user cannot read/delete u1 plan.
  const other = await createToken(app, db, 'cr1', ['plans:read', 'plans:write']);
  denied(await callTool(app, db, other.token, 'get_study_plan', { id: plan.id }), 'other user plan');
  denied(await callTool(app, db, other.token, 'delete_study_plan', { planId: plan.id }), 'other user delete');
  const deleted = await callTool(app, db, write.token, 'delete_study_plan', { planId: plan.id });
  ok(deleted, 'delete_study_plan');
  assert.deepEqual((await callTool(app, db, read.token, 'list_study_plans')).body.result.structuredContent.plans, []);
});
