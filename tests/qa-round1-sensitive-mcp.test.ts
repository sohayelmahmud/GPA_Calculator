// QA Round 1 — MCP revoke offline failure + sensitive actions /
// session revocation (report/06 items 4+6, report/02 "Session theft",
// report/03 "MCP revoke can falsely appear successful").
//
// DECISIONS (override report/06 item 6 — do NOT "fix" these):
//  - MCP token expiry: untouched. No default expiry is required;
//    expiryDays null/absent staying null is CORRECT.
//  - MCP token creation: NO password / re-auth required.
//  - Password change/reset: does NOT revoke MCP tokens.
// Tests named [DECISION] pin exactly that, so a fix that adds a
// password prompt to MCP create, forces expiry, or revokes tokens on
// password change FAILS QA.
//
// EXPECTED on current code: [R1-FAIL] fail, [R1-PASS]/[DECISION] pass.
// Coordinator run: node --test tests/qa-round1-sensitive-mcp.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const aiAccess = src('src/web/components/settings/AiAccessView.tsx');
const auth = src('src/worker/routes/auth.ts');
const mcp = src('src/worker/routes/mcp.ts');

const handler = (text: string, marker: string, nextMarker?: string) => {
  const start = text.indexOf(marker);
  assert.ok(start >= 0, `handler not found: ${marker}`);
  const end = nextMarker ? text.indexOf(nextMarker, start + marker.length) : text.length;
  return text.slice(start, end > start ? end : undefined);
};

// --- MCP revoke: only success may look like success ------------------------

test('[R1-FAIL] MCP revoke checks DELETE result; offline/500 keeps token + shows retryable error, no navigation', () => {
  // Bug: fetch(...).catch(() => null); await load(); history.back()
  // unconditionally (AiAccessView revoke ~301-310). Offline, the token
  // stays active server-side while the student believes it is gone.
  const revoke = handler(aiAccess, 'const revoke = async', 'const mcpUrl');
  assert.doesNotMatch(revoke, /\.catch\(\(\) => null\)/, 'revoke must not swallow network failure');
  assert.match(revoke, /res(ponse)?\.ok/, 'revoke must check the DELETE response status');
  assert.match(revoke, /setError\(/, 'failed revoke must surface a visible, retryable error');
  const okAt = revoke.search(/res(ponse)?\.ok/);
  const backAt = revoke.indexOf('window.history.back()');
  assert.ok(backAt > okAt, 'navigation away must happen only after a successful DELETE');
  assert.match(revoke, /(if \(!res|catch)[\s\S]{0,300}(setError|return)/,
    'failure path must return without navigating / without marking revoked');
});

test('[R1-PASS] server MCP revoke is owner-guarded and revoked tokens die', () => {
  const del = handler(mcp, "mcpRoutes.delete('/api/user/mcp-tokens/:id'", "mcpRoutes.get('/api/user/mcp-tokens/:id/activity'");
  assert.match(del, /WHERE id = \? AND user_id = \? AND revoked_at IS NULL/);
});

// --- Sensitive actions ------------------------------------------------------
// Re-auth = current password where the account has one; OTP to the
// account email where it does not (Google-only). Coordinator: if the
// fix chooses OTP-only for email change, adapt the first assertion —
// but session revocation on email change is not optional.

test('[R1-FAIL] email change re-authenticates and revokes other sessions', () => {
  // Bug: OTP to NEW address only; no current password, other sessions
  // (possibly stolen) stay alive (auth.ts PUT /api/auth/email).
  const email = handler(auth, "authRoutes.put('/api/auth/email'", 'const setPasswordSchema');
  assert.match(email, /(currentPassword|verifyPassword)/,
    'email change must re-authenticate the current account holder');
  assert.match(email, /DELETE FROM sessions WHERE user_id = \? AND id <> \?/,
    'email change must revoke other sessions, keeping the current one');
});

test('[R1-FAIL] legacy set-password route is not session-only', () => {
  // Bug was: POST /api/auth/set-password set a password with session
  // alone. Both routes now share setFirstPassword, which requires a
  // 'set-password' OTP bound to the account.
  assert.match(auth, /authRoutes\.post\('\/api\/auth\/set-password', setFirstPassword\)/);
  assert.match(auth, /authRoutes\.put\('\/api\/auth\/password\/set', setFirstPassword\)/);
  const set = handler(auth, 'async function setFirstPassword', "authRoutes.put('/api/auth/password/set'");
  assert.match(set, /verifyOtp\(c\.env\.gpa_db, \{ email, otp: parsed\.data\.otp, purpose: 'set-password'/,
    'set-password must require the OTP, not just a session cookie');
});

test('[R1-FAIL] set-password (OTP route) revokes other sessions', () => {
  const set = handler(auth, 'async function setFirstPassword', "authRoutes.put('/api/auth/password/set'");
  assert.match(set, /DELETE FROM sessions WHERE user_id = \? AND id <> \?/,
    'setting a first password must revoke other sessions');
});

test('[R1-FAIL] Google-only account deletion requires re-authentication', () => {
  // Bug: password accounts must enter password to delete, Google-only
  // accounts delete with session alone (auth.ts DELETE /api/account).
  const del = handler(auth, "authRoutes.delete('/api/account'", 'const contactSchema');
  assert.match(del, /(verifyOtp|otpCode|reauth|confirmPassword|confirmation)/i,
    'no-password accounts need OTP/re-auth before deletion');
  assert.doesNotMatch(del, /if \(accountRow && hasStoredPassword\(accountRow\.password_hash\) && accountRow\.salt\) \{\s*const body/,
    'deletion re-auth must not be skipped entirely when there is no password');
});

test('[R1-PASS] password-account deletion already requires current password', () => {
  const del = handler(auth, "authRoutes.delete('/api/account'", 'const contactSchema');
  // Re-auth lives in the shared reauthenticate() helper now.
  assert.match(del, /reauthenticate\([\s\S]{0,200}'delete-account'/);
  assert.match(auth, /verifyPassword\(proof\.currentPassword/);
});

test('[R1-PASS] password reset revokes all sessions; change revokes other sessions', () => {
  const reset = handler(auth, "authRoutes.post('/api/auth/reset-password'", "authRoutes.post('/api/auth/logout'");
  assert.match(reset, /DELETE FROM sessions WHERE user_id = \?/);
  const change = handler(auth, "authRoutes.put('/api/auth/password'", undefined);
  assert.match(change, /DELETE FROM sessions WHERE user_id = \? AND id <> \?/);
  assert.match(change, /verifyPassword\(parsed\.data\.currentPassword/);
});

// --- Decisions: pin them -----------------------------------------------------

test('[DECISION] MCP token creation requires no password', () => {
  const create = handler(mcp, "mcpRoutes.post('/api/user/mcp-tokens'", "mcpRoutes.put('/api/user/mcp-tokens/:id'");
  assert.doesNotMatch(create, /(currentPassword|verifyPassword|password)/i,
    'per decision, MCP create stays session-only — do not add a password prompt');
  assert.doesNotMatch(aiAccess, /currentPassword/, 'token create UI must not ask for a password');
});

test('[DECISION] MCP expiry untouched: no forced default expiry', () => {
  assert.match(mcp, /return \{ ok: true, expiresAt: null \};\s*\n\}/,
    'absent expiry must stay null (no expiry) per decision');
});

test('[DECISION] password change/reset does NOT revoke MCP tokens', () => {
  const reset = handler(auth, "authRoutes.post('/api/auth/reset-password'", "authRoutes.post('/api/auth/logout'");
  const change = handler(auth, "authRoutes.put('/api/auth/password'", undefined);
  assert.doesNotMatch(reset + change, /mcp_tokens/,
    'per decision, password change/reset must not revoke MCP tokens (sessions only)');
});

// Open question for coordinator (not asserted): does email change
// revoke MCP tokens? Decision only exempted password change/reset.
// QA recommendation: revoke sessions (asserted above); token revocation
// on email change needs an explicit decision before testing either way.
test.skip('[R1-OPEN] email change MCP-token revocation — awaiting decision', () => {});

test('[R1-PASS] server revoke of unknown/already-revoked/other-user token is 404, not false success', () => {
  const del = handler(mcp, "mcpRoutes.delete('/api/user/mcp-tokens/:id'", "mcpRoutes.get('/api/user/mcp-tokens/:id/activity'");
  assert.match(del, /if \(!result\.meta\.changes\) return c\.json\(\{ error: 'Not found' \}, 404\)/,
    'client fix may rely on non-2xx meaning the token was not revoked by this call');
});

test('[R1-FAIL] revoke failure error survives the token reload (load() clears error on success)', () => {
  // Trap for the fix: setError(...) then await load() looks right, but
  // load() does setError('') when the list fetch succeeds, wiping the
  // revoke failure before the student reads it. Error must be set after
  // the reload, or load must preserve it.
  const revoke = handler(aiAccess, 'const revoke = async', 'const mcpUrl');
  const loadAt = revoke.indexOf('await load()');
  const errorAt = revoke.lastIndexOf('setError(');
  assert.ok(errorAt >= 0, 'revoke failure must set a visible error');
  assert.ok(loadAt < 0 || errorAt > loadAt,
    'revoke error must be set after any reload, or the reload erases it');
});

test('[R1-PASS] email change still requires OTP to the new address (re-auth is additional)', () => {
  const email = handler(auth, "authRoutes.put('/api/auth/email'", 'const setPasswordSchema');
  assert.match(email, /(otp|Otp|OTP)/, 'adding re-auth must not drop new-address verification');
});

test('[R1-PASS] OTP set-password route still requires the OTP (session revocation is additional)', () => {
  const set = handler(auth, 'async function setFirstPassword', "authRoutes.put('/api/auth/password/set'");
  assert.match(set, /(otp|Otp|OTP)/);
});
