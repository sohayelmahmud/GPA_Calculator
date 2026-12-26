import { Hono } from 'hono';
import type { AppContext } from '../types';
import { parseMcpScopes, type McpScope } from '../../shared/mcpScopes.ts';
import {
    authenticateMcpToken, createMcpToken, ensureMcpTables, logMcpActivity, mintInternalNonce,
    publicToken, type McpAuth, type McpTokenRow,
} from '../mcpTokens.ts';
import { getCrSections, isOwner } from '../cr.ts';
import { attendanceResult } from '../../shared/attendance.ts';
import { DEFAULT_ATTENDANCE, validateAttendance, validateTargetGpa } from '../../shared/preferences.ts';
import { courseTarget, currentBeforeSemester, projectedTarget, requiredSgpaForTarget } from '../../shared/targetGpa.ts';
import {
    cleanTopics, mergeEditedTopics, pktToday, planStats, rebalancePlan,
    spreadPlanItems, validateStudyPlan, type StudyPlan,
} from '../../shared/studyPlan.ts';

export const mcpRoutes = new Hono<AppContext>();

// ─── Token management (signed-in session only, via requireAuth) ───

const MAX_ACTIVE_TOKENS = 10;

function parseExpiry(body: any): { ok: boolean; expiresAt: number | null } {
    if (body?.expiresAt === null || body?.expiryDays === null) return { ok: true, expiresAt: null };
    if (body?.expiryDays !== undefined) {
        const days = Number(body.expiryDays);
        if (!Number.isInteger(days) || days < 1 || days > 730) return { ok: false, expiresAt: null };
        return { ok: true, expiresAt: Date.now() + days * 86_400_000 };
    }
    if (body?.expiresAt !== undefined) {
        const at = Number(body.expiresAt);
        if (!Number.isFinite(at) || at <= Date.now() || at > Date.now() + 730 * 86_400_000) {
            return { ok: false, expiresAt: null };
        }
        return { ok: true, expiresAt: at };
    }
    return { ok: true, expiresAt: null };
}

mcpRoutes.get('/api/user/mcp-tokens', async (c) => {
    const user = c.get('user');
    await ensureMcpTables(c.env.gpa_db);
    const rows = await c.env.gpa_db.prepare(
        `SELECT id, name, token_hint, scopes_json, expires_at, last_used_at, revoked_at, created_at
         FROM mcp_tokens WHERE user_id = ? ORDER BY created_at DESC`,
    ).bind(user.id).all<McpTokenRow>();
    return c.json({ tokens: rows.results.map(publicToken) });
});

mcpRoutes.post('/api/user/mcp-tokens', async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({})) as any;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    const scopes = parseMcpScopes(body.scopes ?? []);
    const expiry = parseExpiry(body);
    if (!name) return c.json({ error: 'Give the token a name.' }, 400);
    if (!scopes) return c.json({ error: 'Choose valid permissions.' }, 400);
    if (!expiry.ok) return c.json({ error: 'Choose a valid expiry.' }, 400);
    await ensureMcpTables(c.env.gpa_db);
    const active = await c.env.gpa_db.prepare(
        'SELECT COUNT(*) AS n FROM mcp_tokens WHERE user_id = ? AND revoked_at IS NULL',
    ).bind(user.id).first<{ n: number }>();
    if ((active?.n ?? 0) >= MAX_ACTIVE_TOKENS) {
        return c.json({ error: `You already have ${MAX_ACTIVE_TOKENS} active tokens. Revoke one first.` }, 409);
    }
    const { token, row } = await createMcpToken(c.env.gpa_db, user.id, name, scopes, expiry.expiresAt);
    // Plain token returned exactly once; only its hash is stored.
    return c.json({ token, ...publicToken(row) }, 201);
});

mcpRoutes.put('/api/user/mcp-tokens/:id', async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({})) as any;
    await ensureMcpTables(c.env.gpa_db);
    const existing = await c.env.gpa_db.prepare(
        'SELECT * FROM mcp_tokens WHERE id = ? AND user_id = ?',
    ).bind(c.req.param('id'), user.id).first<McpTokenRow & { user_id: string }>();
    if (!existing) return c.json({ error: 'Not found' }, 404);
    if (existing.revoked_at) return c.json({ error: 'This token is revoked.' }, 409);
    const name = body.name === undefined ? existing.name
        : typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 60) : null;
    const scopes = body.scopes === undefined ? null : parseMcpScopes(body.scopes);
    const expiry = (body.expiresAt === undefined && body.expiryDays === undefined)
        ? { ok: true, expiresAt: existing.expires_at } : parseExpiry(body);
    if (!name) return c.json({ error: 'Give the token a name.' }, 400);
    if (body.scopes !== undefined && !scopes) return c.json({ error: 'Choose valid permissions.' }, 400);
    if (!expiry.ok) return c.json({ error: 'Choose a valid expiry.' }, 400);
    await c.env.gpa_db.prepare(
        'UPDATE mcp_tokens SET name = ?, scopes_json = ?, expires_at = ? WHERE id = ? AND user_id = ?',
    ).bind(name, JSON.stringify(scopes ?? JSON.parse(existing.scopes_json || '[]')), expiry.expiresAt, existing.id, user.id).run();
    const row = await c.env.gpa_db.prepare(
        `SELECT id, name, token_hint, scopes_json, expires_at, last_used_at, revoked_at, created_at
         FROM mcp_tokens WHERE id = ?`,
    ).bind(existing.id).first<McpTokenRow>();
    return c.json(publicToken(row!));
});

mcpRoutes.delete('/api/user/mcp-tokens/:id', async (c) => {
    const user = c.get('user');
    await ensureMcpTables(c.env.gpa_db);
    const result = await c.env.gpa_db.prepare(
        'UPDATE mcp_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
    ).bind(Date.now(), c.req.param('id'), user.id).run();
    if (!result.meta.changes) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true });
});

mcpRoutes.get('/api/user/mcp-tokens/:id/activity', async (c) => {
    const user = c.get('user');
    await ensureMcpTables(c.env.gpa_db);
    const token = await c.env.gpa_db.prepare(
        'SELECT id FROM mcp_tokens WHERE id = ? AND user_id = ?',
    ).bind(c.req.param('id'), user.id).first();
    if (!token) return c.json({ error: 'Not found' }, 404);
    const rows = await c.env.gpa_db.prepare(
        `SELECT id, tool, ok, detail, created_at FROM mcp_activity
         WHERE token_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50`,
    ).bind(c.req.param('id'), user.id).all<any>();
    return c.json({
        activity: rows.results.map((r: any) => ({
            id: r.id, tool: r.tool, ok: Boolean(r.ok), detail: r.detail, createdAt: r.created_at,
        })),
    });
});

// ─── MCP endpoint ───

// Tools dispatch through the existing /api routes in-process, so
// validation and CR authorization are the app's own, not a copy.
// index.ts injects the dispatcher to avoid a circular import.
type Dispatcher = (request: Request, env: AppContext['Bindings']) => Promise<Response>;
let dispatcher: Dispatcher | null = null;
export function setMcpDispatcher(fn: Dispatcher): void {
    dispatcher = fn;
}

type ToolContext = {
    c: any;
    auth: McpAuth;
    rawToken: string;
    call: (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any }>;
};

type Tool = {
    name: string;
    description: string;
    scope: McpScope;
    inputSchema: Record<string, unknown>;
    run: (ctx: ToolContext, args: any) => Promise<unknown>;
};

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
    type: 'object', properties, required, additionalProperties: false,
});
const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'number', description });
const targetProps = {
    program: str('Program code, e.g. BCS. Defaults to your profile.'),
    semester: num('Semester number. Defaults to your profile.'),
    section: str('Section, e.g. 2B. Defaults to your profile.'),
};
const taskProps = {
    title: str('Task title'),
    dueAt: str('Due date/time as ISO 8601, e.g. 2026-12-20T23:59:00+05:00'),
    place: str('Place (optional). Same field as note — the app labels it "Note / place".'),
    note: str('Note (optional). Same field as place; if both given, place wins.'),
    courseCode: str('Course code, e.g. CSC241 (optional)'),
    tags: {
        type: 'array', description: 'Tags (optional), max 6',
        items: obj({
            title: str('Tag title'), color: str('Hex colour #rrggbb (optional)'),
            group: { type: 'string', enum: ['Academic', 'Priority', 'Personal'] },
        }, ['title']),
    },
};

const schemePartSchema = obj({
    assignment: num('Assignment weight percent'), quiz: num('Quiz weight percent'),
    mid: num('Midterm weight percent'), final: num('Final weight percent'),
}, ['assignment', 'quiz', 'mid', 'final']);
const schemeSchema = {
    type: 'object',
    description: 'Grading scheme; each part weights must add up to 100',
    properties: { theory: schemePartSchema, lab: schemePartSchema },
    required: ['theory'], additionalProperties: false,
};

function targetOf(ctx: ToolContext, args: any) {
    const user = ctx.auth.user;
    return {
        program: String(args?.program ?? user.program ?? '').toUpperCase(),
        semester: Number(args?.semester ?? user.semester),
        section: args?.section ? String(args.section).toUpperCase() : user.section,
    };
}
const targetQuery = (t: { program: string; semester: number; section: string | null }) =>
    `program=${encodeURIComponent(t.program)}&semester=${t.semester}` +
    (t.section ? `&section=${encodeURIComponent(t.section)}` : '');

class ToolError extends Error {
    status: number;
    constructor(message: string, status = 400) { super(message); this.status = status; }
}

async function must(ctx: ToolContext, method: string, path: string, body?: unknown) {
    const { status, data } = await ctx.call(method, path, body);
    if (status >= 400) throw new ToolError(data?.error ?? `Request failed (${status})`, status);
    return data;
}

// Dropped/hidden courses are filtered in the app's frontend, so the
// raw schedule/exams responses still contain them. MCP must apply
// the same personal filters or a dropped course (e.g. Pre-Calculus)
// leaks to the assistant. Dropped: gone from courses, slots, makeup
// and exams. Hidden: slots and makeup only; course, exams and
// deadlines stay, matching the app.
async function coursePrefs(ctx: ToolContext): Promise<{ dropped: Set<string>; hidden: Set<string> }> {
    const load = async (table: string): Promise<Set<string>> => {
        try {
            const rows = await ctx.c.env.gpa_db.prepare(
                `SELECT course_code FROM ${table} WHERE user_id = ?`,
            ).bind(ctx.auth.user.id).all();
            return new Set(rows.results.map((r: any) => String(r.course_code).toUpperCase()));
        } catch { return new Set(); } // table not created yet: nothing dropped/hidden
    };
    const [dropped, hidden] = await Promise.all([
        load('user_removed_courses'), load('user_hidden_courses'),
    ]);
    return { dropped, hidden };
}
const codeIn = (set: Set<string>, code: unknown) => set.has(String(code ?? '').toUpperCase());


// Own task tags: fixed Priority tags live only in the app UI, custom
// Personal tags are task_tags rows. list_tags exposes both so an
// assistant never guesses tag names/colours. Section (CR) tags are
// deliberately not here — own tags only.
const PRIORITY_TAGS = [
    { title: 'High', color: '#dc2626', group: 'Priority', fixed: true, editable: false },
    { title: 'Mid', color: '#d97706', group: 'Priority', fixed: true, editable: false },
    { title: 'Low', color: '#059669', group: 'Priority', fixed: true, editable: false },
];
const isPriorityTitle = (title: unknown) =>
    PRIORITY_TAGS.some((t) => t.title.toLowerCase() === String(title ?? '').trim().toLowerCase());
async function ownTags(ctx: ToolContext) {
    const data = await must(ctx, 'GET', '/api/studenthub/tasks');
    return (data.tags ?? [])
        .filter((t: any) => t.scope === 'personal' && !t.deleted && !t.baseTitle && !isPriorityTitle(t.title))
        .map((t: any) => ({
            id: t.id, title: t.title, color: t.color,
            group: 'Personal', fixed: false, editable: true,
        }));
}
function cleanTagInput(args: any, existing?: any) {
    const title = String(args?.title ?? existing?.title ?? '').trim().slice(0, 40);
    const color = args?.color ?? existing?.color ?? '#16336d';
    if (!title) throw new ToolError('Tag title required');
    if (isPriorityTitle(title)) throw new ToolError('Priority tags (High/Mid/Low) are fixed and cannot be created or renamed to');
    if (String(color) !== 'none' && !/^#[0-9a-f]{6}$/i.test(String(color))) throw new ToolError('Tag colour must be a hex colour like #2563eb, or none for colorless');
    return { title, color: String(color) };
}


// Attendance + Target GPA live under the GPA scope (Jim, 20 Dec 2026):
// no separate option. Values are preference keys, validated by the
// shared preference validators, owned by the token's user via the
// existing preferences route.
async function readPrefs(ctx: ToolContext) {
    const data = await must(ctx, 'GET', '/api/user/preferences');
    return data.preferences ?? {};
}
async function writePrefs(ctx: ToolContext, patch: Record<string, unknown>) {
    const data = await must(ctx, 'PUT', '/api/user/preferences', { preferences: patch });
    return data.preferences ?? {};
}
function attendanceView(prefs: any) {
    const attendance = validateAttendance(prefs?.attendance) ?? { ...DEFAULT_ATTENDANCE, entries: {} };
    return {
        targetPercent: attendance.targetPercent,
        entries: Object.entries(attendance.entries).map(([key, entry]) => {
            const [courseCode, part] = key.split(':');
            return { key, courseCode, part: part.toLowerCase(), ...entry,
                ...attendanceResult(entry.attended, entry.missed, attendance.targetPercent) };
        }),
    };
}
async function targetGpaView(ctx: ToolContext, prefs: any) {
    const targetGpa = validateTargetGpa(prefs?.targetGpa) ?? { cgpa: null, semesterId: null, courseTargets: {} };
    let calculated: any = null;
    try {
        const data = await must(ctx, 'GET', '/api/data');
        // Older rows may carry an empty scheme; default like create_course.
        for (const course of data.courses ?? []) {
            if (!course.scheme?.theory) course.scheme = { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 },
                ...(course.has_lab ? { lab: { assignment: 25, quiz: 0, mid: 25, final: 50 } } : {}) };
        }
        const semesterId = targetGpa.semesterId ?? data.semesters?.[data.semesters.length - 1]?.id ?? null;
        const before = currentBeforeSemester(data, semesterId);
        const projected = semesterId ? projectedTarget(data, semesterId, targetGpa.courseTargets, before.cgpa, before.doneCredits) : null;
        calculated = {
            currentCgpa: before.cgpa, doneCredits: before.doneCredits, semesterId,
            requiredSgpa: targetGpa.cgpa !== null && projected
                ? requiredSgpaForTarget({ targetCgpa: targetGpa.cgpa, currentCgpa: before.cgpa, doneCredits: before.doneCredits, semesterCredits: projected.semesterCredits })
                : null,
            projected,
            courses: (data.courses ?? [])
                .filter((course: any) => !semesterId || course.semester_id === semesterId)
                .map((course: any) => {
                    const letter = targetGpa.courseTargets[course.id] ?? null;
                    let target: any = null;
                    try { target = letter ? courseTarget(course, data.marks ?? [], data.gradeScale ?? [], letter) : null; } catch { target = null; }
                    return { id: course.id, code: course.code, name: course.name, credits: course.credits,
                        targetGrade: letter, status: target?.status ?? null,
                        currentPercent: target?.currentPercent ?? null,
                        maxReachablePercent: target?.maxReachablePercent ?? null,
                        parts: target?.parts ?? [] };
                }),
        };
    } catch { calculated = null; }
    return { ...targetGpa, calculated };
}

// Study Plans have their own MCP option (Jim, 20 Dec 2026).
async function listPlans(ctx: ToolContext): Promise<StudyPlan[]> {
    const data = await must(ctx, 'GET', '/api/studenthub/study-plans');
    return (data.plans ?? []).map((plan: any) => validateStudyPlan(plan)).filter(Boolean);
}
async function findPlan(ctx: ToolContext, id: unknown): Promise<StudyPlan> {
    const plan = (await listPlans(ctx)).find((item) => item.id === String(id ?? ''));
    if (!plan) throw new ToolError('Study plan not found', 404);
    return plan;
}
async function savePlan(ctx: ToolContext, plan: StudyPlan) {
    const valid = validateStudyPlan({ ...plan, updatedAt: new Date().toISOString() });
    if (!valid) throw new ToolError('That plan is not valid. Check name, date, topics and tags.');
    const data = await must(ctx, 'PUT', `/api/studenthub/study-plans/${encodeURIComponent(valid.id)}`, valid);
    return planView(data.plan ?? valid);
}
function planView(plan: StudyPlan) {
    const today = pktToday();
    const stats = planStats(plan, today);
    return { ...plan, stats: { percent: stats.percent, doneCount: stats.doneCount, total: stats.total,
        daysLeft: stats.daysLeft, status: stats.status, finishDate: stats.finishDate,
        todayItems: stats.todayItems, overdueItems: stats.overdueItems } };
}
const planTagSchema = { type: 'array', description: 'Tags from Tasks page, max 6', items: obj({
    title: str('Tag title'), color: str('Hex colour #rrggbb or none'), group: { type: 'string', enum: ['Academic', 'Priority', 'Personal'] },
}, ['title']) };
const planProps = {
    name: str('Plan name'), targetDate: { type: ['string', 'null'], description: 'YYYY-MM-DD or null' },
    courseCode: { type: ['string', 'null'], description: 'Course code or null' }, tags: planTagSchema,
    topics: { type: 'array', items: { type: 'string' }, description: 'Topic titles, in order' },
    topicsText: str('Topics one per line (alternative to topics)'),
    topicsPerDay: num('Topics per day 1-50'), restDays: { type: 'array', items: { type: 'number' }, description: 'Weekdays 0=Sun..6=Sat' },
    revisionBufferDays: num('Revision days before target 0-30'),
};
function topicsOf(args: any, fallback: string[] = []): string[] {
    if (Array.isArray(args?.topics)) return cleanTopics(args.topics.join('\n'));
    if (typeof args?.topicsText === 'string') return cleanTopics(args.topicsText);
    return fallback;
}

const TOOLS: Tool[] = [
    {
        name: 'get_profile', scope: 'profile:read',
        description: 'Your StudentHub profile: name, roll, program, semester, section, plus isCr (true if you are an appointed CR), crSections (sections you manage as CR), and isOwner (true only for the StudentHub owner).',
        inputSchema: obj({}),
        run: async (ctx) => {
            const data = await must(ctx, 'GET', '/api/auth/me');
            // Only the fields profile:read promises — no email or
            // internal id leaking past the scope description.
            const u = data.user ?? {};
            const profile = {
                name: u.name ?? null, roll: u.roll ?? null,
                program: u.program ?? null, semester: u.semester ?? null,
                section: u.section ?? null,
            };
            // Token auth sets no session user on ctx.c; give the CR
            // helpers a shim carrying the token's user.
            const shim = {
                env: ctx.c.env,
                get: (key: string) => (key === 'user' ? ctx.auth.user : undefined),
            };
            const crSections = await getCrSections(shim);
            return { ...profile, isCr: crSections.length > 0, crSections, isOwner: isOwner(shim) };
        },
    },
    {
        name: 'get_schedule', scope: 'schedule:read',
        description: 'Weekly class schedule and upcoming makeup classes for your section. Each course has status "visible" or "hidden": hidden means the student hid it from the timetable only — its deadlines, exam and credits still count, and it has no slots here. droppedCourses lists course codes the student dropped; dropped courses are removed everywhere (schedule, deadlines, exams). classExceptions lists class changes for specific dates: type "cancelled" (class not happening on covered dates, no replacement unless a makeup exists), "online" (same day/time, room Online, optional note/link), or "off" (hidden from startDate until endDate, or permanent; earlier dates stay normal). Match an exception to a slot by slotId, or by courseCode+day+start+end. Rows sharing a groupId are one bulk mark: scope "whole-day" (every class that date) or "classes-off" (every dated class off for the range/permanent).',
        inputSchema: obj({ ...targetProps }),
        run: async (ctx, args) => {
            const [data, { dropped, hidden }] = await Promise.all([
                must(ctx, 'GET', `/api/studenthub/schedule?${targetQuery(targetOf(ctx, args))}`),
                coursePrefs(ctx),
            ]);
            const slotGone = (code: unknown) => codeIn(dropped, code) || codeIn(hidden, code);
            return {
                // Explicit status so any assistant can tell hidden
                // from hybrid/no-slot without guessing.
                courses: (data.courses ?? [])
                    .filter((course: any) => !codeIn(dropped, course.code))
                    .map((course: any) => ({
                        ...course,
                        status: codeIn(hidden, course.code) ? 'hidden' : 'visible',
                    })),
                droppedCourses: [...dropped].sort(),
                slots: (data.slots ?? []).filter((slot: any) => !slotGone(slot.course_code)),
                makeupClasses: (data.makeupClasses ?? []).filter((m: any) => !slotGone(m.courseCode)),
                classExceptions: (data.classExceptions ?? []).filter((e: any) => !slotGone(e.courseCode)),
                needsSection: data.needsSection,
            };
        },
    },
    {
        name: 'list_deadlines', scope: 'deadlines:read',
        description: 'Section deadlines (assignments, quizzes, labs) with your submitted state. Each has note and place — same "Note / place" field, both shown. Deadlines of dropped courses are excluded; hidden courses keep their deadlines.',
        inputSchema: obj({}),
        run: async (ctx) => {
            // The app passes its visible slot ids (dropped courses
            // removed, hidden kept) so course deadlines only reach
            // students who still take that course. Do the same, or
            // dropped-course deadlines leak and normal course
            // deadlines vanish for non-CR students.
            let slotIds: string[] = [];
            try {
                const [schedule, { dropped }] = await Promise.all([
                    must(ctx, 'GET', `/api/studenthub/schedule?${targetQuery(targetOf(ctx, {}))}`),
                    coursePrefs(ctx),
                ]);
                slotIds = (schedule.slots ?? [])
                    .filter((slot: any) => !codeIn(dropped, slot.course_code))
                    .map((slot: any) => slot.id);
            } catch { /* no schedule: section-wide deadlines still list */ }
            const query = slotIds.length ? `?slotIds=${encodeURIComponent(slotIds.join(','))}` : '';
            const data = await must(ctx, 'GET', `/api/studenthub/tasks${query}`);
            return { deadlines: (data.tasks ?? []).filter((t: any) => t.scope === 'section') };
        },
    },
    {
        name: 'list_tasks', scope: 'tasks:read',
        description: 'Your own Study and Personal tasks. Each has note and place — same "Note / place" field, both shown.',
        inputSchema: obj({}),
        run: async (ctx) => {
            const data = await must(ctx, 'GET', '/api/studenthub/tasks');
            return { tasks: (data.tasks ?? []).filter((t: any) => t.scope === 'personal') };
        },
    },
    {
        name: 'create_task', scope: 'tasks:write',
        description: 'Create one of your own Study or Personal tasks.',
        inputSchema: obj({ ...taskProps, kind: { type: 'string', description: 'Task group slug, e.g. personal (default), study, or a user-created group' } }, ['title', 'dueAt']),
        run: (ctx, args) => must(ctx, 'POST', '/api/studenthub/tasks', {
            scope: 'personal', kind: typeof args.kind === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(args.kind.trim().toLowerCase()) && args.kind.trim().toLowerCase() !== 'deadline' ? args.kind.trim().toLowerCase() : 'personal',
            title: args.title, dueAt: args.dueAt, place: args.place, note: args.note, courseCode: args.courseCode, tags: args.tags ?? [],
        }),
    },
    {
        name: 'update_task', scope: 'tasks:write',
        description: 'Edit one of your own tasks by id. Omitted fields keep their value.',
        inputSchema: obj({ id: num('Task id'), ...taskProps, kind: { type: 'string', description: 'Task group slug' } }, ['id']),
        run: async (ctx, args) => {
            const data = await must(ctx, 'GET', '/api/studenthub/tasks');
            const existing = (data.tasks ?? []).find((t: any) => t.id === Number(args.id) && t.scope === 'personal');
            if (!existing) throw new ToolError('Task not found', 404);
            return must(ctx, 'PUT', `/api/studenthub/tasks/${existing.id}`, {
                kind: args.kind ?? existing.kind,
                title: args.title ?? existing.title,
                dueAt: args.dueAt ?? existing.dueAt,
                place: args.place ?? args.note ?? existing.place,
                courseCode: args.courseCode ?? existing.courseCode,
                tags: args.tags ?? existing.tags ?? [],
            });
        },
    },
    {
        name: 'delete_task', scope: 'tasks:write',
        description: 'Delete one of your own tasks by id.',
        inputSchema: obj({ id: num('Task id') }, ['id']),
        run: (ctx, args) => must(ctx, 'DELETE', `/api/studenthub/tasks/${Number(args.id)}`),
    },
    {
        name: 'mark_task_done', scope: 'tasks:write',
        description: 'Mark a task or deadline done/submitted (done=true) or undo it (done=false).',
        inputSchema: obj({ id: num('Task or deadline id'), done: { type: 'boolean' } }, ['id', 'done']),
        run: (ctx, args) => must(ctx, 'POST', `/api/studenthub/tasks/${Number(args.id)}/done`, { done: Boolean(args.done) }),
    },
    {
        name: 'list_tags', scope: 'tasks:read',
        description: 'Tags you can put on your own tasks: fixed Priority tags (High/Mid/Low, editable=false, no id) plus your own Personal tags (with id, editable=true). Use these exact titles/colours/groups when tagging tasks.',
        inputSchema: obj({}),
        run: async (ctx) => ({ tags: [...PRIORITY_TAGS, ...(await ownTags(ctx))] }),
    },
    {
        name: 'create_tag', scope: 'tasks:write',
        description: 'Create one of your own Personal task tags. Priority titles (High/Mid/Low) are fixed and cannot be created.',
        inputSchema: obj({
            title: str('Tag title'), color: str('Hex colour #rrggbb (optional, default navy)'),
        }, ['title']),
        run: async (ctx, args) => {
            const tag = cleanTagInput(args);
            await must(ctx, 'POST', '/api/studenthub/tasks/tags', { scope: 'personal', ...tag });
            const created = (await ownTags(ctx))
                .find((t: any) => t.title.toLowerCase() === tag.title.toLowerCase());
            return { tag: created ?? { ...tag, group: 'Personal', fixed: false, editable: true } };
        },
    },
    {
        name: 'update_tag', scope: 'tasks:write',
        description: 'Rename/recolour one of your own Personal tags by id (from list_tags). Tasks carrying it are retagged. Fixed Priority tags cannot be edited.',
        inputSchema: obj({
            id: num('Tag id'), title: str('New title (optional)'), color: str('Hex colour #rrggbb (optional)'),
        }, ['id']),
        run: async (ctx, args) => {
            const existing = (await ownTags(ctx)).find((t: any) => t.id === Number(args.id));
            if (!existing) throw new ToolError('Tag not found', 404);
            const tag = cleanTagInput(args, existing);
            await must(ctx, 'PUT', '/api/studenthub/tasks/tags', { id: existing.id, scope: 'personal', ...tag });
            const updated = (await ownTags(ctx)).find((t: any) => t.id === existing.id);
            return { tag: updated ?? { ...existing, ...tag } };
        },
    },
    {
        name: 'delete_tag', scope: 'tasks:write',
        description: 'Delete one of your own Personal tags by id (from list_tags); it is removed from your tasks. Fixed Priority tags cannot be deleted.',
        inputSchema: obj({ id: num('Tag id') }, ['id']),
        run: async (ctx, args) => {
            const existing = (await ownTags(ctx)).find((t: any) => t.id === Number(args.id));
            if (!existing) throw new ToolError('Tag not found', 404);
            await must(ctx, 'DELETE', '/api/studenthub/tasks/tags', {
                id: existing.id, scope: 'personal', title: existing.title, color: existing.color,
            });
            return { ok: true, tag: existing };
        },
    },
    {
        name: 'list_exams', scope: 'exams:read',
        description: 'Exam datesheet for your section. Dropped courses have no exam here; hidden courses keep theirs.',
        inputSchema: obj({ ...targetProps }),
        run: async (ctx, args) => {
            const [data, { dropped }] = await Promise.all([
                must(ctx, 'GET', `/api/studenthub/exams?${targetQuery(targetOf(ctx, args))}`),
                coursePrefs(ctx),
            ]);
            // Hidden courses keep their exam in the app; dropped lose it.
            return { ...data, exams: (data.exams ?? []).filter((e: any) => !codeIn(dropped, e.courseCode)) };
        },
    },
    {
        name: 'get_gpa', scope: 'gpa:read',
        description: 'Your GPA data: semesters, courses, marks, grade scale, previous semesters.',
        inputSchema: obj({}),
        run: (ctx) => must(ctx, 'GET', '/api/data'),
    },
    // ─── GPA write tools (existing routes own validation/ownership;
    // GPA calculation logic itself is untouched) ───
    {
        name: 'create_semester', scope: 'gpa:write',
        description: 'Create a GPA semester.',
        inputSchema: obj({ name: str('Semester name, e.g. Semester 3') }, ['name']),
        run: (ctx, args) => must(ctx, 'POST', '/api/semesters', { name: args.name }),
    },
    {
        name: 'update_semester', scope: 'gpa:write',
        description: 'Rename one of your GPA semesters by id.',
        inputSchema: obj({ id: str('Semester id'), name: str('New semester name') }, ['id', 'name']),
        run: (ctx, args) => must(ctx, 'PUT', `/api/semesters/${encodeURIComponent(String(args.id))}`, { name: args.name }),
    },
    {
        name: 'delete_semester', scope: 'gpa:write',
        description: 'Delete one of your GPA semesters by id. Its courses and marks are deleted too.',
        inputSchema: obj({ id: str('Semester id') }, ['id']),
        run: (ctx, args) => must(ctx, 'DELETE', `/api/semesters/${encodeURIComponent(String(args.id))}`),
    },
    {
        name: 'create_course', scope: 'gpa:write',
        description: 'Add a course to one of your GPA semesters. Scheme defaults to theory 10/15/25/50 (lab 25/0/25/50) when omitted.',
        inputSchema: obj({
            semesterId: str('Semester id'), name: str('Course name'), code: str('Course code (optional)'),
            credits: num('Total credits'), hasLab: { type: 'boolean', description: 'Default false' },
            theoryCredits: { type: ['number', 'null'], description: 'Required when hasLab is true' },
            labCredits: { type: ['number', 'null'], description: 'Required when hasLab is true' },
            scheme: schemeSchema,
        }, ['semesterId', 'name', 'credits']),
        run: (ctx, args) => {
            const hasLab = Boolean(args.hasLab);
            if (hasLab && (args.theoryCredits == null || args.labCredits == null)) {
                throw new ToolError('theoryCredits and labCredits are required when hasLab is true');
            }
            return must(ctx, 'POST', '/api/courses', {
                semester_id: args.semesterId, name: args.name, code: args.code ?? null,
                credits: args.credits, has_lab: hasLab,
                theory_credits: hasLab ? args.theoryCredits : null,
                lab_credits: hasLab ? args.labCredits : null,
                scheme: args.scheme ?? {
                    theory: { assignment: 10, quiz: 15, mid: 25, final: 50 },
                    ...(hasLab ? { lab: { assignment: 25, quiz: 0, mid: 25, final: 50 } } : {}),
                },
            });
        },
    },
    {
        name: 'update_course', scope: 'gpa:write',
        description: 'Edit one of your GPA courses by id. Omitted fields keep their value.',
        inputSchema: obj({
            id: str('Course id'), semesterId: str('Move to this semester id'), name: str('Course name'),
            code: { type: ['string', 'null'], description: 'Course code' }, credits: num('Total credits'),
            hasLab: { type: 'boolean' },
            theoryCredits: { type: ['number', 'null'] }, labCredits: { type: ['number', 'null'] },
            scheme: schemeSchema,
        }, ['id']),
        run: (ctx, args) => {
            const body: Record<string, unknown> = {};
            if (args.semesterId !== undefined) body.semester_id = args.semesterId;
            if (args.name !== undefined) body.name = args.name;
            if (args.code !== undefined) body.code = args.code;
            if (args.credits !== undefined) body.credits = args.credits;
            if (args.hasLab !== undefined) body.has_lab = args.hasLab;
            if (args.theoryCredits !== undefined) body.theory_credits = args.theoryCredits;
            if (args.labCredits !== undefined) body.lab_credits = args.labCredits;
            if (args.scheme !== undefined) body.scheme = args.scheme;
            return must(ctx, 'PUT', `/api/courses/${encodeURIComponent(String(args.id))}`, body);
        },
    },
    {
        name: 'delete_course', scope: 'gpa:write',
        description: 'Delete one of your GPA courses by id. Its marks are deleted too.',
        inputSchema: obj({ id: str('Course id') }, ['id']),
        run: (ctx, args) => must(ctx, 'DELETE', `/api/courses/${encodeURIComponent(String(args.id))}`),
    },
    {
        name: 'create_mark', scope: 'gpa:write',
        description: 'Add a mark entry to one of your GPA courses. obtained may be null when not taken yet.',
        inputSchema: obj({
            courseId: str('Course id'),
            part: { type: 'string', enum: ['theory', 'lab'] },
            kind: { type: 'string', enum: ['assignment', 'quiz', 'mid', 'final'] },
            label: { type: ['string', 'null'], description: 'Optional label, e.g. Quiz 1' },
            obtained: { type: ['number', 'null'], description: 'Obtained marks, or null' },
            max: num('Maximum marks'),
        }, ['courseId', 'part', 'kind', 'max']),
        run: (ctx, args) => must(ctx, 'POST', '/api/marks', {
            course_id: args.courseId, part: args.part, kind: args.kind,
            label: args.label ?? null, obtained: args.obtained ?? null, max: args.max,
        }),
    },
    {
        name: 'update_mark', scope: 'gpa:write',
        description: 'Edit a mark entry by id. Omitted fields keep their value; obtained may be null.',
        inputSchema: obj({
            id: str('Mark id'), label: { type: ['string', 'null'] },
            obtained: { type: ['number', 'null'] }, max: num('Maximum marks'),
        }, ['id']),
        run: (ctx, args) => {
            const body: Record<string, unknown> = {};
            if (args.label !== undefined) body.label = args.label;
            if (args.obtained !== undefined) body.obtained = args.obtained;
            if (args.max !== undefined) body.max = args.max;
            return must(ctx, 'PUT', `/api/marks/${encodeURIComponent(String(args.id))}`, body);
        },
    },
    {
        name: 'delete_mark', scope: 'gpa:write',
        description: 'Delete a mark entry by id.',
        inputSchema: obj({ id: str('Mark id') }, ['id']),
        run: (ctx, args) => must(ctx, 'DELETE', `/api/marks/${encodeURIComponent(String(args.id))}`),
    },

    {
        name: 'get_attendance', scope: 'gpa:read',
        description: 'Your attendance counts per course/part with percent, can-miss and must-attend calculated at your required percent (default 85%).',
        inputSchema: obj({}),
        run: async (ctx) => attendanceView(await readPrefs(ctx)),
    },
    {
        name: 'update_attendance', scope: 'gpa:write',
        description: 'Set or increment one attendance entry. Give attended/missed to set counts, or incrementAttended/incrementMissed to add (e.g. +1 after a class).',
        inputSchema: obj({
            courseCode: str('Course code, e.g. CSC241'), part: { type: 'string', enum: ['theory', 'lab'] },
            attended: num('Set attended count 0-999'), missed: num('Set missed count 0-999'),
            incrementAttended: num('Add to attended, e.g. 1'), incrementMissed: num('Add to missed, e.g. 1'),
        }, ['courseCode', 'part']),
        run: async (ctx, args) => {
            const prefs = await readPrefs(ctx);
            const attendance = validateAttendance(prefs.attendance) ?? { ...DEFAULT_ATTENDANCE, entries: {} };
            const key = `${String(args.courseCode).trim().toUpperCase()}:${String(args.part).toUpperCase()}`;
            const current = attendance.entries[key] ?? { attended: 0, missed: 0 };
            const next = {
                attended: args.attended !== undefined ? Number(args.attended) : current.attended + Number(args.incrementAttended ?? 0),
                missed: args.missed !== undefined ? Number(args.missed) : current.missed + Number(args.incrementMissed ?? 0),
            };
            const updated = validateAttendance({ ...attendance, entries: { ...attendance.entries, [key]: next } });
            if (!updated) throw new ToolError('Attendance counts must be whole numbers 0-999 and courseCode/part valid.');
            return attendanceView(await writePrefs(ctx, { attendance: updated }));
        },
    },
    {
        name: 'set_attendance_target', scope: 'gpa:write',
        description: 'Set your required attendance percent (university default 85).',
        inputSchema: obj({ targetPercent: num('Required percent 0-100') }, ['targetPercent']),
        run: async (ctx, args) => {
            const prefs = await readPrefs(ctx);
            const attendance = validateAttendance(prefs.attendance) ?? { ...DEFAULT_ATTENDANCE, entries: {} };
            const updated = validateAttendance({ ...attendance, targetPercent: Number(args.targetPercent) });
            if (!updated) throw new ToolError('targetPercent must be 0-100.');
            return attendanceView(await writePrefs(ctx, { attendance: updated }));
        },
    },
    {
        name: 'get_target_gpa', scope: 'gpa:read',
        description: 'Your target CGPA, semester and per-course target grades, with required SGPA, projected SGPA/CGPA and required marks calculated.',
        inputSchema: obj({}),
        run: async (ctx) => targetGpaView(ctx, await readPrefs(ctx)),
    },
    {
        name: 'set_target_gpa', scope: 'gpa:write',
        description: 'Set target CGPA and/or semester and/or per-course target grades (courseTargets maps course id to grade letter; merged with existing unless replaceCourseTargets).',
        inputSchema: obj({
            cgpa: { type: ['number', 'null'], description: 'Target CGPA 0-4, or null to clear' },
            semesterId: { type: ['string', 'null'], description: 'Semester id, or null' },
            courseTargets: { type: 'object', additionalProperties: { type: 'string' }, description: 'course id -> grade letter' },
            replaceCourseTargets: { type: 'boolean', description: 'Replace instead of merge' },
        }),
        run: async (ctx, args) => {
            const prefs = await readPrefs(ctx);
            const current = validateTargetGpa(prefs.targetGpa) ?? { cgpa: null, semesterId: null, courseTargets: {} };
            const updated = validateTargetGpa({
                cgpa: args.cgpa !== undefined ? args.cgpa : current.cgpa,
                semesterId: args.semesterId !== undefined ? args.semesterId : current.semesterId,
                courseTargets: args.courseTargets !== undefined
                    ? (args.replaceCourseTargets ? args.courseTargets : { ...current.courseTargets, ...args.courseTargets })
                    : current.courseTargets,
            });
            if (!updated) throw new ToolError('Target GPA values are not valid (cgpa 0-4, grade letters short).');
            return targetGpaView(ctx, await writePrefs(ctx, { targetGpa: updated }));
        },
    },
    {
        name: 'list_study_plans', scope: 'plans:read',
        description: 'Your study plans with progress, today topics, overdue topics and status.',
        inputSchema: obj({ includeArchived: { type: 'boolean', description: 'Default true' } }),
        run: async (ctx, args) => ({
            plans: (await listPlans(ctx))
                .filter((plan) => args.includeArchived !== false || !plan.archived)
                .map(planView),
        }),
    },
    {
        name: 'get_study_plan', scope: 'plans:read',
        description: 'One study plan by id, with all topics and calculated stats.',
        inputSchema: obj({ id: str('Plan id') }, ['id']),
        run: async (ctx, args) => planView(await findPlan(ctx, args.id)),
    },
    {
        name: 'create_study_plan', scope: 'plans:write',
        description: 'Create a study plan: topics spread from today at topicsPerDay (default 2), skipping rest days, revision buffer before target.',
        inputSchema: obj({ ...planProps }, ['name']),
        run: async (ctx, args) => {
            if ((await listPlans(ctx)).length >= 50) throw new ToolError('You already have 50 plans. Delete an old one first.');
            const topics = topicsOf(args);
            if (!topics.length) throw new ToolError('Add at least one topic.');
            const now = new Date().toISOString();
            const base: StudyPlan = {
                id: crypto.randomUUID(), name: String(args.name ?? ''), tags: args.tags ?? [],
                targetDate: args.targetDate ?? null, courseCode: args.courseCode ?? null,
                topicsPerDay: args.topicsPerDay ?? 2, restDays: args.restDays ?? [],
                revisionBufferDays: args.revisionBufferDays ?? 0, archived: false,
                createdAt: now, updatedAt: now,
                items: topics.map((title, index) => ({ id: crypto.randomUUID(), title, sortOrder: index, scheduledDate: null, done: false, doneAt: null })),
            };
            return savePlan(ctx, { ...base, items: spreadPlanItems(base, pktToday()) });
        },
    },
    {
        name: 'update_study_plan', scope: 'plans:write',
        description: 'Edit a study plan. Omitted fields keep their value; changing topics/target/pace re-spreads undone topics, done topics stay.',
        inputSchema: obj({ id: str('Plan id'), ...planProps }, ['id']),
        run: async (ctx, args) => {
            const existing = await findPlan(ctx, args.id);
            const topics = topicsOf(args, existing.items.map((item) => item.title));
            if (!topics.length) throw new ToolError('Add at least one topic.');
            const next: StudyPlan = {
                ...existing,
                name: args.name !== undefined ? String(args.name) : existing.name,
                tags: args.tags !== undefined ? args.tags : existing.tags,
                targetDate: args.targetDate !== undefined ? args.targetDate : existing.targetDate,
                courseCode: args.courseCode !== undefined ? args.courseCode : existing.courseCode,
                topicsPerDay: args.topicsPerDay !== undefined ? Number(args.topicsPerDay) : existing.topicsPerDay,
                restDays: args.restDays !== undefined ? args.restDays : existing.restDays,
                revisionBufferDays: args.revisionBufferDays !== undefined ? Number(args.revisionBufferDays) : existing.revisionBufferDays,
                items: mergeEditedTopics(existing.items, topics, () => crypto.randomUUID()),
            };
            return savePlan(ctx, { ...next, items: spreadPlanItems(next, pktToday()) });
        },
    },
    {
        name: 'tick_study_plan_topic', scope: 'plans:write',
        description: 'Mark one topic done or not done, by itemId or exact title.',
        inputSchema: obj({
            planId: str('Plan id'), itemId: str('Topic item id'), title: str('Topic title (alternative to itemId)'),
            done: { type: 'boolean', description: 'Default true' },
        }, ['planId']),
        run: async (ctx, args) => {
            const plan = await findPlan(ctx, args.planId);
            const item = plan.items.find((entry) => entry.id === String(args.itemId ?? '')
                || entry.title.toLowerCase() === String(args.title ?? '').trim().toLowerCase());
            if (!item) throw new ToolError('Topic not found in that plan', 404);
            const done = args.done !== false;
            return savePlan(ctx, { ...plan, items: plan.items.map((entry) => entry.id === item.id
                ? { ...entry, done, doneAt: done ? new Date().toISOString() : null } : entry) });
        },
    },
    {
        name: 'rebalance_study_plan', scope: 'plans:write',
        description: 'Missed-day rebalance: spread (re-spread undone from today), catchup (missed on top of next 3 study days), or keep dates.',
        inputSchema: obj({ planId: str('Plan id'), mode: { type: 'string', enum: ['spread', 'catchup', 'keep'] } }, ['planId', 'mode']),
        run: async (ctx, args) => {
            const plan = await findPlan(ctx, args.planId);
            const result = rebalancePlan(plan, args.mode, pktToday());
            if (args.mode === 'keep') return { ...planView(plan), moved: 0 };
            const saved = await savePlan(ctx, { ...plan, items: result.items });
            return { ...saved, moved: result.moved };
        },
    },
    {
        name: 'archive_study_plan', scope: 'plans:write',
        description: 'Archive or unarchive a study plan.',
        inputSchema: obj({ planId: str('Plan id'), archived: { type: 'boolean', description: 'Default true' } }, ['planId']),
        run: async (ctx, args) => savePlan(ctx, { ...(await findPlan(ctx, args.planId)), archived: args.archived !== false }),
    },
    {
        name: 'delete_study_plan', scope: 'plans:write',
        description: 'Delete a study plan and its topics.',
        inputSchema: obj({ planId: str('Plan id') }, ['planId']),
        run: async (ctx, args) => {
            await findPlan(ctx, args.planId);
            await must(ctx, 'DELETE', `/api/studenthub/study-plans/${encodeURIComponent(String(args.planId))}`);
            return { ok: true, deleted: String(args.planId) };
        },
    },
    {
        name: 'list_papers', scope: 'papers:read',
        description: 'Past papers, optionally for given course codes, plus your saved paper ids.',
        inputSchema: obj({ courseCodes: { type: 'array', items: { type: 'string' }, description: 'e.g. ["CSC241","CSC102"]' } }),
        run: async (ctx, args) => {
            const codes = Array.isArray(args?.courseCodes) ? args.courseCodes.join(',') : '';
            const [papers, saved] = await Promise.all([
                must(ctx, 'GET', `/api/studenthub/papers${codes ? `?codes=${encodeURIComponent(codes)}` : ''}`),
                must(ctx, 'GET', '/api/studenthub/papers/saved'),
            ]);
            return { ...papers, savedPaperIds: saved.saved ?? [] };
        },
    },
    {
        name: 'list_materials', scope: 'notes:read',
        description: 'Course materials (Slides, Notes, Resources) for all courses, optionally filtered by courseCode and/or kind. Metadata only, including details; open files in the app. Read-only: materials cannot be uploaded, edited or deleted through MCP.',
        inputSchema: obj({
            courseCode: str('Course code, e.g. CSC241 (optional)'),
            kind: { type: 'string', enum: ['slides', 'notes', 'resources'], description: 'Material kind (optional)' },
        }),
        run: async (ctx, args) => {
            const data = await must(ctx, 'GET', '/api/materials');
            const code = typeof args?.courseCode === 'string' ? args.courseCode.trim().toUpperCase() : '';
            const kind = typeof args?.kind === 'string' ? args.kind : '';
            return {
                materials: (data.materials ?? []).filter((m: any) =>
                    (!code || m.courseCode === code) && (!kind || m.kind === kind)),
            };
        },
    },
    {
        name: 'get_material', scope: 'notes:read',
        description: 'One course material by id: course, kind, title, label, details, link and size. Metadata only, no file bytes.',
        inputSchema: obj({ id: num('Material id') }, ['id']),
        run: async (ctx, args) => {
            const data = await must(ctx, 'GET', '/api/materials');
            const material = (data.materials ?? []).find((m: any) => m.id === Number(args.id));
            if (!material) throw new ToolError('Material not found', 404);
            return { material };
        },
    },
    // ─── CR tools (scope + appointment both required) ───
    {
        name: 'cr_list_deadlines', scope: 'cr:deadlines:write',
        description: 'CR: every deadline of a section you manage, past included.',
        inputSchema: obj({ ...targetProps }),
        run: (ctx, args) => must(ctx, 'GET', `/api/studenthub/cr/deadlines?${targetQuery(targetOf(ctx, args))}`),
    },
    {
        name: 'cr_create_deadline', scope: 'cr:deadlines:write',
        description: 'CR: add a deadline for your section.',
        inputSchema: obj({ ...targetProps, ...taskProps }, ['title', 'dueAt']),
        run: (ctx, args) => must(ctx, 'POST', '/api/studenthub/tasks', {
            scope: 'section', ...targetOf(ctx, args),
            title: args.title, dueAt: args.dueAt, place: args.place, note: args.note, courseCode: args.courseCode, tags: args.tags ?? [],
        }),
    },
    {
        name: 'cr_update_deadline', scope: 'cr:deadlines:write',
        description: 'CR: edit a section deadline by id. Omitted fields keep their value.',
        inputSchema: obj({ id: num('Deadline id'), ...targetProps, ...taskProps }, ['id']),
        run: async (ctx, args) => {
            const target = targetOf(ctx, args);
            const data = await must(ctx, 'GET', `/api/studenthub/cr/deadlines?${targetQuery(target)}`);
            const existing = (data.tasks ?? []).find((t: any) => t.id === Number(args.id));
            if (!existing) throw new ToolError('Deadline not found', 404);
            return must(ctx, 'PUT', `/api/studenthub/tasks/${existing.id}`, {
                ...target,
                title: args.title ?? existing.title,
                dueAt: args.dueAt ?? existing.dueAt,
                place: args.place ?? args.note ?? existing.place,
                courseCode: args.courseCode ?? existing.courseCode,
                tags: args.tags ?? existing.tags ?? [],
            });
        },
    },
    {
        name: 'cr_delete_deadline', scope: 'cr:deadlines:write',
        description: 'CR: delete a section deadline by id.',
        inputSchema: obj({ id: num('Deadline id') }, ['id']),
        run: (ctx, args) => must(ctx, 'DELETE', `/api/studenthub/tasks/${Number(args.id)}`),
    },
    {
        name: 'cr_list_makeup', scope: 'cr:makeup:write',
        description: 'CR: makeup classes of a section you manage, past included.',
        inputSchema: obj({ ...targetProps }),
        run: (ctx, args) => must(ctx, 'GET', `/api/studenthub/cr/makeup?${targetQuery(targetOf(ctx, args))}`),
    },
    {
        name: 'cr_create_makeup', scope: 'cr:makeup:write',
        description: 'CR: add a one-time makeup class.',
        inputSchema: obj({
            ...targetProps, courseCode: str('Course code'), date: str('YYYY-MM-DD'),
            start: str('HH:MM'), end: str('HH:MM'), room: str('Room (optional)'),
            teacher: str('Teacher (optional)'), type: { type: 'string', enum: ['Lecture', 'Lab', 'Hybrid'] },
            note: str('Note (optional)'),
        }, ['courseCode', 'date', 'start', 'end']),
        run: (ctx, args) => must(ctx, 'POST', '/api/studenthub/cr/makeup', { ...targetOf(ctx, args), ...args }),
    },
    {
        name: 'cr_update_makeup', scope: 'cr:makeup:write',
        description: 'CR: edit a makeup class by id. Omitted fields keep their value.',
        inputSchema: obj({
            id: str('Makeup id'), ...targetProps, courseCode: str('Course code'), date: str('YYYY-MM-DD'),
            start: str('HH:MM'), end: str('HH:MM'), room: str('Room'), teacher: str('Teacher'),
            type: { type: 'string', enum: ['Lecture', 'Lab', 'Hybrid'] }, note: str('Note'),
        }, ['id']),
        run: async (ctx, args) => {
            const target = targetOf(ctx, args);
            const data = await must(ctx, 'GET', `/api/studenthub/cr/makeup?${targetQuery(target)}`);
            const existing = (data.makeupClasses ?? []).find((m: any) => String(m.id) === String(args.id));
            if (!existing) throw new ToolError('Makeup class not found', 404);
            return must(ctx, 'PUT', `/api/studenthub/cr/makeup/${encodeURIComponent(String(args.id))}`, {
                ...target, ...existing, ...args, id: undefined,
            });
        },
    },
    {
        name: 'cr_delete_makeup', scope: 'cr:makeup:write',
        description: 'CR: delete a makeup class by id.',
        inputSchema: obj({ id: str('Makeup id') }, ['id']),
        run: (ctx, args) => must(ctx, 'DELETE', `/api/studenthub/cr/makeup/${encodeURIComponent(String(args.id))}`),
    },
    {
        name: 'cr_list_timetable', scope: 'cr:timetable:write',
        description: 'CR: timetable slots of a section you manage.',
        inputSchema: obj({ ...targetProps }),
        run: (ctx, args) => must(ctx, 'GET', `/api/studenthub/cr/slots?${targetQuery(targetOf(ctx, args))}`),
    },
    {
        name: 'cr_create_timetable_slot', scope: 'cr:timetable:write',
        description: 'CR: add a weekly timetable slot. Hybrid slots may omit day/time/room.',
        inputSchema: obj({
            ...targetProps, courseCode: str('Course code'),
            day: { type: 'string', enum: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] },
            start: str('HH:MM'), end: str('HH:MM'), room: str('Room (optional)'),
            teacher: str('Teacher (optional)'), type: { type: 'string', enum: ['Lecture', 'Lab', 'Hybrid'] },
        }, ['courseCode', 'type']),
        run: (ctx, args) => must(ctx, 'POST', '/api/studenthub/cr/slots', { ...targetOf(ctx, args), ...args }),
    },
    {
        name: 'cr_update_timetable_slot', scope: 'cr:timetable:write',
        description: 'CR: edit a timetable slot by id. Omitted fields keep their value.',
        inputSchema: obj({
            id: str('Slot id'), ...targetProps, courseCode: str('Course code'),
            day: { type: 'string', enum: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] },
            start: str('HH:MM'), end: str('HH:MM'), room: str('Room'), teacher: str('Teacher'),
            type: { type: 'string', enum: ['Lecture', 'Lab', 'Hybrid'] },
        }, ['id']),
        run: async (ctx, args) => {
            const target = targetOf(ctx, args);
            const data = await must(ctx, 'GET', `/api/studenthub/cr/slots?${targetQuery(target)}`);
            const existing = (data.slots ?? []).find((s: any) => String(s.id) === String(args.id));
            if (!existing) throw new ToolError('Slot not found', 404);
            return must(ctx, 'PUT', `/api/studenthub/cr/slots/${encodeURIComponent(String(args.id))}`, {
                ...target, ...existing, ...args, id: undefined,
            });
        },
    },
    {
        name: 'cr_delete_timetable_slot', scope: 'cr:timetable:write',
        description: 'CR: delete a timetable slot by id.',
        inputSchema: obj({ id: str('Slot id') }, ['id']),
        run: (ctx, args) => must(ctx, 'DELETE', `/api/studenthub/cr/slots/${encodeURIComponent(String(args.id))}`),
    },
    {
        name: 'cr_list_exams', scope: 'cr:exams:write',
        description: 'CR: exam datesheet of a section you manage.',
        inputSchema: obj({ ...targetProps }),
        run: (ctx, args) => must(ctx, 'GET', `/api/studenthub/cr/exams?${targetQuery(targetOf(ctx, args))}`),
    },
    {
        name: 'cr_create_exam', scope: 'cr:exams:write',
        description: 'CR: add an exam entry for your section.',
        inputSchema: obj({
            ...targetProps, courseCode: str('Course code'), date: str('YYYY-MM-DD'),
            start: str('HH:MM'), end: str('HH:MM'),
            rooms: { type: 'array', items: { type: 'string' } }, teacher: str('Teacher (optional)'),
        }, ['courseCode', 'date', 'start', 'end']),
        run: (ctx, args) => must(ctx, 'POST', '/api/studenthub/cr/exams', { ...targetOf(ctx, args), ...args }),
    },
    {
        name: 'cr_update_exam', scope: 'cr:exams:write',
        description: 'CR: edit an exam entry, identified by its current courseCode and date. To move it to another section, set program/semester/section to the destination and originalProgram/originalSemester/originalSection to where it currently lives (CR rights needed on both).',
        inputSchema: obj({
            ...targetProps, courseCode: str('New course code'), date: str('New date YYYY-MM-DD'),
            start: str('HH:MM'), end: str('HH:MM'),
            rooms: { type: 'array', items: { type: 'string' } }, teacher: str('Teacher (optional)'),
            originalCourseCode: str('Current course code'), originalDate: str('Current date YYYY-MM-DD'),
            originalProgram: str('Current program (only when moving sections)'),
            originalSemester: { type: 'integer', description: 'Current semester (only when moving sections)' },
            originalSection: str('Current section (only when moving sections)'),
        }, ['courseCode', 'date', 'start', 'end', 'originalCourseCode', 'originalDate']),
        run: (ctx, args) => must(ctx, 'PUT', '/api/studenthub/cr/exams', { ...targetOf(ctx, args), ...args }),
    },
    {
        name: 'cr_delete_exam', scope: 'cr:exams:write',
        description: 'CR: delete an exam entry by course code and date.',
        inputSchema: obj({ ...targetProps, courseCode: str('Course code'), date: str('YYYY-MM-DD') }, ['courseCode', 'date']),
        run: (ctx, args) => must(ctx, 'DELETE', '/api/studenthub/cr/exams', { ...targetOf(ctx, args), ...args }),
    },
];

const PROTOCOL_VERSION = '2025-03-26';

mcpRoutes.post('/mcp', async (c) => {
    const authorization = c.req.header('Authorization') ?? '';
    const rawToken = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
    const auth = rawToken ? await authenticateMcpToken(c.env.gpa_db, rawToken) : null;
    if (!auth) {
        c.header('WWW-Authenticate', 'Bearer');
        return c.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: valid AI access token required' } }, 401);
    }
    const body = await c.req.json().catch(() => null) as any;
    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
        return c.json({ jsonrpc: '2.0', id: body?.id ?? null, error: { code: -32600, message: 'Invalid Request' } }, 400);
    }
    const id = body.id ?? null;
    const result = (value: unknown) => c.json({ jsonrpc: '2.0', id, result: value });
    const rpcError = (code: number, message: string) => c.json({ jsonrpc: '2.0', id, error: { code, message } });

    if (body.method.startsWith('notifications/')) return c.body(null, 202);
    if (body.method === 'initialize') {
        return result({
            protocolVersion: body.params?.protocolVersion ?? PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: 'studenthub', version: '1.0.0' },
        });
    }
    if (body.method === 'ping') return result({});
    if (body.method === 'tools/list') {
        // A connection check is activity too: without it a token
        // that only ever listed tools looks unused in the log.
        await logMcpActivity(c.env.gpa_db, auth.tokenId, auth.user.id, 'tools/list', true, 'Connected');
        return result({
            tools: TOOLS
                .filter((tool) => auth.scopes.includes(tool.scope))
                .map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
        });
    }
    if (body.method === 'tools/call') {
        const tool = TOOLS.find((t) => t.name === body.params?.name);
        if (!tool) {
            await logMcpActivity(c.env.gpa_db, auth.tokenId, auth.user.id,
                String(body.params?.name ?? 'unknown'), false, 'Unknown tool');
            return rpcError(-32602, `Unknown tool: ${String(body.params?.name ?? '')}`);
        }
        if (!auth.scopes.includes(tool.scope)) {
            await logMcpActivity(c.env.gpa_db, auth.tokenId, auth.user.id, tool.name, false, 'Denied: no permission');
            return result({
                content: [{ type: 'text', text: `Forbidden: this token does not have the ${tool.scope} permission.` }],
                isError: true,
            });
        }
        if (!dispatcher) return rpcError(-32603, 'MCP dispatcher not configured');
        const ctx: ToolContext = {
            c, auth, rawToken,
            call: async (method, path, payload) => {
                const request = new Request(`https://studenthub.internal${path}`, {
                    method,
                    headers: {
                        Authorization: `Bearer ${rawToken}`,
                        'x-studenthub-mcp-internal': mintInternalNonce(),
                        ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
                    },
                    body: payload === undefined ? undefined : JSON.stringify(payload),
                });
                const response = await dispatcher!(request, c.env);
                const data = await response.json().catch(() => ({}));
                return { status: response.status, data };
            },
        };
        try {
            const data = await tool.run(ctx, body.params?.arguments ?? {});
            await logMcpActivity(c.env.gpa_db, auth.tokenId, auth.user.id, tool.name, true);
            return result({
                content: [{ type: 'text', text: JSON.stringify(data) }],
                structuredContent: data as Record<string, unknown>,
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Tool failed';
            await logMcpActivity(c.env.gpa_db, auth.tokenId, auth.user.id, tool.name, false, message);
            return result({ content: [{ type: 'text', text: message }], isError: true });
        }
    }
    return rpcError(-32601, `Method not found: ${body.method}`);
});

mcpRoutes.get('/mcp', (c) => c.json(
    { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Use POST for MCP requests' } }, 405,
));
