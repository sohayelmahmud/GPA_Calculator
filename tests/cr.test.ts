import assert from 'node:assert/strict';
import test from 'node:test';
import { canonSection, crSectionLabel, isAppointed } from '../src/shared/crSections.ts';

test('canonSection normalises every spelling', () => {
    assert.equal(canonSection('B', 2), '2B');
    assert.equal(canonSection('2B', 2), '2B');
    assert.equal(canonSection('bcs-2b', 2), '2B');
    assert.equal(canonSection('A', 1), '1A');
    assert.equal(canonSection('1', 1), '1');
    assert.equal(canonSection(null, 1), '1');
    assert.equal(canonSection(null, 2), '2');
    assert.equal(canonSection('', 3), '3');
    assert.equal(canonSection(null, null), null);
});

const appointments = [
    { program: 'BCS', semester: 2, section: '2A' },
    { program: 'BCS', semester: 2, section: '2B' },
    { program: 'BAI', semester: 1, section: '1' },
];

test('isAppointed matches appointed sections in any spelling', () => {
    assert.equal(isAppointed(appointments, 'BCS', 2, 'B'), true);
    assert.equal(isAppointed(appointments, 'bcs', 2, '2A'), true);
    assert.equal(isAppointed(appointments, 'BAI', 1, null), true);
    assert.equal(isAppointed(appointments, 'BAI', 1, '1'), true);
});

test('isAppointed rejects other sections, semesters and programmes', () => {
    assert.equal(isAppointed(appointments, 'BCS', 2, 'C'), false);
    assert.equal(isAppointed(appointments, 'BCS', 3, 'B'), false);
    assert.equal(isAppointed(appointments, 'BSE', 2, 'B'), false);
    // Whole-semester (null section) is not covered by a 2B appointment.
    assert.equal(isAppointed(appointments, 'BCS', 2, null), false);
    assert.equal(isAppointed([], 'BCS', 2, 'B'), false);
    assert.equal(isAppointed(appointments, null, 2, 'B'), false);
});

test('crSectionLabel formats programme-section', () => {
    assert.equal(crSectionLabel({ program: 'BCS', semester: 2, section: 'B' }), 'BCS-2B');
    assert.equal(crSectionLabel({ program: 'BAI', semester: 1, section: null }), 'BAI-1');
});

import { makeupStatus, normalizeMakeupType, sortMakeupForCr, timesOverlap, weekdayOfDate } from '../src/shared/makeup.ts';

test('makeupStatus splits past/today/upcoming by local date', () => {
    assert.equal(makeupStatus('2026-12-13', '2026-12-14'), 'past');
    assert.equal(makeupStatus('2026-12-14', '2026-12-14'), 'today');
    assert.equal(makeupStatus('2026-12-20', '2026-12-14'), 'upcoming');
});

test('weekdayOfDate is timezone-safe', () => {
    assert.equal(weekdayOfDate('2026-12-14'), 'Mon');
    assert.equal(weekdayOfDate('2026-12-19'), 'Sat');
    assert.equal(weekdayOfDate('2026-12-20'), 'Sun');
    assert.equal(weekdayOfDate('not-a-date'), '');
});

test('timesOverlap warns on real overlap, not back-to-back', () => {
    assert.equal(timesOverlap('10:00', '12:00', '11:30', '13:00'), true);
    assert.equal(timesOverlap('10:00', '11:30', '11:30', '13:00'), false);
    assert.equal(timesOverlap('08:30', '10:00', '11:30', '13:00'), false);
    assert.equal(timesOverlap('', '', '11:30', '13:00'), false);
});

test('sortMakeupForCr: upcoming soonest first, past greyed at bottom', () => {
    const list = [
        { date: '2026-12-10', start: '08:30' },
        { date: '2026-12-20', start: '10:00' },
        { date: '2026-12-14', start: '12:30' },
        { date: '2026-12-12', start: '08:30' },
    ];
    assert.deepEqual(
        sortMakeupForCr(list, '2026-12-14').map((m) => m.date),
        ['2026-12-14', '2026-12-20', '2026-12-12', '2026-12-10'],
    );
});

test('normalizeMakeupType keeps Lecture/Lab/Hybrid, defaults Lecture', () => {
    assert.equal(normalizeMakeupType('Lab'), 'Lab');
    assert.equal(normalizeMakeupType('hybrid'), 'Hybrid');
    assert.equal(normalizeMakeupType('Lecture'), 'Lecture');
    assert.equal(normalizeMakeupType(''), 'Lecture');
    assert.equal(normalizeMakeupType(undefined), 'Lecture');
    assert.equal(normalizeMakeupType('Seminar'), 'Lecture');
});

// ─── Sole-A section alias: BAI-2 === BAI-2A, canonical BAI-2 ───
// Timetable stores shared no-section slots ("BAI-2"), datesheet
// stores "BAI-2A". One class, one picker choice, both stored
// profile spellings keep schedule/exams/deadlines/makeup.
import {
    collapseSectionCanons,
    resolveSectionAlias,
    sectionAliasVariants,
    sectionsEquivalent,
} from '../src/shared/crSections.ts';
import { Hono } from 'hono';
import { authRoutes } from '../src/worker/routes/auth.ts';
import { examRoutes } from '../src/worker/routes/exams.ts';
import { routineRoutes } from '../src/worker/routes/routines.ts';
import { taskRoutes } from '../src/worker/routes/tasks.ts';

test('sole-A alias resolves both spellings to canonical bare section', () => {
    const baiKnown = ['2', '2A', null];
    assert.equal(resolveSectionAlias('2A', 2, baiKnown), '2');
    assert.equal(resolveSectionAlias('2', 2, baiKnown), '2');
    assert.equal(resolveSectionAlias('A', 2, baiKnown), '2');
    assert.equal(resolveSectionAlias(null, 2, baiKnown), '2');
    assert.equal(sectionsEquivalent('2', '2A', 2, baiKnown), true);
    assert.deepEqual(sectionAliasVariants('2', 2, baiKnown), ['2', '2A', 'A']);
    assert.deepEqual(collapseSectionCanons(['2', '2A', null], 2), ['2']);
    assert.deepEqual(collapseSectionCanons(['2A'], 2), ['2']);
});

test('sibling sections never alias: BCS-2A/2B stay distinct, phantom BCS-2 drops', () => {
    const bcsKnown = ['2', '2A', '2B', null];
    assert.equal(resolveSectionAlias('2A', 2, bcsKnown), '2A');
    assert.equal(resolveSectionAlias('2B', 2, bcsKnown), '2B');
    assert.equal(resolveSectionAlias('2', 2, bcsKnown), '2');
    assert.equal(sectionsEquivalent('2', '2A', 2, bcsKnown), false);
    assert.equal(sectionsEquivalent('2A', '2B', 2, bcsKnown), false);
    assert.deepEqual(collapseSectionCanons(bcsKnown, 2), ['2A', '2B']);
});

function aliasDb() {
    const exams = [
        { term: 'FA26', program: 'BAI', semester_no: 2, section_short: 'BAI-2A', course_code: 'CSC241', course_title: 'OOP', teacher: 'T', date: '2027-01-08', start_time: '08:30', end_time: '11:30', rooms_json: '["G-05"]' },
        { term: 'FA26', program: 'BCS', semester_no: 2, section_short: 'BCS-2A', course_code: 'CSC241', course_title: 'OOP', teacher: 'T', date: '2027-01-08', start_time: '08:30', end_time: '11:30', rooms_json: '["106"]' },
        { term: 'FA26', program: 'BCS', semester_no: 2, section_short: 'BCS-2B', course_code: 'CSC241', course_title: 'OOP', teacher: 'T', date: '2027-01-08', start_time: '08:30', end_time: '11:30', rooms_json: '["107"]' },
    ];
    const deadlines = ['2', '2A'].map((section, i) => ({
        id: 21 + i, scope: 'section', kind: 'deadline', program: 'BAI', semester: 2,
        section, title: `Deadline ${section}`, tag: '', tag_color: '#16336d',
        tags_json: '[]', course_code: null, slot_ids_json: null,
        due_at: '2026-12-20T00:00:00.000Z', place: null, created_by: 'crbai',
        done: 0, done_at: null,
    }));
    const stmt = (sql: string, args: any[] = []): any => ({
        bind: (...a: any[]) => stmt(sql, a),
        first: async () => {
            if (sql.includes('FROM exam_terms')) return { name: 'FA26' };
            if (sql.includes('FROM routine_terms')) return null;
            return null;
        },
        all: async () => {
            if (sql.startsWith('PRAGMA')) return { results: [{ name: 'screenshots' }, { name: 'type' }, { name: 'note' }] };
            // knownSectionCanons union queries
            if (sql.includes('FROM program_sections')) {
                return { results: (args[0] === 'BAI' ? ['2', '2A'] : ['2A', '2B']).map((section) => ({ section })) };
            }
            if (sql.includes('FROM routine_sections')) return { results: [] };
            if (sql.includes('SELECT DISTINCT section FROM routine_slots')) {
                return { results: args[0] === 'BAI' ? [{ section: null }] : [{ section: null }, { section: '2A' }, { section: '2B' }] };
            }
            if (sql.includes('SELECT DISTINCT section_short AS section FROM exam_slots')) {
                return { results: exams.filter((e) => e.program === args[0]).map((e) => ({ section: e.section_short })) };
            }
            if (sql.includes('SELECT DISTINCT section FROM tasks')) {
                return { results: args[0] === 'BAI' ? [{ section: '2' }, { section: '2A' }] : [] };
            }
            if (sql.includes('SELECT DISTINCT section FROM makeup_classes')) {
                return { results: args[0] === 'BAI' ? [{ section: '2A' }] : [] };
            }
            if (sql.includes('SELECT DISTINCT section FROM cr_permissions')) {
                return { results: args[0] === 'BAI' ? [{ section: '2A' }] : [] };
            }
            // availability / schedule
            if (sql.includes('SELECT DISTINCT program FROM')) return { results: [{ program: 'BAI' }, { program: 'BCS' }] };
            if (sql.includes('AS semester')) return { results: [{ semester: 2 }] };
            if (sql.includes('SELECT code, semesters FROM programs')) return { results: [] };
            if (sql.includes('FROM routine_slots') && sql.includes('ORDER BY program')) {
                return { results: [{ id: 'bai-slot', program: 'BAI', semester: 2, section: null, course_code: 'CSC241', day_of_week: 'Tue', start_time: '11:30', end_time: '14:30', room: 'CL-14', teacher_name: 'T', slot_type: 'Lab' }] };
            }
            if (sql.includes('FROM preset_courses')) return { results: [{ code: 'CSC241', name: 'Object Oriented Programming', credits: 4, aliases: null }] };
            if (sql.includes('FROM course_templates')) return { results: [] };
            if (sql.includes('FROM user_routine_overrides')) return { results: [] };
            if (sql.includes('FROM makeup_classes m')) {
                return { results: [{ id: 'mk-bai', program: 'BAI', semester: 2, section: '2A', course_code: 'CSC241', course_name: 'OOP', date: '2027-01-20', start_time: '10:00', end_time: '11:30', room: 'CL-14', teacher: 'T', type: 'Lab', note: '' }] };
            }
            // exams student route
            if (sql.includes('FROM exam_slots')) {
                const shorts = args.slice(3);
                return { results: exams.filter((e) => e.program === args[1] && shorts.includes(e.section_short)) };
            }
            // tasks route
            if (sql.includes('FROM cr_permissions')) return { results: [] };
            if (sql.includes('FROM tasks t')) return { results: deadlines };
            if (sql.includes('FROM task_tags')) return { results: [] };
            return { results: [] };
        },
        run: async () => ({ meta: { last_row_id: 1, changes: 1 } }),
    });
    return {
        prepare: (sql: string) => stmt(sql),
        batch: async (stmts: any[]) => { for (const s of stmts) await s.run(); return []; },
    };
}

function aliasApp(user: any) {
    const app = new Hono<any>();
    app.use('*', async (c, next) => { c.set('user', user); await next(); });
    app.route('/', authRoutes);
    app.route('/', examRoutes);
    app.route('/', routineRoutes);
    app.route('/', taskRoutes);
    return app;
}
const aliasEnv = () => ({ gpa_db: aliasDb(), ADMIN_EMAILS: 'owner@x.test' });
const baiUser = (section: string) => ({ id: 'u-bai', email: 'bai@x.test', program: 'BAI', semester: 2, section });

test('BAI picker shows one canonical BAI-2 choice; BCS keeps 2A and 2B', async () => {
    const app = aliasApp(baiUser('2A'));
    const bai = await (await app.request('/api/studenthub/availability?program=BAI&semester=2', {}, aliasEnv())).json() as any;
    assert.deepEqual(bai.sectionChoices, [{ section_short: 'BAI-2', section_code: '2' }]);
    const bcs = await (await app.request('/api/studenthub/availability?program=BCS&semester=2', {}, aliasEnv())).json() as any;
    assert.deepEqual(
        bcs.sectionChoices.map((c: any) => c.section_short).sort(),
        ['BCS-2A', 'BCS-2B'],
    );
});

test('BAI schedule and makeup identical for profile section 2 and stored 2A', async () => {
    for (const section of ['2', '2A']) {
        const app = aliasApp(baiUser(section));
        const res = await app.request(
            `/api/studenthub/schedule?program=BAI&semester=2&section=${section}`, {}, aliasEnv(),
        );
        assert.equal(res.status, 200, await res.clone().text());
        const data = await res.json() as any;
        assert.equal(data.slots.length, 1, `section ${section} slots`);
        assert.equal(data.makeupClasses.length, 1, `section ${section} makeup`);
        assert.deepEqual(data.sectionChoices, [{ section_short: 'BAI-2', section_code: '2' }]);
    }
    // Phantom BCS-2 must not leak a sibling schedule.
    const app = aliasApp({ id: 'u-bcs', email: 'bcs@x.test', program: 'BCS', semester: 2, section: '2' });
    const phantom = await app.request('/api/studenthub/schedule?program=BCS&semester=2&section=2', {}, aliasEnv());
    assert.equal(phantom.status, 400);
});

test('BAI exams stored as BAI-2A found from section 2 and stored 2A; BCS-2 finds none', async () => {
    for (const section of ['2', '2A']) {
        const app = aliasApp(baiUser(section));
        const data = await (await app.request(
            `/api/studenthub/exams?program=BAI&semester=2&section=${section}`, {}, aliasEnv(),
        )).json() as any;
        assert.equal(data.exams.length, 1, `section ${section} exams`);
        assert.equal(data.exams[0].courseCode, 'CSC241');
    }
    const app = aliasApp(baiUser('2'));
    const phantom = await (await app.request(
        '/api/studenthub/exams?program=BCS&semester=2&section=2', {}, aliasEnv(),
    )).json() as any;
    assert.equal(phantom.exams.length, 0);
});

test('BAI deadlines stored as 2 and 2A visible to both profile spellings', async () => {
    for (const section of ['2', '2A']) {
        const app = aliasApp(baiUser(section));
        const data = await (await app.request('/api/studenthub/tasks', {}, aliasEnv())).json() as any;
        assert.deepEqual(
            data.tasks.map((t: any) => t.title).sort(),
            ['Deadline 2', 'Deadline 2A'],
            `profile section ${section}`,
        );
    }
});

test('stored 2A profile displays canonical section 2 via /api/auth/me', async () => {
    const app = aliasApp(baiUser('2A'));
    const data = await (await app.request('/api/auth/me', {}, aliasEnv())).json() as any;
    assert.equal(data.user.section, '2');
    const app2 = aliasApp(baiUser('2'));
    const data2 = await (await app2.request('/api/auth/me', {}, aliasEnv())).json() as any;
    assert.equal(data2.user.section, '2');
});
