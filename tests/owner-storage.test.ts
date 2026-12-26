import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { ownerRoutes } from '../src/worker/routes/owner.ts';
import { listObjects } from '../src/worker/storage.ts';

// Storage page (Jim, 26 Dec 2026): actual B2 file count/size with
// per-folder breakdown, old KV papers separate, and a resumable
// migrate-old-papers action that never deletes the KV original
// until the B2 copy is verified and the record switched.

const PDF = new TextEncoder().encode('%PDF-1.7\nold paper\n%%EOF');
const PDF2 = new TextEncoder().encode('%PDF-1.7\nsecond old paper, longer\n%%EOF');

function harness(failPutFor = '') {
  const papers = [
    { id: 1, file_key: 'CSC241/FA25-Midterm', size_bytes: PDF.length, storage_provider: 'kv', storage_key: null },
    { id: 2, file_key: 'CSC102/FA25-Final', size_bytes: PDF2.length, storage_provider: 'kv', storage_key: null },
  ];
  const kv = new Map<string, ArrayBuffer>([
    ['CSC241/FA25-Midterm', PDF.buffer.slice(0) as ArrayBuffer],
    ['CSC102/FA25-Final', PDF2.buffer.slice(0) as ArrayBuffer],
  ]);
  const b2 = new Map<string, Uint8Array>();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const u = new URL(String(url));
    const key = decodeURIComponent(u.pathname.replace(/^\/bucket\/?/, ''));
    if (init.method === 'PUT') {
      if (failPutFor && papers.some((p) => p.file_key === failPutFor)
        && b2.size >= 1) return new Response('err', { status: 500 });
      b2.set(key, new Uint8Array(init.body));
      return new Response(null, { status: 200 });
    }
    if (init.method === 'DELETE') { b2.delete(key); return new Response(null, { status: 204 }); }
    if (!key) { // ListObjectsV2
      const contents = [...b2.entries()].map(([k, v]) =>
        `<Contents><Key>${k}</Key><Size>${v.length}</Size></Contents>`).join('');
      return new Response(
        `<ListBucketResult>${contents}<IsTruncated>false</IsTruncated></ListBucketResult>`,
        { status: 200, headers: { 'content-type': 'application/xml' } });
    }
    const bytes = b2.get(key);
    return bytes ? new Response(bytes as any, { status: 200 })
      : new Response('NoSuchKey', { status: 404 });
  }) as any;

  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes("storage_provider = 'kv'")) {
        return { n: papers.filter((p) => p.storage_provider === 'kv').length };
      }
      return { n: 0, bytes: 0, files: 0, b2n: 0, b2bytes: 0, kvn: 2, kvbytes: PDF.length + PDF2.length };
    },
    all: async () => sql.includes('FROM papers')
      ? { results: papers.filter((p) => p.storage_provider === 'kv').slice(0, 5) }
      : { results: [] },
    run: async () => {
      if (sql.startsWith('UPDATE papers SET storage_provider')) {
        const row = papers.find((p) => p.id === args[2]);
        if (row && row.storage_provider === 'kv') {
          row.storage_provider = 'b2'; row.storage_key = args[0];
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 0 } };
      }
      return { meta: { changes: 1 } };
    },
  });
  const env: any = {
    gpa_db: { prepare: (sql: string) => stmt(sql) },
    PAPERS: {
      get: async (k: string) => kv.get(k) ?? null,
      put: async (k: string, v: any) => { kv.set(k, v); },
      delete: async (k: string) => { kv.delete(k); },
    },
    ADMIN_EMAILS: 'owner@x.test',
    B2_KEY_ID: 'k', B2_APPLICATION_KEY: 's', B2_BUCKET: 'bucket',
    B2_ENDPOINT: 'https://s3.example.test', B2_REGION: 'us-east-005',
  };
  const app = new Hono<any>();
  app.use('*', async (c, next) => { c.set('user', { id: 'u1', email: 'owner@x.test' }); await next(); });
  app.route('/', ownerRoutes);
  return {
    papers, kv, b2, env,
    call: () => app.request('/api/owner/migrate-old-papers', { method: 'POST' }, env,
      { waitUntil: () => {}, passThroughOnException: () => {} } as any),
    restore: () => { globalThis.fetch = realFetch; },
  };
}

test('migrate copies KV papers to B2, switches record, then deletes KV original', async () => {
  const h = harness();
  try {
    const res = await h.call();
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.migrated, 2);
    assert.equal(body.remaining, 0);
    assert.ok(h.papers.every((p) => p.storage_provider === 'b2' && p.storage_key?.startsWith('papers/')));
    assert.equal(h.kv.has('CSC241/FA25-Midterm'), false);
    assert.equal(h.b2.size, 2);
    // Idempotent: second run migrates nothing.
    const again: any = await (await h.call()).json();
    assert.equal(again.migrated, 0);
    assert.equal(again.remaining, 0);
  } finally { h.restore(); }
});

test('B2 failure mid-way leaves that paper safe in KV, resumable', async () => {
  const h = harness('CSC102/FA25-Final');
  try {
    const body: any = await (await h.call()).json();
    assert.equal(body.migrated, 1);
    assert.equal(body.remaining, 1);
    assert.equal(body.failures.length, 1);
    const left = h.papers.find((p) => p.id === 2)!;
    assert.equal(left.storage_provider, 'kv');
    assert.ok(h.kv.has('CSC102/FA25-Final'), 'KV original kept');
  } finally { h.restore(); }
});

test('B2 listing groups actual files by folder', async () => {
  const h = harness();
  try {
    h.b2.set('slides/a.pdf', new Uint8Array(100));
    h.b2.set('slides/b.pptx', new Uint8Array(50));
    h.b2.set('papers/c.pdf', new Uint8Array(25));
    const listing = await listObjects({
      keyId: 'k', applicationKey: 's', bucket: 'bucket',
      endpoint: 'https://s3.example.test', region: 'us-east-005',
    });
    assert.equal(listing.files, 3);
    assert.equal(listing.bytes, 175);
    assert.deepEqual(listing.originals, { count: 1, bytes: 50 });
    assert.deepEqual(listing.pdfs, { count: 2, bytes: 125 });
    assert.deepEqual(listing.folders, [
      { name: 'slides', count: 2, bytes: 150 },
      { name: 'papers', count: 1, bytes: 25 },
    ]);
  } finally { h.restore(); }
});

test('storage UI: B2 expandable folders, migrate button only when old papers remain', () => {
  const owner = readFileSync(new URL('../src/web/components/you/OwnerSection.tsx', import.meta.url), 'utf8');
  assert.match(owner, /actual files/);
  assert.match(owner, /aria-expanded=\{expanded\}/);
  assert.match(owner, /data\.storage\.b2\.folders\.map/);
  assert.match(owner, /legacyPapers\.count > 0/);
  assert.match(owner, /Migrate old papers to B2/);
  assert.match(owner, /not in B2 yet, not counted above/);
  // Approved mock: no repeated used/free or cached MB in subtitles,
  // KV bar scaled to 1 GB with a thin yellow budget marker, and
  // unique files (original + converted PDF counted once) beside actual.
  assert.match(owner, /uniqueFiles\} unique files/);
  assert.doesNotMatch(owner, /used · 10 GB free/);
  assert.match(owner, /cached copies · budget/);
  assert.match(owner, /limitBytes=\{1024 \*\* 3\}/);
  assert.match(owner, /markerBytes=\{data\.storage\.kv\.budgetMb/);
  assert.match(owner, /bg-yellow-400/);
  assert.match(owner, /Originals \(PPT\/PPTX\)/);
  const routes = readFileSync(new URL('../src/worker/routes/owner.ts', import.meta.url), 'utf8');
  assert.match(routes, /unique_files/);
  assert.match(routes, /original_key IS NOT NULL/);
});
