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
      objects.set(key, new Uint8Array(init.body));
      return new Response(null, { status: 200 });
    }
    if (init.method === 'DELETE') {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    const bytes = objects.get(key);
    if (!bytes) return new Response('NoSuchKey', { status: 404 });
    const range = init.headers?.Range?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const start = Number(range[1]);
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
  return { objects, calls, restore: () => { globalThis.fetch = realFetch; } };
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
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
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
});
