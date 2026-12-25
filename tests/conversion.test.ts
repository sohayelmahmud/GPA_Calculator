// Slides PPT/PPTX -> PDF conversion: magic checks, provider
// routing CloudConvert -> ConvertAPI -> iLovePDF with credit
// checks and fallback, owner retry/monitoring/config, stuck
// resume. Fake providers + fake B2 only — no live calls, no
// real credits.
//   node --test tests/conversion.test.ts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import {
  cleanConversionConfig, detectSlidesFormat, routingProviders,
} from '../src/worker/conversion.ts';
import {
  materialIsOpenable, materialMeta, validateMaterialInput, type Material,
} from '../src/shared/materials.ts';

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

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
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
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  const raw = (sql: string, ...args: any[]) => sqlite.prepare(sql).run(...norm(args));
  const one = (sql: string, ...args: any[]) => {
    const row: any = sqlite.prepare(sql).get(...norm(args));
    return row ? { ...row } : null;
  };
  const all = (sql: string, ...args: any[]) =>
    (sqlite.prepare(sql).all(...norm(args)) as any[]).map((r) => ({ ...r }));
  return { sqlite, db, raw, one, all };
}

const PDF_OUT = new TextEncoder().encode('%PDF-1.7\nconverted pdf\n%%EOF');
const PPTX = new Uint8Array([
  0x50, 0x4b, 0x03, 0x04,
  ...new TextEncoder().encode('[Content_Types].xml ppt/slides/slide1.xml fake deck'),
]);
const PPT = new Uint8Array([
  0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
  ...new TextEncoder().encode('legacy deck'),
]);

// Fake B2 + fake providers behind one fetch router. `calls`
// records provider steps in order so routing is assertable.
function fakeWorld() {
  const objects = new Map<string, Uint8Array>();
  const calls: string[] = [];
  const state = {
    ccCredits: 10, ccFail: false,
    caTotal: 250, caConsumed: 0, caFail: false,
    iloveCredits: 2500, iloveFail: false,
  };
  const realFetch = globalThis.fetch;
  const json = (body: any, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  });
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const u = String(url);
    if (u.startsWith('https://s3.us-east-005.backblazeb2.com/')) {
      const key = decodeURIComponent(new URL(u).pathname.replace('/studenthub-cuisb-files/', ''));
      if (init.method === 'PUT') { objects.set(key, new Uint8Array(init.body)); return new Response(null, { status: 200 }); }
      if (init.method === 'DELETE') { objects.delete(key); return new Response(null, { status: 204 }); }
      const bytes = objects.get(key);
      return bytes ? new Response(bytes as any, { status: 200 })
        : new Response('NoSuchKey', { status: 404 });
    }
    if (u === 'https://api.cloudconvert.com/v2/users/me') {
      calls.push('cc-credits');
      return json({ data: { credits: state.ccCredits } });
    }
    if (u === 'https://api.cloudconvert.com/v2/jobs') {
      calls.push('cc-job');
      if (state.ccFail) return json({ message: 'conversion exploded' }, 500);
      return json({ data: { id: 'job1', tasks: [
        { name: 'import-file', result: { form: { url: 'https://upload.cloudconvert.test/form', parameters: { key: 'k' } } } },
        { name: 'convert-file' }, { name: 'export-file' },
      ] } });
    }
    if (u === 'https://upload.cloudconvert.test/form') { calls.push('cc-upload'); return new Response(null, { status: 201 }); }
    if (u.startsWith('https://sync.api.cloudconvert.com/v2/jobs/')) {
      calls.push('cc-wait');
      return json({ data: { status: 'finished', tasks: [
        { name: 'export-file', status: 'finished', result: { files: [{ url: 'https://download.cloudconvert.test/out.pdf' }] } },
      ] } });
    }
    if (u === 'https://download.cloudconvert.test/out.pdf') return new Response(PDF_OUT as any, { status: 200 });
    if (u === 'https://v2.convertapi.com/user') {
      calls.push('ca-credits');
      return json({ ConversionsTotal: state.caTotal, ConversionsConsumed: state.caConsumed });
    }
    if (u.startsWith('https://v2.convertapi.com/convert/')) {
      calls.push('ca-convert');
      if (state.caFail) return json({ Message: 'convertapi exploded' }, 500);
      return json({ Files: [{ Url: 'https://download.convertapi.test/out.pdf' }], ConversionCost: 1 });
    }
    if (u === 'https://download.convertapi.test/out.pdf') return new Response(PDF_OUT as any, { status: 200 });
    if (u === 'https://api.ilovepdf.com/v1/start/officepdf') {
      calls.push('ilove-start');
      return json({ server: 'srv.ilovepdf.test', task: 'task1', remaining_credits: state.iloveCredits });
    }
    if (u === 'https://srv.ilovepdf.test/v1/upload') { calls.push('ilove-upload'); return json({ server_filename: 'srv.pptx' }); }
    if (u === 'https://srv.ilovepdf.test/v1/process') {
      calls.push('ilove-process');
      if (state.iloveFail) return json({ error: { message: 'ilovepdf exploded' } }, 500);
      return json({ status: 'TaskSuccess' });
    }
    if (u === 'https://srv.ilovepdf.test/v1/download/task1') return new Response(PDF_OUT as any, { status: 200 });
    return realFetch(url, init);
  }) as any;
  return { objects, calls, state, restore: () => { globalThis.fetch = realFetch; } };
}

const envFor = (h: any) => ({
  gpa_db: h.db,
  PAPERS: { get: async () => null, put: async () => {}, delete: async () => {} },
  ADMIN_EMAILS: 'owner@x.test',
  ASSETS: { fetch: async () => new Response('spa', { status: 200 }) },
  B2_KEY_ID: 'test-key-id', B2_APPLICATION_KEY: 'test-application-key',
  B2_BUCKET: 'studenthub-cuisb-files',
  B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com', B2_REGION: 'us-east-005',
  CLOUDCONVERT_API_KEY: 'fake-cc', CONVERTAPI_TOKEN: 'fake-ca',
  ILOVEPDF_PUBLIC_KEY: 'fake-public', ILOVEPDF_SECRET_KEY: 'fake-secret',
});

function addUser(h: any, id: string, email = `${id}@x.test`) {
  h.raw(
    `INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program, semester, section)
     VALUES (?, ?, ?, ?, 'hash', 'salt', ?, 'BCS', 2, '2B')`,
    id, id, `ROLL-${id}`, email, Date.now());
  h.raw('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    `sess-${id}`, id, Date.now() + 3600_000);
  return { id, email, cookie: `session_id=sess-${id}` };
}

// Collect waitUntil work so tests decide when conversion runs.
function makeCtx() {
  const pending: Promise<any>[] = [];
  return {
    pending,
    ctx: { waitUntil: (p: Promise<any>) => pending.push(p), passThroughOnException: () => {} },
    settle: async () => { await Promise.all(pending.splice(0)); },
  };
}
const req = (env: any, user: any, path: string, init: any = {}, ctx?: any) =>
  app.request(path, {
    ...init,
    headers: { ...(user ? { Cookie: user.cookie } : {}), ...(init.headers ?? {}) },
  }, env, ctx);

function upload(env: any, user: any, ctx: any, kind: string, name: string, bytes: Uint8Array) {
  const form = new FormData();
  form.set('courseId', 'CSC241');
  form.set('kind', kind);
  form.set('title', 'Lecture deck');
  form.set('file', new File([bytes as any], name));
  return req(env, user, '/api/materials', { method: 'POST', body: form }, ctx);
}

test('magic checks: pdf/ppt/pptx only, renamed zip refused', () => {
  assert.equal(detectSlidesFormat(PDF_OUT), 'pdf');
  assert.equal(detectSlidesFormat(PPT), 'ppt');
  assert.equal(detectSlidesFormat(PPTX), 'pptx');
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04,
    ...new TextEncoder().encode('[Content_Types].xml word/document.xml')]);
  assert.equal(detectSlidesFormat(zip), null);
  assert.equal(detectSlidesFormat(new TextEncoder().encode('hello')), null);
});

test('shared validation/meta: slides deck ok, notes deck refused, states in meta', () => {
  const file = { name: 'deck.pptx', type: '', size: 1000 };
  assert.deepEqual(validateMaterialInput({ kind: 'slides', title: 'x', file }), {});
  assert.match(validateMaterialInput({ kind: 'notes', title: 'x', file }).file ?? '', /Only PDF/);
  const base = {
    id: 1, courseId: 'CSC241', courseCode: 'CSC241', courseName: 'OOP',
    kind: 'slides', title: 'Deck', label: null, details: null, linkUrl: null,
    sizeBytes: 1000, hasFile: false, originalFormat: 'pptx',
    createdAt: '', updatedAt: '',
  } as Material;
  assert.equal(materialMeta({ ...base, conversionStatus: 'converting' }),
    'PPTX · Converting to PDF…');
  assert.equal(materialMeta({ ...base, conversionStatus: 'failed' }),
    'PPTX · Conversion failed');
  assert.equal(materialIsOpenable({ ...base, conversionStatus: 'converting' }), false);
  assert.equal(materialIsOpenable({ ...base, hasFile: true, conversionStatus: 'ready' }), true);
});

test('routing config: default order, disable, force, invalid refused', () => {
  assert.deepEqual(routingProviders({ order: ['cloudconvert', 'convertapi', 'ilovepdf'], disabled: [], force: null }),
    ['cloudconvert', 'convertapi', 'ilovepdf']);
  assert.deepEqual(routingProviders({ order: ['ilovepdf', 'cloudconvert', 'convertapi'], disabled: ['cloudconvert'], force: null }),
    ['ilovepdf', 'convertapi']);
  assert.deepEqual(routingProviders({ order: ['cloudconvert', 'convertapi', 'ilovepdf'], disabled: [], force: 'ilovepdf' }),
    ['ilovepdf']);
  assert.equal(cleanConversionConfig({ order: ['cloudconvert'], disabled: [], force: null }), null);
  assert.equal(cleanConversionConfig({ order: ['cloudconvert', 'convertapi', 'nope'], disabled: [], force: null }), null);
  assert.equal(cleanConversionConfig({ order: ['cloudconvert', 'convertapi', 'ilovepdf'], disabled: [], force: 'nope' }), null);
});

test('pptx slides: converting first, CloudConvert converts, original retained, PDF served', async () => {
  const h = makeDb(); const world = fakeWorld();
  try {
    const env = envFor(h);
    const owner = addUser(h, 'owner', 'owner@x.test');
    const { ctx, settle } = makeCtx();
    const res = await upload(env, owner, ctx, 'slides', 'deck.pptx', PPTX);
    assert.equal(res.status, 201);
    const { material } = await res.json();
    assert.equal(material.conversionStatus, 'converting');
    assert.equal(material.hasFile, false);
    assert.equal(material.originalFormat, 'pptx');
    // Original already in B2 before conversion runs.
    assert.equal([...world.objects.keys()].filter((k) => k.endsWith('.pptx')).length, 1);
    await settle();
    const row = h.one('SELECT * FROM course_materials WHERE id = ?', material.id);
    assert.equal(row.conversion_status, 'ready');
    assert.equal(row.conversion_provider, 'cloudconvert');
    assert.ok(row.original_key.endsWith('.pptx'));
    assert.ok(row.pdf_key.endsWith('.pdf'));
    assert.equal(row.storage_key, row.pdf_key);
    assert.ok(world.objects.has(row.original_key), 'original retained');
    assert.ok(world.objects.has(row.pdf_key), 'converted PDF in B2');
    assert.deepEqual(world.calls, ['cc-credits', 'cc-job', 'cc-upload', 'cc-wait']);
    const attempts = h.all('SELECT * FROM conversion_attempts');
    assert.deepEqual(attempts.map((a: any) => [a.provider, a.status]), [['cloudconvert', 'success']]);
    // Viewer serves the converted PDF to a guest.
    const file = await req(env, null, `/api/materials/${material.id}/file`);
    assert.equal(file.status, 200);
    assert.match(await file.text(), /converted pdf/);
  } finally { world.restore(); }
});

test('CloudConvert low credits skips to ConvertAPI; iLovePDF untouched', async () => {
  const h = makeDb(); const world = fakeWorld();
  try {
    world.state.ccCredits = 1; // office needs min 2
    const env = envFor(h);
    const owner = addUser(h, 'owner', 'owner@x.test');
    const { ctx, settle } = makeCtx();
    const res = await upload(env, owner, ctx, 'slides', 'deck.ppt', PPT);
    assert.equal(res.status, 201);
    await settle();
    const row = h.one('SELECT * FROM course_materials');
    assert.equal(row.conversion_status, 'ready');
    assert.equal(row.conversion_provider, 'convertapi');
    assert.deepEqual(world.calls, ['cc-credits', 'ca-credits', 'ca-convert']);
    assert.deepEqual(
      h.all('SELECT provider, status FROM conversion_attempts ORDER BY id')
        .map((a: any) => [a.provider, a.status]),
      [['cloudconvert', 'skipped'], ['convertapi', 'success']]);
  } finally { world.restore(); }
});

test('failure falls through CloudConvert -> ConvertAPI -> iLovePDF', async () => {
  const h = makeDb(); const world = fakeWorld();
  try {
    world.state.ccFail = true;
    world.state.caFail = true;
    const env = envFor(h);
    const owner = addUser(h, 'owner', 'owner@x.test');
    const { ctx, settle } = makeCtx();
    await upload(env, owner, ctx, 'slides', 'deck.pptx', PPTX);
    await settle();
    const row = h.one('SELECT * FROM course_materials');
    assert.equal(row.conversion_status, 'ready');
    assert.equal(row.conversion_provider, 'ilovepdf');
    assert.deepEqual(
      h.all('SELECT provider, status FROM conversion_attempts ORDER BY id')
        .map((a: any) => [a.provider, a.status]),
      [['cloudconvert', 'failed'], ['convertapi', 'failed'], ['ilovepdf', 'success']]);
  } finally { world.restore(); }
});

test('all fail: failed state, file 409, guest sees it, owner retry recovers', async () => {
  const h = makeDb(); const world = fakeWorld();
  try {
    world.state.ccFail = true; world.state.caFail = true; world.state.iloveFail = true;
    const env = envFor(h);
    const owner = addUser(h, 'owner', 'owner@x.test');
    const student = addUser(h, 'student');
    const first = makeCtx();
    const res = await upload(env, owner, first.ctx, 'slides', 'deck.pptx', PPTX);
    const { material } = await res.json();
    await first.settle();
    let row = h.one('SELECT * FROM course_materials WHERE id = ?', material.id);
    assert.equal(row.conversion_status, 'failed');
    assert.match(row.conversion_error, /iLovePDF/);
    assert.ok(world.objects.has(row.original_key), 'original never lost');
    const file = await req(env, null, `/api/materials/${material.id}/file`);
    assert.equal(file.status, 409);
    const list = await (await req(env, null, '/api/materials')).json();
    assert.equal(list.materials[0].conversionStatus, 'failed');
    // Student cannot retry; owner can, and it recovers.
    const denied = await req(env, student, `/api/materials/${material.id}/retry-conversion`, { method: 'POST' });
    assert.equal(denied.status, 403);
    world.state.ccFail = false;
    const second = makeCtx();
    const retry = await req(env, owner, `/api/materials/${material.id}/retry-conversion`,
      { method: 'POST' }, second.ctx);
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).material.conversionStatus, 'converting');
    await second.settle();
    row = h.one('SELECT * FROM course_materials WHERE id = ?', material.id);
    assert.equal(row.conversion_status, 'ready');
  } finally { world.restore(); }
});

test('upload guards: deck for notes, fake deck, extension mismatch, guest', async () => {
  const h = makeDb(); const world = fakeWorld();
  try {
    const env = envFor(h);
    const owner = addUser(h, 'owner', 'owner@x.test');
    const { ctx } = makeCtx();
    assert.equal((await upload(env, owner, ctx, 'notes', 'deck.pptx', PPTX)).status, 400);
    assert.equal((await upload(env, owner, ctx, 'resources', 'deck.pptx', PPTX)).status, 400);
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04,
      ...new TextEncoder().encode('[Content_Types].xml word/document.xml')]);
    assert.equal((await upload(env, owner, ctx, 'slides', 'deck.pptx', zip)).status, 400);
    assert.equal((await upload(env, owner, ctx, 'slides', 'deck.pdf', PPTX)).status, 400);
    assert.equal((await upload(env, null, ctx, 'slides', 'deck.pptx', PPTX)).status, 403);
    assert.equal(h.all('SELECT * FROM course_materials').length, 0);
  } finally { world.restore(); }
});

test('monitoring + config: owner only, credits/order/low, persist + force routing', async () => {
  const h = makeDb(); const world = fakeWorld();
  try {
    world.state.ccCredits = 3; // low (<=4)
    world.state.caConsumed = 240; // 10 left, low
    const env = envFor(h);
    const owner = addUser(h, 'owner', 'owner@x.test');
    const student = addUser(h, 'student');
    assert.equal((await req(env, null, '/api/materials/conversion-monitor')).status, 403);
    assert.equal((await req(env, student, '/api/materials/conversion-monitor')).status, 403);
    const monitor = await (await req(env, owner, '/api/materials/conversion-monitor')).json();
    assert.deepEqual(monitor.providers.map((p: any) => p.id),
      ['cloudconvert', 'convertapi', 'ilovepdf']);
    assert.equal(monitor.providers[0].remaining, 3);
    assert.equal(monitor.providers[0].low, true);
    assert.equal(monitor.providers[1].remaining, 10);
    assert.equal(monitor.providers[1].used, 240);
    assert.equal(monitor.providers[2].remaining, 2500);
    assert.deepEqual(monitor.config,
      { order: ['cloudconvert', 'convertapi', 'ilovepdf'], disabled: [], force: null });

    const put = (user: any, body: any) => req(env, user, '/api/materials/conversion-config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal((await put(student, monitor.config)).status, 403);
    assert.equal((await put(owner, { order: ['cloudconvert'], disabled: [], force: null })).status, 400);
    // Force iLovePDF: persisted, and the next conversion uses only it.
    const forced = await put(owner, {
      order: ['convertapi', 'cloudconvert', 'ilovepdf'], disabled: ['cloudconvert'], force: 'ilovepdf',
    });
    assert.equal(forced.status, 200);
    const again = await (await req(env, owner, '/api/materials/conversion-monitor')).json();
    assert.deepEqual(again.config,
      { order: ['convertapi', 'cloudconvert', 'ilovepdf'], disabled: ['cloudconvert'], force: 'ilovepdf' });
    assert.deepEqual(again.providers.map((p: any) => p.id),
      ['convertapi', 'cloudconvert', 'ilovepdf']);
    world.calls.length = 0;
    const { ctx, settle } = makeCtx();
    await upload(env, owner, ctx, 'slides', 'deck.pptx', PPTX);
    await settle();
    assert.deepEqual(world.calls, ['ilove-start', 'ilove-upload', 'ilove-process']);
    assert.equal(h.one('SELECT conversion_provider FROM course_materials').conversion_provider, 'ilovepdf');
  } finally { world.restore(); }
});

test('iLovePDF low credits stops before upload (no credit spent)', async () => {
  const h = makeDb(); const world = fakeWorld();
  try {
    world.state.iloveCredits = 5; // office needs 10
    const env = envFor(h);
    const owner = addUser(h, 'owner', 'owner@x.test');
    await req(env, owner, '/api/materials/conversion-config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order: ['cloudconvert', 'convertapi', 'ilovepdf'], disabled: [], force: 'ilovepdf' }),
    });
    const { ctx, settle } = makeCtx();
    await upload(env, owner, ctx, 'slides', 'deck.pptx', PPTX);
    await settle();
    assert.deepEqual(world.calls, ['ilove-start']);
    assert.equal(h.one('SELECT conversion_status FROM course_materials').conversion_status, 'failed');
  } finally { world.restore(); }
});

test('stuck converting resumes on list open; fresh converting retry is 409', async () => {
  const h = makeDb(); const world = fakeWorld();
  try {
    const env = envFor(h);
    const owner = addUser(h, 'owner', 'owner@x.test');
    world.objects.set('slides/stuck.pptx', PPTX);
    const old = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    h.raw(
      `INSERT INTO course_materials
        (course_id, kind, title, storage_provider, original_key, conversion_status,
         size_bytes, content_type, created_at, updated_at)
       VALUES ('CSC241', 'slides', 'Stuck deck', 'b2', 'slides/stuck.pptx', 'converting', ?, ?, ?, ?)`,
      PPTX.length, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', old, old);
    const { ctx, settle } = makeCtx();
    const list = await req(env, null, '/api/materials', {}, ctx);
    assert.equal(list.status, 200);
    await settle();
    assert.equal(h.one('SELECT conversion_status FROM course_materials').conversion_status, 'ready');

    // Fresh converting: owner retry refused, no double spend.
    h.raw("UPDATE course_materials SET conversion_status = 'converting', updated_at = ?",
      new Date().toISOString());
    const id = h.one('SELECT id FROM course_materials').id;
    const retry = await req(env, owner, `/api/materials/${id}/retry-conversion`, { method: 'POST' });
    assert.equal(retry.status, 409);
  } finally { world.restore(); }
});

test('delete removes converted PDF and retained original', async () => {
  const h = makeDb(); const world = fakeWorld();
  try {
    const env = envFor(h);
    const owner = addUser(h, 'owner', 'owner@x.test');
    const { ctx, settle } = makeCtx();
    const res = await upload(env, owner, ctx, 'slides', 'deck.pptx', PPTX);
    const { material } = await res.json();
    await settle();
    assert.equal(world.objects.size, 2);
    const del = await req(env, owner, `/api/materials/${material.id}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.equal(world.objects.size, 0);
    assert.equal(h.all('SELECT * FROM conversion_attempts').length, 0);
  } finally { world.restore(); }
});
