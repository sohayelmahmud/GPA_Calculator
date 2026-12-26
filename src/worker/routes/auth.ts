import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import { normalizeRoll } from '../../shared/rollValidation.ts';
import type { AppContext, UserRow } from '../types';
import {
    extractRollFromEmail,
    generateOtp,
    hashOtp,
    hashPassword,
    verifyPassword,
    sendBrevoOtpEmail,
    verifyTurnstile,
} from '../utils/crypto.ts';
import { ensureTasksSchema } from './tasks.ts';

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

// Canonical OTP purposes. 'email-change' was an early alias for
// 'change-email'; it is normalized before storage so a code is
// always bound to exactly one purpose string.
// - register / reset: no signed-in user (reset binds the resolved
//   account id, register binds null).
// - change-email: code goes to the NEW address, bound to the
//   signed-in user asking for the change.
// - confirm-email-change / delete-account: code goes to the
//   CURRENT address, bound to the signed-in user; this is the
//   re-authentication for accounts with no password (Google-only),
//   and an accepted alternative for password accounts.
// - set-password: code goes to the current address, bound to the
//   signed-in Google-only user setting their first password.
type OtpPurpose = 'register' | 'reset' | 'change-email' | 'set-password' | 'confirm-email-change' | 'delete-account';
const SESSION_OTP_PURPOSES: OtpPurpose[] = ['change-email', 'set-password', 'confirm-email-change', 'delete-account'];

const sendOtpSchema = z.object({
    email: z.string().trim().toLowerCase().max(150).email(),
    purpose: z.enum(['register', 'reset', 'change-email', 'email-change', 'set-password', 'confirm-email-change', 'delete-account'])
        .default('register')
        .transform((value): OtpPurpose => value === 'email-change' ? 'change-email' : value),
    turnstileToken: z.string().max(4096).optional(),
    company_url: z.string().optional(),
});


// --- Auth tables (runtime ensure, same pattern as tasks) -----------
// Cache only the success flag, never the promise: a promise created
// in one request must not be awaited by another (Workers forbids
// I/O on behalf of a different request). Concurrent first requests
// each run the idempotent DDL in their own context; duplicate-column
// errors are expected once the columns exist. The same schema is
// recorded in migrations/0024_otp_binding_and_task_client_id.sql —
// apply it before deploying this code, or let this ensure create it
// and skip that migration's ALTERs (they would fail as duplicates).
let authTablesEnsured = false;
async function ensureAuthTables(db: D1Database): Promise<void> {
    if (authTablesEnsured) return;
    for (const sql of [
        'ALTER TABLE otp_codes ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE otp_codes ADD COLUMN purpose TEXT',
        'ALTER TABLE otp_codes ADD COLUMN user_id TEXT',
        'CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL)',
        'CREATE TABLE IF NOT EXISTS otp_send_limits (key TEXT PRIMARY KEY, sends INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL)',
    ]) {
        try { await db.prepare(sql).run(); } catch { /* already exists */ }
    }
    authTablesEnsured = true;
}

const OTP_MAX_ATTEMPTS = 5;
const OTP_TTL_MS = 1000 * 60 * 15;
const OTP_RESEND_COOLDOWN_MS = 1000 * 60;
// Daily send caps (fixed 24h window from the first send). The email
// cap stops one inbox being spammed / one code being re-rolled all
// day to reset the guess budget; the IP cap is deliberately loose
// because a whole campus can share one NAT address.
export const OTP_SEND_CAP_PER_EMAIL = 10;
// A campus NAT can put thousands of students behind one address, so
// the IP cap is only a runaway brake (100 inboxes maxed out), never
// the real limit: the per-email cap above is. 50/day locked the
// whole campus out after ~5 students used their full allowance.
export const OTP_SEND_CAP_PER_IP = 1000;
const OTP_SEND_WINDOW_MS = 24 * 60 * 60 * 1000;

// Old logic (kept for reference, replaced below): verification read
// the row, compared the hash, and only then incremented attempts
// for a wrong guess (recordWrongOtp). Parallel guesses could all
// compare against the live code before any increment landed, and
// the row carried no purpose/user, so a code for one flow verified
// at another endpoint for the same email.
//
// claimOtpAttempt atomically spends one of the 5 guesses BEFORE the
// hash is compared: a single conditional UPDATE increments attempts
// only while the row still matches this exact email + purpose +
// bound user, is unexpired, and has attempts left. At most 5
// comparisons can ever happen against one code, however parallel.
// A guess at the wrong purpose/user matches no row and does not
// burn the real code's budget. On a correct guess the row is
// deleted and only the request that actually deleted it proceeds,
// so one code is single-use even under parallel correct guesses.
async function verifyOtp(
    db: D1Database,
    claim: { email: string; otp: string; purpose: OtpPurpose; userId: string | null },
): Promise<boolean> {
    await ensureAuthTables(db);
    const row = await db
        .prepare(
            `UPDATE otp_codes SET attempts = attempts + 1
             WHERE email = ? AND purpose = ?
               AND ((? IS NULL AND user_id IS NULL) OR user_id = ?)
               AND expires_at > ? AND attempts < ?
             RETURNING otp_hash, attempts`,
        )
        .bind(claim.email, claim.purpose, claim.userId, claim.userId, Date.now(), OTP_MAX_ATTEMPTS)
        .first<{ otp_hash: string; attempts: number }>();
    if (!row) return false;
    const expectedHash = await hashOtp(claim.email, claim.otp, claim.purpose, claim.userId);
    if (expectedHash !== row.otp_hash) {
        // Budget spent: kill the code so even the correct guess is
        // dead afterwards (same end state as the old recordWrongOtp).
        if (row.attempts >= OTP_MAX_ATTEMPTS) {
            await db.prepare('DELETE FROM otp_codes WHERE email = ? AND otp_hash = ?')
                .bind(claim.email, row.otp_hash).run();
        }
        return false;
    }
    const consumed = await db
        .prepare('DELETE FROM otp_codes WHERE email = ? AND otp_hash = ?')
        .bind(claim.email, row.otp_hash)
        .run();
    return consumed.meta.changes === 1;
}

// Atomically claim one send against a daily cap. The conditional
// upsert only increments while the window is expired (reset to 1)
// or the count is still under the cap; changes=0 means capped, so
// parallel resends cannot slip past the limit together.
async function claimOtpSend(db: D1Database, key: string, cap: number, now: number): Promise<boolean> {
    const result = await db
        .prepare(
            `INSERT INTO otp_send_limits (key, sends, window_start) VALUES (?, 1, ?)
             ON CONFLICT(key) DO UPDATE SET
               sends = CASE WHEN ? - window_start > ? THEN 1 ELSE sends + 1 END,
               window_start = CASE WHEN ? - window_start > ? THEN ? ELSE window_start END
             WHERE ? - window_start > ? OR sends < ?`,
        )
        .bind(key, now, now, OTP_SEND_WINDOW_MS, now, OTP_SEND_WINDOW_MS, now, now, OTP_SEND_WINDOW_MS, cap)
        .run();
    return result.meta.changes === 1;
}
// Give a claimed send back when the code never actually went out
// (cooldown lost the race, or the mail provider failed), so a
// student is not charged daily budget for an email they never got.
async function releaseOtpSend(db: D1Database, key: string): Promise<void> {
    await db
        .prepare('UPDATE otp_send_limits SET sends = sends - 1 WHERE key = ? AND sends > 0')
        .bind(key)
        .run()
        .catch(() => undefined);
}

// --- Login throttle --------------------------------------------------
// Old logic (kept for reference, replaced below): the throttle key
// was the raw identifier + IP and failures were recorded after the
// password check, so roll punctuation / email spellings of one
// account each got their own budget and a parallel burst could all
// pass the check before any failure landed.
//
// Now the identifier is resolved to an account first and the key is
// that account id + IP (unresolved identifiers key on their
// canonical form + IP). One attempt slot is claimed atomically
// BEFORE the password is verified: at most 10 attempts per account
// per IP in a 15-minute window, however parallel. A successful
// login clears the counter, so the claim only ever bites after
// repeated failures. Keying by IP as well means an attacker cannot
// lock the student out from a different network.
const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

async function claimLoginAttempt(db: D1Database, key: string): Promise<boolean> {
    await ensureAuthTables(db);
    const now = Date.now();
    const result = await db
        .prepare(
            `INSERT INTO login_attempts (key, failures, window_start) VALUES (?, 1, ?)
             ON CONFLICT(key) DO UPDATE SET
               failures = CASE WHEN ? - window_start > ? THEN 1 ELSE failures + 1 END,
               window_start = CASE WHEN ? - window_start > ? THEN ? ELSE window_start END
             WHERE ? - window_start > ? OR failures < ?`,
        )
        .bind(key, now, now, LOGIN_WINDOW_MS, now, LOGIN_WINDOW_MS, now, now, LOGIN_WINDOW_MS, LOGIN_MAX_ATTEMPTS)
        .run();
    return result.meta.changes === 1;
}
async function clearLoginFailures(db: D1Database, key: string): Promise<void> {
    await ensureAuthTables(db);
    await db.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key).run();
}

// Canonical email for account resolution / throttle keying: lower
// case, +tag stripped, and for Gmail/Googlemail (where dots in the
// local part are ignored by the provider) dots removed and the
// domain folded to gmail.com. Dots are kept for other domains,
// where they can be a different mailbox.
function canonicalEmail(email: string): string {
    const lower = email.trim().toLowerCase();
    const at = lower.lastIndexOf('@');
    if (at <= 0) return lower;
    let local = lower.slice(0, at);
    let domain = lower.slice(at + 1);
    const plus = local.indexOf('+');
    if (plus >= 0) local = local.slice(0, plus);
    if (domain === 'gmail.com' || domain === 'googlemail.com') {
        local = local.replace(/\./g, '');
        domain = 'gmail.com';
    }
    return `${local}@${domain}`;
}
// Canonical form of a login identifier that did not resolve to an
// account: emails canonicalize as above; anything else is treated
// as a roll spelling, so sp26bcs114 / SP26.BCS.114 / sp26-bcs-114
// share one budget even before the account is found.
function canonicalIdentifier(rawId: string): string {
    if (rawId.includes('@')) return canonicalEmail(rawId);
    return normalizeRoll(rawId).replace(/[^A-Z0-9]/g, '');
}

authRoutes.post('/api/auth/send-otp', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = sendOtpSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Please enter a valid email address' }, 400);
    if (parsed.data.company_url?.trim()) return c.json({ ok: true });

    const { email, purpose } = parsed.data;
    await ensureAuthTables(c.env.gpa_db);
    // Session-bound purposes: the code is issued to a signed-in
    // account and bound to it, so it cannot be replayed against a
    // different account that happens to share the email spelling.
    let activeUser: { id: string; email: string | null; password_hash: string | null } | null = null;
    if (SESSION_OTP_PURPOSES.includes(purpose)) {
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
    // Who the issued code will be bound to. Register has no account
    // yet (null); reset binds the resolved account so the code only
    // ever resets that account.
    let boundUserId: string | null = activeUser?.id ?? null;

    if (purpose === 'change-email') {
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
    if (purpose === 'confirm-email-change' || purpose === 'delete-account') {
        // Re-authentication code: it must go to the address already
        // on the account, never an address the requester supplies.
        if (!activeUser?.email || email !== activeUser.email.toLowerCase()) {
            return c.json({ error: 'Use the email address currently linked to this account.' }, 400);
        }
    }

    const existing = purpose === 'register'
        ? await c.env.gpa_db
            .prepare('SELECT id FROM users WHERE LOWER(email) = ? OR (? IS NOT NULL AND roll = ?)')
            .bind(email, roll, roll)
            .first<{ id: string }>()
        : purpose === 'reset'
            ? await c.env.gpa_db
                .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
                .bind(email)
                .first<{ id: string }>()
            : null;

    if (purpose === 'register' && existing) {
        return c.json({ error: 'This student account is already registered. Please sign in.' }, 409);
    }
    if (purpose === 'reset') {
        if (!existing) return c.json({ error: 'No account found with this email.' }, 404);
        boundUserId = existing.id;
    }

    const now = Date.now();
    // Fast-path resend cooldown (the atomic claim below is the real
    // guard): a code sent under a minute ago is still fresh.
    const existingOtp = await c.env.gpa_db
        .prepare('SELECT expires_at FROM otp_codes WHERE email = ?')
        .bind(email)
        .first<{ expires_at: number }>();
    if (existingOtp && existingOtp.expires_at - now > OTP_TTL_MS - OTP_RESEND_COOLDOWN_MS) {
        return c.json({ error: 'Please wait 1 minute before requesting another code.' }, 429);
    }

    // Daily caps, claimed atomically before anything is sent.
    // Released again if the cooldown race is lost or sending fails.
    const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
    const emailCapKey = `otp:email:${email}`;
    const ipCapKey = `otp:ip:${ip}`;
    if (!(await claimOtpSend(c.env.gpa_db, emailCapKey, OTP_SEND_CAP_PER_EMAIL, now))) {
        return c.json({ error: 'Too many codes requested for this email today. Please try again tomorrow.' }, 429);
    }
    if (!(await claimOtpSend(c.env.gpa_db, ipCapKey, OTP_SEND_CAP_PER_IP, now))) {
        await releaseOtpSend(c.env.gpa_db, emailCapKey);
        return c.json({ error: 'Too many codes requested from this network today. Please try again tomorrow.' }, 429);
    }
    const releaseCaps = async () => {
        await releaseOtpSend(c.env.gpa_db, emailCapKey);
        await releaseOtpSend(c.env.gpa_db, ipCapKey);
    };

    const otp = generateOtp();
    const otpHash = await hashOtp(email, otp, purpose, boundUserId);
    const expiresAt = now + OTP_TTL_MS;

    // Atomically claim the code slot: the row is only replaced when
    // the previous code is at least a minute old (or absent), so
    // parallel resends cannot each send a code and reset the guess
    // budget — exactly one of them wins, the rest get the cooldown.
    // Old logic: INSERT OR REPLACE unconditionally, after a
    // read-only cooldown check both racers could pass.
    const claimed = await c.env.gpa_db
        .prepare(
            `INSERT INTO otp_codes (email, otp_hash, expires_at, attempts, purpose, user_id)
             VALUES (?, ?, ?, 0, ?, ?)
             ON CONFLICT(email) DO UPDATE SET
               otp_hash = excluded.otp_hash,
               expires_at = excluded.expires_at,
               attempts = 0,
               purpose = excluded.purpose,
               user_id = excluded.user_id
             WHERE otp_codes.expires_at <= ?`,
        )
        .bind(email, otpHash, expiresAt, purpose, boundUserId, now + OTP_TTL_MS - OTP_RESEND_COOLDOWN_MS)
        .run();
    if (claimed.meta.changes !== 1) {
        await releaseCaps();
        return c.json({ error: 'Please wait 1 minute before requesting another code.' }, 429);
    }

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
            // The code never arrived: remove it and refund the caps.
            await c.env.gpa_db
                .prepare('DELETE FROM otp_codes WHERE email = ? AND otp_hash = ?')
                .bind(email, otpHash)
                .run()
                .catch(() => undefined);
            await releaseCaps();
            return c.json({ error: 'Failed to send verification email. Please try again.' }, 502);
        }
    }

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
    consent: z.boolean().optional(),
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

    const { name, email, otp, password, consent } = parsed.data;
    // Consent gate first: rejecting here must not burn the OTP, so
    // ticking the box and retrying with the same code still works.
    if (consent !== true) {
        return c.json({ error: 'Please agree to the Terms of Service and Privacy Policy to create your account.' }, 400);
    }
    const extractedRoll = extractRollFromEmail(email);
    const now = Date.now();

    // Only a code issued for registration (bound to no account yet)
    // can create the account; a reset/change code for the same
    // email does not verify here and is not burned by trying.
    if (!(await verifyOtp(c.env.gpa_db, { email, otp, purpose: 'register', userId: null }))) {
        return c.json({ error: 'Invalid or expired verification code. Please request a new code.' }, 400);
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
        // The OTP row was already consumed atomically by verifyOtp.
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
    // Passwords are capped at 128 when set; capping here too stops
    // a huge password forcing an expensive hash on every guess.
    password: z.string().min(1).max(128),
});

type LoginUserRow = UserRow & { password_hash: string | null; salt: string | null };
async function findUserByEmail(db: D1Database, email: string): Promise<LoginUserRow | null> {
    return db
        .prepare('SELECT id, name, roll, email, program, semester, section, password_hash, salt FROM users WHERE LOWER(email) = ?')
        .bind(email)
        .first<LoginUserRow>();
}
async function findUserByRoll(db: D1Database, roll: string): Promise<LoginUserRow | null> {
    return db
        .prepare('SELECT id, name, roll, email, program, semester, section, password_hash, salt FROM users WHERE roll = ?')
        .bind(roll)
        .first<LoginUserRow>();
}

authRoutes.post('/api/auth/login', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid credentials' }, 400);

    const rawId = parsed.data.identifier.trim();
    const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';

    // Resolve the account across every spelling of the same login:
    // exact email, the roll inside a student email (any punctuation),
    // canonical Gmail variant, or a bare roll (any punctuation).
    // The throttle then keys on the resolved account, so all of
    // those spellings share one attempt budget per IP.
    let user: LoginUserRow | null = null;
    if (rawId.includes('@')) {
        const email = rawId.toLowerCase();
        user = await findUserByEmail(c.env.gpa_db, email);
        if (!user) {
            const roll = extractRollFromEmail(email);
            if (roll) user = await findUserByRoll(c.env.gpa_db, roll);
        }
        if (!user) {
            const canonical = canonicalEmail(email);
            if (canonical !== email) user = await findUserByEmail(c.env.gpa_db, canonical);
        }
    } else {
        user = await findUserByRoll(c.env.gpa_db, normalizeRoll(rawId));
    }

    const rateKey = user
        ? `user:${user.id}|${ip}`
        : `id:${canonicalIdentifier(rawId)}|${ip}`;
    // Claim the attempt slot before verifying the password, so a
    // parallel burst is bounded by the same cap as sequential tries.
    if (!(await claimLoginAttempt(c.env.gpa_db, rateKey))) {
        return c.json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
    }

    if (!user || !hasStoredPassword(user.password_hash) || !user.salt) {
        // Dummy verify so unknown accounts take the same time as wrong passwords.
        await verifyPassword(parsed.data.password, '00'.repeat(16), 'pbkdf2:100000:' + '00'.repeat(32));
        return c.json({ error: 'Invalid email/roll number or password' }, 401);
    }

    if (!(await verifyPassword(parsed.data.password, user.salt, user.password_hash))) {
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
    const user = await c.env.gpa_db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
        .bind(email)
        .first<{ id: string }>();

    // Only a reset code bound to this account verifies here. Check
    // the code before revealing whether the account exists: a
    // wrong-purpose code (e.g. a register code for an address with
    // no account yet) is simply invalid, and the attempt does not
    // burn that code's budget.
    if (!(await verifyOtp(c.env.gpa_db, { email, otp, purpose: 'reset', userId: user?.id ?? null }))) {
        return c.json({ error: 'Invalid or expired verification code.' }, 400);
    }
    if (!user) return c.json({ error: 'Account not found.' }, 404);

    const { hash, salt } = await hashPassword(newPassword);
    await c.env.gpa_db.batch([
        c.env.gpa_db
            .prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?')
            .bind(hash, salt, user.id),
        // Recovery revokes every session: whoever held an old
        // session (possibly the reason for the reset) is signed
        // out everywhere and must log in with the new password.
        // MCP tokens are deliberately NOT revoked here (owner
        // decision); they are managed from the token settings.
        c.env.gpa_db
            .prepare('DELETE FROM sessions WHERE user_id = ?')
            .bind(user.id),
        // A student who reset because login was throttled should
        // not stay locked out behind the old failure counter.
        c.env.gpa_db
            .prepare('DELETE FROM login_attempts WHERE key LIKE ?')
            .bind(`user:${user.id}|%`),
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


// Re-authentication for sensitive account changes (email change,
// account deletion). A stolen session alone is not enough: the
// request must also prove the current password, or a fresh code
// sent to the email already on the account (the only option for
// Google-only accounts with no password). Returns an error message
// to send back, or null when re-authentication passed. `otpPurpose`
// names which code the client should have requested.
type ReauthError = { error: string; status: 400 | 401 | 429 };
// Password guesses at re-authentication get the same atomic budget
// as login (10 per account per IP per 15 minutes, claimed before
// verifying, cleared on success): a stolen session must not be an
// unlimited password oracle. OTP proofs already have their own
// 5-guess budget in verifyOtp.
async function claimReauthAttempt(c: Context<AppContext>, userId: string): Promise<string | null> {
    const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
    const key = `reauth:${userId}|${ip}`;
    return (await claimLoginAttempt(c.env.gpa_db, key)) ? key : null;
}
async function reauthenticate(
    c: Context<AppContext>,
    account: { id: string; email: string | null; password_hash: string | null; salt: string | null },
    proof: { currentPassword?: string; otp?: string },
    otpPurpose: 'confirm-email-change' | 'delete-account',
): Promise<ReauthError | null> {
    if (proof.currentPassword) {
        if (!hasStoredPassword(account.password_hash) || !account.salt) {
            return { error: 'This account has no password. Enter the code sent to your current email instead.', status: 401 };
        }
        const key = await claimReauthAttempt(c, account.id);
        if (!key) return { error: 'Too many failed attempts. Try again in 15 minutes.', status: 429 };
        const matches = await verifyPassword(proof.currentPassword, account.salt, account.password_hash);
        if (!matches) return { error: 'Current password is incorrect.', status: 401 };
        await clearLoginFailures(c.env.gpa_db, key);
        return null;
    }
    if (proof.otp) {
        if (!account.email) return { error: 'Add an email address to this account first.', status: 401 };
        const ok = await verifyOtp(c.env.gpa_db, {
            email: account.email.toLowerCase(),
            otp: proof.otp,
            purpose: otpPurpose,
            userId: account.id,
        });
        return ok ? null : { error: 'Invalid or expired verification code. Request a new code.', status: 401 };
    }
    return {
        error: hasStoredPassword(account.password_hash)
            ? 'Enter your current password to confirm this change.'
            : 'Enter the code sent to your current email to confirm this change.',
        status: 401,
    };
}

authRoutes.delete('/api/account', async (c) => {
    const user = c.get('user');
    await ensureAuthTables(c.env.gpa_db);
    const accountRow = await c.env.gpa_db
        .prepare('SELECT email, password_hash, salt FROM users WHERE id = ?')
        .bind(user.id)
        .first<{ email: string | null; password_hash: string | null; salt: string | null }>();
    if (!accountRow) return c.json({ error: 'Account not found.' }, 404);
    // Old logic: only password accounts confirmed anything; a
    // Google-only account could be deleted with the session alone.
    // Now every account re-authenticates — current password, or a
    // 'delete-account' code sent to the current email.
    const body = await c.req.json().catch(() => null) as { currentPassword?: string; otp?: string } | null;
    const proof = {
        currentPassword: typeof body?.currentPassword === 'string' && body.currentPassword.length <= 128
            ? body.currentPassword : undefined,
        otp: typeof body?.otp === 'string' && /^\d{6}$/.test(body.otp.trim()) ? body.otp.trim() : undefined,
    };
    const reauthError = await reauthenticate(
        c,
        { id: user.id, ...accountRow },
        proof,
        'delete-account',
    );
    if (reauthError) return c.json({ error: reauthError.error }, reauthError.status);

    // Deletion matrix, explicit per table and independent of FK
    // cascades (migration-created tables cascade, runtime-created
    // ones do not — relying on either orphans personal data or
    // deletes shared section content):
    // - Personal rows are deleted: GPA, preferences, sessions,
    //   personal tasks/tags, task done marks, study plans + items,
    //   saved papers, hidden/removed courses, routine overrides,
    //   MCP tokens/activity, messages, OTP codes, login counters,
    //   CR application(s) and their screenshot objects, and CR
    //   permissions (by user id AND by email, so re-registering
    //   with the same email inherits no CR authority).
    // - Shared section content stays ownerless (creator set to
    //   null, never cascade-deleted): section deadlines, section
    //   tags, makeup classes, class exceptions. The next CR or the
    //   owner can still edit them by section rights.
    // - Course materials stay: they are not bound to an account
    //   (uploader_id is nulled below, the material and its B2 file
    //   remain for every student). Only the student's own
    //   recently-opened rows are personal and deleted.
    // - Shared catalogue/timetable/exam/paper tables have no
    //   per-user rows and are untouched. otp_send_limits keeps the
    //   email's daily cap so delete-and-recreate cannot spam codes.
    // - Owner authority comes from the ADMIN_EMAILS env var, not
    //   the database: deleting that account does not revoke it.
    //   Re-registering with an ADMIN_EMAILS address is owner again
    //   until the address is removed from the env var.
    const db = c.env.gpa_db;
    const email = (accountRow.email ?? user.email ?? '').toLowerCase();
    // Section deadlines/tags need a nullable creator before they
    // can be left ownerless (one-time rebuild on old schemas).
    await ensureTasksSchema(db);
    const tableRows = await db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all<{ name: string }>();
    const tables = new Set((tableRows.results ?? []).map((row) => row.name));

    // CR screenshot objects first: if KV deletion fails, abort
    // with the account intact so the student can retry, instead
    // of deleting the account and orphaning verification images.
    if (tables.has('cr_applications') && c.env.PAPERS) {
        const applications = await db
            .prepare('SELECT id, screenshots FROM cr_applications WHERE user_id = ? OR LOWER(email) = ?')
            .bind(user.id, email)
            .all<{ id: number; screenshots: string | null }>();
        const keys = new Set<string>();
        for (const application of applications.results ?? []) {
            try {
                const stored: unknown = application.screenshots ? JSON.parse(application.screenshots) : [];
                if (Array.isArray(stored)) {
                    for (const key of stored) if (typeof key === 'string') keys.add(key);
                }
            } catch { /* fall through to the prefix listing */ }
            // Stored keys can be missing (upload interrupted); the
            // application id prefix is the authoritative sweep.
            const listed = await c.env.PAPERS.list({ prefix: `cr-verify/${application.id}/` })
                .catch(() => null);
            if (!listed) {
                return c.json({ error: 'Could not delete verification screenshots. Please retry.' }, 502);
            }
            for (const object of listed?.keys ?? []) keys.add(object.name);
        }
        try {
            await Promise.all([...keys].map((key) => c.env.PAPERS!.delete(key)));
        } catch {
            return c.json({ error: 'Could not delete verification screenshots. Please retry.' }, 502);
        }
    }

    const statements: D1PreparedStatement[] = [];
    const add = (table: string, sql: string, ...binds: unknown[]) => {
        if (tables.has(table)) statements.push(db.prepare(sql).bind(...binds));
    };
    // Shared section content: ownerless, not deleted.
    add('tasks', "UPDATE tasks SET created_by = NULL WHERE scope = 'section' AND created_by = ?", user.id);
    add('task_tags', "UPDATE task_tags SET created_by = NULL WHERE scope = 'section' AND created_by = ?", user.id);
    add('makeup_classes', 'UPDATE makeup_classes SET created_by = NULL WHERE created_by = ?', user.id);
    add('class_exceptions', 'UPDATE class_exceptions SET created_by = NULL WHERE created_by = ?', user.id);
    // Personal rows.
    add('study_plan_items', 'DELETE FROM study_plan_items WHERE plan_id IN (SELECT id FROM study_plans WHERE user_id = ?)', user.id);
    add('study_plans', 'DELETE FROM study_plans WHERE user_id = ?', user.id);
    add('task_done', 'DELETE FROM task_done WHERE user_id = ?', user.id);
    add('tasks', "DELETE FROM tasks WHERE scope = 'personal' AND created_by = ?", user.id);
    add('task_tags', "DELETE FROM task_tags WHERE scope = 'personal' AND created_by = ?", user.id);
    add('user_saved_papers', 'DELETE FROM user_saved_papers WHERE user_id = ?', user.id);
    add('user_paper_opens', 'DELETE FROM user_paper_opens WHERE user_id = ?', user.id);
    add('user_saved_materials', 'DELETE FROM user_saved_materials WHERE user_id = ?', user.id);
    add('user_recent_files', 'DELETE FROM user_recent_files WHERE user_id = ?', user.id);
    add('course_materials', 'UPDATE course_materials SET uploader_id = NULL WHERE uploader_id = ?', user.id);
    add('user_hidden_courses', 'DELETE FROM user_hidden_courses WHERE user_id = ?', user.id);
    add('user_removed_courses', 'DELETE FROM user_removed_courses WHERE user_id = ?', user.id);
    add('user_routine_overrides', 'DELETE FROM user_routine_overrides WHERE user_id = ?', user.id);
    add('user_preferences', 'DELETE FROM user_preferences WHERE user_id = ?', user.id);
    add('user_nav_tabs', 'DELETE FROM user_nav_tabs WHERE user_id = ?', user.id);
    add('marks', 'DELETE FROM marks WHERE user_id = ?', user.id);
    add('courses', 'DELETE FROM courses WHERE user_id = ?', user.id);
    add('semesters', 'DELETE FROM semesters WHERE user_id = ?', user.id);
    add('grade_scale', 'DELETE FROM grade_scale WHERE user_id = ?', user.id);
    add('previous_semesters', 'DELETE FROM previous_semesters WHERE user_id = ?', user.id);
    add('mcp_activity', 'DELETE FROM mcp_activity WHERE user_id = ?', user.id);
    add('mcp_tokens', 'DELETE FROM mcp_tokens WHERE user_id = ?', user.id);
    add('cr_applications', 'DELETE FROM cr_applications WHERE user_id = ? OR LOWER(email) = ?', user.id, email);
    add('cr_permissions', 'DELETE FROM cr_permissions WHERE user_id = ? OR LOWER(email) = ?', user.id, email);
    add('otp_codes', 'DELETE FROM otp_codes WHERE user_id = ? OR email = ?', user.id, email);
    add('login_attempts', 'DELETE FROM login_attempts WHERE key LIKE ?', `user:${user.id}|%`);
    add('messages', 'DELETE FROM messages WHERE user_id = ? OR LOWER(email) = ?', user.id, email);
    add('sessions', 'DELETE FROM sessions WHERE user_id = ?', user.id);
    statements.push(db.prepare('DELETE FROM users WHERE id = ?').bind(user.id));
    await db.batch(statements);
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

authRoutes.get('/api/auth/me', (c) => {
    return c.json({ user: c.get('user') });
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
    email: z.string().trim().toLowerCase().max(150).email(),
    otp: z.string().trim().regex(/^\d{6}$/),
    // Re-authentication: current password, or a
    // 'confirm-email-change' code sent to the CURRENT address.
    // The `otp` above only proves control of the NEW address.
    currentPassword: z.string().min(1).max(128).optional(),
    currentEmailOtp: z.string().trim().regex(/^\d{6}$/).optional(),
});

authRoutes.put('/api/auth/email', async (c) => {
    const parsed = changeEmailSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Enter a valid email address and 6-digit code.' }, 400);

    const user = c.get('user');
    const { email, otp, currentPassword, currentEmailOtp } = parsed.data;
    if (email === user.email?.toLowerCase()) {
        return c.json({ error: 'Enter a different email address.' }, 400);
    }

    const account = await c.env.gpa_db
        .prepare('SELECT email, password_hash, salt FROM users WHERE id = ?')
        .bind(user.id)
        .first<{ email: string | null; password_hash: string | null; salt: string | null }>();
    if (!account) return c.json({ error: 'User not found.' }, 404);

    const existing = await c.env.gpa_db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id <> ?')
        .bind(email, user.id)
        .first();
    if (existing) {
        return c.json({ error: 'This email is already associated with another account' }, 409);
    }

    // Identity first, so a wrong password does not burn the
    // new-address code's guess budget.
    const reauthError = await reauthenticate(
        c,
        { id: user.id, ...account },
        { currentPassword, otp: currentEmailOtp },
        'confirm-email-change',
    );
    if (reauthError) return c.json({ error: reauthError.error }, reauthError.status);

    if (!(await verifyOtp(c.env.gpa_db, { email, otp, purpose: 'change-email', userId: user.id }))) {
        return c.json({ error: 'Invalid or expired verification code. Request a new code.' }, 400);
    }

    const currentSessionId = getCookie(c, 'session_id');
    await c.env.gpa_db.batch([
        c.env.gpa_db
            .prepare('UPDATE users SET email = ? WHERE id = ?')
            .bind(email, user.id),
        // Other sessions are signed out: an email change is exactly
        // the moment a stolen session would try to lock the owner
        // out. The session making the change stays signed in.
        c.env.gpa_db
            .prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?')
            .bind(user.id, currentSessionId || ''),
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
    otp: z.string().trim().regex(/^\d{6}$/),
    newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(128),
});

// First password for a Google-only account. Requires a
// 'set-password' code sent to the current email, bound to this
// account — a session alone must not be enough to plant a password
// the owner does not know. Old logic: POST /api/auth/set-password
// accepted { newPassword } with only the session, bypassing the
// OTP check the PUT route already had; both routes now share this
// handler and contract { otp, newPassword }.
async function setFirstPassword(c: Context<AppContext>) {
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
    if (!(await verifyOtp(c.env.gpa_db, { email, otp: parsed.data.otp, purpose: 'set-password', userId: c.get('user').id }))) {
        return c.json({ error: 'Invalid or expired verification code. Request a new code.' }, 400);
    }

    const { hash, salt } = await hashPassword(parsed.data.newPassword);
    const currentSessionId = getCookie(c, 'session_id');
    const results = await c.env.gpa_db.batch([
        c.env.gpa_db
            .prepare("UPDATE users SET password_hash = ?, salt = ? WHERE id = ? AND (password_hash IS NULL OR password_hash = '')")
            .bind(hash, salt, c.get('user').id),
        // Other sessions sign out, same as a password change.
        c.env.gpa_db
            .prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?')
            .bind(c.get('user').id, currentSessionId || ''),
    ]);
    if (!results[0].meta.changes) {
        return c.json({ error: 'A password is already set. Use your current password to change it.' }, 409);
    }
    return c.json({ ok: true });
}

authRoutes.put('/api/auth/password/set', setFirstPassword);
authRoutes.post('/api/auth/set-password', setFirstPassword);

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

    const section = parsed.data.section ? parsed.data.section.trim().toUpperCase() : null;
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
        currentPassword: z.string().min(1).max(128),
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

    const reauthKey = await claimReauthAttempt(c, user.id);
    if (!reauthKey) return c.json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
    const currentHashMatches = await verifyPassword(parsed.data.currentPassword, dbUser.salt, dbUser.password_hash);
    if (!currentHashMatches) return c.json({ error: 'Current password is incorrect' }, 400);
    await clearLoginFailures(c.env.gpa_db, reauthKey);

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
