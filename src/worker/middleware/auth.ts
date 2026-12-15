import { createMiddleware } from 'hono/factory';
import { getCookie, deleteCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { AppContext, UserRow } from '../types.ts';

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

export const requireAuth = createMiddleware<AppContext>(async (c, next) => {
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
