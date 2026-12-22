// QA Round 1 — parallel OTP/login bursts, canonical throttle,
// OTP purpose binding, resend/daily caps (report/06 item 5,
// report/02 "OTP/login throttles race").
//
// EXPECTED on current code: [R1-FAIL] fail, [R1-PASS] pass.
// Coordinator run: node --test tests/qa-round1-auth-bursts.test.ts
//
// Behavioural tests through the real Hono routes with an in-memory D1
// stand-in (pattern from tests/auth.test.ts). The fake handles current
// SQL plus the obvious atomic-claim shapes (UPDATE ... attempts < ?
// [RETURNING], purpose column, send-log counts). If the fix uses a
// different statement, the fake throws "unhandled" — extend the fake,
// do not weaken the assertions. Caps: OTP cap is 5 (existing), login
// cap is 10/15min (existing); daily OTP-send cap number is the fix's
// choice — adapt the loop bound to the implemented cap.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { authRoutes } from '../src/worker/routes/auth.ts';
import { requireAuth } from '../src/worker/middleware/auth.ts';
import { hashOtp, hashPassword } from '../src/worker/utils/crypto.ts';

function fakeDb() {
  const state = {
    users: [] as any[], sessions: [] as any[], otps: [] as any[],
    loginAttempts: new Map<string, { failures: number; window_start: number }>(),
    otpSendLimits: new Map<string, { sends: number; window_start: number }>(),
    otpSends: [] as any[],
  };
  const byEmail = (email: string) =>
    state.users.find((u) => (u.email ?? '').toLowerCase() === String(email).toLowerCase()) ?? null;
  const findOtp = (args: any[], sql: string) => state.otps.find((o) =>
    o.email === args[0] && (!sql.includes('purpose') || !o.purpose || o.purpose === args[1] || o.purpose === args[args.length - 1]));

  const stmt = (sqlRaw: string, args: any[] = []): any => {
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();
    return {
      bind: (...a: any[]) => stmt(sqlRaw, a),
      first: async () => {
        if (sql.includes('FROM sessions')) {
          const s = state.sessions.find((x) => x.id === args[0]);
          if (!s) return null;
          const u = state.users.find((x) => x.id === s.user_id);
          return u ? { ...u, expires_at: s.expires_at } : null;
        }
        if (sql.includes('FROM login_attempts')) {
          const row = state.loginAttempts.get(args[0]);
          return row ? { ...row } : null;
        }
        if (/COUNT\(\*\)/i.test(sql) && /(otp|send)/i.test(sql)) {
          return { n: state.otpSends.filter((s) => !args[0] || s.email === args[0]).length, count: state.otpSends.length };
        }
        if (sql.startsWith('UPDATE otp_codes SET attempts') && sql.includes('RETURNING')) {
          // Atomic attempt claim: increment only while email +
          // purpose + bound user match, unexpired, attempts left.
          const row = state.otps.find((o) => o.email === args[0] && o.purpose === args[1]
            && (args[2] === null ? (o.user_id ?? null) === null : o.user_id === args[3])
            && o.expires_at > args[4] && o.attempts < args[5]);
          if (!row) return null;
          row.attempts += 1;
          return { otp_hash: row.otp_hash, attempts: row.attempts };
        }
        if (sql.includes('FROM otp_codes')) {
          const row = state.otps.find((o) => o.email === args[0]);
          return row ? { ...row } : null;
        }
        if (sql.includes('FROM users')) {
          if (sql.includes('LOWER(email) = ? OR')) return byEmail(args[0]) ?? (args[1] ? state.users.find((u) => u.roll === args[2]) ?? null : null);
          if (sql.includes('LOWER(email) = ? AND id <> ?')) { const u = byEmail(args[0]); return u && u.id !== args[1] ? u : null; }
          if (sql.includes('LOWER(email) = ?')) return byEmail(args[0]);
          if (sql.includes('roll = ?')) return state.users.find((u) => u.roll === args[0]) ?? null;
          if (sql.includes('WHERE id = ?')) return state.users.find((u) => u.id === args[0]) ?? null;
        }
        throw new Error(`qa fakeDb first() unhandled: ${sql}`);
      },
      all: async () => {
        if (sql.includes('SELECT DISTINCT program')) return { results: [{ program: 'BCS' }] };
        if (sql.startsWith('SELECT code FROM programs')) return { results: [{ code: 'BCS' }] };
        throw new Error(`qa fakeDb all() unhandled: ${sql}`);
      },
      run: async () => {
        let changes = 1;
        if (sql.startsWith('ALTER TABLE') || sql.startsWith('CREATE TABLE') || sql.startsWith('CREATE INDEX') || sql.startsWith('CREATE UNIQUE INDEX')) {
          // runtime guards: no-op
        } else if (sql.startsWith('INSERT INTO users')) {
          const cols = sql.match(/\(([^)]+)\)/)![1].split(',').map((s) => s.trim());
          const row: any = { program: null, semester: null, section: null, google_sub: null };
          cols.forEach((col, i) => { row[col] = args[i]; });
          state.users.push(row);
        } else if (sql.startsWith('INSERT INTO sessions')) {
          state.sessions.push({ id: args[0], user_id: args[1], expires_at: args[2] });
        } else if (sql.startsWith('INSERT INTO otp_codes')) {
          // Conditional upsert: replace only when the previous code
          // is at least a minute old (expires_at <= threshold arg);
          // a parallel resend loses the claim (changes = 0).
          const [email, otp_hash, expires_at, purpose, user_id, threshold] = args;
          const row = state.otps.find((o) => o.email === email);
          if (!row) {
            state.otps.push({ email, otp_hash, expires_at, attempts: 0, purpose, user_id });
            state.otpSends.push({ email, at: Date.now() });
          } else if (row.expires_at <= threshold) {
            Object.assign(row, { otp_hash, expires_at, attempts: 0, purpose, user_id });
            state.otpSends.push({ email, at: Date.now() });
          } else {
            changes = 0;
          }
        } else if (sql.startsWith('INSERT INTO otp_send_limits')) {
          // Atomic daily-cap claim: cap is args[9], window args[3].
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
          // Atomic attempt claim (pre-verify): cap args[9], window args[3].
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
        } else if (/UPDATE otp_codes SET attempts/.test(sql)) {
          const row = findOtp(args, sql);
          const cap = args.find((a) => typeof a === 'number' && a > 0 && a <= 20);
          if (!row || (cap !== undefined && sql.includes('attempts <') && row.attempts >= cap)) changes = 0;
          else row.attempts += 1;
        } else if (sql.startsWith('DELETE FROM otp_codes WHERE email = ? AND otp_hash = ?')) {
          const before = state.otps.length;
          state.otps = state.otps.filter((o) => !(o.email === args[0] && o.otp_hash === args[1]));
          changes = before - state.otps.length;
        } else if (sql.startsWith('DELETE FROM otp_codes WHERE email = ? AND attempts')) {
          const before = state.otps.length;
          state.otps = state.otps.filter((o) => !(o.email === args[0] && o.attempts >= 5));
          changes = before - state.otps.length;
        } else if (sql.startsWith('DELETE FROM otp_codes')) {
          state.otps = state.otps.filter((o) => o.email !== args[0]);
        } else if (sql.startsWith('DELETE FROM login_attempts WHERE key LIKE')) {
          const prefix = String(args[0]).replace(/%$/, '');
          for (const key of [...state.loginAttempts.keys()]) {
            if (key.startsWith(prefix)) state.loginAttempts.delete(key);
          }
        } else if (sql.startsWith('DELETE FROM login_attempts')) {
          state.loginAttempts.delete(args[0]);
        } else if (sql.startsWith('DELETE FROM sessions WHERE user_id = ? AND id <>')) {
          state.sessions = state.sessions.filter((s) => !(s.user_id === args[0] && s.id !== args[1]));
        } else if (sql.startsWith('DELETE FROM sessions')) {
          state.sessions = state.sessions.filter((s) => s.user_id !== args[0] && s.id !== args[0]);
        } else if (sql.startsWith('UPDATE users SET password_hash')) {
          const u = state.users.find((x) => x.id === args[2]);
          if (u) { u.password_hash = args[0]; u.salt = args[1]; } else changes = 0;
        } else if (sql.startsWith('DELETE FROM')) {
          // other cascade tables not modelled
        } else {
          throw new Error(`qa fakeDb run() unhandled: ${sql}`);
        }
        return { meta: { changes, last_row_id: 1 } };
      },
    };
  };
  const db = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => { const out = []; for (const s of stmts) out.push(await s.run()); return out; },
  };
  return { db, state };
}

function makeApp() {
  const app = new Hono<any>();
  app.use('/api/*', requireAuth);
  app.route('/', authRoutes);
  return app;
}
const envFor = (db: any) => ({
  gpa_db: db, TURNSTILE_SECRET_KEY: 'test', BREVO_API_KEY: 'test',
  BREVO_SENDER_EMAIL: 'sender@x.test', GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'y',
});
const BASE = 'https://studenthub.test';
const call = (app: any, db: any, method: string, path: string, body?: any, cookie?: string) =>
  app.request(`${BASE}${path}`, {
    method,
    headers: {
      'CF-Connecting-IP': '203.0.113.7',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }, envFor(db));

async function seedUser(state: any, overrides: any = {}) {
  const { hash, salt } = await hashPassword('correct-horse-1');
  const user = {
    id: 'u1', name: 'Test', roll: 'SP26-BCS-114', email: 'user@x.test',
    password_hash: hash, salt, created_at: Date.now(),
    program: 'BCS', semester: 2, section: '2B', google_sub: null, ...overrides,
  };
  state.users.push(user);
  return user;
}
function mockFetch() {
  const sent: { to: string; otp: string }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const u = String(url);
    if (u.includes('challenges.cloudflare.com')) return Response.json({ success: true });
    if (u.includes('api.brevo.com')) {
      const body = JSON.parse(init.body);
      sent.push({ to: body.to[0].email, otp: /letter-spacing[^>]*>\s*(\d{6})/.exec(body.htmlContent)?.[1] ?? '' });
      return new Response(null, { status: 201 });
    }
    throw new Error(`mockFetch unhandled: ${u}`);
  }) as typeof fetch;
  return { sent, restore: () => { globalThis.fetch = original; } };
}

test('[R1-FAIL] parallel OTP burst: at most 5 guesses are ever compared', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.otps.push({ email: 'user@x.test', otp_hash: await hashOtp('user@x.test', '123456', 'reset', 'u1'), expires_at: Date.now() + 900_000, attempts: 0, purpose: 'reset', user_id: 'u1' });
  const results = await Promise.all(Array.from({ length: 20 }, () =>
    call(app, db, 'POST', '/api/auth/reset-password', { email: 'user@x.test', otp: '000000', newPassword: 'brand-new-pass-1' })));
  const bodies = await Promise.all(results.map(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) as any })));
  // The error is deliberately generic ('Invalid or expired...') so
  // capped guesses are indistinguishable from compared ones — no
  // oracle. Measure comparisons by the attempt claim counter: at
  // most 5 claims may ever be spent on this code (the row is
  // deleted when the budget runs out).
  assert.ok(bodies.every((b) => b.status === 400 && /Invalid.*verification code/.test(b.body.error ?? '')),
    'every wrong guess gets the same generic rejection');
  const attemptsSpent = state.otps[0]?.attempts ?? 5;
  assert.ok(attemptsSpent <= 5,
    `only 5 guesses may reach comparison; attempt counter spent ${attemptsSpent}`);
  // And the code is dead afterwards, even for the correct value.
  const after = await call(app, db, 'POST', '/api/auth/reset-password', { email: 'user@x.test', otp: '123456', newPassword: 'brand-new-pass-1' });
  assert.notEqual(after.status, 200);
});

test('[R1-PASS] sequential OTP cap still: 5th wrong guess kills the code', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.otps.push({ email: 'user@x.test', otp_hash: await hashOtp('user@x.test', '123456', 'reset', 'u1'), expires_at: Date.now() + 900_000, attempts: 0, purpose: 'reset', user_id: 'u1' });
  for (let i = 0; i < 5; i++) {
    const r = await call(app, db, 'POST', '/api/auth/reset-password', { email: 'user@x.test', otp: '000000', newPassword: 'brand-new-pass-1' });
    assert.equal(r.status, 400);
  }
  const correct = await call(app, db, 'POST', '/api/auth/reset-password', { email: 'user@x.test', otp: '123456', newPassword: 'brand-new-pass-1' });
  assert.notEqual(correct.status, 200);
});

test('[R1-FAIL] parallel login burst: at most 10 password checks, rest 429', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  const results = await Promise.all(Array.from({ length: 30 }, () =>
    call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'wrong-password' })));
  const checked = results.filter((r) => r.status === 401).length;
  const limited = results.filter((r) => r.status === 429).length;
  assert.ok(checked <= 10, `at most 10 failures may be checked in a burst; got ${checked} checked, ${limited} limited`);
  assert.ok(limited >= 20, 'excess burst requests must be 429, not silently checked');
});

test('[R1-FAIL] login throttle is canonical: email + roll punctuation variants share one budget', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  const variants = ['user@x.test', 'SP26-BCS-114', 'sp26bcs114', 'sp26.bcs.114'];
  for (let i = 0; i < 10; i++) {
    const identifier = variants[i % variants.length];
    const r = await call(app, db, 'POST', '/api/auth/login', { identifier, password: 'wrong-password' });
    assert.equal(r.status, 401, `${identifier} failure ${i + 1}`);
  }
  // 10 failures against ONE account (cap): even the correct password is limited.
  const correct = await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'correct-horse-1' });
  assert.equal(correct.status, 429, 'variants must not each get a fresh 10-failure budget');
});

test('[R1-FAIL] OTP is purpose-bound: register code cannot be used to reset password', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const mock = mockFetch();
  try {
    const send = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'new@x.test', purpose: 'register', turnstileToken: 't' });
    assert.equal(send.status, 200, await send.clone().text());
    const code = mock.sent[0].otp;
    const misuse = await call(app, db, 'POST', '/api/auth/reset-password', { email: 'new@x.test', otp: code, newPassword: 'brand-new-pass-1' });
    assert.equal(misuse.status, 400, 'wrong-purpose code must be rejected as invalid, not accepted then 404');
    // One wrong-purpose attempt must not burn the legitimate code.
    const register = await call(app, db, 'POST', '/api/auth/register', { name: 'New', email: 'new@x.test', otp: code, password: 'correct-horse-1', consent: true });
    assert.equal(register.status, 201, await register.clone().text());
    assert.equal(state.users.length, 1);
  } finally { mock.restore(); }
});

test('[R1-FAIL] OTP resend has a daily cap (resend cannot reset the guess budget forever)', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  const mock = mockFetch();
  try {
    let limited = false;
    for (let i = 0; i < 12; i++) {
      // Bypass only the 60s cooldown, as waiting would; daily cap must bite.
      for (const row of state.otps) row.expires_at = Date.now() + 13 * 60_000;
      const r = await call(app, db, 'POST', '/api/auth/send-otp', { email: 'user@x.test', purpose: 'reset', turnstileToken: 't' });
      if (r.status === 429) { limited = true; break; }
      assert.equal(r.status, 200, `send ${i + 1}`);
    }
    assert.ok(limited, 'a daily per-email (and per-IP) OTP send cap must eventually 429');
  } finally { mock.restore(); }
});

test('[R1-FAIL] parallel correct-OTP resets: code is single-use even under a race', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  state.otps.push({ email: 'user@x.test', otp_hash: await hashOtp('user@x.test', '123456', 'reset', 'u1'), expires_at: Date.now() + 900_000, attempts: 0, purpose: 'reset', user_id: 'u1' });
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    call(app, db, 'POST', '/api/auth/reset-password', { email: 'user@x.test', otp: '123456', newPassword: `brand-new-pass-${i}` })));
  const succeeded = results.filter((r) => r.status === 200).length;
  assert.equal(succeeded, 1, `exactly one reset may consume the code; got ${succeeded}/8`);
});

test('[R1-FAIL] parallel OTP send burst: 60s cooldown holds, at most one email', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  const mock = mockFetch();
  try {
    const results = await Promise.all(Array.from({ length: 10 }, () =>
      call(app, db, 'POST', '/api/auth/send-otp', { email: 'user@x.test', purpose: 'reset', turnstileToken: 't' })));
    const sent = results.filter((r) => r.status === 200).length;
    assert.equal(sent, 1, `cooldown must be claimed atomically; got ${sent}/10 sends`);
    assert.equal(mock.sent.length, 1, 'only one OTP email may leave in a burst');
    assert.ok(results.some((r) => r.status === 429), 'excess sends are 429, not silent success');
  } finally { mock.restore(); }
});

test('[R1-PASS] correct login after a few failures still works and clears the budget', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  await seedUser(state);
  for (let i = 0; i < 3; i++) {
    const r = await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'wrong-password' });
    assert.equal(r.status, 401);
  }
  const ok = await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'correct-horse-1' });
  assert.equal(ok.status, 200, 'canonical/atomic throttle must not lock out the real student');
  // Budget cleared: another 3 failures are checked, not limited.
  for (let i = 0; i < 3; i++) {
    const r = await call(app, db, 'POST', '/api/auth/login', { identifier: 'user@x.test', password: 'wrong-password' });
    assert.equal(r.status, 401);
  }
});
