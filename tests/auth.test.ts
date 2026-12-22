import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { authRoutes } from '../src/worker/routes/auth.ts';
import { paperRoutes } from '../src/worker/routes/papers.ts';
import { requireAuth } from '../src/worker/middleware/auth.ts';
import {
  PBKDF2_ITERATIONS,
  generateOtp,
  hashOtp,
  hashPassword,
  verifyPassword,
  verifyTurnstile,
} from '../src/worker/utils/crypto.ts';

// ---------------------------------------------------------------------------
// In-memory D1 stand-in covering exactly the statements the auth routes,
// auth middleware and saved-papers routes issue. Rows are plain objects;
// unknown statements fail loudly so a new query can't silently pass.
// ---------------------------------------------------------------------------
function fakeDb() {
  const state = {
    users: [] as any[],
    sessions: [] as any[],
    otps: [] as any[], // { email, otp_hash, expires_at, attempts, purpose, user_id }
    loginAttempts: new Map<string, { failures: number; window_start: number }>(),
    otpSendLimits: new Map<string, { sends: number; window_start: number }>(),
    papers: [{ id: 7, course_code: 'CSC241', term: 'FA25', type: 'Final', title: 'OOP', size_bytes: 10, file_key: 'k7' }] as any[],
    savedPapers: [] as any[],
  };
  const byEmail = (email: string) =>
    state.users.find((u) => (u.email ?? '').toLowerCase() === String(email).toLowerCase()) ?? null;

  const stmt = (sqlRaw: string, args: any[] = []): any => {
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();
    return {
      bind: (...a: any[]) => stmt(sqlRaw, a),
      first: async () => {
        if (sql.includes('FROM sessions s JOIN users u')) {
          const s = state.sessions.find((x) => x.id === args[0]);
          if (!s) return null;
          const u = state.users.find((x) => x.id === s.user_id);
          return u ? { ...u, expires_at: s.expires_at } : null;
        }
        if (sql.startsWith('SELECT user_id FROM sessions')) {
          const s = state.sessions.find((x) => x.id === args[0] && x.expires_at > args[1]);
          return s ? { user_id: s.user_id } : null;
        }
        if (sql.includes('FROM login_attempts')) {
          const row = state.loginAttempts.get(args[0]);
          return row ? { ...row } : null;
        }
        if (sql.startsWith('UPDATE otp_codes SET attempts') && sql.includes('RETURNING')) {
          // Atomic attempt claim: increment only while email +
          // purpose + bound user match, unexpired, attempts left.
          const row = state.otps.find((o) => o.email === args[0] && o.purpose === args[1]
            && (args[2] === null ? o.user_id === null : o.user_id === args[3])
            && o.expires_at > args[4] && o.attempts < args[5]);
          if (!row) return null;
          row.attempts += 1;
          return { otp_hash: row.otp_hash, attempts: row.attempts };
        }
        if (sql.includes('FROM otp_codes')) {
          const row = state.otps.find((o) => o.email === args[0]);
          return row ? { ...row } : null;
        }
        if (sql.includes('FROM user_saved_papers')) {
          return state.savedPapers.find((r) => r.user_id === args[0] && r.paper_id === args[1]) ?? null;
        }
        if (sql.startsWith('SELECT id FROM papers')) {
          return state.papers.find((p) => p.id === args[0]) ?? null;
        }
        if (sql.includes('FROM users')) {
          if (sql.includes('google_sub = ?')) return state.users.find((u) => u.google_sub === args[0]) ?? null;
          if (sql.includes('LOWER(email) = ? OR')) {
            return byEmail(args[0]) ?? (args[1] ? state.users.find((u) => u.roll === args[2]) ?? null : null);
          }
          if (sql.includes('LOWER(email) = ? AND id <> ?')) {
            const u = byEmail(args[0]);
            return u && u.id !== args[1] ? u : null;
          }
          if (sql.includes('LOWER(email) = ?')) return byEmail(args[0]);
          if (sql.includes('roll = ?')) return state.users.find((u) => u.roll === args[0]) ?? null;
          if (sql.includes('WHERE id = ?')) return state.users.find((u) => u.id === args[0]) ?? null;
        }
        throw new Error(`fakeDb first() unhandled: ${sql}`);
      },
      all: async () => {
        if (sql.startsWith('PRAGMA table_info')) {
          return { results: [{ name: 'created_by', notnull: 0 }] };
        }
        if (sql.includes('FROM sqlite_master')) {
          return { results: [
            'users', 'sessions', 'otp_codes', 'login_attempts', 'messages',
            'user_preferences', 'user_nav_tabs', 'marks', 'courses', 'semesters',
            'grade_scale', 'previous_semesters', 'user_removed_courses',
            'user_hidden_courses', 'user_routine_overrides', 'user_saved_papers',
            'tasks', 'task_tags', 'task_done', 'study_plans', 'study_plan_items',
            'makeup_classes', 'class_exceptions', 'mcp_tokens', 'mcp_activity',
            'cr_applications', 'cr_permissions',
          ].map((name) => ({ name })) };
        }
        if (sql.includes('FROM cr_applications')) return { results: [] };
        if (sql.includes('SELECT DISTINCT program')) return { results: [{ program: 'BCS' }] };
        if (sql.startsWith('SELECT code FROM programs')) return { results: [{ code: 'BCS' }] };
        if (sql.includes('GROUP BY course_code')) {
          return { results: [{ course_code: 'CSC241', n: state.papers.length }] };
        }
        if (sql.includes('FROM user_saved_papers')) {
          return { results: state.savedPapers.filter((r) => r.user_id === args[0]) };
        }
        if (sql.includes('FROM papers WHERE course_code IN')) return { results: state.papers };
        throw new Error(`fakeDb all() unhandled: ${sql}`);
      },
      run: async () => {
        let changes = 1;
        if (sql.startsWith('ALTER TABLE') || sql.startsWith('CREATE TABLE')
          || sql.startsWith('CREATE INDEX') || sql.startsWith('CREATE UNIQUE INDEX')
          || sql.startsWith('PRAGMA')) {
          // runtime table/column guards: no-op
        } else if (sql.startsWith('INSERT INTO users')) {
          const cols = sql.match(/\(([^)]+)\)/)![1].split(',').map((s) => s.trim());
          const row: any = { program: null, semester: null, section: null, google_sub: null };
          cols.forEach((col, i) => { row[col] = args[i]; });
          state.users.push(row);
        } else if (sql.startsWith('INSERT INTO sessions')) {
          state.sessions.push({ id: args[0], user_id: args[1], expires_at: args[2] });
        } else if (sql.startsWith('INSERT INTO otp_codes')) {
          // Conditional upsert: replace only when the previous code
          // is at least a minute old (expires_at <= threshold arg).
          const [email, otp_hash, expires_at, purpose, user_id, threshold] = args;
          const row = state.otps.find((o) => o.email === email);
          if (!row) {
            state.otps.push({ email, otp_hash, expires_at, attempts: 0, purpose, user_id });
          } else if (row.expires_at <= threshold) {
            Object.assign(row, { otp_hash, expires_at, attempts: 0, purpose, user_id });
          } else {
            changes = 0;
          }
        } else if (sql.startsWith('INSERT INTO otp_send_limits')) {
          const [key, now] = args;
          const windowMs = args[3]; const cap = args[9];
          const row = state.otpSendLimits.get(key);
          if (!row || now - row.window_start > windowMs) {
            state.otpSendLimits.set(key, { sends: 1, window_start: now });
          } else if (row.sends < cap) {
            row.sends += 1;
          } else {
            changes = 0;
          }
        } else if (sql.startsWith('UPDATE otp_send_limits SET sends = sends - 1')) {
          const row = state.otpSendLimits.get(args[0]);
          if (row && row.sends > 0) row.sends -= 1; else changes = 0;
        } else if (sql.startsWith('INSERT INTO login_attempts')) {
          // Atomic attempt claim (pre-verify): cap is args[9].
          const [key, now] = args;
          const windowMs = args[3]; const cap = args[9];
          const row = state.loginAttempts.get(key);
          if (!row || now - row.window_start > windowMs) {
            state.loginAttempts.set(key, { failures: 1, window_start: now });
          } else if (row.failures < cap) {
            row.failures += 1;
          } else {
            changes = 0;
          }
        } else if (sql.startsWith('DELETE FROM otp_codes WHERE email = ? AND otp_hash = ?')) {
          const before = state.otps.length;
          state.otps = state.otps.filter((o) => !(o.email === args[0] && o.otp_hash === args[1]));
          changes = before - state.otps.length;
        } else if (sql.startsWith('DELETE FROM otp_codes WHERE user_id = ?')) {
          state.otps = state.otps.filter((o) => !(o.user_id === args[0] || o.email === args[1]));
        } else if (sql.startsWith('DELETE FROM otp_codes')) {
          state.otps = state.otps.filter((o) => o.email !== args[0]);
        } else if (sql.startsWith('DELETE FROM login_attempts WHERE key LIKE')) {
          const prefix = String(args[0]).replace(/%$/, '');
          for (const key of [...state.loginAttempts.keys()]) {
            if (key.startsWith(prefix)) state.loginAttempts.delete(key);
          }
        } else if (sql.startsWith('DELETE FROM login_attempts')) {
          state.loginAttempts.delete(args[0]);
        } else if (sql.startsWith('DELETE FROM sessions WHERE id')) {
          state.sessions = state.sessions.filter((s) => s.id !== args[0]);
        } else if (sql.startsWith('DELETE FROM sessions WHERE user_id = ? AND id <>')) {
          state.sessions = state.sessions.filter((s) => !(s.user_id === args[0] && s.id !== args[1]));
        } else if (sql.startsWith('DELETE FROM sessions WHERE user_id')) {
          state.sessions = state.sessions.filter((s) => s.user_id !== args[0]);
        } else if (sql.startsWith('UPDATE users SET password_hash')) {
          const u = state.users.find((x) => x.id === args[2]);
          if (!u || (sql.includes('password_hash IS NULL') && u.password_hash)) changes = 0;
          else { u.password_hash = args[0]; u.salt = args[1]; }
        } else if (sql.startsWith('UPDATE users SET google_sub')) {
          const u = state.users.find((x) => x.id === args[1]);
          if (!u || u.google_sub) changes = 0; else u.google_sub = args[0];
        } else if (sql.startsWith('UPDATE users SET email')) {
          const u = state.users.find((x) => x.id === args[1]);
          if (u) u.email = args[0]; else changes = 0;
        } else if (sql.startsWith('UPDATE users SET name')) {
          const u = state.users.find((x) => x.id === args[1]);
          if (u) u.name = args[0]; else changes = 0;
        } else if (sql.startsWith('UPDATE users SET program')) {
          const u = state.users.find((x) => x.id === args[3]);
          if (u) { u.program = args[0]; u.semester = args[1]; u.section = args[2]; } else changes = 0;
        } else if (sql.startsWith('INSERT OR IGNORE INTO user_saved_papers')) {
          if (!state.savedPapers.some((r) => r.user_id === args[0] && r.paper_id === args[1])) {
            state.savedPapers.push({ user_id: args[0], paper_id: args[1], created_at: args[2] });
          }
        } else if (sql.startsWith('DELETE FROM user_saved_papers')) {
          state.savedPapers = state.savedPapers.filter((r) => !(r.user_id === args[0]
            && (args[1] === undefined || r.paper_id === args[1])));
        } else if (sql.startsWith('DELETE FROM users WHERE id')) {
          state.users = state.users.filter((u) => u.id !== args[0]);
        } else if (sql.startsWith('UPDATE') && sql.includes('SET created_by = NULL')) {
          // account deletion leaves shared section content ownerless;
          // those tables aren't modeled here (see round3 real-SQLite tests)
        } else if (sql.startsWith('DELETE FROM')) {
          // account-deletion matrix tables we don't model
        } else {
          throw new Error(`fakeDb run() unhandled: ${sql}`);
        }
        return { meta: { changes, last_row_id: 1 } };
      },
    };
  };
  const db = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
  return { db, state };
}

// App assembled like src/worker/index.ts (auth middleware in front).
function makeApp() {
  const app = new Hono<any>();
  app.use('/api/*', requireAuth);
  app.route('/', authRoutes);
  app.route('/', paperRoutes);
  return app;
}
const envFor = (db: any, extra: any = {}) => ({
  gpa_db: db,
  TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
  BREVO_API_KEY: 'test-brevo-key',
  BREVO_SENDER_EMAIL: 'sender@x.test',
  GOOGLE_CLIENT_ID: 'test-google-client',
  GOOGLE_CLIENT_SECRET: 'test-google-secret',
  ...extra,
});

// Mock outbound fetch: Turnstile, Brevo (captures the OTP), Google.
function mockFetch(opts: { turnstile?: boolean; brevoOk?: boolean; googleProfile?: any; googleTokenOk?: boolean } = {}) {
  const sent: { to: string; otp: string }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) {
      return Response.json({ success: opts.turnstile !== false });
    }
    if (u.includes('api.brevo.com')) {
      const body = JSON.parse(init.body);
      const otp = /letter-spacing[^>]*>\s*(\d{6})/.exec(body.htmlContent)?.[1] ?? '';
      sent.push({ to: body.to[0].email, otp });
      return new Response(null, { status: opts.brevoOk === false ? 500 : 201 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return opts.googleTokenOk === false
        ? new Response(null, { status: 400 })
        : Response.json({ access_token: 'test-access-token' });
    }
    if (u.includes('openidconnect.googleapis.com')) {
      return Response.json(opts.googleProfile ?? {
        sub: 'google-sub-1', email: 'guser@x.test', email_verified: true, name: 'G User',
      });
    }
    throw new Error(`mockFetch unhandled: ${u}`);
  }) as typeof fetch;
  return { sent, restore: () => { globalThis.fetch = original; } };
}

const BASE = 'https://studenthub.test';
async function call(app: any, db: any, method: string, path: string, body?: any, cookie?: string, envExtra?: any) {
  return app.request(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }, envFor(db, envExtra));
}
const sessionCookie = (res: Response) => {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = /session_id=([^;]+)/.exec(raw);
  return match ? `session_id=${match[1]}` : null;
};

async function seedUser(state: any, overrides: any = {}) {
  const { hash, salt } = await hashPassword(overrides.password ?? 'correct-horse-1');
  const user = {
    id: 'u1', name: 'Test User', roll: 'SP26-BCS-114', email: 'user@x.test',
    password_hash: hash, salt, created_at: Date.now(),
    program: 'BCS', semester: 2, section: '2B', google_sub: null,
    ...overrides,
  };
  delete user.password;
  state.users.push(user);
  return user;
}
async function seedOtp(state: any, email: string, otp = '123456', expiresInMs = 15 * 60_000, purpose = 'register', userId: string | null = null) {
  state.otps.push({
    email,
    otp_hash: await hashOtp(email, otp, purpose, userId),
    expires_at: Date.now() + expiresInMs,
    attempts: 0,
    purpose,
    user_id: userId,
  });
  return otp;
}

// --- Password hashing -------------------------------------------------------

test('hashPassword: versioned pbkdf2 format, 16-byte salt, unique salts', async () => {
  const a = await hashPassword('correct-horse-1');
  const b = await hashPassword('correct-horse-1');
  assert.match(a.hash, new RegExp(`^pbkdf2:${PBKDF2_ITERATIONS}:[0-9a-f]{64}$`));
  assert.match(a.salt, /^[0-9a-f]{32}$/);
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.hash, b.hash);
  assert.equal(PBKDF2_ITERATIONS, 100_000);
});

test('verifyPassword: correct passes, wrong/null/legacy handled', async () => {
  const { hash, salt } = await hashPassword('correct-horse-1');
  assert.equal(await verifyPassword('correct-horse-1', salt, hash), true);
  assert.equal(await verifyPassword('wrong-password', salt, hash), false);
  assert.equal(await verifyPassword('correct-horse-1', salt, null), false);
  assert.equal(await verifyPassword('correct-horse-1', salt, ''), false);
  // Legacy unversioned plain-hex hash at 100k iterations still verifies.
  const legacy = hash.replace(`pbkdf2:${PBKDF2_ITERATIONS}:`, '');
  assert.equal(await verifyPassword('correct-horse-1', salt, legacy), true);
  assert.equal(await verifyPassword('wrong-password', salt, legacy), false);
  // A hash recorded with a different iteration count verifies at that count.
  const low = await hashPassword('correct-horse-1', salt, 1_000);
  assert.match(low.hash, /^pbkdf2:1000:/);
  assert.equal(await verifyPassword('correct-horse-1', salt, low.hash), true);
});

test('generateOtp is always 6 digits; hashOtp is email-bound', async () => {
  for (let i = 0; i < 50; i++) assert.match(generateOtp(), /^\d{6}$/);
  assert.notEqual(await hashOtp('a@x.test', '123456'), await hashOtp('b@x.test', '123456'));
  // Purpose and bound user are part of the hash material.
  assert.notEqual(
    await hashOtp('a@x.test', '123456', 'register', null),
    await hashOtp('a@x.test', '123456', 'reset', null),
  );
  assert.notEqual(
    await hashOtp('a@x.test', '123456', 'reset', 'u1'),
    await hashOtp('a@x.test', '123456', 'reset', 'u2'),
  );
  assert.equal(await hashOtp('A@x.test', '123456'), await hashOtp('a@x.test', '123456'));
});

// --- Register ---------------------------------------------------------------

test('register end-to-end: send-otp captures code, register creates user+session, OTP consumed', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const mock = mockFetch();
  try {
    const send = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'New@X.test', purpose: 'register', turnstileToken: 't' });
    assert.equal(send.status, 200, await send.text());
    assert.equal(mock.sent.length, 1);
    assert.equal(mock.sent[0].to, 'new@x.test');
    assert.match(mock.sent[0].otp, /^\d{6}$/);
    // Stored OTP is hashed, never plaintext.
    assert.equal(state.otps.length, 1);
    assert.notEqual(state.otps[0].otp_hash, mock.sent[0].otp);
    assert.equal(state.otps[0].purpose, 'register');
    assert.equal(state.otps[0].user_id, null);

    const res = await call(app, db, 'POST', '/api/auth/register', {
      name: 'New User', email: 'new@x.test', otp: mock.sent[0].otp, password: 'correct-horse-1', consent: true,
    });
    assert.equal(res.status, 201, await res.clone().text());
    const cookie = sessionCookie(res);
    assert.ok(cookie, 'session cookie set');
    const rawCookie = res.headers.get('set-cookie') ?? '';
    assert.match(rawCookie, /HttpOnly/i);
    assert.match(rawCookie, /Secure/i); // https request
    assert.match(rawCookie, /SameSite=Lax/i);
    assert.match(rawCookie, /Max-Age=2592000/); // 30 days
    assert.equal(state.users.length, 1);
    assert.match(state.users[0].password_hash, /^pbkdf2:100000:[0-9a-f]{64}$/);
    assert.equal(state.sessions.length, 1);
    assert.ok(state.sessions[0].expires_at > Date.now() + 29 * 24 * 3600_000);
    assert.equal(state.otps.length, 0, 'OTP deleted after use');

    const me = await call(app, db, 'GET', '/api/auth/me', undefined, cookie!);
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.email, 'new@x.test');
  } finally { mock.restore(); }
});

test('register rejects wrong OTP, expired OTP and duplicate email', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedOtp(state, 'dup@x.test');
  const wrong = await call(app, db, 'POST', '/api/auth/register', {
    name: 'Dup', email: 'dup@x.test', otp: '000000', password: 'correct-horse-1', consent: true,
  });
  assert.equal(wrong.status, 400);

  await seedUser(state, { email: 'dup@x.test' });
  const dup = await call(app, db, 'POST', '/api/auth/register', {
    name: 'Dup', email: 'dup@x.test', otp: '123456', password: 'correct-horse-1', consent: true,
  });
  assert.equal(dup.status, 409);
  assert.equal(state.otps.length, 0, 'correct code is consumed even when registration then conflicts');

  await seedOtp(state, 'other@x.test', '123456', -1);
  const expired = await call(app, db, 'POST', '/api/auth/register', {
    name: 'Dup', email: 'other@x.test', otp: '123456', password: 'correct-horse-1', consent: true,
  });
  assert.equal(expired.status, 400);
});

test('register validation caps: short/long password, long name, bad email, OTP length', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const base = { name: 'Ok Name', email: 'v@x.test', otp: '123456', password: 'correct-horse-1', consent: true };
  for (const body of [
    { ...base, password: 'short' },
    { ...base, password: 'x'.repeat(129) },
    { ...base, name: 'x'.repeat(101) },
    { ...base, name: '' },
    { ...base, email: 'not-an-email' },
    { ...base, otp: '12345' },
    { ...base, otp: '1234567' },
  ]) {
    const res = await call(app, db, 'POST', '/api/auth/register', body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 60));
  }
});

// --- Send OTP ---------------------------------------------------------------

test('send-otp: Turnstile failure, honeypot, invalid email, duplicate, resend throttle', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);

  let mock = mockFetch({ turnstile: false });
  try {
    const res = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'a@x.test', purpose: 'register', turnstileToken: 'bad' });
    assert.equal(res.status, 400);
    assert.equal(state.otps.length, 0);
  } finally { mock.restore(); }

  mock = mockFetch();
  try {
    // Honeypot filled: fake success, nothing sent or stored.
    const honey = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'a@x.test', purpose: 'register', company_url: 'spam' });
    assert.equal(honey.status, 200);
    assert.equal(mock.sent.length, 0);
    assert.equal(state.otps.length, 0);

    const invalid = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'nope', purpose: 'register', turnstileToken: 't' });
    assert.equal(invalid.status, 400);

    const dup = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'user@x.test', purpose: 'register', turnstileToken: 't' });
    assert.equal(dup.status, 409);

    const first = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'fresh@x.test', purpose: 'register', turnstileToken: 't' });
    assert.equal(first.status, 200);
    const again = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'fresh@x.test', purpose: 'register', turnstileToken: 't' });
    assert.equal(again.status, 429, 'resend within 1 minute throttled');

    const resetUnknown = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'ghost@x.test', purpose: 'reset', turnstileToken: 't' });
    assert.equal(resetUnknown.status, 404);
  } finally { mock.restore(); }
});

test('send-otp fails closed when Turnstile secret is missing', async () => {
  assert.equal(await verifyTurnstile(undefined, 'token'), false);
  assert.equal(await verifyTurnstile('secret', undefined), false);
  const { db } = fakeDb();
  const res = await call(makeApp(), db, 'POST', '/api/auth/send-otp',
    { email: 'a@x.test', purpose: 'register', turnstileToken: 't' }, undefined,
    { TURNSTILE_SECRET_KEY: undefined });
  assert.equal(res.status, 400);
});

// --- OTP attempts limit -----------------------------------------------------

test('OTP: 4 wrong guesses keep code alive, 5th invalidates it', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  await seedOtp(state, 'user@x.test', '123456', 15 * 60_000, 'reset', 'u1');
  const attempt = (otp: string) => call(app, db, 'POST', '/api/auth/reset-password', {
    email: 'user@x.test', otp, newPassword: 'brand-new-pass-1',
  });
  for (let i = 0; i < 4; i++) assert.equal((await attempt('000000')).status, 400);
  assert.equal(state.otps.length, 1, 'code survives 4 wrong guesses');
  assert.equal((await attempt('000000')).status, 400);
  assert.equal(state.otps.length, 0, 'code invalidated at 5 wrong guesses');
  assert.equal((await attempt('123456')).status, 400, 'even the correct code is now dead');
});

// --- Login / logout / session ----------------------------------------------

test('login by email and by roll; wrong password and unknown user share one 401', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);

  const byEmail = await call(app, db, 'POST', '/api/auth/login', { identifier: 'USER@x.test', password: 'correct-horse-1' });
  assert.equal(byEmail.status, 200, await byEmail.clone().text());
  assert.ok(sessionCookie(byEmail));

  const byRoll = await call(app, db, 'POST', '/api/auth/login', { identifier: 'sp26-bcs-114', password: 'correct-horse-1' });
  assert.equal(byRoll.status, 200, await byRoll.clone().text());

  const wrong = await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'wrong-password' });
  assert.equal(wrong.status, 401);
  const unknown = await call(app, db, 'POST', '/api/auth/login', { identifier: 'ghost@x.test', password: 'wrong-password' });
  assert.equal(unknown.status, 401);
  assert.equal((await wrong.json()).error, (await unknown.json()).error, 'no account-enumeration difference');

  // Google-only account (no password) cannot password-login.
  await seedUser(state, { id: 'u2', email: 'gonly@x.test', roll: 'OAUTH-ABC', password_hash: '', salt: '' });
  const gonly = await call(app, db, 'POST', '/api/auth/login', { identifier: 'gonly@x.test', password: 'correct-horse-1' });
  assert.equal(gonly.status, 401);
});

test('login validation caps and rate limit after 10 failures', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  assert.equal((await call(app, db, 'POST', '/api/auth/login', { identifier: 'x'.repeat(151), password: 'p' })).status, 400);
  assert.equal((await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: '' })).status, 400);

  for (let i = 0; i < 10; i++) {
    const res = await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'wrong-password' });
    assert.equal(res.status, 401, `failure ${i + 1}`);
  }
  const limited = await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'correct-horse-1' });
  assert.equal(limited.status, 429, 'even correct password is rate-limited in the window');
});

test('successful login clears the failure counter', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  for (let i = 0; i < 3; i++) {
    await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'wrong-password' });
  }
  assert.equal(state.loginAttempts.size, 1);
  const ok = await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'correct-horse-1' });
  assert.equal(ok.status, 200);
  assert.equal(state.loginAttempts.size, 0);
});

test('protected route: guest 401, valid session 200, expired session 401 and row deleted', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  assert.equal((await call(app, db, 'GET', '/api/auth/me')).status, 401);
  assert.equal((await call(app, db, 'GET', '/api/auth/me', undefined, 'session_id=nope')).status, 401);

  state.sessions.push({ id: 'good-session', user_id: 'u1', expires_at: Date.now() + 60_000 });
  const me = await call(app, db, 'GET', '/api/auth/me', undefined, 'session_id=good-session');
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.id, 'u1');

  state.sessions.push({ id: 'old-session', user_id: 'u1', expires_at: Date.now() - 1 });
  const expired = await call(app, db, 'GET', '/api/auth/me', undefined, 'session_id=old-session');
  assert.equal(expired.status, 401);
  assert.equal(state.sessions.some((s) => s.id === 'old-session'), false, 'expired session row deleted');
});

test('logout deletes the session row and clears the cookie; guest logout still ok', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  const login = await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'correct-horse-1' });
  const cookie = sessionCookie(login)!;
  assert.equal(state.sessions.length, 1);
  const out = await call(app, db, 'POST', '/api/auth/logout', {}, cookie);
  assert.equal(out.status, 200);
  assert.equal(state.sessions.length, 0);
  assert.match(out.headers.get('set-cookie') ?? '', /session_id=;/);
  assert.equal((await call(app, db, 'GET', '/api/auth/me', undefined, cookie)).status, 401);
  assert.equal((await call(app, db, 'POST', '/api/auth/logout', {})).status, 200);
});

// --- Password reset ----------------------------------------------------------

test('reset-password: new password works, old fails, all sessions revoked', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.sessions.push({ id: 's1', user_id: 'u1', expires_at: Date.now() + 60_000 });
  await seedOtp(state, 'user@x.test', '654321', 15 * 60_000, 'reset', 'u1');

  const wrong = await call(app, db, 'POST', '/api/auth/reset-password', {
    email: 'user@x.test', otp: '000000', newPassword: 'brand-new-pass-1',
  });
  assert.equal(wrong.status, 400);

  const res = await call(app, db, 'POST', '/api/auth/reset-password', {
    email: 'user@x.test', otp: '654321', newPassword: 'brand-new-pass-1',
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(state.sessions.length, 0, 'sessions revoked on reset');
  assert.equal(state.otps.length, 0);
  assert.equal((await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'correct-horse-1' })).status, 401);
  assert.equal((await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'brand-new-pass-1' })).status, 200);
});

test('change password requires current password and revokes other sessions', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.sessions.push(
    { id: 'current', user_id: 'u1', expires_at: Date.now() + 60_000 },
    { id: 'other', user_id: 'u1', expires_at: Date.now() + 60_000 },
  );
  const bad = await call(app, db, 'PUT', '/api/auth/password',
    { currentPassword: 'wrong-password', newPassword: 'brand-new-pass-1' }, 'session_id=current');
  assert.equal(bad.status, 400);
  const ok = await call(app, db, 'PUT', '/api/auth/password',
    { currentPassword: 'correct-horse-1', newPassword: 'brand-new-pass-1' }, 'session_id=current');
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.deepEqual(state.sessions.map((s) => s.id), ['current']);
});

// --- Google OAuth (mocked fetch, no network) --------------------------------

test('google start: 503 unconfigured; otherwise 302 with state cookie and params', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const unconfigured = await call(app, db, 'GET', '/api/auth/google', undefined, undefined, { GOOGLE_CLIENT_ID: undefined });
  assert.equal(unconfigured.status, 503);

  const res = await call(app, db, 'GET', '/api/auth/google');
  assert.equal(res.status, 302);
  const location = new URL(res.headers.get('location')!);
  assert.equal(location.origin + location.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(location.searchParams.get('client_id'), 'test-google-client');
  assert.equal(location.searchParams.get('redirect_uri'), `${BASE}/api/auth/google/callback`);
  assert.equal(location.searchParams.get('scope'), 'openid email profile');
  const state = location.searchParams.get('state');
  assert.ok(state);
  assert.match(res.headers.get('set-cookie') ?? '', new RegExp(`google_oauth_state=${state}`));
  assert.match(res.headers.get('set-cookie') ?? '', /HttpOnly/i);
});

test('google callback: state mismatch and missing code rejected before any fetch', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const mismatch = await call(app, db, 'GET', '/api/auth/google/callback?state=abc&code=x', undefined, 'google_oauth_state=xyz');
  assert.equal(mismatch.status, 400);
  const noCookie = await call(app, db, 'GET', '/api/auth/google/callback?state=abc&code=x');
  assert.equal(noCookie.status, 400);
  const noCode = await call(app, db, 'GET', '/api/auth/google/callback?state=abc', undefined, 'google_oauth_state=abc');
  assert.equal(noCode.status, 400);
});

test('google callback: new user created with session; unverified email and token failure rejected', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  let mock = mockFetch();
  try {
    const res = await call(app, db, 'GET', '/api/auth/google/callback?state=abc&code=code1', undefined, 'google_oauth_state=abc');
    assert.equal(res.status, 302, await res.clone().text());
    assert.ok(sessionCookie(res));
    assert.equal(state.users.length, 1);
    assert.equal(state.users[0].email, 'guser@x.test');
    assert.equal(state.users[0].google_sub, 'google-sub-1');
    assert.equal(state.users[0].password_hash, '', 'google-only account has no password');
    assert.equal(state.sessions.length, 1);
  } finally { mock.restore(); }

  mock = mockFetch({ googleProfile: { sub: 's2', email: 'unv@x.test', email_verified: false } });
  try {
    const res = await call(app, db, 'GET', '/api/auth/google/callback?state=abc&code=code1', undefined, 'google_oauth_state=abc');
    assert.equal(res.status, 400);
    assert.equal(state.users.length, 1, 'no user created for unverified email');
  } finally { mock.restore(); }

  mock = mockFetch({ googleTokenOk: false });
  try {
    const res = await call(app, db, 'GET', '/api/auth/google/callback?state=abc&code=bad', undefined, 'google_oauth_state=abc');
    assert.equal(res.status, 502);
  } finally { mock.restore(); }
});

test('google callback: existing email account gets linked, not duplicated', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state, { email: 'guser@x.test' });
  const mock = mockFetch();
  try {
    const res = await call(app, db, 'GET', '/api/auth/google/callback?state=abc&code=code1', undefined, 'google_oauth_state=abc');
    assert.equal(res.status, 302);
    assert.equal(state.users.length, 1);
    assert.equal(state.users[0].google_sub, 'google-sub-1');
    assert.equal(state.sessions[0].user_id, 'u1');
  } finally { mock.restore(); }
});

// --- Public vs protected, saved papers (optional auth) -----------------------
// /api/studenthub/papers is a public prefix: guests can list/read papers,
// but requireAuth still loads the session when a valid cookie is present
// (loadSessionUser), so saved/save handlers see the signed-in user and
// answer 401 only for guests.

test('public papers list works as guest', async () => {
  const { db } = fakeDb();
  const res = await call(makeApp(), db, 'GET', '/api/studenthub/papers?codes=CSC241');
  assert.equal(res.status, 200, await res.clone().text());
  const data = await res.json();
  assert.equal(data.papers.length, 1);
  assert.equal(data.allCourses[0].courseCode, 'CSC241');
});

test('public papers list still works signed in and with a stale cookie', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.sessions.push({ id: 'good-session', user_id: 'u1', expires_at: Date.now() + 60_000 });
  state.sessions.push({ id: 'dead-session', user_id: 'u1', expires_at: Date.now() - 60_000 });

  const signedIn = await call(app, db, 'GET', '/api/studenthub/papers?codes=CSC241', undefined, 'session_id=good-session');
  assert.equal(signedIn.status, 200, await signedIn.clone().text());
  // Expired/unknown cookie on a public route is a guest, never a 401.
  const stale = await call(app, db, 'GET', '/api/studenthub/papers?codes=CSC241', undefined, 'session_id=dead-session');
  assert.equal(stale.status, 200, await stale.clone().text());
  const unknown = await call(app, db, 'GET', '/api/studenthub/papers?codes=CSC241', undefined, 'session_id=nope');
  assert.equal(unknown.status, 200, await unknown.clone().text());
});

test('saved papers: guest 401, signed-in 200', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.sessions.push({ id: 'good-session', user_id: 'u1', expires_at: Date.now() + 60_000 });
  state.savedPapers.push({ user_id: 'u1', paper_id: 7, created_at: new Date().toISOString() });

  const guest = await call(app, db, 'GET', '/api/studenthub/papers/saved');
  assert.equal(guest.status, 401);
  const guestSave = await call(app, db, 'POST', '/api/studenthub/papers/7/save', {});
  assert.equal(guestSave.status, 401);
  assert.equal(state.savedPapers.length, 1, 'guest save attempt changed nothing');

  const signedIn = await call(app, db, 'GET', '/api/studenthub/papers/saved', undefined, 'session_id=good-session');
  assert.equal(signedIn.status, 200, await signedIn.clone().text());
  assert.deepEqual((await signedIn.json()).saved, [7]);
});

test('save toggle round-trips per account', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.sessions.push({ id: 'good-session', user_id: 'u1', expires_at: Date.now() + 60_000 });
  const cookie = 'session_id=good-session';

  const on = await call(app, db, 'POST', '/api/studenthub/papers/7/save', {}, cookie);
  assert.equal(on.status, 200, await on.clone().text());
  assert.deepEqual(await on.json(), { saved: true });
  assert.deepEqual(state.savedPapers.map((r: any) => [r.user_id, r.paper_id]), [['u1', 7]]);

  const listed = await call(app, db, 'GET', '/api/studenthub/papers/saved', undefined, cookie);
  assert.deepEqual((await listed.json()).saved, [7]);

  const off = await call(app, db, 'POST', '/api/studenthub/papers/7/save', {}, cookie);
  assert.equal(off.status, 200, await off.clone().text());
  assert.deepEqual(await off.json(), { saved: false });
  assert.equal(state.savedPapers.length, 0);

  const empty = await call(app, db, 'GET', '/api/studenthub/papers/saved', undefined, cookie);
  assert.deepEqual((await empty.json()).saved, []);
});

test('local bookmarks merge up on first signed-in Papers open', async () => {
  // Mirrors PapersPage: fetch server saved, toggle each local-only id up,
  // merged list becomes the local copy. Local-only ids must land in DB;
  // ids already on the server must NOT be toggled (that would unsave them).
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.papers.push({ id: 8, course_code: 'CSC102', term: 'FA25', type: 'Mid', title: 'DS', size_bytes: 10, file_key: 'k8' });
  state.sessions.push({ id: 'good-session', user_id: 'u1', expires_at: Date.now() + 60_000 });
  state.savedPapers.push({ user_id: 'u1', paper_id: 8, created_at: new Date().toISOString() });
  const cookie = 'session_id=good-session';
  const localBookmarks = [7, 8]; // 7 local-only (pre-fix bookmark), 8 already synced

  const res = await call(app, db, 'GET', '/api/studenthub/papers/saved', undefined, cookie);
  assert.equal(res.status, 200, await res.clone().text());
  const saved: number[] = (await res.json()).saved;
  const localOnly = localBookmarks.filter((id) => !saved.includes(id));
  assert.deepEqual(localOnly, [7]);
  for (const id of localOnly) {
    const up = await call(app, db, 'POST', `/api/studenthub/papers/${id}/save`, {}, cookie);
    assert.equal(up.status, 200, await up.clone().text());
    assert.deepEqual(await up.json(), { saved: true });
  }
  const merged = [...saved, ...localOnly];
  assert.deepEqual([...merged].sort(), [7, 8]);

  const after = await call(app, db, 'GET', '/api/studenthub/papers/saved', undefined, cookie);
  assert.deepEqual([...(await after.json()).saved].sort(), [7, 8], 'both bookmarks now in DB, 8 not toggled off');
});

test('desired-state save is idempotent: repeated unbook stays removed', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.sessions.push({ id: 'good-session', user_id: 'u1', expires_at: Date.now() + 60_000 });
  const cookie = 'session_id=good-session';
  state.savedPapers.push({ user_id: 'u1', paper_id: 7, created_at: new Date().toISOString() });
  for (let i = 0; i < 2; i++) {
    const off = await call(app, db, 'POST', '/api/studenthub/papers/7/save', { saved: false }, cookie);
    assert.deepEqual(await off.json(), { saved: false });
  }
  assert.equal(state.savedPapers.length, 0, 'second unbook must not re-add');
  for (let i = 0; i < 2; i++) {
    const on = await call(app, db, 'POST', '/api/studenthub/papers/7/save', { saved: true }, cookie);
    assert.deepEqual(await on.json(), { saved: true });
  }
  assert.equal(state.savedPapers.length, 1);
});

// --- Round 1: OTP binding, caps, canonical throttle, re-auth -------

test('OTP is purpose-bound: a reset code cannot register, and trying does not burn it', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  await seedOtp(state, 'user@x.test', '123456', 15 * 60_000, 'reset', 'u1');
  const misuse = await call(app, db, 'POST', '/api/auth/register', {
    name: 'Copy', email: 'user@x.test', otp: '123456', password: 'correct-horse-1', consent: true,
  });
  assert.equal(misuse.status, 400);
  assert.equal(state.otps[0].attempts, 0, 'wrong-purpose guess must not spend the code budget');
  const proper = await call(app, db, 'POST', '/api/auth/reset-password', {
    email: 'user@x.test', otp: '123456', newPassword: 'brand-new-pass-1',
  });
  assert.equal(proper.status, 200, await proper.clone().text());
});

test('OTP parallel guesses: at most 5 comparisons, correct code single-use', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  await seedOtp(state, 'user@x.test', '123456', 15 * 60_000, 'reset', 'u1');
  const wrong = await Promise.all(Array.from({ length: 12 }, () =>
    call(app, db, 'POST', '/api/auth/reset-password', {
      email: 'user@x.test', otp: '000000', newPassword: 'brand-new-pass-1',
    })));
  assert.ok(wrong.every((r) => r.status === 400));
  assert.equal(state.otps.length, 0, 'code invalidated after the 5 claimed attempts');

  await seedOtp(state, 'user@x.test', '654321', 15 * 60_000, 'reset', 'u1');
  const right = await Promise.all(Array.from({ length: 8 }, () =>
    call(app, db, 'POST', '/api/auth/reset-password', {
      email: 'user@x.test', otp: '654321', newPassword: 'brand-new-pass-1',
    })));
  assert.equal(right.filter((r) => r.status === 200).length, 1, 'exactly one parallel correct guess wins');
  assert.equal(state.otps.length, 0);
});

test('send-otp daily caps: per-email cap, IP cap refunds the email claim', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const mock = mockFetch();
  try {
    for (let i = 0; i < 10; i++) {
      const res = await call(app, db, 'POST', '/api/auth/send-otp', {
        email: 'fresh@x.test', purpose: 'register', turnstileToken: 't',
      });
      assert.equal(res.status, 200, `send ${i + 1}`);
      // Simulate the 1-minute resend cooldown passing.
      state.otps[0].expires_at = Date.now();
    }
    const capped = await call(app, db, 'POST', '/api/auth/send-otp', {
      email: 'fresh@x.test', purpose: 'register', turnstileToken: 't',
    });
    assert.equal(capped.status, 429, '11th code in a day is capped');
    assert.equal(mock.sent.length, 10);

    // IP cap already spent: a different email is refused and its
    // per-email claim is given back.
    state.otpSendLimits.set('otp:ip:unknown', { sends: 1000, window_start: Date.now() }); // campus-NAT IP cap
    const ipCapped = await call(app, db, 'POST', '/api/auth/send-otp', {
      email: 'other@x.test', purpose: 'register', turnstileToken: 't',
    });
    assert.equal(ipCapped.status, 429);
    assert.equal(state.otpSendLimits.get('otp:email:other@x.test')?.sends, 0, 'email claim refunded');
  } finally { mock.restore(); }
});

test('send-otp session purposes require sign-in and the current email', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state, { password_hash: '', salt: '' });
  state.sessions.push({ id: 's1', user_id: 'u1', expires_at: Date.now() + 60_000 });
  const mock = mockFetch();
  try {
    const guest = await call(app, db, 'POST', '/api/auth/send-otp', {
      email: 'user@x.test', purpose: 'delete-account', turnstileToken: 't',
    });
    assert.equal(guest.status, 401);
    const wrongEmail = await call(app, db, 'POST', '/api/auth/send-otp', {
      email: 'attacker@x.test', purpose: 'delete-account', turnstileToken: 't',
    }, 'session_id=s1');
    assert.equal(wrongEmail.status, 400, 'deletion code only goes to the current email');
    const ok = await call(app, db, 'POST', '/api/auth/send-otp', {
      email: 'user@x.test', purpose: 'delete-account', turnstileToken: 't',
    }, 'session_id=s1');
    assert.equal(ok.status, 200, await ok.clone().text());
    assert.equal(state.otps[0].purpose, 'delete-account');
    assert.equal(state.otps[0].user_id, 'u1');
    // The issued code completes the deletion.
    const del = await call(app, db, 'DELETE', '/api/account', { otp: mock.sent[0].otp }, 'session_id=s1');
    assert.equal(del.status, 200, await del.clone().text());
    assert.equal(state.users.length, 0);
  } finally { mock.restore(); }
});

test('login throttle is canonical: roll punctuation and student-email variants share one budget', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state, { email: 'sp26-bcs-114@isbstudent.comsats.edu.pk' });
  const variants = [
    'sp26bcs114', 'SP26.BCS.114', 'sp26-bcs-114',
    'sp26.bcs.114@isbstudent.comsats.edu.pk',
    'SP26-BCS-114@isbstudent.comsats.edu.pk',
    'sp26bcs114@isbstudent.comsats.edu.pk',
  ];
  for (let i = 0; i < 10; i++) {
    const res = await call(app, db, 'POST', '/api/auth/login', {
      identifier: variants[i % variants.length], password: 'wrong-password',
    });
    assert.equal(res.status, 401, `failure ${i + 1} via ${variants[i % variants.length]}`);
  }
  assert.equal(state.loginAttempts.size, 1, 'all spellings resolved to one account key');
  assert.ok([...state.loginAttempts.keys()][0].startsWith('user:u1|'));
  const limited = await call(app, db, 'POST', '/api/auth/login', {
    identifier: 'sp26-bcs-114', password: 'correct-horse-1',
  });
  assert.equal(limited.status, 429);
});

test('login throttle is canonical: Gmail dot/plus/googlemail variants share one budget', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state, { email: 'student@gmail.com' });
  for (const identifier of ['student+hub@gmail.com', 'stu.dent@googlemail.com', 'STUDENT@gmail.com']) {
    const res = await call(app, db, 'POST', '/api/auth/login', { identifier, password: 'wrong-password' });
    assert.equal(res.status, 401, identifier);
  }
  assert.equal(state.loginAttempts.size, 1);
  assert.ok([...state.loginAttempts.keys()][0].startsWith('user:u1|'));
  // And the variant spelling can actually sign in.
  const ok = await call(app, db, 'POST', '/api/auth/login', {
    identifier: 'stu.dent+hub@googlemail.com', password: 'correct-horse-1',
  });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal(state.loginAttempts.size, 0, 'success clears the shared counter');
});

test('login parallel burst is bounded by the attempt claim', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  const results = await Promise.all(Array.from({ length: 20 }, () =>
    call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'wrong-password' })));
  assert.equal(results.filter((r) => r.status === 401).length, 10, 'only 10 attempts reach verification');
  assert.equal(results.filter((r) => r.status === 429).length, 10);
});

test('email change requires re-authentication and revokes other sessions', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.sessions.push(
    { id: 'current', user_id: 'u1', expires_at: Date.now() + 60_000 },
    { id: 'other', user_id: 'u1', expires_at: Date.now() + 60_000 },
  );
  await seedOtp(state, 'new@x.test', '123456', 15 * 60_000, 'change-email', 'u1');
  const noProof = await call(app, db, 'PUT', '/api/auth/email',
    { email: 'new@x.test', otp: '123456' }, 'session_id=current');
  assert.equal(noProof.status, 401, 'session + new-email code alone is not enough');
  const wrongPw = await call(app, db, 'PUT', '/api/auth/email',
    { email: 'new@x.test', otp: '123456', currentPassword: 'wrong-password' }, 'session_id=current');
  assert.equal(wrongPw.status, 401);
  assert.equal(state.otps[0].attempts, 0, 'failed re-auth does not burn the new-email code');
  const ok = await call(app, db, 'PUT', '/api/auth/email',
    { email: 'new@x.test', otp: '123456', currentPassword: 'correct-horse-1' }, 'session_id=current');
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal(state.users[0].email, 'new@x.test');
  assert.deepEqual(state.sessions.map((s: any) => s.id), ['current'], 'other sessions revoked');
});

test('email change code bound to another account does not verify', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.sessions.push({ id: 'current', user_id: 'u1', expires_at: Date.now() + 60_000 });
  await seedOtp(state, 'new@x.test', '123456', 15 * 60_000, 'change-email', 'someone-else');
  const res = await call(app, db, 'PUT', '/api/auth/email',
    { email: 'new@x.test', otp: '123456', currentPassword: 'correct-horse-1' }, 'session_id=current');
  assert.equal(res.status, 400);
  assert.equal(state.users[0].email, 'user@x.test');
  assert.equal(state.otps[0].attempts, 0);
});

test('Google-only email change re-authenticates with a current-email code', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state, { password_hash: '', salt: '' });
  state.sessions.push({ id: 'current', user_id: 'u1', expires_at: Date.now() + 60_000 });
  await seedOtp(state, 'new@x.test', '111111', 15 * 60_000, 'change-email', 'u1');
  await seedOtp(state, 'user@x.test', '222222', 15 * 60_000, 'confirm-email-change', 'u1');
  const noProof = await call(app, db, 'PUT', '/api/auth/email',
    { email: 'new@x.test', otp: '111111' }, 'session_id=current');
  assert.equal(noProof.status, 401);
  const ok = await call(app, db, 'PUT', '/api/auth/email',
    { email: 'new@x.test', otp: '111111', currentEmailOtp: '222222' }, 'session_id=current');
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal(state.users[0].email, 'new@x.test');
});

test('delete account: password accounts confirm password, Google-only confirm email code', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.sessions.push({ id: 's1', user_id: 'u1', expires_at: Date.now() + 60_000 });
  assert.equal((await call(app, db, 'DELETE', '/api/account', {}, 'session_id=s1')).status, 401);
  assert.equal((await call(app, db, 'DELETE', '/api/account',
    { currentPassword: 'wrong-password' }, 'session_id=s1')).status, 401);
  assert.equal(state.users.length, 1, 'account survives failed confirmation');
  assert.equal((await call(app, db, 'DELETE', '/api/account',
    { currentPassword: 'correct-horse-1' }, 'session_id=s1')).status, 200);
  assert.equal(state.users.length, 0);

  const second = fakeDb();
  await seedUser(second.state, { password_hash: '', salt: '' });
  second.state.sessions.push({ id: 's1', user_id: 'u1', expires_at: Date.now() + 60_000 });
  assert.equal((await call(app, second.db, 'DELETE', '/api/account', {}, 'session_id=s1')).status, 401,
    'Google-only deletion with session alone is refused');
  await seedOtp(second.state, 'user@x.test', '333333', 15 * 60_000, 'delete-account', 'u1');
  assert.equal((await call(app, second.db, 'DELETE', '/api/account',
    { otp: '000000' }, 'session_id=s1')).status, 401);
  assert.equal(second.state.users.length, 1);
  assert.equal((await call(app, second.db, 'DELETE', '/api/account',
    { otp: '333333' }, 'session_id=s1')).status, 200);
  assert.equal(second.state.users.length, 0);
});

test('Google set-password requires an email code on both routes', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state, { password_hash: '', salt: '' });
  state.sessions.push(
    { id: 'current', user_id: 'u1', expires_at: Date.now() + 60_000 },
    { id: 'other', user_id: 'u1', expires_at: Date.now() + 60_000 },
  );
  const sessionOnly = await call(app, db, 'POST', '/api/auth/set-password',
    { newPassword: 'brand-new-pass-1' }, 'session_id=current');
  assert.equal(sessionOnly.status, 400, 'old session-only contract no longer sets a password');
  assert.equal(state.users[0].password_hash, '');
  await seedOtp(state, 'user@x.test', '444444', 15 * 60_000, 'set-password', 'u1');
  const wrong = await call(app, db, 'POST', '/api/auth/set-password',
    { otp: '000000', newPassword: 'brand-new-pass-1' }, 'session_id=current');
  assert.equal(wrong.status, 400);
  const ok = await call(app, db, 'POST', '/api/auth/set-password',
    { otp: '444444', newPassword: 'brand-new-pass-1' }, 'session_id=current');
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.deepEqual(state.sessions.map((s: any) => s.id), ['current'], 'other sessions revoked');
  const login = await call(app, db, 'POST', '/api/auth/login',
    { identifier: 'user@x.test', password: 'brand-new-pass-1' });
  assert.equal(login.status, 200, 'new password signs in');
});

test('password reset clears the login throttle for the account', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.loginAttempts.set('user:u1|unknown', { failures: 10, window_start: Date.now() });
  await seedOtp(state, 'user@x.test', '555555', 15 * 60_000, 'reset', 'u1');
  const res = await call(app, db, 'POST', '/api/auth/reset-password', {
    email: 'user@x.test', otp: '555555', newPassword: 'brand-new-pass-1',
  });
  assert.equal(res.status, 200, await res.clone().text());
  const login = await call(app, db, 'POST', '/api/auth/login',
    { identifier: 'user@x.test', password: 'brand-new-pass-1' });
  assert.equal(login.status, 200, 'reset student is not left locked out');
});
