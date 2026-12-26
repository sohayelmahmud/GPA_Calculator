// Course materials (Notes/Slides/Resources): B2 SigV4 signing,
// owner-only writes, guest reads, PDF/link validation, KV
// popularity promotion, recents trim, MCP read-only notes scope,
// account deletion leaving materials in place.
//   node --test tests/materials.test.ts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { sha256Hex, signSigV4, materialStorageKey } from '../src/worker/storage.ts';
import { hashMcpToken } from '../src/worker/mcpTokens.ts';
import { parseMcpScopes, MCP_SCOPE_IDS } from '../src/shared/mcpScopes.ts';

let app: any;
let viteServer: any;
test.before(async () => {
  viteServer = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('../src/worker/', import.meta.url)),
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  app = (await viteServer.ssrLoadModule('/index.ts')).default;
});
test.after(async () => { await viteServer?.close(); });

// ─── Harness (same shape as backend-fixes.test.ts) ───────────────

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  sqlite.exec('PRAGMA foreign_keys = ON');
  const norm = (args: any[]) => args.map((a) => (a === undefined ? null : a));
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    run: async () => {
      const info: any = sqlite.prepare(sql).run(...norm(args));
      return { meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    },
    first: async () => {
      const row: any = sqlite.prepare(sql).get(...norm(args));
      return row ? { ...row } : null;
    },
    all: async () => ({
      results: (sqlite.prepare(sql).all(...norm(args)) as any[]).map((r) => ({ ...r })),
    }),
  });
  const db: any = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const raw = (sql: string, ...args: any[]) => sqlite.prepare(sql).run(...norm(args));
  const one = (sql: string, ...args: any[]) => {
    const row: any = sqlite.prepare(sql).get(...norm(args));
    return row ? { ...row } : null;
  };
  return { sqlite, db, raw, one };
}

function makeKv() {
  const store = new Map<string, any>();
  const puts: Array<{ key: string; options: any }> = [];
  return {
    store, puts,
    put: async (key: string, value: any, options?: any) => {
      puts.push({ key, options });
      store.set(key, value instanceof Uint8Array ? value.buffer.slice(
        value.byteOffset, value.byteOffset + value.byteLength) : value);
    },
    get: async (key: string) => store.get(key) ?? null,
    delete: async (key: string) => { store.delete(key); },
    list: async ({ prefix = '' }: any = {}) => ({
      keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

// Fake B2: intercepts fetch to the endpoint, stores objects,
// honours Range, records the Authorization header it was sent.
function fakeB2() {
  const objects = new Map<string, Uint8Array>();
  const calls: Array<{ method: string; url: string; authorization: string }> = [];
  // Failure injection: failPut / failGetStatus make B2 answer
  // that status instead of doing the operation.
  const state = { failPut: false, failGetStatus: 0 };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const u = String(url);
    if (!u.startsWith('https://s3.us-east-005.backblazeb2.com/')) {
      return realFetch(url, init);
    }
    const key = decodeURIComponent(new URL(u).pathname.replace('/studenthub-cuisb-files/', ''));
    calls.push({
      method: init.method ?? 'GET', url: u,
      authorization: init.headers?.Authorization ?? '',
    });
    if (init.method === 'PUT') {
      if (state.failPut) return new Response('InternalError', { status: 500 });
      objects.set(key, new Uint8Array(init.body));
      return new Response(null, { status: 200 });
    }
    if (init.method === 'DELETE') {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    if (state.failGetStatus) return new Response('InternalError', { status: state.failGetStatus });
    const bytes = objects.get(key);
    if (!bytes) return new Response('NoSuchKey', { status: 404 });
    const range = init.headers?.Range?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const start = Number(range[1]);
      if (start >= bytes.length) {
        return new Response(null, {
          status: 416, headers: { 'Content-Range': `bytes */${bytes.length}` },
        });
      }
      const end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
      return new Response(bytes.subarray(start, end + 1) as any, {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
          'Content-Length': String(end - start + 1),
        },
      });
    }
    return new Response(bytes as any, { status: 200 });
  }) as any;
  return { objects, calls, state, restore: () => { globalThis.fetch = realFetch; } };
}

const envFor = (h: any, kv: any = makeKv(), extra: any = {}) => ({
  gpa_db: h.db,
  PAPERS: kv,
  ADMIN_EMAILS: 'owner@x.test',
  ASSETS: { fetch: async () => new Response('spa', { status: 200 }) },
  B2_KEY_ID: 'test-key-id',
  B2_APPLICATION_KEY: 'test-application-key',
  B2_BUCKET: 'studenthub-cuisb-files',
  B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
  B2_REGION: 'us-east-005',
  ...extra,
});

function addUser(h: any, id: string, email = `${id}@x.test`) {
  h.raw(
    `INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program, semester, section)
     VALUES (?, ?, ?, ?, 'hash-secret', 'salt-secret', ?, 'BCS', 2, '2B')`,
    id, id, `ROLL-${id}`, email, Date.now(),
  );
  h.raw('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    `sess-${id}`, id, Date.now() + 3600_000);
  return { id, email, cookie: `session_id=sess-${id}` };
}

const req = (env: any, user: any, path: string, init: any = {}) =>
  app.request(path, {
    ...init,
    headers: { ...(user ? { Cookie: user.cookie } : {}), ...(init.headers ?? {}) },
  }, env);

const PDF = new TextEncoder().encode('%PDF-1.7\nfake pdf body for tests\n%%EOF');
function uploadForm(fields: Record<string, string>, file?: { name: string; bytes: Uint8Array }) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  if (file) form.set('file', new File([file.bytes as any], file.name, { type: 'application/pdf' }));
  return form;
}
const upload = (env: any, user: any, fields: Record<string, string>, file?: any) =>
  req(env, user, '/api/materials', { method: 'POST', body: uploadForm(fields, file) });

// ─── SigV4 ───────────────────────────────────────────────────────


// Cache default is now 'always'; popularity tests opt into
// Popular mode explicitly through the settings row.
function setPopular(h: any) {
  h.raw(`INSERT INTO storage_settings (id, cache_mode, updated_at)
         VALUES (1, 'popular', '') ON CONFLICT(id) DO UPDATE SET cache_mode = 'popular'`);
}

test('SigV4 matches the AWS documentation known-answer example', async () => {
  const signed = await signSigV4({
    method: 'GET',
    url: 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08',
    headers: {
      'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
      host: 'iam.amazonaws.com',
      'x-amz-date': '20150830T123600Z',
    },
    payloadHash: await sha256Hex(''),
    accessKey: 'AKIDEXAMPLE',
    secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    service: 'iam',
    date: new Date('2015-08-30T12:36:00Z'),
  });
  assert.equal(await sha256Hex(signed.canonicalRequest),
    'f536975d06c0309214f805bb90ccff089219ecd68b2577efef23edd43b7e1a59');
  assert.equal(signed.signature,
    '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
  assert.match(signed.authorization,
    /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20150830\/us-east-1\/iam\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=/);
});

test('storage keys are random under the kind prefix', () => {
  assert.match(materialStorageKey('slides'), /^slides\/[0-9a-f-]{36}\.pdf$/);
  assert.notEqual(materialStorageKey('notes'), materialStorageKey('notes'));
});

// ─── Owner-only writes, guest reads ──────────────────────────────

test('owner uploads to B2 then DB; guest and non-owner are denied writes', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const student = addUser(h, 'stu1');
  const b2 = fakeB2();
  try {
    const fields = { courseId: 'csc241', kind: 'slides', title: 'Lecture 17 — Abstract classes', label: 'Week 9' };
    const file = { name: 'lec17.pdf', bytes: PDF };

    assert.equal((await upload(env, null, fields, file)).status, 403, 'guest POST');
    assert.equal((await upload(env, student, fields, file)).status, 403, 'non-owner POST');
    assert.equal(b2.objects.size, 0, 'denied uploads never reach B2');

    const res = await upload(env, owner, fields, file);
    assert.equal(res.status, 201);
    const { material } = await res.json();
    assert.equal(material.courseId, 'CSC241');
    assert.equal(material.courseCode, 'CSC241');
    assert.equal(material.kind, 'slides');
    assert.equal(material.hasFile, true);
    assert.equal(material.sizeBytes, PDF.length);
    assert.equal(material.linkUrl, null);

    // Object landed in B2 under a random slides/ key, signed.
    assert.equal(b2.objects.size, 1);
    const [key] = [...b2.objects.keys()];
    assert.match(key, /^slides\/[0-9a-f-]{36}\.pdf$/);
    assert.match(b2.calls[0].authorization,
      /Credential=test-key-id\/\d{8}\/us-east-005\/s3\/aws4_request/);
    const row = h.one('SELECT * FROM course_materials WHERE id = ?', material.id);
    assert.equal(row.storage_provider, 'b2');
    assert.equal(row.storage_key, key);
    assert.equal(row.uploader_id, 'owner');

    // Guest list + file read.
    const list = await (await req(env, null, '/api/materials')).json();
    assert.equal(list.materials.length, 1);
    assert.equal(list.materials[0].title, 'Lecture 17 — Abstract classes');
    const fileRes = await req(env, null, `/api/materials/${material.id}/file`);
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.headers.get('Content-Type'), 'application/pdf');
    assert.match(fileRes.headers.get('Content-Disposition'), /inline/);
    assert.deepEqual(new Uint8Array(await fileRes.arrayBuffer()), PDF);

    // Range passthrough to B2.
    const ranged = await req(env, null, `/api/materials/${material.id}/file`,
      { headers: { Range: 'bytes=0-4' } });
    assert.equal(ranged.status, 206);
    assert.equal(await ranged.text(), '%PDF-');
    assert.equal(ranged.headers.get('Content-Range'), `bytes 0-4/${PDF.length}`);

    // PATCH/DELETE denied for guest + non-owner, allowed for owner.
    const patch = (user: any) => req(env, user, `/api/materials/${material.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Lecture 17 (fixed)' }),
    });
    assert.equal((await patch(null)).status, 403);
    assert.equal((await patch(student)).status, 403);
    assert.equal((await patch(owner)).status, 200);
    assert.equal(h.one('SELECT title FROM course_materials WHERE id = ?', material.id).title,
      'Lecture 17 (fixed)');

    assert.equal((await req(env, student, `/api/materials/${material.id}`,
      { method: 'DELETE' })).status, 403);
    assert.equal((await req(env, owner, `/api/materials/${material.id}`,
      { method: 'DELETE' })).status, 200);
    assert.equal(b2.objects.size, 0, 'B2 object deleted');
    assert.equal(h.one('SELECT COUNT(*) AS n FROM course_materials').n, 0);
  } finally { b2.restore(); }
});

// ─── Validation ──────────────────────────────────────────────────

test('PDF magic bytes, 10 MB cap, kind and link rules are enforced', async () => {
  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    const base = { courseId: 'CSC102', kind: 'notes', title: 'Unit 7' };
    // Not a PDF.
    let res = await upload(env, owner, base,
      { name: 'x.pdf', bytes: new TextEncoder().encode('not a pdf at all') });
    assert.equal(res.status, 400);
    // Over 10 MB (valid magic, too big).
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    big.set(PDF.subarray(0, 5));
    res = await upload(env, owner, base, { name: 'big.pdf', bytes: big });
    assert.equal(res.status, 413);
    // Slides/Notes without a file.
    res = await upload(env, owner, base);
    assert.equal(res.status, 400);
    // Link on notes, http link, junk link.
    res = await upload(env, owner, { ...base, linkUrl: 'https://example.com/x' },
      { name: 'x.pdf', bytes: PDF });
    assert.equal(res.status, 400);
    res = await upload(env, owner,
      { courseId: 'CSC102', kind: 'resources', title: 'R', linkUrl: 'http://example.com' });
    assert.equal(res.status, 400);
    res = await upload(env, owner,
      { courseId: 'CSC102', kind: 'resources', title: 'R', linkUrl: 'not a url' });
    assert.equal(res.status, 400);
    // Bad course / kind / title.
    res = await upload(env, owner, { ...base, courseId: 'nope!' }, { name: 'x.pdf', bytes: PDF });
    assert.equal(res.status, 400);
    res = await upload(env, owner, { ...base, kind: 'videos' }, { name: 'x.pdf', bytes: PDF });
    assert.equal(res.status, 400);
    assert.equal(b2.objects.size, 0, 'nothing invalid reached B2');

    // Resources link-only works and has no file to serve.
    res = await upload(env, owner,
      { courseId: 'CSC102', kind: 'resources', title: 'Rosen slides', linkUrl: 'https://example.com/rosen' });
    assert.equal(res.status, 201);
    const { material } = await res.json();
    assert.equal(material.hasFile, false);
    assert.equal(material.linkUrl, 'https://example.com/rosen');
    assert.equal((await req(env, null, `/api/materials/${material.id}/file`)).status, 404);

    // PATCH cannot strip the only link from a link-only resource,
    // nor move a link onto slides.
    const patch = (body: any) => req(env, owner, `/api/materials/${material.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal((await patch({ linkUrl: null })).status, 400);
    assert.equal((await patch({ kind: 'slides' })).status, 400);
    assert.equal((await patch({ kind: 'notes', linkUrl: null })).status, 400);
  } finally { b2.restore(); }
});

test('DB failure after B2 upload cleans up the orphan object', async () => {
  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    // Force the INSERT to fail: drop the table and block the
    // runtime ensure from recreating it with a view of that name.
    h.raw('DROP TABLE course_materials');
    h.raw('CREATE VIEW course_materials AS SELECT 1 AS id');
    const res = await upload(env, owner,
      { courseId: 'CSC241', kind: 'notes', title: 'X' }, { name: 'x.pdf', bytes: PDF });
    assert.equal(res.status, 500);
    assert.equal(b2.objects.size, 0, 'orphan B2 object removed');
  } finally { b2.restore(); }
});

// ─── Recents, trim, KV promotion ─────────────────────────────────

test('recents trim to 10 and KV promotion at 3 distinct openers', async () => {
  const h = makeDb(); setPopular(h); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    const ids: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await upload(env, owner,
        { courseId: 'CSC241', kind: 'notes', title: `Note ${i}` },
        { name: `n${i}.pdf`, bytes: PDF });
      ids.push((await res.json()).material.id);
    }
    const stu = addUser(h, 'stu1');
    // Guest recents: 401. Guest open: served, no recents row.
    assert.equal((await req(env, null, '/api/materials/recents')).status, 401);
    await req(env, null, `/api/materials/${ids[0]}/file`);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_recent_files').n, 0);

    // Open all 12 as one student: recents keep the latest 10.
    for (const id of ids) await req(env, stu, `/api/materials/${id}/file`);
    const recents = await (await req(env, stu, '/api/materials/recents')).json();
    assert.equal(recents.materials.length, 10);
    assert.equal(recents.materials[0].id, ids[11]);
    assert.ok(!recents.materials.some((m: any) => m.id === ids[0]));

    // One opener is not popular: no KV copy yet.
    assert.equal(kv.store.size, 0);
    assert.equal(h.one('SELECT is_cached FROM course_materials WHERE id = ?', ids[11]).is_cached, 0);

    // Second and third distinct openers cross the threshold.
    const stu2 = addUser(h, 'stu2');
    const stu3 = addUser(h, 'stu3');
    await req(env, stu2, `/api/materials/${ids[11]}/file`);
    assert.equal(kv.store.size, 0, '2 openers: not yet');
    await req(env, stu3, `/api/materials/${ids[11]}/file`);
    assert.ok(kv.store.has(`material:${ids[11]}`), '3 openers: promoted to KV');
    const put = kv.puts.find((p) => p.key === `material:${ids[11]}`);
    assert.equal(put.options.expirationTtl, 2592000);
    assert.equal(h.one('SELECT is_cached FROM course_materials WHERE id = ?', ids[11]).is_cached, 1);
    assert.ok(h.one('SELECT last_accessed_at FROM course_materials WHERE id = ?', ids[11]).last_accessed_at);

    // KV-first serving: B2 object gone, file still served + ranged.
    b2.objects.clear();
    const cached = await req(env, null, `/api/materials/${ids[11]}/file`,
      { headers: { Range: 'bytes=5-9' } });
    assert.equal(cached.status, 206);
    assert.equal(await cached.text(), new TextDecoder().decode(PDF.subarray(5, 10)));

    // Delete clears KV + recents rows too.
    assert.equal((await req(env, owner, `/api/materials/${ids[11]}`,
      { method: 'DELETE' })).status, 200);
    assert.ok(!kv.store.has(`material:${ids[11]}`));
    assert.equal(h.one(
      'SELECT COUNT(*) AS n FROM user_recent_files WHERE material_id = ?', ids[11]).n, 0);
  } finally { b2.restore(); }
});

// ─── MCP read-only notes scope ───────────────────────────────────

test('MCP notes:read lists materials; no write scope or tools exist', async () => {
  assert.ok((MCP_SCOPE_IDS as string[]).includes('notes:read'));
  assert.ok(!(MCP_SCOPE_IDS as string[]).includes('notes:write'));
  assert.equal(parseMcpScopes(['notes:write']), null);

  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'owner');
  const stu = addUser(h, 'stu1');
  const b2 = fakeB2();
  try {
    await upload(env, owner,
      { courseId: 'CSC241', kind: 'slides', title: 'Lec 17' }, { name: 'a.pdf', bytes: PDF });
    await upload(env, owner,
      { courseId: 'CSC102', kind: 'resources', title: 'Rosen', linkUrl: 'https://example.com' });

    const addToken = async (id: string, scopes: string[]) => {
      const token = `sh_mcp_${id.padEnd(32, 'x')}`;
      h.raw(
        `INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, scopes_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id, stu.id, id, await hashMcpToken(token), token.slice(-4),
        JSON.stringify(scopes), Date.now(),
      );
      return token;
    };
    const rpc = (token: string, method: string, params?: any) =>
      req(env, null, '/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });

    const reader = await addToken('reader', ['notes:read']);
    const listRes = await rpc(reader, 'tools/list'); const list = await listRes.json(); assert.ok(list.result, JSON.stringify(list));
    const names = list.result.tools.map((t: any) => t.name);
    assert.ok(names.includes('list_materials'));
    assert.ok(names.includes('get_material'));
    assert.ok(!names.some((n: string) => /material/.test(n) && /create|update|delete|upload/.test(n)));

    const call = await (await rpc(reader, 'tools/call', {
      name: 'list_materials', arguments: { courseCode: 'CSC241' },
    })).json();
    assert.equal(call.result.structuredContent.materials.length, 1);
    assert.equal(call.result.structuredContent.materials[0].title, 'Lec 17');

    const one = await (await rpc(reader, 'tools/call', {
      name: 'get_material', arguments: { id: 2 },
    })).json();
    assert.equal(one.result.structuredContent.material.linkUrl, 'https://example.com/');

    // A token without the scope sees neither tool nor data, and
    // cannot reach the REST write routes through MCP dispatch.
    const blind = await addToken('blind', ['profile:read']);
    const blindList = await (await rpc(blind, 'tools/list')).json();
    assert.ok(!blindList.result.tools.some((t: any) => t.name === 'list_materials'));
    const denied = await (await rpc(blind, 'tools/call', {
      name: 'list_materials', arguments: {},
    })).json();
    assert.equal(denied.result.isError, true);
  } finally { b2.restore(); }
});

// ─── Account deletion keeps materials ────────────────────────────

test('deleting the owner account keeps materials, drops recents', async () => {
  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'owner');
  const stu = addUser(h, 'stu1');
  const b2 = fakeB2();
  try {
    const res = await upload(env, owner,
      { courseId: 'CSC241', kind: 'notes', title: 'Unit 3' }, { name: 'u3.pdf', bytes: PDF });
    const { material } = await res.json();
    await req(env, stu, `/api/materials/${material.id}/file`);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_recent_files').n, 1);
    const saveRes = await req(env, stu, `/api/materials/${material.id}/save`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saved: true }),
    });
    assert.equal(saveRes.status, 200);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_saved_materials').n, 1);

    // Delete stu's account via the real route (password proof:
    // seed a known hash first).
    const { hashPassword } = await import('../src/worker/utils/crypto.ts');
    const { hash, salt } = await hashPassword('correct-password');
    h.raw('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?', hash, salt, stu.id);
    const del = await req(env, stu, '/api/account', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'correct-password' }),
    });
    assert.equal(del.status, 200, await del.clone().text().catch(() => ''));
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_recent_files').n, 0);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_saved_materials').n, 0,
      'saved rows deleted with the account');
    assert.equal(h.one('SELECT COUNT(*) AS n FROM course_materials').n, 1);

    // Owner deletion: material + B2 object survive, uploader nulled.
    h.raw('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?', hash, salt, owner.id);
    const delOwner = await req(env, owner, '/api/account', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'correct-password' }),
    });
    assert.equal(delOwner.status, 200);
    const row = h.one('SELECT * FROM course_materials WHERE id = ?', material.id);
    assert.ok(row, 'material survives owner deletion');
    assert.equal(row.uploader_id, null);
    assert.equal(b2.objects.size, 1, 'B2 object survives');
    const list = await (await req(env, null, '/api/materials')).json();
    assert.equal(list.materials.length, 1, 'still publicly listed');
  } finally { b2.restore(); }
});

// ─── Schema record ───────────────────────────────────────────────

test('migration 0027 records the materials schema, no user FK cascade', () => {
  const sql = readFileSync(
    new URL('../migrations/0027_course_materials.sql', import.meta.url), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS course_materials/);
  assert.match(sql, /storage_provider TEXT NOT NULL DEFAULT 'b2'/);
  assert.match(sql, /original_key/);
  assert.match(sql, /conversion_status/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS user_recent_files/);
  assert.doesNotMatch(sql, /REFERENCES users/);
  assert.doesNotMatch(sql, /ON DELETE CASCADE/);
  const sql28 = readFileSync(
    new URL('../migrations/0028_saved_materials_details.sql', import.meta.url), 'utf8');
  assert.match(sql28, /ALTER TABLE course_materials ADD COLUMN details TEXT/);
  assert.match(sql28, /CREATE TABLE IF NOT EXISTS user_saved_materials/);
  assert.match(sql28, /PRIMARY KEY \(user_id, material_id\)/);
});

// ─── B2/KV verification (fake B2/KV only, never live) ────────────

const saveReq = (env: any, user: any, id: number, body?: any) =>
  req(env, user, `/api/materials/${id}/save`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

test('B2 put failure -> 502, no DB row, no KV write; success writes no KV', async () => {
  const h = makeDb(); setPopular(h); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    const fields = { courseId: 'CSC241', kind: 'notes', title: 'Unit 3' };
    const file = { name: 'u3.pdf', bytes: PDF };

    b2.state.failPut = true;
    const failed = await upload(env, owner, fields, file);
    assert.equal(failed.status, 502);
    assert.ok((await failed.json()).error, 'clean JSON error');
    assert.equal(h.one('SELECT COUNT(*) AS n FROM course_materials').n, 0, 'no DB row');
    assert.equal(b2.objects.size, 0);
    assert.equal(kv.puts.length, 0, 'no KV write on failed upload');
    assert.equal(kv.store.size, 0);

    b2.state.failPut = false;
    const ok = await upload(env, owner, fields, file);
    assert.equal(ok.status, 201);
    assert.equal(kv.puts.length, 0, 'upload success writes no KV (promotion is open-driven)');
    assert.equal(kv.store.size, 0);
  } finally { b2.restore(); }
});

test('promotion counts distinct signed-in openers only, exactly at the 3rd', async () => {
  const h = makeDb(); setPopular(h); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    const { material } = await (await upload(env, owner,
      { courseId: 'CSC241', kind: 'notes', title: 'Popular' },
      { name: 'p.pdf', bytes: PDF })).json();
    const open = (user: any) => req(env, user, `/api/materials/${material.id}/file`);

    // Guests: served, but no recents and never any promotion.
    for (let i = 0; i < 3; i++) assert.equal((await open(null)).status, 200);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_recent_files').n, 0,
      'guest opens write no recents');
    assert.equal(kv.store.size, 0, 'guest opens never promote');

    // Same user three times is still one distinct opener.
    const stu1 = addUser(h, 'stu1');
    for (let i = 0; i < 3; i++) await open(stu1);
    assert.equal(h.one(
      'SELECT COUNT(DISTINCT user_id) AS n FROM user_recent_files WHERE material_id = ?',
      material.id).n, 1);
    assert.equal(kv.store.size, 0, '1 user x3: no promotion');
    assert.equal(kv.puts.length, 0);

    const stu2 = addUser(h, 'stu2');
    await open(stu2);
    assert.equal(kv.store.size, 0, '2 distinct: not yet');

    const stu3 = addUser(h, 'stu3');
    await open(stu3);
    assert.ok(kv.store.has(`material:${material.id}`), '3rd distinct opener promotes');
    const put = kv.puts.find((x) => x.key === `material:${material.id}`);
    assert.equal(put.options.expirationTtl, 2592000, '30-day TTL');
    assert.equal(h.one('SELECT is_cached FROM course_materials WHERE id = ?', material.id).is_cached, 1);
  } finally { b2.restore(); }
});

test('KV-first serving skips B2; ranges slice from KV and pass through B2', async () => {
  const h = makeDb(); setPopular(h); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    const { material } = await (await upload(env, owner,
      { courseId: 'CSC241', kind: 'slides', title: 'Lec 1' },
      { name: 'l1.pdf', bytes: PDF })).json();
    const b2Gets = () => b2.calls.filter((x) => x.method === 'GET').length;

    // Range from B2 (not cached yet): 206 passthrough slice.
    const ranged = await req(env, null, `/api/materials/${material.id}/file`,
      { headers: { Range: 'bytes=5-9' } });
    assert.equal(ranged.status, 206);
    assert.equal(await ranged.text(), new TextDecoder().decode(PDF.subarray(5, 10)));
    assert.equal(ranged.headers.get('Content-Range'), `bytes 5-9/${PDF.length}`);
    assert.ok(b2Gets() > 0, 'range came from B2');

    // Promote with 3 distinct openers, then KV must serve alone.
    for (const id of ['stu1', 'stu2', 'stu3']) {
      await req(env, addUser(h, id), `/api/materials/${material.id}/file`);
    }
    assert.ok(kv.store.has(`material:${material.id}`));
    const getsBefore = b2Gets();
    const full = await req(env, null, `/api/materials/${material.id}/file`);
    assert.equal(full.status, 200);
    assert.deepEqual(new Uint8Array(await full.arrayBuffer()), PDF);
    const kvRanged = await req(env, null, `/api/materials/${material.id}/file`,
      { headers: { Range: 'bytes=0-4' } });
    assert.equal(kvRanged.status, 206);
    assert.equal(await kvRanged.text(), '%PDF-');
    assert.equal(kvRanged.headers.get('Content-Range'), `bytes 0-4/${PDF.length}`);
    assert.equal(b2Gets(), getsBefore, 'KV hit: B2 get not called');
  } finally { b2.restore(); }
});

test('B2 get failure -> clean 502 JSON, B2 404 -> 404, bad range -> 416', async () => {
  const h = makeDb(); setPopular(h); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    const { material } = await (await upload(env, owner,
      { courseId: 'CSC102', kind: 'notes', title: 'Unit 7' },
      { name: 'u7.pdf', bytes: PDF })).json();
    const open = (init: any = {}) => req(env, null, `/api/materials/${material.id}/file`, init);

    b2.state.failGetStatus = 500;
    const failed = await open();
    assert.equal(failed.status, 502);
    assert.ok((await failed.json()).error, 'clean JSON error, no upstream body leak');
    b2.state.failGetStatus = 0;

    const badRange = await open({ headers: { Range: 'bytes=99999-' } });
    assert.equal(badRange.status, 416);
    assert.equal(badRange.headers.get('Content-Range'), `bytes */${PDF.length}`);

    b2.objects.clear(); // row points at a missing object
    const missing = await open();
    assert.equal(missing.status, 404);
    assert.ok((await missing.json()).error);
    assert.equal(kv.store.size, 0, 'failures never write KV');
  } finally { b2.restore(); }
});

test('delete removes KV copy, recents and saved rows', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const stu = addUser(h, 'stu1');
  const b2 = fakeB2();
  try {
    const { material } = await (await upload(env, owner,
      { courseId: 'CSC241', kind: 'notes', title: 'Doomed' },
      { name: 'd.pdf', bytes: PDF })).json();
    await req(env, stu, `/api/materials/${material.id}/file`); // recents row
    await saveReq(env, stu, material.id, { saved: true });     // saved row
    await kv.put(`material:${material.id}`, PDF, { expirationTtl: 2592000 });

    assert.equal((await req(env, owner, `/api/materials/${material.id}`,
      { method: 'DELETE' })).status, 200);
    assert.ok(!kv.store.has(`material:${material.id}`), 'KV copy removed');
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_recent_files WHERE material_id = ?',
      material.id).n, 0);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_saved_materials WHERE material_id = ?',
      material.id).n, 0);
    assert.equal(b2.objects.size, 0);
  } finally { b2.restore(); }
});

test('saved materials: guest 401, desired-state idempotent, per-user list', async () => {
  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'owner');
  const stu = addUser(h, 'stu1');
  const other = addUser(h, 'stu2');
  const b2 = fakeB2();
  try {
    const mk = async (title: string) => (await (await upload(env, owner,
      { courseId: 'CSC241', kind: 'notes', title },
      { name: 'x.pdf', bytes: PDF })).json()).material;
    const a = await mk('Alpha');
    const b = await mk('Beta');

    assert.equal((await req(env, null, '/api/materials/saved')).status, 401);
    assert.equal((await saveReq(env, null, a.id, { saved: true })).status, 401);
    assert.equal((await saveReq(env, stu, 99999, { saved: true })).status, 404);
    assert.equal((await saveReq(env, stu, 99999, { saved: false })).status, 404);

    // Desired-state save is idempotent; list carries summary rows,
    // newest save first.
    assert.deepEqual(await (await saveReq(env, stu, a.id, { saved: true })).json(), { saved: true });
    assert.deepEqual(await (await saveReq(env, stu, a.id, { saved: true })).json(), { saved: true });
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_saved_materials').n, 1);
    await saveReq(env, stu, b.id, { saved: true });
    const list = await (await req(env, stu, '/api/materials/saved')).json();
    assert.deepEqual(list.saved, [b.id, a.id]);
    assert.deepEqual(list.materials.map((m: any) => m.title), ['Beta', 'Alpha']);
    assert.equal(list.materials[0].courseCode, 'CSC241');

    // Another user's saved list is empty / not visible.
    const otherList = await (await req(env, other, '/api/materials/saved')).json();
    assert.deepEqual(otherList, { saved: [], materials: [] });

    // Desired-state unsave idempotent; bare POST toggles.
    assert.deepEqual(await (await saveReq(env, stu, a.id, { saved: false })).json(), { saved: false });
    assert.deepEqual(await (await saveReq(env, stu, a.id, { saved: false })).json(), { saved: false });
    assert.deepEqual(await (await saveReq(env, stu, a.id)).json(), { saved: true }, 'toggle on');
    assert.deepEqual(await (await saveReq(env, stu, a.id)).json(), { saved: false }, 'toggle off');
    const after = await (await req(env, stu, '/api/materials/saved')).json();
    assert.deepEqual(after.saved, [b.id]);
  } finally { b2.restore(); }
});

test('details round-trip: create, keep, cap, clear; MCP includes details', async () => {
  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'owner');
  const stu = addUser(h, 'stu1');
  const b2 = fakeB2();
  try {
    const res = await upload(env, owner,
      { courseId: 'CSC241', kind: 'notes', title: 'Unit 3', details: '  Covers inheritance + polymorphism.  ' },
      { name: 'u3.pdf', bytes: PDF });
    assert.equal(res.status, 201);
    const { material } = await res.json();
    assert.equal(material.details, 'Covers inheritance + polymorphism.', 'trimmed on create');

    const patch = (body: any) => req(env, owner, `/api/materials/${material.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    // Omitted = keep.
    let patched = await (await patch({ title: 'Unit 3 (fixed)' })).json();
    assert.equal(patched.material.details, 'Covers inheritance + polymorphism.');
    // Cap at 1000 chars.
    patched = await (await patch({ details: 'x'.repeat(1500) })).json();
    assert.equal(patched.material.details.length, 1000);
    patched = await (await patch({ details: 'Exam focus: abstract classes.' })).json();
    assert.equal(patched.material.details, 'Exam focus: abstract classes.');

    // List + saved summaries carry details too.
    const list = await (await req(env, null, '/api/materials')).json();
    assert.equal(list.materials[0].details, 'Exam focus: abstract classes.');

    // MCP list/get metadata includes details.
    const token = `sh_mcp_${'reader'.padEnd(32, 'x')}`;
    h.raw(
      `INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, scopes_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'reader', stu.id, 'reader', await hashMcpToken(token), token.slice(-4),
      JSON.stringify(['notes:read']), Date.now(),
    );
    const rpc = (params: any) => req(env, null, '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
    });
    const mcpList = await (await rpc({ name: 'list_materials', arguments: {} })).json();
    assert.equal(mcpList.result.structuredContent.materials[0].details,
      'Exam focus: abstract classes.');
    const mcpOne = await (await rpc({ name: 'get_material', arguments: { id: material.id } })).json();
    assert.equal(mcpOne.result.structuredContent.material.details,
      'Exam focus: abstract classes.');

    // null and empty both clear.
    patched = await (await patch({ details: null })).json();
    assert.equal(patched.material.details, null);
    await patch({ details: 'back again' });
    patched = await (await patch({ details: '   ' })).json();
    assert.equal(patched.material.details, null, 'blank clears');
    assert.equal(h.one('SELECT details FROM course_materials WHERE id = ?', material.id).details, null);
  } finally { b2.restore(); }
});

test('resource edit switches PDF <-> link, old copy cleared', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    // PDF resource with a KV popularity copy.
    let res = await upload(env, owner,
      { courseId: 'CSC241', kind: 'resources', title: 'Cheat sheet' },
      { name: 'cheat.pdf', bytes: PDF });
    assert.equal(res.status, 201);
    const { material } = await res.json();
    assert.equal(b2.objects.size, 1);
    await kv.put(`material:${material.id}`, PDF);
    const patchJson = (body: any) => req(env, owner, `/api/materials/${material.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    // PDF -> link: new link replaces the PDF, B2 + KV cleared.
    res = await patchJson({ linkUrl: 'https://example.com/cheat' });
    assert.equal(res.status, 200);
    let saved = (await res.json()).material;
    assert.equal(saved.hasFile, false);
    assert.equal(saved.linkUrl, 'https://example.com/cheat');
    assert.equal(saved.sizeBytes, null);
    assert.equal(b2.objects.size, 0, 'old PDF deleted from B2');
    assert.equal(kv.store.has(`material:${material.id}`), false, 'KV copy cleared');
    assert.equal((await req(env, null, `/api/materials/${material.id}/file`)).status, 404);

    // A bad replacement PDF leaves the link untouched.
    res = await req(env, owner, `/api/materials/${material.id}`, {
      method: 'PATCH',
      body: uploadForm({ title: 'Cheat sheet' },
        { name: 'x.pdf', bytes: new TextEncoder().encode('not a pdf') }),
    });
    assert.equal(res.status, 400);
    assert.equal(h.one('SELECT link_url FROM course_materials WHERE id = ?', material.id).link_url,
      'https://example.com/cheat');

    // Link -> PDF: multipart PDF replaces the link.
    res = await req(env, owner, `/api/materials/${material.id}`, {
      method: 'PATCH',
      body: uploadForm({ title: 'Cheat sheet', linkUrl: 'https://example.com/cheat' },
        { name: 'cheat2.pdf', bytes: PDF }),
    });
    assert.equal(res.status, 200);
    saved = (await res.json()).material;
    assert.equal(saved.hasFile, true);
    assert.equal(saved.linkUrl, null, 'link cleared on switch to PDF');
    assert.equal(b2.objects.size, 1);
    assert.equal((await req(env, null, `/api/materials/${material.id}/file`)).status, 200);

    // Metadata-only edit keeps the PDF; clearing an absent link too.
    res = await patchJson({ title: 'Cheat sheet v2', linkUrl: null });
    assert.equal(res.status, 200);
    saved = (await res.json()).material;
    assert.equal(saved.hasFile, true);
    assert.equal(b2.objects.size, 1, 'PDF kept on metadata edit');

    // Slides cannot switch to a PDF through PATCH.
    res = await upload(env, owner,
      { courseId: 'CSC241', kind: 'slides', title: 'L1' }, { name: 'l1.pdf', bytes: PDF });
    const slide = (await res.json()).material;
    res = await req(env, owner, `/api/materials/${slide.id}`, {
      method: 'PATCH',
      body: uploadForm({ title: 'L1' }, { name: 'l1b.pdf', bytes: PDF }),
    });
    assert.equal(res.status, 400);
  } finally { b2.restore(); }
});

// ─── Title edit, exact frontend payload ─────────────────────────

test('owner title edit with the full sheet payload saves (ready + converting)', async () => {
  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'owner', 'owner@x.test');
  // envFor owner recognition: ADMIN_EMAILS in envFor is owner@x.test
  const b2 = fakeB2();
  try {
    const res = await upload(env, owner,
      { courseId: 'CSC241', kind: 'slides', title: '01. Lecture 1', details: 'Introduction', label: 'Test' },
      { name: 'lec1.pdf', bytes: PDF });
    assert.equal(res.status, 201);
    const { material } = await res.json();
    // Exactly what updateMaterial sends for a metadata edit.
    const patch = await req(env, owner, `/api/materials/${material.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '01. Lecture 1 — Introduction', details: 'Introduction',
        label: 'Test', linkUrl: null,
      }),
    });
    assert.equal(patch.status, 200);
    assert.equal((await patch.json()).material.title, '01. Lecture 1 — Introduction');
    assert.equal(h.one('SELECT title FROM course_materials WHERE id = ?', material.id).title,
      '01. Lecture 1 — Introduction');

    // A still-converting PPTX (no PDF yet) edits the same way and
    // keeps its conversion state.
    h.raw(`INSERT INTO course_materials
      (course_id, kind, title, storage_provider, original_key, conversion_status,
       created_at, updated_at)
      VALUES ('CSC102', 'slides', '02. Lecture 2', 'b2', 'slides/x.pptx', 'converting', ?, ?)`,
      new Date().toISOString(), new Date().toISOString());
    const convId = h.one('SELECT MAX(id) AS id FROM course_materials').id;
    const patch2 = await req(env, owner, `/api/materials/${convId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '02. Lecture 2 — Sets', details: null, label: null, linkUrl: null,
      }),
    });
    assert.equal(patch2.status, 200);
    const row = h.one('SELECT title, conversion_status FROM course_materials WHERE id = ?', convId);
    assert.equal(row.title, '02. Lecture 2 — Sets');
    assert.equal(row.conversion_status, 'converting');
  } finally { b2.restore(); }
});

test('feedPosts: own courses only, attachments grouped, newest first', async () => {
  const { feedPosts } = await import('../src/shared/materials.ts');
  const base = {
    courseId: 'CSC241', courseName: 'OOP', kind: 'slides', label: null,
    details: null, linkUrl: null, sizeBytes: 1, hasFile: true,
    createdAt: '2026-12-27T00:00:00Z', updatedAt: '2026-12-27T00:00:00Z',
  };
  const posts = feedPosts([
    { ...base, id: 1, courseCode: 'CSC241', title: 'A', postId: 9, caption: 'hi', uploaderName: 'Sohayel Mahmud' },
    { ...base, id: 2, courseCode: 'CSC241', title: 'B', postId: 9 },
    { ...base, id: 3, courseCode: 'BIO310', title: 'C', postId: 10, createdAt: '2026-12-28T00:00:00Z' },
    { ...base, id: 4, courseCode: 'CSC241', title: 'Old', postId: null, createdAt: '2026-12-26T00:00:00Z' },
  ], ['CSC241']);
  assert.equal(posts.length, 2);
  assert.equal(posts[0].attachments.length, 2);
  assert.equal(posts[0].caption, 'hi');
  assert.equal(posts[1].attachments[0].title, 'Old');
});
