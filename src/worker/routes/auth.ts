import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import { normalizeRoll } from '../../shared/rollValidation.ts';
import type { AppContext, UserRow } from '../types';
import { resolveSectionFor } from '../utils/sectionAlias.ts';
import {
    extractRollFromEmail,
    generateOtp,
    hashOtp,
    hashPassword,
    verifyPassword,
    sendBrevoOtpEmail,
    verifyTurnstile,
} from '../utils/crypto.ts';

export const authRoutes = new Hono<AppContext>();

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const PASSWORD_MIN_LENGTH = 8;

const programCodeSchema = z
    .string()
    .trim()
    .min(2)
    .max(10)
    .transform((value) => value.toUpperCase())
    .refine((value) => /^[A-Z0-9_-]+$/.test(value), 'Invalid program code');

async function getKnownPrograms(db: D1Database): Promise<string[]> {
    const rows = await db
        .prepare(
            `SELECT DISTINCT program FROM (
                SELECT program FROM routine_sections
                UNION SELECT program FROM routine_options
                UNION SELECT program FROM course_templates
                UNION SELECT program FROM routine_slots
             ) WHERE program IS NOT NULL AND TRIM(program) != ''`,
        )
        .all<{ program: string }>();
    const programs = new Set(rows.results.map((r) => r.program.trim().toUpperCase()));
    try {
        const registry = await db.prepare('SELECT code FROM programs').all<{ code: string }>();
        for (const row of registry.results) programs.add(row.code.trim().toUpperCase());
    } catch { /* registry may not exist yet */ }
    return [...programs];
}

function hasStoredPassword(passwordHash: string | null | undefined): boolean {
    return typeof passwordHash === 'string' && passwordHash.length > 0;
}

function buildFallbackRoll(prefix: 'OAUTH' | 'USER', userId: string): string {
    return `${prefix}-${userId.replace(/-/g, '').slice(0, 12).toUpperCase()}`;
}

function setSessionCookie(c: Context<AppContext>, sessionId: string) {
    setCookie(c, 'session_id', sessionId, {
        httpOnly: true,
        secure: new URL(c.req.url).protocol === 'https:',
        sameSite: 'Lax',
        path: '/',
        maxAge: SESSION_MAX_AGE_SECONDS,
    });
}

async function getActiveSessionUserId(c: Context<AppContext>): Promise<string | null> {
    const sessionId = getCookie(c, 'session_id');
    if (!sessionId) return null;
    const session = await c.env.gpa_db
        .prepare('SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?')
        .bind(sessionId, Date.now())
        .first<{ user_id: string }>();
    return session?.user_id ?? null;
}

const sendOtpSchema = z.object({
    email: z.string().trim().toLowerCase().email(),
    purpose: z.enum(['register', 'reset', 'change-email', 'email-change', 'set-password']).default('register'),
    turnstileToken: z.string().optional(),
    company_url: z.string().optional(),
});


let otpAttemptsColumnReady: Promise<void> | null = null;
async function recordWrongOtp(db: D1Database, email: string): Promise<void> {
    // Attempts counter: one wrong guess no longer deletes the victim's
    // code (griefing), but 5 wrong guesses invalidate it (brute force).
    otpAttemptsColumnReady ??= db
        .prepare('ALTER TABLE otp_codes ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0')
        .run()
        .then(() => undefined)
        .catch(() => undefined);
    await otpAttemptsColumnReady;
    await db
        .prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE email = ?')
        .bind(email)
        .run();
    await db
        .prepare('DELETE FROM otp_codes WHERE email = ? AND attempts >= 5')
        .bind(email)
        .run();
}


let loginAttemptsTableReady: Promise<void> | null = null;
async function ensureLoginAttemptsTable(db: D1Database): Promise<void> {
    loginAttemptsTableReady ??= db
        .prepare('CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL)')
        .run()
        .then(() => undefined)
        .catch(() => undefined);
    await loginAttemptsTableReady;
}
async function loginRateLimited(db: D1Database, key: string): Promise<boolean> {
    await ensureLoginAttemptsTable(db);
    const row = await db
        .prepare('SELECT failures, window_start FROM login_attempts WHERE key = ?')
        .bind(key)
        .first<{ failures: number; window_start: number }>();
    if (!row) return false;
    if (Date.now() - row.window_start > 15 * 60 * 1000) return false;
    return row.failures >= 10;
}
async function recordLoginFailure(db: D1Database, key: string): Promise<void> {
    await ensureLoginAttemptsTable(db);
    const now = Date.now();
    await db
        .prepare(
            `INSERT INTO login_attempts (key, failures, window_start) VALUES (?, 1, ?)
             ON CONFLICT(key) DO UPDATE SET
               failures = CASE WHEN ? - window_start > 900000 THEN 1 ELSE failures + 1 END,
               window_start = CASE WHEN ? - window_start > 900000 THEN ? ELSE window_start END`,
        )
        .bind(key, now, now, now, now)
        .run();
}
async function clearLoginFailures(db: D1Database, key: string): Promise<void> {
    await ensureLoginAttemptsTable(db);
    await db.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key).run();
}

authRoutes.post('/api/auth/send-otp', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = sendOtpSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Please enter a valid email address' }, 400);
    if (parsed.data.company_url?.trim()) return c.json({ ok: true });

    const { email, purpose } = parsed.data;
    let activeUser: { id: string; email: string | null; password_hash: string | null } | null = null;
    if (purpose === 'change-email' || purpose === 'email-change' || purpose === 'set-password') {
        const userId = await getActiveSessionUserId(c);
        if (!userId) return c.json({ error: 'Please sign in to verify this account change.' }, 401);
        activeUser = await c.env.gpa_db
            .prepare('SELECT id, email, password_hash FROM users WHERE id = ?')
            .bind(userId)
            .first<{ id: string; email: string | null; password_hash: string | null }>();
        if (!activeUser) return c.json({ error: 'Account not found.' }, 404);
    }

    const isHuman = await verifyTurnstile(
        c.env.TURNSTILE_SECRET_KEY,
        parsed.data.turnstileToken,
        c.req.header('CF-Connecting-IP'),
    );
    if (!isHuman) {
        return c.json({ error: 'Security verification failed. Please refresh and try again.' }, 400);
    }

    const roll = extractRollFromEmail(email);

    if (purpose === 'change-email' || purpose === 'email-change') {
        if (email === activeUser?.email?.toLowerCase()) {
            return c.json({ error: 'Enter a different email address.' }, 400);
        }
        const existingEmail = await c.env.gpa_db
            .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
            .bind(email)
            .first();
        if (existingEmail) {
            return c.json({ error: 'This email is already associated with another account' }, 409);
        }
    }
    if (purpose === 'set-password') {
        if (hasStoredPassword(activeUser?.password_hash)) {
            return c.json({ error: 'A password is already set. Use your current password to change it.' }, 409);
        }
        if (!activeUser?.email || email !== activeUser.email.toLowerCase()) {
            return c.json({ error: 'Use the email address currently linked to this account.' }, 400);
        }
    }

    const existing = purpose === 'register'
        ? await c.env.gpa_db
            .prepare('SELECT id FROM users WHERE LOWER(email) = ? OR (? IS NOT NULL AND roll = ?)')
            .bind(email, roll, roll)
            .first()
        : purpose === 'reset'
            ? await c.env.gpa_db
                .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
                .bind(email)
                .first()
            : null;

    if (purpose === 'register' && existing) {
        return c.json({ error: 'This student account is already registered. Please sign in.' }, 409);
    }
    if (purpose === 'reset' && !existing) {
        return c.json({ error: 'No account found with this email.' }, 404);
    }

    const existingOtp = await c.env.gpa_db
        .prepare('SELECT expires_at FROM otp_codes WHERE email = ?')
        .bind(email)
        .first<{ expires_at: number }>();
    const now = Date.now();
    if (existingOtp && existingOtp.expires_at - now > 1000 * 60 * 14) {
        return c.json({ error: 'Please wait 1 minute before requesting another code.' }, 429);
    }

    const otp = generateOtp();
    const otpHash = await hashOtp(email, otp);
    const expiresAt = now + 1000 * 60 * 15;

    const requestUrl = new URL(c.req.url);
    const isLocalDevelopment = requestUrl.hostname === 'localhost'
        || requestUrl.hostname === '127.0.0.1'
        || requestUrl.hostname === '::1'
        || requestUrl.hostname.endsWith('.localhost');
    if (!c.env.BREVO_API_KEY && isLocalDevelopment) {
        console.log(`[local dev] OTP for ${email}: ${otp}`);
    } else {
        const sent = await sendBrevoOtpEmail(c.env, email, otp, purpose);
        if (!sent) {
            return c.json({ error: 'Failed to send verification email. Please try again.' }, 502);
        }
    }

    await c.env.gpa_db
        .prepare('INSERT OR REPLACE INTO otp_codes (email, otp_hash, expires_at) VALUES (?, ?, ?)')
        .bind(email, otpHash, expiresAt)
        .run();

    return c.json({ ok: true });
});

authRoutes.get('/api/auth/google', (c) => {
    if (!c.env.GOOGLE_CLIENT_ID) {
        return c.text('Google sign-in is not configured.', 503);
    }

    c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    const origin = new URL(c.req.url).origin;
    const state = crypto.randomUUID();
    setCookie(c, 'google_oauth_state', state, {
        httpOnly: true,
        secure: new URL(c.req.url).protocol === 'https:',
        sameSite: 'Lax',
        path: '/',
        maxAge: 60 * 10,
    });

    const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorizationUrl.search = new URLSearchParams({
        client_id: c.env.GOOGLE_CLIENT_ID,
        redirect_uri: `${origin}/api/auth/google/callback`,
        response_type: 'code',
        scope: 'openid email profile',
        state,
    }).toString();

    return c.redirect(authorizationUrl.toString(), 302);
});

authRoutes.get('/api/auth/google/callback', async (c) => {
    c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    const stateCookie = getCookie(c, 'google_oauth_state');
    const state = c.req.query('state');
    const code = c.req.query('code');
    deleteCookie(c, 'google_oauth_state', { path: '/' });

    if (!stateCookie || !state || state !== stateCookie) {
        return c.text('Google sign-in state validation failed.', 400);
    }
    if (!code) return c.text('Google did not return an authorization code.', 400);
    if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
        return c.text('Google sign-in is not configured.', 503);
    }

    const origin = new URL(c.req.url).origin;
    const redirectUri = `${origin}/api/auth/google/callback`;
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            code,
            client_id: c.env.GOOGLE_CLIENT_ID,
            client_secret: c.env.GOOGLE_CLIENT_SECRET,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
        }),
    });
    if (!tokenResponse.ok) return c.text('Unable to complete Google sign-in.', 502);

    const tokenResult = await tokenResponse.json().catch(() => null) as { access_token?: unknown } | null;
    if (typeof tokenResult?.access_token !== 'string') {
        return c.text('Google returned an invalid token response.', 502);
    }

    const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenResult.access_token}` },
    });
    if (!profileResponse.ok) return c.text('Unable to verify your Google account.', 502);

    const profile = await profileResponse.json().catch(() => null) as {
        sub?: unknown;
        email?: unknown;
        email_verified?: unknown;
        name?: unknown;
    } | null;
    if (
        typeof profile?.sub !== 'string'
        || typeof profile.email !== 'string'
        || profile.email_verified !== true
    ) {
        return c.text('Google did not provide a verified email address.', 400);
    }

    const email = profile.email.trim().toLowerCase();
    const name = typeof profile.name === 'string' && profile.name.trim()
        ? profile.name.trim().slice(0, 100)
        : email;
    const googleSub = profile.sub;
    let user = await c.env.gpa_db
        .prepare('SELECT id, name, roll, email, program, semester, section, google_sub FROM users WHERE google_sub = ?')
        .bind(googleSub)
        .first<UserRow & { google_sub: string | null }>();

    if (!user) {
        user = await c.env.gpa_db
            .prepare('SELECT id, name, roll, email, program, semester, section, google_sub FROM users WHERE LOWER(email) = ?')
            .bind(email)
            .first<UserRow & { google_sub: string | null }>();
    }

    const now = Date.now();
    const sessionId = crypto.randomUUID();
    const expiresAt = now + SESSION_MAX_AGE_SECONDS * 1000;

    if (!user) {
        const userId = crypto.randomUUID();
        const extractedRoll = extractRollFromEmail(email);
        const fallbackRoll = extractedRoll ?? buildFallbackRoll('OAUTH', userId);
        const rollProgram = extractedRoll?.split('-')[1]?.trim().toUpperCase();
        // Match extracted roll program dynamically against programs present in DB.
        const knownPrograms = await getKnownPrograms(c.env.gpa_db);
        const program = rollProgram && knownPrograms.includes(rollProgram) ? rollProgram : null;

        await c.env.gpa_db.batch([
            c.env.gpa_db
                .prepare('INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program, google_sub) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .bind(userId, name, fallbackRoll, email, '', '', now, program, googleSub),
            c.env.gpa_db
                .prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
                .bind(sessionId, userId, expiresAt),
        ]);
    } else {
        if (user.google_sub && user.google_sub !== googleSub) {
            return c.text('This email is already linked to another Google account.', 409);
        }
        if (!user.google_sub) {
            const linked = await c.env.gpa_db
                .prepare('UPDATE users SET google_sub = ? WHERE id = ? AND google_sub IS NULL')
                .bind(googleSub, user.id)
                .run();
            if (!linked.meta.changes) {
                const current = await c.env.gpa_db
                    .prepare('SELECT google_sub FROM users WHERE id = ?')
                    .bind(user.id)
                    .first<{ google_sub: string | null }>();
                if (current?.google_sub !== googleSub) {
                    return c.text('This email is already linked to another Google account.', 409);
                }
            }
        }
        await c.env.gpa_db
            .prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
            .bind(sessionId, user.id, expiresAt)
            .run();
    }

    setSessionCookie(c, sessionId);
    return c.redirect(new URL('/', origin).toString(), 302);
});

const registerSchema = z.object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().email(),
    otp: z.string().trim().length(6),
    password: z.string().min(PASSWORD_MIN_LENGTH).max(128),
});

const academicProfileSchema = z.object({
    program: programCodeSchema,
    semester: z.number().int().min(1).max(8),
    section: z.preprocess(
        (value) => typeof value === 'string' && value.trim() === '' ? null : value,
        z.string().trim().min(1).max(20).nullable(),
    ).optional(),
});

authRoutes.post('/api/auth/register', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
        return c.json({ error: 'Please fill all fields correctly (including 6-digit OTP).' }, 400);
    }

    const { name, email, otp, password } = parsed.data;
    const extractedRoll = extractRollFromEmail(email);

    const otpRow = await c.env.gpa_db
        .prepare('SELECT otp_hash, expires_at FROM otp_codes WHERE email = ?')
        .bind(email)
        .first<{ otp_hash: string; expires_at: number }>();

    const now = Date.now();
    if (!otpRow || otpRow.expires_at < now) {
        return c.json({ error: 'Verification code expired or not found. Please request a new code.' }, 400);
    }

    const expectedHash = await hashOtp(email, otp);
    if (expectedHash !== otpRow.otp_hash) {
        await recordWrongOtp(c.env.gpa_db, email);
        return c.json({ error: 'Invalid verification code.' }, 400);
    }

    const existing = await c.env.gpa_db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ? OR (? IS NOT NULL AND roll = ?)')
        .bind(email, extractedRoll, extractedRoll)
        .first();
    if (existing) return c.json({ error: 'Account already registered' }, 409);

    const userId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const { hash, salt } = await hashPassword(password);
    const expiresAt = now + 1000 * 60 * 60 * 24 * 30;
    const storedRoll = extractedRoll ?? buildFallbackRoll('USER', userId);

    const rollProgram = extractedRoll?.split('-')[1]?.trim().toUpperCase();
    const knownPrograms = await getKnownPrograms(c.env.gpa_db);
    const program = rollProgram && knownPrograms.includes(rollProgram) ? rollProgram : null;

    await c.env.gpa_db.batch([
        c.env.gpa_db
            .prepare('INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .bind(userId, name, storedRoll, email, hash, salt, now, program),
        c.env.gpa_db
            .prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
            .bind(sessionId, userId, expiresAt),
        c.env.gpa_db
            .prepare('DELETE FROM otp_codes WHERE email = ?')
            .bind(email),
    ]);
    setSessionCookie(c, sessionId);

    return c.json({
        user: {
            id: userId,
            name,
            roll: extractedRoll,
            email,
            program,
            semester: null,
            section: null,
            hasPassword: hasStoredPassword(hash),
        },
    }, 201);
});

const loginSchema = z.object({
    identifier: z.string().trim().min(1).max(150),
    password: z.string().min(1),
});

authRoutes.post('/api/auth/login', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid credentials' }, 400);

    const rawId = parsed.data.identifier.trim();
    const isEmail = rawId.includes('@');
    const rateKey = `${rawId.toLowerCase()}|${c.req.header('CF-Connecting-IP') ?? 'unknown'}`;
    if (await loginRateLimited(c.env.gpa_db, rateKey)) {
        return c.json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
    }

    const user = isEmail
        ? await c.env.gpa_db
            .prepare('SELECT id, name, roll, email, program, semester, section, password_hash, salt FROM users WHERE LOWER(email) = ?')
            .bind(rawId.toLowerCase())
            .first<UserRow & { password_hash: string | null; salt: string | null }>()
        : await c.env.gpa_db
            .prepare('SELECT id, name, roll, email, program, semester, section, password_hash, salt FROM users WHERE roll = ?')
            .bind(normalizeRoll(rawId))
            .first<UserRow & { password_hash: string | null; salt: string | null }>();

    if (!user || !hasStoredPassword(user.password_hash) || !user.salt) {
        // Dummy verify so unknown accounts take the same time as wrong passwords.
        await verifyPassword(parsed.data.password, '00'.repeat(16), 'pbkdf2:100000:' + '00'.repeat(32));
        await recordLoginFailure(c.env.gpa_db, rateKey);
        return c.json({ error: 'Invalid email/roll number or password' }, 401);
    }

    if (!(await verifyPassword(parsed.data.password, user.salt, user.password_hash))) {
        await recordLoginFailure(c.env.gpa_db, rateKey);
        return c.json({ error: 'Invalid email/roll number or password' }, 401);
    }
    await clearLoginFailures(c.env.gpa_db, rateKey);

    const sessionId = crypto.randomUUID();
    const expiresAt = Date.now() + 1000 * 60 * 60 * 24 * 30;
    await c.env.gpa_db
        .prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
        .bind(sessionId, user.id, expiresAt)
        .run();

    setSessionCookie(c, sessionId);

    return c.json({
        user: {
            id: user.id,
            name: user.name,
            roll: user.roll,
            email: user.email,
            program: user.program,
            semester: user.semester,
            section: user.section,
            hasPassword: hasStoredPassword(user.password_hash),
        },
    });
});

const resetPasswordSchema = z.object({
    email: z.string().trim().toLowerCase().email(),
    otp: z.string().trim().length(6),
    newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(128),
});

authRoutes.post('/api/auth/reset-password', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = resetPasswordSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Please fill all fields correctly.' }, 400);

    const { email, otp, newPassword } = parsed.data;
    const otpRow = await c.env.gpa_db
        .prepare('SELECT otp_hash, expires_at FROM otp_codes WHERE email = ?')
        .bind(email)
        .first<{ otp_hash: string; expires_at: number }>();

    if (!otpRow || otpRow.expires_at < Date.now()) {
        return c.json({ error: 'Verification code expired or invalid.' }, 400);
    }

    const expectedHash = await hashOtp(email, otp);
    if (expectedHash !== otpRow.otp_hash) {
        await recordWrongOtp(c.env.gpa_db, email);
        return c.json({ error: 'Invalid verification code.' }, 400);
    }

    const user = await c.env.gpa_db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
        .bind(email)
        .first<{ id: string }>();
    if (!user) return c.json({ error: 'Account not found.' }, 404);

    const { hash, salt } = await hashPassword(newPassword);
    await c.env.gpa_db.batch([
        c.env.gpa_db
            .prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?')
            .bind(hash, salt, user.id),
        c.env.gpa_db
            .prepare('DELETE FROM otp_codes WHERE email = ?')
            .bind(email),
        c.env.gpa_db
            .prepare('DELETE FROM sessions WHERE user_id = ?')
            .bind(user.id),
    ]);

    return c.json({ ok: true });
});

authRoutes.post('/api/auth/logout', async (c) => {
    const sessionId = getCookie(c, 'session_id');
    if (sessionId) {
        await c.env.gpa_db.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
        deleteCookie(c, 'session_id', { path: '/' });
    }
    return c.json({ ok: true });
});

authRoutes.delete('/api/account', async (c) => {
    const user = c.get('user');
    const accountRow = await c.env.gpa_db
        .prepare('SELECT password_hash, salt FROM users WHERE id = ?')
        .bind(user.id)
        .first<{ password_hash: string | null; salt: string | null }>();
    if (accountRow && hasStoredPassword(accountRow.password_hash) && accountRow.salt) {
        const body = await c.req.json().catch(() => null) as { currentPassword?: string } | null;
        if (!body?.currentPassword || !(await verifyPassword(body.currentPassword, accountRow.salt, accountRow.password_hash))) {
            return c.json({ error: 'Enter your current password to delete your account.' }, 401);
        }
    }
    await c.env.gpa_db.prepare(
        `CREATE TABLE IF NOT EXISTS user_preferences (
            user_id TEXT PRIMARY KEY, prefs_json TEXT NOT NULL, updated_at INTEGER NOT NULL
        )`,
    ).run();
    await c.env.gpa_db.prepare('DELETE FROM user_nav_tabs WHERE user_id = ?').bind(user.id).run().catch(() => undefined);
    await c.env.gpa_db.prepare('DELETE FROM mcp_activity WHERE user_id = ?').bind(user.id).run().catch(() => undefined);
    await c.env.gpa_db.prepare('DELETE FROM mcp_tokens WHERE user_id = ?').bind(user.id).run().catch(() => undefined);
    await c.env.gpa_db.batch([
        c.env.gpa_db.prepare('DELETE FROM user_preferences WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('DELETE FROM marks WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('DELETE FROM courses WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('DELETE FROM user_removed_courses WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('DELETE FROM user_routine_overrides WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('DELETE FROM grade_scale WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('DELETE FROM previous_semesters WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('DELETE FROM semesters WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('DELETE FROM otp_codes WHERE email = ?').bind(user.email ?? ''),
        c.env.gpa_db.prepare('DELETE FROM messages WHERE user_id = ? OR LOWER(email) = ?').bind(user.id, (user.email ?? '').toLowerCase()),
        c.env.gpa_db.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
    ]);
    deleteCookie(c, 'session_id', { path: '/' });
    return c.json({ ok: true });
});

const contactSchema = z.object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().email().max(150),
    message: z.string().trim().min(5).max(2000),
    turnstileToken: z.string().optional(),
    company_url: z.string().optional(),
});

authRoutes.post('/api/contact', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = contactSchema.safeParse(body);
    if (!parsed.success) {
        // Field-specific error so the client can mark the exact field
        // inline instead of one generic banner.
        const issue = parsed.error.issues.find((i) => ['name', 'email', 'message'].includes(String(i.path[0])));
        const field = issue ? String(issue.path[0]) : undefined;
        const messages: Record<string, string> = {
            name: 'Please enter your name.',
            email: 'Enter a valid email, like name@example.com.',
            message: 'Write at least 5 characters.',
        };
        return c.json({ error: field ? messages[field] : 'Please fill out all fields properly.', field }, 400);
    }
    if (parsed.data.company_url?.trim()) return c.json({ ok: true }, 201);

    const isHuman = await verifyTurnstile(
        c.env.TURNSTILE_SECRET_KEY,
        parsed.data.turnstileToken,
        c.req.header('CF-Connecting-IP'),
    );
    if (!isHuman) {
        return c.json({ error: 'Security verification failed. Please complete the check and try again.' }, 400);
    }

    let userId: string | null = null;
    const sessionId = getCookie(c, 'session_id');
    if (sessionId) {
        const session = await c.env.gpa_db
            .prepare('SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?')
            .bind(sessionId, Date.now())
            .first<{ user_id: string }>();
        if (session) userId = session.user_id;
    }

    const { name, email, message } = parsed.data;

    await c.env.gpa_db
        .prepare('INSERT INTO messages (id, user_id, name, email, message, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), userId, name, email, message, Date.now())
        .run();

    if (c.env.FORMSPREE_URL) {
        await fetch(c.env.FORMSPREE_URL, {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'User-Agent': c.req.header('User-Agent') || 'Mozilla/5.0',
                Referer: c.req.header('Origin') || 'https://sohayel.tech',
            },
            body: JSON.stringify({
                name,
                email,
                userId: userId || 'Guest',
                message,
                _subject: `[GPA Calculator] New message from ${name}`,
            }),
        }).catch(() => undefined);
    }

    return c.json({ ok: true }, 201);
});

authRoutes.get('/api/auth/me', async (c) => {
    const user = c.get('user');
    // Sole-A alias: a profile stored as "2A" displays as the
    // canonical bare section ("BAI-2") with no user action and no
    // stored-value rewrite; every route resolves both spellings.
    if (user?.program && user?.semester && user?.section) {
        const section = await resolveSectionFor(
            c.env.gpa_db, String(user.program).toUpperCase(), Number(user.semester), user.section,
        );
        return c.json({ user: { ...user, section } });
    }
    return c.json({ user });
});

authRoutes.get('/api/auth/security', async (c) => {
    const user = await c.env.gpa_db
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .bind(c.get('user').id)
        .first<{ password_hash: string | null }>();
    if (!user) return c.json({ error: 'User not found.' }, 404);
    return c.json({ hasPassword: hasStoredPassword(user.password_hash) });
});

const changeEmailSchema = z.object({
    email: z.string().trim().toLowerCase().email(),
    otp: z.string().trim().regex(/^\d{6}$/),
});

authRoutes.put('/api/auth/email', async (c) => {
    const parsed = changeEmailSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Enter a valid email address and 6-digit code.' }, 400);

    const user = c.get('user');
    const { email, otp } = parsed.data;
    if (email === user.email?.toLowerCase()) {
        return c.json({ error: 'Enter a different email address.' }, 400);
    }

    const otpRow = await c.env.gpa_db
        .prepare('SELECT otp_hash, expires_at FROM otp_codes WHERE email = ?')
        .bind(email)
        .first<{ otp_hash: string; expires_at: number }>();
    if (!otpRow || otpRow.expires_at < Date.now()) {
        return c.json({ error: 'Verification code expired or not found. Request a new code.' }, 400);
    }
    if (await hashOtp(email, otp) !== otpRow.otp_hash) {
        await recordWrongOtp(c.env.gpa_db, email);
        return c.json({ error: 'Invalid verification code.' }, 400);
    }

    const existing = await c.env.gpa_db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id <> ?')
        .bind(email, user.id)
        .first();
    if (existing) {
        return c.json({ error: 'This email is already associated with another account' }, 409);
    }

    await c.env.gpa_db.batch([
        c.env.gpa_db
            .prepare('UPDATE users SET email = ? WHERE id = ?')
            .bind(email, user.id),
        c.env.gpa_db
            .prepare('DELETE FROM otp_codes WHERE email = ?')
            .bind(email),
    ]);

    const updatedUser = await c.env.gpa_db
        .prepare('SELECT id, name, roll, email, program, semester, section FROM users WHERE id = ?')
        .bind(user.id)
        .first<UserRow>();
    if (!updatedUser) return c.json({ error: 'User not found.' }, 404);
    return c.json({
        ok: true,
        user: { ...updatedUser, hasPassword: user.hasPassword },
    });
});

const setPasswordSchema = z.object({
    otp: z.string().trim().length(6),
    newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(128),
});

authRoutes.put('/api/auth/password/set', async (c) => {
    const parsed = setPasswordSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Enter the 6-digit code and a valid password.' }, 400);

    const user = await c.env.gpa_db
        .prepare('SELECT email, password_hash FROM users WHERE id = ?')
        .bind(c.get('user').id)
        .first<{ email: string | null; password_hash: string | null }>();
    if (!user) return c.json({ error: 'User not found.' }, 404);
    if (hasStoredPassword(user.password_hash)) {
        return c.json({ error: 'A password is already set. Use your current password to change it.' }, 409);
    }
    if (!user.email) return c.json({ error: 'Add an email address before setting a password.' }, 400);

    const email = user.email.toLowerCase();
    const otpRow = await c.env.gpa_db
        .prepare('SELECT otp_hash, expires_at FROM otp_codes WHERE email = ?')
        .bind(email)
        .first<{ otp_hash: string; expires_at: number }>();
    if (!otpRow || otpRow.expires_at < Date.now()) {
        return c.json({ error: 'Verification code expired or not found. Request a new code.' }, 400);
    }
    if (await hashOtp(email, parsed.data.otp) !== otpRow.otp_hash) {
        await recordWrongOtp(c.env.gpa_db, email);
        return c.json({ error: 'Invalid verification code.' }, 400);
    }

    const { hash, salt } = await hashPassword(parsed.data.newPassword);
    await c.env.gpa_db.batch([
        c.env.gpa_db
            .prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?')
            .bind(hash, salt, c.get('user').id),
        c.env.gpa_db
            .prepare('DELETE FROM otp_codes WHERE email = ?')
            .bind(email),
    ]);
    return c.json({ ok: true });
});

const setOAuthPasswordSchema = z.object({
    newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(128),
});

authRoutes.post('/api/auth/set-password', async (c) => {
    const parsed = setOAuthPasswordSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
        return c.json({ error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.` }, 400);
    }

    const userId = c.get('user').id;
    const user = await c.env.gpa_db
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .bind(userId)
        .first<{ password_hash: string | null }>();
    if (!user) return c.json({ error: 'User not found.' }, 404);
    if (hasStoredPassword(user.password_hash)) {
        return c.json({ error: 'Password is already set. Use change password instead.' }, 400);
    }

    const { hash, salt } = await hashPassword(parsed.data.newPassword);
    const updated = await c.env.gpa_db
        .prepare("UPDATE users SET password_hash = ?, salt = ? WHERE id = ? AND (password_hash IS NULL OR password_hash = '')")
        .bind(hash, salt, userId)
        .run();
    if (!updated.meta.changes) {
        return c.json({ error: 'Password is already set. Use change password instead.' }, 400);
    }
    return c.json({ ok: true });
});

authRoutes.patch('/api/user/academic-profile', async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = academicProfileSchema.safeParse(body);
    if (!parsed.success) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }

    const knownPrograms = await getKnownPrograms(c.env.gpa_db);
    if (knownPrograms.length && !knownPrograms.includes(parsed.data.program)) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }

    const rawSection = parsed.data.section ? parsed.data.section.trim().toUpperCase() : null;
    // Saving writes the canonical spelling, so an old "2A" profile
    // becomes "2" the next time it is saved.
    const section = rawSection
        ? await resolveSectionFor(c.env.gpa_db, parsed.data.program, parsed.data.semester, rawSection)
        : null;
    const update = await c.env.gpa_db
        .prepare('UPDATE users SET program = ?, semester = ?, section = ? WHERE id = ?')
        .bind(parsed.data.program, parsed.data.semester, section, user.id)
        .run();
    if (!update.meta.changes) return c.json({ error: 'User not found' }, 404);

    const updatedUser = await c.env.gpa_db
        .prepare('SELECT id, name, roll, email, program, semester, section FROM users WHERE id = ?')
        .bind(user.id)
        .first<UserRow>();
    if (!updatedUser) return c.json({ error: 'User not found' }, 404);

    return c.json({
        user: { ...updatedUser, hasPassword: user.hasPassword },
    });
});

authRoutes.put('/api/auth/profile', async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ name: z.string().trim().min(1).max(100) }).safeParse(body);
    if (!parsed.success) return c.json({ error: 'Name must be between 1 and 100 characters' }, 400);

    await c.env.gpa_db
        .prepare('UPDATE users SET name = ? WHERE id = ?')
        .bind(parsed.data.name, user.id)
        .run();

    return c.json({ user: { ...user, name: parsed.data.name } });
});

authRoutes.put('/api/auth/password', async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const schema = z.object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(128),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400);

    const dbUser = await c.env.gpa_db
        .prepare('SELECT password_hash, salt FROM users WHERE id = ?')
        .bind(user.id)
        .first<{ password_hash: string | null; salt: string | null }>();
    if (!dbUser) return c.json({ error: 'User not found' }, 404);
    if (!hasStoredPassword(dbUser.password_hash) || !dbUser.salt) {
        return c.json({ error: 'This account has no password yet. Use Set password first.' }, 400);
    }

    const currentHashMatches = await verifyPassword(parsed.data.currentPassword, dbUser.salt, dbUser.password_hash);
    if (!currentHashMatches) return c.json({ error: 'Current password is incorrect' }, 400);

    const { hash: newHash, salt: newSalt } = await hashPassword(parsed.data.newPassword);
    const currentSessionId = getCookie(c, 'session_id');
    await c.env.gpa_db.batch([
        c.env.gpa_db
            .prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?')
            .bind(newHash, newSalt, user.id),
        c.env.gpa_db
            .prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?')
            .bind(user.id, currentSessionId || ''),
    ]);

    return c.json({ ok: true });
});
