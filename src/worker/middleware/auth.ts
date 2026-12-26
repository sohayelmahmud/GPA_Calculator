import { createMiddleware } from 'hono/factory';
import { getCookie, deleteCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { AppContext, UserRow } from '../types.ts';
import { authenticateMcpToken, consumeInternalNonce } from '../mcpTokens.ts';
import type { McpScope } from '../../shared/mcpScopes.ts';

const PUBLIC_API_PREFIXES = [
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/logout',
    '/api/auth/send-otp',
    '/api/auth/reset-password',
    '/api/auth/google',
    '/api/auth/google/callback',
    '/api/contact',
    '/api/preset-courses',
    '/api/studenthub/schedule',
    '/api/studenthub/availability',
    '/api/studenthub/exams',
    '/api/studenthub/papers',
    // Materials list/file are public (guests view); writes check
    // owner inside the handler, recents answer 401 for guests.
    '/api/materials',
];

type SessionUser = UserRow & { hasPassword: boolean };

/**
 * Optional auth: load the signed-in user from the session cookie when one
 * is present and valid, and set it on the context. Returns the user, or
 * null for a guest (no cookie, unknown session, or expired session — an
 * expired session row is cleaned up). Never rejects the request itself;
 * handlers that need a user check for null and answer 401 themselves
 * (e.g. saved papers under the public papers prefix).
 */
export async function loadSessionUser(c: Context<AppContext>): Promise<SessionUser | null> {
    const sessionId = getCookie(c, 'session_id');
    if (!sessionId) return null;

    const row = await c.env.gpa_db
        .prepare(
            `SELECT u.id, u.name, u.roll, u.email, u.program, u.semester, u.section, u.password_hash, s.expires_at
       FROM sessions s JOIN users u ON s.user_id = u.id
       WHERE s.id = ?`,
        )
        .bind(sessionId)
        .first<UserRow & { expires_at: number; password_hash: string | null }>();

    if (!row || row.expires_at < Date.now()) {
        if (row) await c.env.gpa_db.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
        deleteCookie(c, 'session_id', { path: '/' });
        return null;
    }

    const user: SessionUser = {
        id: row.id,
        name: row.name,
        roll: row.roll,
        email: row.email,
        program: row.program,
        semester: row.semester,
        section: row.section,
        hasPassword: Boolean(row.password_hash),
    };
    c.set('user', user);
    return user;
}

/**
 * Which scopes may reach an internal API route. Anything not
 * listed (account, password, preferences, token management…) is
 * unreachable with an AI token, whatever scopes it holds.
 */
async function mcpRouteAllowed(c: Context<AppContext>, scopes: McpScope[]): Promise<boolean> {
    const has = (...ids: McpScope[]) => ids.some((id) => scopes.includes(id));
    const { method, path } = { method: c.req.method, path: c.req.path };
    if (method === 'GET' && path === '/api/auth/me') return has('profile:read');
    // deadlines:read included: list_deadlines reads the schedule to
    // pass visible slot ids, like the app does.
    if (method === 'GET' && path === '/api/studenthub/schedule') return has('schedule:read', 'deadlines:read');
    // tasks:write included: update_task reads the existing row first.
    // The list_tasks tool itself still requires tasks:read.
    if (method === 'GET' && path === '/api/studenthub/tasks') return has('tasks:read', 'deadlines:read', 'tasks:write');
    if (method === 'GET' && path === '/api/studenthub/cr/deadlines') return has('cr:deadlines:write');
    if (method === 'GET' && path === '/api/studenthub/exams') return has('exams:read', 'cr:exams:write');
    if (method === 'GET' && path === '/api/data') return has('gpa:read');
    // Attendance + Target GPA preference keys ride the GPA scope
    // (Jim, 20 Dec 2026). Only the MCP tools dispatch here and they
    // only read/write those two keys — theme/navbar stay unexposed.
    if (path === '/api/user/preferences') {
        return method === 'GET' ? has('gpa:read', 'gpa:write')
            : method === 'PUT' && has('gpa:write');
    }
    // Study Plans: own MCP option. Write tools list first, so GET
    // accepts either scope; the tools themselves gate read vs write.
    if (path === '/api/studenthub/study-plans') return method === 'GET' && has('plans:read', 'plans:write');
    if (/^\/api\/studenthub\/study-plans\/[^/]+$/.test(path)) {
        return (method === 'PUT' || method === 'DELETE') && has('plans:write');
    }
    // GPA writes: only semester/course/mark CRUD. Grade scale,
    // previous semesters, guest sync stay unreachable by token.
    if (/^\/api\/(semesters|courses|marks)(\/[^/]+)?$/.test(path)) {
        return method === 'POST' ? !path.includes('/', 5) && has('gpa:write')
            : (method === 'PUT' || method === 'DELETE') && path.split('/').length === 4 && has('gpa:write');
    }
    if (method === 'GET' && (path === '/api/studenthub/papers' || path === '/api/studenthub/papers/saved')) return has('papers:read');
    // Notes materials are read-only over MCP: list/metadata only,
    // no write scope exists and file bytes never leave via a token.
    if (method === 'GET' && path === '/api/materials') return has('notes:read');
    if (path === '/api/studenthub/cr/slots' || path.startsWith('/api/studenthub/cr/slots/')) return has('cr:timetable:write');
    if (path === '/api/studenthub/cr/exams') return has('cr:exams:write');
    if (path === '/api/studenthub/cr/makeup' || path.startsWith('/api/studenthub/cr/makeup/')) return has('cr:makeup:write');
    if (method === 'POST' && path === '/api/studenthub/tasks') {
        const body = await c.req.raw.clone().json().catch(() => ({})) as { scope?: string };
        return body.scope === 'section' ? has('cr:deadlines:write') : has('tasks:write');
    }
    // Own-tag CRUD. The MCP tools verify the id is the user's own
    // Personal tag before dispatch, so this cannot reach section tags.
    if (path === '/api/studenthub/tasks/tags') {
        return (method === 'POST' || method === 'PUT' || method === 'DELETE') && has('tasks:write');
    }
    const taskMatch = path.match(/^\/api\/studenthub\/tasks\/(\d+)(\/done)?$/);
    if (taskMatch) {
        if (taskMatch[2]) return method === 'POST' && has('tasks:write');
        if (method !== 'PUT' && method !== 'DELETE') return false;
        const row = await c.env.gpa_db.prepare('SELECT scope FROM tasks WHERE id = ?')
            .bind(Number(taskMatch[1])).first<{ scope: string }>().catch(() => null);
        if (!row) return has('tasks:write', 'cr:deadlines:write'); // handler answers 404
        return row.scope === 'section' ? has('cr:deadlines:write') : has('tasks:write');
    }
    return false;
}

export const requireAuth = createMiddleware<AppContext>(async (c, next) => {
    // Internal MCP dispatch: Bearer token + one-time nonce minted
    // in-process. A token presented from outside (no live nonce)
    // never authenticates against the REST API.
    const authorization = c.req.header('Authorization') ?? '';
    if (authorization.startsWith('Bearer ') && consumeInternalNonce(c.req.header('x-studenthub-mcp-internal'))) {
        const auth = await authenticateMcpToken(c.env.gpa_db, authorization.slice(7).trim());
        if (!auth) return c.json({ error: 'Unauthorized' }, 401);
        if (!(await mcpRouteAllowed(c, auth.scopes))) {
            return c.json({ error: 'Forbidden: token scope does not allow this' }, 403);
        }
        c.set('user', auth.user);
        return next();
    }
    if (PUBLIC_API_PREFIXES.some((p) => c.req.path === p || c.req.path.startsWith(`${p}/`))) {
        // Public route: guests pass through, but a signed-in student's
        // session is still loaded so handlers under a public prefix that
        // need the user (saved papers) can see who is asking.
        await loadSessionUser(c);
        return next();
    }

    if (!getCookie(c, 'session_id')) return c.json({ error: 'Unauthorized' }, 401);
    const user = await loadSessionUser(c);
    if (!user) return c.json({ error: 'Session expired' }, 401);
    return next();
});
