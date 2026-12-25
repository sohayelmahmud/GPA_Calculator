// Past papers on B2: new uploads B2-first (never KV), old KV
// papers dual-read, KV popularity cache at 3 distinct signed-in
// openers (30-day TTL, KV-first, Range), replace/delete
// invalidation, guest/owner guards unchanged. Fake B2 + KV only.
//   node --test tests/papers-b2.test.ts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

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

// ─── Harness (same shape as materials.test.ts) ───────────────────

function makeDb(skip: string[] = []) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql') && !skip.includes(f)).sort()) {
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
// honours Range. failPut injects an upload failure.
function fakeB2() {
  const objects = new Map<string, Uint8Array>();
  const state = { failPut: false };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const u = String(url);
    if (!u.startsWith('https://s3.us-east-005.backblazeb2.com/')) {
      return realFetch(url, init);
    }
    const key = decodeURIComponent(new URL(u).pathname.replace('/studenthub-cuisb-files/', ''));
    if (init.method === 'PUT') {
      if (state.failPut) return new Response('InternalError', { status: 500 });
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
  return { objects, state, restore: () => { globalThis.fetch = realFetch; } };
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

const PDF = new TextEncoder().encode('%PDF-1.7\npaper version one body\n%%EOF');
const PDF2 = new TextEncoder().encode('%PDF-1.7\npaper version two, corrected\n%%EOF');
const OLD = new TextEncoder().encode('%PDF-1.7\nold kv paper body\n%%EOF');

function uploadPapers(env: any, user: any, files: Array<{ name: string; bytes: Uint8Array }>) {
  const form = new FormData();
  for (const f of files) {
    form.append('files', new File([f.bytes as any], f.name, { type: 'application/pdf' }));
  }
  return req(env, user, '/api/admin/papers/upload', { method: 'POST', body: form });
}

async function uploadOne(env: any, owner: any, name = 'CSC241-FA25-Final.pdf', bytes = PDF) {
  const res = await uploadPapers(env, owner, [{ name, bytes }]);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.results[0].ok, true, JSON.stringify(body));
  return body;
}

function insertOldKvPaper(h: any, kv: any) {
  h.raw(
    `INSERT INTO papers (course_code, term, type, title, file_key, size_bytes)
     VALUES ('CSC102', 'FA24', 'Mid', NULL, 'CSC102/FA24-Mid', ?)`, OLD.length);
  const id = h.one("SELECT id FROM papers WHERE file_key = 'CSC102/FA24-Mid'").id;
  kv.store.set('CSC102/FA24-Mid', OLD.buffer.slice(OLD.byteOffset, OLD.byteOffset + OLD.byteLength));
  return id;
}

// ─── New upload goes to B2, not KV; serves + Range ───────────────


// Cache default is now 'always'; popularity tests opt into
// Popular mode explicitly through the settings row.
function setPopular(h: any) {
  h.raw(`INSERT INTO storage_settings (id, cache_mode, updated_at)
         VALUES (1, 'popular', '') ON CONFLICT(id) DO UPDATE SET cache_mode = 'popular'`);
}

test('new upload lands in B2 only and serves guest + Range', async () => {
  const h = makeDb(); setPopular(h); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    await uploadOne(env, owner);
    const row = h.one('SELECT * FROM papers');
    assert.equal(row.storage_provider, 'b2');
    assert.match(row.storage_key, /^papers\/[0-9a-f-]+\.pdf$/);
    assert.equal(row.content_type, 'application/pdf');
    assert.equal(row.is_cached, 0);
    assert.equal(row.file_key, 'CSC241/FA25-Final');
    assert.equal(b2.objects.size, 1);
    assert.deepEqual([...b2.objects.keys()], [row.storage_key]);
    assert.equal(kv.store.size, 0, 'nothing written to KV on upload');

    const guest = await req(env, null, `/api/studenthub/papers/${row.id}/file`);
    assert.equal(guest.status, 200);
    assert.equal(guest.headers.get('Content-Type'), 'application/pdf');
    assert.match(guest.headers.get('Content-Disposition'), /CSC241-FA25-Final\.pdf/);
    assert.equal(await guest.text(), new TextDecoder().decode(PDF));

    const ranged = await req(env, null, `/api/studenthub/papers/${row.id}/file`,
      { headers: { Range: 'bytes=0-4' } });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get('Content-Range'), `bytes 0-4/${PDF.length}`);
    assert.equal(await ranged.text(), '%PDF-');

    const suffix = await req(env, null, `/api/studenthub/papers/${row.id}/file`,
      { headers: { Range: 'bytes=-5' } });
    assert.equal(suffix.status, 206);
    assert.equal(await suffix.text(), new TextDecoder().decode(PDF.subarray(PDF.length - 5)));

    const bad = await req(env, null, `/api/studenthub/papers/${row.id}/file`,
      { headers: { Range: 'bytes=9999-' } });
    assert.equal(bad.status, 416);
    assert.equal(bad.headers.get('Content-Range'), `bytes */${PDF.length}`);
  } finally { b2.restore(); }
});

// ─── Old KV papers dual-read ─────────────────────────────────────

test('already-uploaded KV paper still serves, with Range', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const stu = addUser(h, 'stu1');
  const id = insertOldKvPaper(h, kv);
  assert.equal(h.one('SELECT storage_provider FROM papers WHERE id = ?', id).storage_provider, 'kv');

  const res = await req(env, null, `/api/studenthub/papers/${id}/file`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), new TextDecoder().decode(OLD));
  const ranged = await req(env, null, `/api/studenthub/papers/${id}/file`,
    { headers: { Range: 'bytes=0-4' } });
  assert.equal(ranged.status, 206);
  assert.equal(await ranged.text(), '%PDF-');

  // Signed-in open of a KV paper writes no popularity rows: it is
  // already in KV, there is nothing to promote.
  await req(env, stu, `/api/studenthub/papers/${id}/file`);
  assert.equal(h.one('SELECT COUNT(*) AS n FROM user_paper_opens').n, 0);

  kv.store.delete('CSC102/FA24-Mid');
  assert.equal((await req(env, null, `/api/studenthub/papers/${id}/file`)).status, 404);
});

// ─── Popularity promotion ────────────────────────────────────────

test('promotion at 3 distinct signed-in openers; guest/repeat never count', async () => {
  const h = makeDb(); setPopular(h); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    await uploadOne(env, owner);
    const id = h.one('SELECT id FROM papers').id;
    const file = (user: any, init: any = {}) =>
      req(env, user, `/api/studenthub/papers/${id}/file`, init);

    // Guests open freely, never count, never promote.
    for (let i = 0; i < 3; i++) assert.equal((await file(null)).status, 200);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_paper_opens').n, 0);
    assert.equal(kv.store.size, 0);

    // One student, repeat opens: still one distinct opener.
    const stu1 = addUser(h, 'stu1');
    for (let i = 0; i < 3; i++) await file(stu1);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_paper_opens').n, 1);
    assert.equal(kv.store.size, 0, 'repeat opens do not promote');

    const stu2 = addUser(h, 'stu2');
    await file(stu2);
    assert.equal(kv.store.size, 0, '2 distinct openers: not yet');

    // Third distinct opener crosses the threshold (via a Range
    // request: promotion fetches the full file from B2).
    const stu3 = addUser(h, 'stu3');
    const ranged = await file(stu3, { headers: { Range: 'bytes=0-4' } });
    assert.equal(ranged.status, 206);
    assert.ok(kv.store.has(`paper:${id}`), '3 openers: promoted to KV');
    const put = kv.puts.find((p) => p.key === `paper:${id}`);
    assert.equal(put.options.expirationTtl, 2592000);
    assert.equal(h.one('SELECT is_cached FROM papers WHERE id = ?', id).is_cached, 1);
    assert.ok(h.one('SELECT last_accessed_at FROM papers WHERE id = ?', id).last_accessed_at);

    // KV-first serving: B2 object gone, file still served + ranged.
    const savedObject = [...b2.objects.entries()][0];
    b2.objects.clear();
    const cached = await file(null, { headers: { Range: 'bytes=5-9' } });
    assert.equal(cached.status, 206);
    assert.equal(await cached.text(), new TextDecoder().decode(PDF.subarray(5, 10)));

    // TTL expiry: cache value gone, next signed-in open serves
    // from B2 and re-promotes.
    kv.store.delete(`paper:${id}`);
    b2.objects.set(savedObject[0], savedObject[1]);
    assert.equal((await file(stu1)).status, 200);
    assert.ok(kv.store.has(`paper:${id}`), 're-promoted after TTL expiry');
  } finally { b2.restore(); }
});

// ─── Upload failure / guards ─────────────────────────────────────

test('B2 upload failure leaves no DB row; guards unchanged', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const stu = addUser(h, 'stu1');
  const b2 = fakeB2();
  try {
    // Owner-only, same as before (guest stops at auth: 401).
    assert.equal((await uploadPapers(env, null,
      [{ name: 'CSC241-FA25-Final.pdf', bytes: PDF }])).status, 401);
    assert.equal((await uploadPapers(env, stu,
      [{ name: 'CSC241-FA25-Final.pdf', bytes: PDF }])).status, 403);
    assert.equal((await req(env, stu, '/api/admin/papers/usage')).status, 403);
    assert.equal((await req(env, owner, '/api/admin/papers/usage')).status, 200);

    // Bad name / oversize keep their per-file messages.
    const badName = await (await uploadPapers(env, owner,
      [{ name: 'final.pdf', bytes: PDF }])).json();
    assert.deepEqual(badName.results,
      [{ file: 'final.pdf', ok: false, message: 'Name must be CODE-TERM-TYPE.pdf' }]);

    // B2 down: clean per-file error, no row, nothing in KV.
    b2.state.failPut = true;
    const failed = await (await uploadPapers(env, owner,
      [{ name: 'CSC241-FA25-Final.pdf', bytes: PDF }])).json();
    assert.equal(failed.results[0].ok, false);
    assert.match(failed.results[0].message, /Upload failed/);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM papers').n, 0);
    assert.equal(kv.store.size, 0);
    b2.state.failPut = false;

    // B2 not configured: whole upload answers 503, as KV-missing did.
    const noB2 = envFor(h, kv, { B2_KEY_ID: undefined });
    assert.equal((await uploadPapers(noB2, owner,
      [{ name: 'CSC241-FA25-Final.pdf', bytes: PDF }])).status, 503);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM papers').n, 0);

    // Guest list + saved guards unchanged.
    await uploadOne(env, owner);
    const id = h.one('SELECT id FROM papers').id;
    const list = await (await req(env, null, '/api/studenthub/papers?codes=CSC241')).json();
    assert.equal(list.papers.length, 1);
    assert.equal(list.papers[0].id, id);
    assert.equal((await req(env, null, '/api/studenthub/papers/saved')).status, 401);
    const save = await req(env, stu, `/api/studenthub/papers/${id}/save`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saved: true }),
    });
    assert.deepEqual(await save.json(), { saved: true });
    const saved = await (await req(env, stu, '/api/studenthub/papers/saved')).json();
    assert.deepEqual(saved.saved, [id]);
  } finally { b2.restore(); }
});

// ─── Replace invalidation ────────────────────────────────────────

test('re-upload replaces B2 object + KV cache, keeps saved/openers', async () => {
  const h = makeDb(); setPopular(h); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    await uploadOne(env, owner);
    const before = h.one('SELECT * FROM papers');
    // Promote + bookmark, so replace has stale copies to clear.
    for (const s of ['stu1', 'stu2', 'stu3']) {
      await req(env, addUser(h, s), `/api/studenthub/papers/${before.id}/file`);
    }
    assert.ok(kv.store.has(`paper:${before.id}`));
    const stu1 = { id: 'stu1', cookie: 'session_id=sess-stu1' };
    await req(env, stu1, `/api/studenthub/papers/${before.id}/save`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saved: true }),
    });

    await uploadOne(env, owner, 'CSC241-FA25-Final.pdf', PDF2);
    const after = h.one('SELECT * FROM papers');
    assert.equal(after.id, before.id, 'same paper row');
    assert.notEqual(after.storage_key, before.storage_key);
    assert.equal(after.is_cached, 0);
    assert.equal(after.size_bytes, PDF2.length);
    assert.ok(!b2.objects.has(before.storage_key), 'old B2 object deleted');
    assert.ok(b2.objects.has(after.storage_key));
    assert.ok(!kv.store.has(`paper:${before.id}`), 'stale KV cache deleted');
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_saved_papers').n, 1,
      'bookmark survives a corrected re-upload');
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_paper_opens').n, 3);

    const served = await req(env, null, `/api/studenthub/papers/${before.id}/file`);
    assert.equal(await served.text(), new TextDecoder().decode(PDF2));

    // Failed replace keeps the live file untouched.
    b2.state.failPut = true;
    const failed = await (await uploadPapers(env, owner,
      [{ name: 'CSC241-FA25-Final.pdf', bytes: PDF }])).json();
    assert.equal(failed.results[0].ok, false);
    b2.state.failPut = false;
    assert.equal(h.one('SELECT storage_key FROM papers').storage_key, after.storage_key);
    const still = await req(env, null, `/api/studenthub/papers/${before.id}/file`);
    assert.equal(await still.text(), new TextDecoder().decode(PDF2));
  } finally { b2.restore(); }
});

test('re-uploading an old KV paper moves it to B2 and drops the KV file', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    const id = insertOldKvPaper(h, kv);
    await uploadOne(env, owner, 'CSC102-FA24-Mid.pdf', PDF2);
    const row = h.one('SELECT * FROM papers WHERE id = ?', id);
    assert.equal(row.storage_provider, 'b2');
    assert.match(row.storage_key, /^papers\//);
    assert.ok(!kv.store.has('CSC102/FA24-Mid'), 'old durable KV copy deleted');
    assert.ok(b2.objects.has(row.storage_key));
    const served = await req(env, null, `/api/studenthub/papers/${id}/file`);
    assert.equal(await served.text(), new TextDecoder().decode(PDF2));
  } finally { b2.restore(); }
});

// ─── Delete invalidation ─────────────────────────────────────────

test('owner delete clears B2, KV cache, saved and opener rows', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    await uploadOne(env, owner);
    const row = h.one('SELECT * FROM papers');
    for (const s of ['stu1', 'stu2', 'stu3']) {
      await req(env, addUser(h, s), `/api/studenthub/papers/${row.id}/file`);
    }
    assert.ok(kv.store.has(`paper:${row.id}`));
    await req(env, { cookie: 'session_id=sess-stu1' },
      `/api/studenthub/papers/${row.id}/save`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ saved: true }),
      });

    // Owner-only.
    assert.equal((await req(env, null, `/api/admin/papers/${row.id}`,
      { method: 'DELETE' })).status, 401);
    assert.equal((await req(env, { cookie: 'session_id=sess-stu1' },
      `/api/admin/papers/${row.id}`, { method: 'DELETE' })).status, 403);
    assert.equal((await req(env, owner, '/api/admin/papers/9999',
      { method: 'DELETE' })).status, 404);

    assert.equal((await req(env, owner, `/api/admin/papers/${row.id}`,
      { method: 'DELETE' })).status, 200);
    assert.equal(b2.objects.size, 0, 'B2 object deleted');
    assert.ok(!kv.store.has(`paper:${row.id}`), 'KV cache deleted');
    assert.equal(h.one('SELECT COUNT(*) AS n FROM papers').n, 0);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_saved_papers').n, 0);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM user_paper_opens').n, 0);
    assert.equal((await req(env, null, `/api/studenthub/papers/${row.id}/file`)).status, 404);

    // Deleting an old KV paper drops its KV file + row.
    const oldId = insertOldKvPaper(h, kv);
    assert.equal((await req(env, owner, `/api/admin/papers/${oldId}`,
      { method: 'DELETE' })).status, 200);
    assert.ok(!kv.store.has('CSC102/FA24-Mid'));
    assert.equal(h.one('SELECT COUNT(*) AS n FROM papers').n, 0);
  } finally { b2.restore(); }
});

// ─── Migration + runtime ensure ──────────────────────────────────

test('migration 0030 records storage fields; runtime ensure covers pre-0030 DBs', async () => {
  const sql = readFileSync(
    new URL('../migrations/0030_papers_b2.sql', import.meta.url), 'utf8');
  for (const needle of [
    "storage_provider TEXT NOT NULL DEFAULT 'kv'", 'storage_key', 'content_type',
    'is_cached', 'last_accessed_at', 'user_paper_opens', 'duplicate',
  ]) assert.ok(sql.includes(needle), `0030 mentions ${needle}`);

  // A database that never ran 0030: old KV paper + new upload
  // both work off the runtime ensure alone.
  const h = makeDb(['0030_papers_b2.sql']);
  const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    const oldId = insertOldKvPaper(h, kv);
    const oldRes = await req(env, null, `/api/studenthub/papers/${oldId}/file`);
    assert.equal(oldRes.status, 200);
    assert.equal(await oldRes.text(), new TextDecoder().decode(OLD));
    assert.equal(
      h.one('SELECT storage_provider FROM papers WHERE id = ?', oldId).storage_provider, 'kv');

    await uploadOne(env, owner);
    const row = h.one("SELECT * FROM papers WHERE file_key = 'CSC241/FA25-Final'");
    assert.equal(row.storage_provider, 'b2');
    assert.ok(b2.objects.has(row.storage_key));
  } finally { b2.restore(); }
});
