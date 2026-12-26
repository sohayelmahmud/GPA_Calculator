import { Hono } from 'hono';
import type { AppContext, Env } from '../types';
import { isOwner } from '../cr.ts';
import { CUI_BCS_COURSES } from '../../shared/cuiCourses.ts';
import {
    deleteObject, getObject, materialStorageKey, putObject, storageConfig,
} from '../storage.ts';
import {
    CONVERSION_STUCK_MS, SLIDES_CONTENT_TYPES,
    detectSlidesFormat, ensureConversionSchema, isPdfBytes, runConversion,
} from '../conversion.ts';
import {
    loadStorageSettings, maybeWarmCache, shouldCache, writeCacheCopy,
} from '../storageSettings.ts';

// Course materials: Slides / Notes / Resources per course.
// Viewing is public (guests included, "All" filtering is
// client-side); upload/edit/delete is owner-only, enforced here
// via ADMIN_EMAILS (isOwner, same recognition as papers/whoami).
// Files are PDFs in Backblaze B2, served through this route.
// Slides may also be PPT/PPTX: the original is retained in B2
// and converted to PDF in the background (conversion.ts); the
// viewer only ever serves the converted PDF.
// popular files are silently copied into the PAPERS KV namespace
// (key material:<id>) — B2 stays the only durable copy.

export const materialRoutes = new Hono<AppContext>();

export const MATERIAL_KINDS = ['slides', 'notes', 'resources'] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

// Upload cap, cache mode/threshold/budget/TTL are owner settings
// (storageSettings.ts); originals always go to B2.
const RECENTS_LIMIT = 10;
const codePattern = /^[A-Z]{2,4}\d{3}[A-Z]?$/;

const kvKey = (id: number) => `material:${id}`;

// Runtime ensure, same pattern as study plans/tasks: migration
// 0027 creates these properly; ensuring here means deploy order
// never breaks the page. Keyed on the DB binding object so a
// second database (tests, another env) still gets ensured.
const ensuredDbs = new WeakSet<object>();
export async function ensureMaterialsSchema(db: D1Database): Promise<void> {
    if (ensuredDbs.has(db)) return;
    try {
        for (const sql of [
            `CREATE TABLE IF NOT EXISTS course_materials (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                course_id TEXT NOT NULL,
                kind TEXT NOT NULL CHECK (kind IN ('slides', 'notes', 'resources')),
                title TEXT NOT NULL, label TEXT, details TEXT, link_url TEXT,
                storage_provider TEXT NOT NULL DEFAULT 'b2',
                storage_key TEXT, original_key TEXT, pdf_key TEXT,
                conversion_status TEXT, size_bytes INTEGER, content_type TEXT,
                is_cached INTEGER NOT NULL DEFAULT 0, last_accessed_at TEXT,
                uploader_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
            `CREATE INDEX IF NOT EXISTS idx_course_materials_course
                ON course_materials (course_id, kind, created_at)`,
            `CREATE TABLE IF NOT EXISTS user_recent_files (
                user_id TEXT NOT NULL, material_id INTEGER NOT NULL,
                opened_at TEXT NOT NULL, PRIMARY KEY (user_id, material_id))`,
            `CREATE INDEX IF NOT EXISTS idx_user_recent_files_material
                ON user_recent_files (material_id)`,
            `CREATE TABLE IF NOT EXISTS user_saved_materials (
                user_id TEXT NOT NULL, material_id INTEGER NOT NULL,
                created_at TEXT NOT NULL, PRIMARY KEY (user_id, material_id))`,
            `CREATE INDEX IF NOT EXISTS idx_user_saved_materials_material
                ON user_saved_materials (material_id)`,
            // Existing tables predate details (migration 0028);
            // fresh ones already have it, so this throws and is
            // swallowed by the per-statement catch.
            `ALTER TABLE course_materials ADD COLUMN details TEXT`,
            // Notes feed posts (Jim, 27 Dec 2026): one post groups
            // several attachments under a caption + teacher; each
            // attachment stays a normal material row so the course
            // page lists it under Slides/Notes/Resources as before.
            `CREATE TABLE IF NOT EXISTS material_posts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                course_id TEXT NOT NULL, kind TEXT NOT NULL,
                caption TEXT, teacher_id INTEGER, teacher_name TEXT,
                uploader_id TEXT, created_at TEXT NOT NULL)`,
            `ALTER TABLE course_materials ADD COLUMN post_id INTEGER`,
            `CREATE TABLE IF NOT EXISTS teachers (
                id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
                designation TEXT, email TEXT, office_room TEXT, department_id INTEGER)`,
            `CREATE TABLE IF NOT EXISTS teacher_courses (
                teacher_id INTEGER NOT NULL, course_code TEXT NOT NULL,
                PRIMARY KEY (teacher_id, course_code))`,
        ]) { try { await db.prepare(sql).run(); } catch { /* exists */ } }
        ensuredDbs.add(db);
    } catch (e) { console.error('materials ensure failed', e); }
    await ensureConversionSchema(db);
}

type MaterialRow = {
    id: number; course_id: string; kind: MaterialKind; title: string;
    label: string | null; details: string | null; link_url: string | null;
    storage_provider: string; storage_key: string | null;
    original_key?: string | null; pdf_key?: string | null;
    conversion_status?: string | null; conversion_provider?: string | null;
    conversion_error?: string | null;
    size_bytes: number | null; content_type: string | null;
    is_cached: number; created_at: string; updated_at: string;
    course_name?: string | null; opened_at?: string;
    post_id?: number | null; post_caption?: string | null;
    teacher_name?: string | null; uploader_name?: string | null;
};

const catalogueNames = new Map(CUI_BCS_COURSES.map((c) => [c.code.toUpperCase(), c.name]));

function summary(row: MaterialRow) {
    return {
        id: row.id,
        courseId: row.course_id,
        courseCode: row.course_id,
        courseName: row.course_name ?? catalogueNames.get(row.course_id) ?? row.course_id,
        kind: row.kind,
        title: row.title,
        label: row.label,
        details: row.details ?? null,
        linkUrl: row.link_url,
        sizeBytes: row.size_bytes,
        hasFile: Boolean(row.storage_key),
        conversionStatus: row.conversion_status ?? null,
        conversionProvider: row.conversion_provider ?? null,
        conversionError: row.conversion_error ?? null,
        originalFormat: row.original_key?.endsWith('.pptx') ? 'pptx'
            : row.original_key?.endsWith('.ppt') ? 'ppt' : null,
        postId: row.post_id ?? null,
        caption: row.post_caption ?? null,
        teacherName: row.teacher_name ?? null,
        uploaderName: row.uploader_name ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        ...(row.opened_at ? { openedAt: row.opened_at } : {}),
    };
}

const SELECT_WITH_COURSE = `
    SELECT m.*, p.name AS course_name, mp.caption AS post_caption,
           mp.teacher_name AS teacher_name, u.name AS uploader_name
    FROM course_materials m
    LEFT JOIN preset_courses p ON p.code = m.course_id
    LEFT JOIN material_posts mp ON mp.id = m.post_id
    LEFT JOIN users u ON u.id = m.uploader_id`;

async function findMaterial(env: Env, id: number): Promise<MaterialRow | null> {
    return env.gpa_db.prepare(`${SELECT_WITH_COURSE} WHERE m.id = ?`)
        .bind(id).first<MaterialRow>();
}

// ─── Validation ──────────────────────────────────────────────────

function cleanCourseId(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const code = raw.trim().toUpperCase();
    return codePattern.test(code) ? code : null;
}
function cleanKind(raw: unknown): MaterialKind | null {
    return typeof raw === 'string' && (MATERIAL_KINDS as readonly string[]).includes(raw)
        ? raw as MaterialKind : null;
}
function cleanTitle(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const title = raw.trim().slice(0, 200);
    return title ? title : null;
}
function cleanLabel(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    return raw.trim().slice(0, 100) || null;
}
/** Optional free-text details; empty/non-string clears to null. */
function cleanDetails(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    return raw.trim().slice(0, 1000) || null;
}
/** https links only, resources only (checked by callers). */
export function cleanLinkUrl(raw: unknown): string | null | undefined {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw !== 'string') return undefined;
    try {
        const url = new URL(raw.trim());
        return url.protocol === 'https:' ? url.toString() : undefined;
    } catch { return undefined; }
}
// isPdfBytes lives in conversion.ts with the PPT/PPTX magic
// checks; re-exported so existing imports keep working.
export { isPdfBytes };

// ─── List / recents (guests may list; recents need an account) ──

// GET /api/materials -> every material, all courses. The client
// filters by course/kind and offers the "All" option itself.
materialRoutes.get('/api/materials', async (c) => {
    await ensureMaterialsSchema(c.env.gpa_db);
    try {
        // Resume-on-open: a conversion whose waitUntil died with
        // its isolate stays 'converting' with an old updated_at.
        // Opening the list restarts it from the retained
        // original; fresh ones are left alone.
        const stuck = await c.env.gpa_db.prepare(
            `SELECT id FROM course_materials
             WHERE conversion_status = 'converting' AND original_key IS NOT NULL
               AND updated_at < ? LIMIT 5`,
        ).bind(new Date(Date.now() - CONVERSION_STUCK_MS).toISOString())
            .all<{ id: number }>().catch(() => ({ results: [] as { id: number }[] }));
        for (const row of stuck.results ?? []) {
            const work = runConversion(c.env, row.id);
            try { c.executionCtx.waitUntil(work); } catch { void work; }
        }
        { const work = maybeWarmCache(c.env); try { c.executionCtx.waitUntil(work); } catch { void work; } }
        const rows = await c.env.gpa_db.prepare(
            `${SELECT_WITH_COURSE} ORDER BY m.course_id, m.kind, m.created_at DESC, m.id DESC`,
        ).all<MaterialRow>();
        c.header('Cache-Control', 'public, max-age=60, s-maxage=60');
        return c.json({ materials: (rows.results ?? []).map(summary) });
    } catch {
        // Table missing on a fresh database: empty catalogue,
        // same contract as the papers list.
        return c.json({ materials: [] });
    }
});

// GET /api/materials/recents -> latest 10 opened, signed-in only.
// Guests keep recents in localStorage; 401 like saved papers.
// Registered before /:id/file so "recents" is never read as an id.
materialRoutes.get('/api/materials/recents', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    await ensureMaterialsSchema(c.env.gpa_db);
    const rows = await c.env.gpa_db.prepare(
        `SELECT m.*, p.name AS course_name, r.opened_at, mp.caption AS post_caption,
                mp.teacher_name AS teacher_name, u.name AS uploader_name
         FROM user_recent_files r
         JOIN course_materials m ON m.id = r.material_id
         LEFT JOIN preset_courses p ON p.code = m.course_id
         LEFT JOIN material_posts mp ON mp.id = m.post_id
         LEFT JOIN users u ON u.id = m.uploader_id
         WHERE r.user_id = ?
         ORDER BY r.opened_at DESC, r.material_id DESC LIMIT ?`,
    ).bind(user.id, RECENTS_LIMIT).all<MaterialRow>();
    return c.json({ materials: (rows.results ?? []).map(summary) });
});

// Saved materials per account, same shape as saved papers.
// Registered before /:id/file so "saved" is never read as an id.
materialRoutes.get('/api/materials/saved', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    await ensureMaterialsSchema(c.env.gpa_db);
    const rows = await c.env.gpa_db.prepare(
        `SELECT material_id FROM user_saved_materials
         WHERE user_id = ? ORDER BY created_at DESC, material_id DESC`,
    ).bind(user.id).all<{ material_id: number }>();
    // Summary rows too, like saved papers: Saved must show
    // bookmarks from courses the student no longer takes.
    const materialRows = await c.env.gpa_db.prepare(
        `SELECT m.*, p.name AS course_name, mp.caption AS post_caption,
                mp.teacher_name AS teacher_name, u.name AS uploader_name
         FROM user_saved_materials s
         JOIN course_materials m ON m.id = s.material_id
         LEFT JOIN preset_courses p ON p.code = m.course_id
         LEFT JOIN material_posts mp ON mp.id = m.post_id
         LEFT JOIN users u ON u.id = m.uploader_id
         WHERE s.user_id = ? ORDER BY s.created_at DESC, s.material_id DESC`,
    ).bind(user.id).all<MaterialRow>();
    return c.json({
        saved: (rows.results ?? []).map((r) => r.material_id),
        materials: (materialRows.results ?? []).map(summary),
    });
});

materialRoutes.post('/api/materials/:id/save', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    await ensureMaterialsSchema(c.env.gpa_db);
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    if (!await findMaterial(c.env, id)) return c.json({ error: 'Not found' }, 404);
    const body = await c.req.json().catch(() => null) as { saved?: boolean } | null;
    const existing = await c.env.gpa_db.prepare(
        'SELECT material_id FROM user_saved_materials WHERE user_id = ? AND material_id = ?',
    ).bind(user.id, id).first();
    // Desired-state when body given (idempotent, like saved
    // papers); no body = toggle.
    const wantSaved = typeof body?.saved === 'boolean' ? body.saved : !existing;
    if (!wantSaved) {
        if (existing) await c.env.gpa_db.prepare(
            'DELETE FROM user_saved_materials WHERE user_id = ? AND material_id = ?',
        ).bind(user.id, id).run();
        return c.json({ saved: false });
    }
    await c.env.gpa_db.prepare(
        'INSERT OR IGNORE INTO user_saved_materials (user_id, material_id, created_at) VALUES (?, ?, ?)',
    ).bind(user.id, id, new Date().toISOString()).run();
    return c.json({ saved: true });
});


// Teacher picker for the post form (owner only): teachers linked
// to this course first (review-derived links rank, not gate),
// then everyone else by name. Search matches name substring.
materialRoutes.get('/api/materials/teachers', async (c) => {
    if (!isOwner(c)) return c.json({ error: 'Forbidden' }, 403);
    await ensureMaterialsSchema(c.env.gpa_db);
    const course = cleanCourseId(c.req.query('course')) ?? '';
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const rows = await c.env.gpa_db.prepare(
        `SELECT t.id, t.name, t.designation,
                EXISTS (SELECT 1 FROM teacher_courses tc
                        WHERE tc.teacher_id = t.id AND UPPER(tc.course_code) = ?) AS linked
         FROM teachers t
         WHERE (? = '' OR LOWER(t.name) LIKE '%' || ? || '%')
         ORDER BY linked DESC, t.name ASC LIMIT 30`,
    ).bind(course, q, q).all<{ id: number; name: string; designation: string | null; linked: number }>()
        .catch(() => ({ results: [] as { id: number; name: string; designation: string | null; linked: number }[] }));
    return c.json({ teachers: (rows.results ?? []).map((r) => ({
        id: r.id, name: r.name, designation: r.designation, linked: Boolean(r.linked),
    })) });
});

// Create a feed post shell; attachments follow as normal
// materials carrying postId. A new teacher needs only a full
// name (no department); they are created and linked to the
// course so ranking learns from every post (Jim, 27 Dec 2026).
materialRoutes.post('/api/material-posts', async (c) => {
    if (!isOwner(c)) return c.json({ error: 'Forbidden' }, 403);
    await ensureMaterialsSchema(c.env.gpa_db);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: 'Send the post as JSON.' }, 400);
    const courseId = cleanCourseId(body.courseId ?? body.courseCode);
    if (!courseId) return c.json({ error: 'Choose a valid course.' }, 400);
    const kind = cleanKind(body.kind);
    if (!kind) return c.json({ error: 'Choose Slides, Notes or Resources.' }, 400);
    const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 1000) || null : null;
    let teacherId = Number(body.teacherId);
    if (!Number.isInteger(teacherId) || teacherId <= 0) teacherId = 0;
    let teacherName = typeof body.teacherName === 'string'
        ? body.teacherName.trim().slice(0, 120) || null : null;
    try {
        if (teacherId) {
            const row = await c.env.gpa_db.prepare('SELECT name FROM teachers WHERE id = ?')
                .bind(teacherId).first<{ name: string }>();
            if (row) teacherName = row.name; else teacherId = 0;
        }
        if (!teacherId && teacherName) {
            const row = await c.env.gpa_db.prepare(
                'SELECT id, name FROM teachers WHERE LOWER(name) = LOWER(?) LIMIT 1',
            ).bind(teacherName).first<{ id: number; name: string }>();
            if (row) { teacherId = row.id; teacherName = row.name; }
            else {
                const ins = await c.env.gpa_db.prepare('INSERT INTO teachers (name) VALUES (?)')
                    .bind(teacherName).run();
                teacherId = Number(ins.meta.last_row_id);
            }
        }
        if (teacherId) {
            await c.env.gpa_db.prepare(
                'INSERT OR IGNORE INTO teacher_courses (teacher_id, course_code) VALUES (?, ?)',
            ).bind(teacherId, courseId).run();
        }
    } catch (e) { console.error('teacher link failed', e); }
    const result = await c.env.gpa_db.prepare(
        `INSERT INTO material_posts (course_id, kind, caption, teacher_id, teacher_name, uploader_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(courseId, kind, caption, teacherId || null, teacherName,
        c.get('user')?.id ?? null, new Date().toISOString()).run();
    return c.json({ post: { id: Number(result.meta.last_row_id), courseId, kind, caption, teacherId: teacherId || null, teacherName } }, 201);
});

// ─── Create / edit / delete (owner only) ─────────────────────────

// POST /api/materials (multipart: courseId, kind, title, label?, details?,
// linkUrl?, file?) — owner only. Slides take a PDF or a PPT/PPTX
// (converted to PDF in the background, original retained);
// Notes need a PDF; Resources a PDF and/or an https link.
materialRoutes.post('/api/materials', async (c) => {
    if (!isOwner(c)) return c.json({ error: 'Forbidden' }, 403);
    await ensureMaterialsSchema(c.env.gpa_db);
    const form = await c.req.formData().catch(() => null);
    if (!form) return c.json({ error: 'Send the material as form data.' }, 400);

    const courseId = cleanCourseId(form.get('courseId') ?? form.get('courseCode'));
    if (!courseId) return c.json({ error: 'Choose a valid course.' }, 400);
    const kind = cleanKind(form.get('kind'));
    if (!kind) return c.json({ error: 'Choose Slides, Notes or Resources.' }, 400);
    const title = cleanTitle(form.get('title'));
    if (!title) return c.json({ error: 'Give it a title.' }, 400);
    const label = cleanLabel(form.get('label'));
    const postIdRaw = Number(form.get('postId'));
    const postId = Number.isInteger(postIdRaw) && postIdRaw > 0 ? postIdRaw : null;
    const details = cleanDetails(form.get('details'));
    const linkUrl = cleanLinkUrl(form.get('linkUrl'));
    if (linkUrl === undefined) return c.json({ error: 'Links must be valid https URLs.' }, 400);
    const fileField = form.get('file');
    const file = fileField instanceof File && fileField.size > 0 ? fileField : null;
    if (file && linkUrl) return c.json({ error: 'Add a file or a link, not both.' }, 400);
    if (!file && !linkUrl) {
        return c.json({
            error: kind === 'resources'
                ? 'Add a PDF file or a link.'
                : kind === 'slides'
                    ? 'Add a PDF, PPT or PPTX file.'
                    : 'Add a PDF file.',
        }, 400);
    }

    let storageKey: string | null = null;
    let originalKey: string | null = null;
    let conversionStatus: string | null = null;
    let contentType: string | null = null;
    let sizeBytes: number | null = null;
    let pdfBytes: Uint8Array | null = null;
    const settings = await loadStorageSettings(c.env.gpa_db);
    if (file) {
        if (file.size > settings.maxUploadMb * 1024 * 1024) {
            return c.json({ error: `Over ${settings.maxUploadMb} MB limit` }, 413);
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        // Magic bytes decide, and the extension must agree, so a
        // renamed file cannot sneak past either check.
        const format = detectSlidesFormat(bytes);
        const ext = file.name.toLowerCase().split('.').pop() ?? '';
        if (!format || ext !== format) {
            return c.json({
                error: kind === 'slides'
                    ? 'Only PDF, PPT or PPTX files are allowed for Slides.'
                    : 'Only PDF files are allowed.',
            }, 400);
        }
        if (format !== 'pdf' && kind !== 'slides') {
            return c.json({ error: 'PPT/PPTX files are only for Slides. Notes and Resources are PDF.' }, 400);
        }
        const config = storageConfig(c.env);
        if (!config) return c.json({ error: 'File storage not configured' }, 503);
        contentType = SLIDES_CONTENT_TYPES[format];
        sizeBytes = bytes.length;
        if (format === 'pdf') {
            storageKey = materialStorageKey(kind);
            pdfBytes = bytes;
        } else {
            // Original to B2 first and retained; storage_key
            // stays null until the converted PDF exists, so the
            // viewer can never serve the PPT itself.
            originalKey = materialStorageKey(kind, format);
            conversionStatus = 'converting';
        }
        try {
            // B2 first, then the DB row: a row must never point at
            // an object that was never uploaded.
            await putObject(config, (storageKey ?? originalKey)!, bytes, contentType);
        } catch (e) {
            console.error('material upload to B2 failed', e);
            return c.json({ error: 'Upload failed. Please try again.' }, 502);
        }
    }

    const now = new Date().toISOString();
    let insertedId: number;
    try {
        const result = await c.env.gpa_db.prepare(
            `INSERT INTO course_materials
                (course_id, kind, title, label, details, link_url, storage_provider,
                 storage_key, original_key, conversion_status, size_bytes,
                 content_type, uploader_id, created_at, updated_at, post_id)
             VALUES (?, ?, ?, ?, ?, ?, 'b2', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
            courseId, kind, title, label, details, linkUrl, storageKey, originalKey,
            conversionStatus, sizeBytes, contentType, c.get('user')?.id ?? null, now, now, postId,
        ).run();
        insertedId = Number(result.meta.last_row_id);
    } catch (e) {
        // DB failed after the object landed: remove the orphan so
        // B2 never accumulates files nothing references.
        const orphan = storageKey ?? originalKey;
        if (orphan) {
            const config = storageConfig(c.env);
            if (config) await deleteObject(config, orphan).catch(() => undefined);
        }
        throw e;
    }
    if (pdfBytes && shouldCache(settings, 0, true)) {
        const work = writeCacheCopy(c.env, 'material', insertedId, pdfBytes, settings);
        try { c.executionCtx.waitUntil(work); } catch { void work; }
    }
    if (conversionStatus === 'converting') {
        // Answer now; conversion runs after the response, so
        // closing the page does not kill it. If it outlives
        // waitUntil, list-open resume / owner Retry restarts it.
        const work = runConversion(c.env, insertedId);
        try { c.executionCtx.waitUntil(work); } catch { void work; }
    }
    const row = await findMaterial(c.env, insertedId);
    return c.json({ material: row ? summary(row) : null }, 201);
});

// PATCH /api/materials/:id — owner only. JSON {title?, label?,
// details?, kind?, courseId?, linkUrl?} for metadata edits, or
// multipart with a PDF file for a resource switch. Resource
// PDF <-> link (25 Dec 2026): choosing a PDF replaces the link
// (link cleared); a new/changed link on a PDF resource replaces
// the PDF (old object + KV cache deleted). An unchanged link on
// a resource that has both never deletes the PDF. Slides/Notes
// files still replace by delete + re-upload.
materialRoutes.patch('/api/materials/:id', async (c) => {
    if (!isOwner(c)) return c.json({ error: 'Forbidden' }, 403);
    await ensureMaterialsSchema(c.env.gpa_db);
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    const existing = await findMaterial(c.env, id);
    if (!existing) return c.json({ error: 'Not found' }, 404);

    let body: Record<string, unknown>;
    let file: File | null = null;
    if ((c.req.header('content-type') ?? '').includes('multipart/form-data')) {
        const form = await c.req.formData().catch(() => null);
        if (!form) return c.json({ error: 'Send the changes as form data.' }, 400);
        body = Object.fromEntries(
            ['courseId', 'courseCode', 'kind', 'title', 'label', 'details', 'linkUrl']
                .filter((key) => form.get(key) !== null)
                .map((key) => [key, form.get(key)]),
        );
        const fileField = form.get('file');
        file = fileField instanceof File && fileField.size > 0 ? fileField : null;
    } else {
        const json = await c.req.json().catch(() => null) as Record<string, unknown> | null;
        if (!json) return c.json({ error: 'Send the changes as JSON.' }, 400);
        body = json;
    }

    const courseId = body.courseId === undefined && body.courseCode === undefined
        ? existing.course_id : cleanCourseId(body.courseId ?? body.courseCode);
    if (!courseId) return c.json({ error: 'Choose a valid course.' }, 400);
    const kind = body.kind === undefined ? existing.kind : cleanKind(body.kind);
    if (!kind) return c.json({ error: 'Choose Slides, Notes or Resources.' }, 400);
    const title = body.title === undefined ? existing.title : cleanTitle(body.title);
    if (!title) return c.json({ error: 'Give it a title.' }, 400);
    const label = body.label === undefined ? existing.label : cleanLabel(body.label);
    const details = body.details === undefined ? existing.details : cleanDetails(body.details);
    let linkUrl = body.linkUrl === undefined ? existing.link_url : cleanLinkUrl(body.linkUrl);
    if (linkUrl === undefined) return c.json({ error: 'Links must be valid https URLs.' }, 400);
    if (linkUrl && kind !== 'resources') {
        return c.json({ error: 'Only Resources can have a link.' }, 400);
    }
    if (file && kind !== 'resources') {
        return c.json({ error: 'Only Resources can switch to a PDF here. Delete and re-add to replace this file.' }, 400);
    }

    // Validate the replacement PDF before anything is uploaded
    // or deleted, so a bad file leaves the material untouched.
    let fileBytes: Uint8Array | null = null;
    if (file) {
        const settings = await loadStorageSettings(c.env.gpa_db);
        if (file.size > settings.maxUploadMb * 1024 * 1024) return c.json({ error: `Over ${settings.maxUploadMb} MB limit` }, 413);
        fileBytes = new Uint8Array(await file.arrayBuffer());
        if (!isPdfBytes(fileBytes) || !file.name.toLowerCase().endsWith('.pdf')) {
            return c.json({ error: 'Only PDF files are allowed.' }, 400);
        }
        if (!storageConfig(c.env)) return c.json({ error: 'File storage not configured' }, 503);
    }

    const switchToLink = !file && kind === 'resources' && Boolean(existing.storage_key)
        && Boolean(linkUrl) && linkUrl !== existing.link_url;
    if (!file && !switchToLink && !existing.storage_key && !existing.original_key && !linkUrl) {
        return c.json({ error: 'A material needs a PDF file or a link.' }, 400);
    }

    const oldKeys = [...new Set(
        [existing.storage_key, existing.pdf_key, existing.original_key].filter(Boolean),
    )] as string[];
    let storageKey = existing.storage_key;
    let sizeBytes = existing.size_bytes;
    let contentType = existing.content_type;
    let isCached = existing.is_cached;
    if (file && fileBytes) {
        const config = storageConfig(c.env)!;
        storageKey = materialStorageKey(kind);
        try {
            await putObject(config, storageKey, fileBytes, 'application/pdf');
        } catch (e) {
            console.error('material replacement upload to B2 failed', e);
            return c.json({ error: 'Upload failed. Please try again.' }, 502);
        }
        sizeBytes = fileBytes.length;
        contentType = 'application/pdf';
        isCached = 0;
        linkUrl = null; // PDF replaces the link
    } else if (switchToLink) {
        storageKey = null;
        sizeBytes = null;
        contentType = null;
        isCached = 0;
    }

    try {
        await c.env.gpa_db.prepare(
            `UPDATE course_materials
             SET course_id = ?, kind = ?, title = ?, label = ?, details = ?, link_url = ?,
                 storage_key = ?, pdf_key = ?, original_key = ?, conversion_status = ?,
                 size_bytes = ?, content_type = ?, is_cached = ?, updated_at = ?
             WHERE id = ?`,
        ).bind(
            courseId, kind, title, label, details, linkUrl,
            storageKey,
            file || switchToLink ? null : existing.pdf_key ?? null,
            file || switchToLink ? null : existing.original_key ?? null,
            file || switchToLink ? null : existing.conversion_status ?? null,
            sizeBytes, contentType, isCached, new Date().toISOString(), id,
        ).run();
    } catch (e) {
        // Row still points at the old copy; remove the new orphan.
        if (file && storageKey) {
            const config = storageConfig(c.env);
            if (config) await deleteObject(config, storageKey).catch(() => undefined);
        }
        throw e;
    }

    // The row no longer points at the old file: clear it and its
    // KV popularity copy so the old PDF can never be served again.
    if ((file || switchToLink) && oldKeys.length) {
        const config = storageConfig(c.env);
        if (config) {
            for (const key of oldKeys) {
                if (key !== storageKey) await deleteObject(config, key).catch(() => undefined);
            }
        }
        if (c.env.PAPERS) await c.env.PAPERS.delete(kvKey(id)).catch(() => undefined);
    }
    if (file && fileBytes) {
        const settings = await loadStorageSettings(c.env.gpa_db);
        if (shouldCache(settings, 0, true)) {
            const work = writeCacheCopy(c.env, 'material', id, fileBytes, settings);
            try { c.executionCtx.waitUntil(work); } catch { void work; }
        }
    }
    const row = await findMaterial(c.env, id);
    return c.json({ material: row ? summary(row) : null });
});

// DELETE /api/materials/:id — owner only. B2 object first (a
// failure keeps the row so the owner can retry, same rule as CR
// screenshots), then KV cache, recents and the row.
materialRoutes.delete('/api/materials/:id', async (c) => {
    if (!isOwner(c)) return c.json({ error: 'Forbidden' }, 403);
    await ensureMaterialsSchema(c.env.gpa_db);
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    const existing = await findMaterial(c.env, id);
    if (!existing) return c.json({ error: 'Not found' }, 404);

    // Converted PDF + retained PPT/PPTX original both go.
    const keys = [...new Set(
        [existing.storage_key, existing.pdf_key, existing.original_key].filter(Boolean),
    )] as string[];
    if (keys.length) {
        const config = storageConfig(c.env);
        if (!config) return c.json({ error: 'File storage not configured' }, 503);
        try {
            for (const key of keys) await deleteObject(config, key);
        } catch (e) {
            console.error('material delete from B2 failed', e);
            return c.json({ error: 'Could not delete the file. Please retry.' }, 502);
        }
    }
    if (c.env.PAPERS) await c.env.PAPERS.delete(kvKey(id)).catch(() => undefined);
    await c.env.gpa_db.batch([
        c.env.gpa_db.prepare('DELETE FROM user_recent_files WHERE material_id = ?').bind(id),
        c.env.gpa_db.prepare('DELETE FROM user_saved_materials WHERE material_id = ?').bind(id),
        c.env.gpa_db.prepare('DELETE FROM conversion_attempts WHERE material_id = ?').bind(id),
        c.env.gpa_db.prepare('DELETE FROM course_materials WHERE id = ?').bind(id),
    ]);
    return c.json({ ok: true });
});


// ─── File serving + silent popularity cache ──────────────────────

/** Record an open: recents upsert + trim (signed-in only),
 *  last_accessed_at, and the KV cache copy per the owner's
 *  cache settings (always / popularity threshold / off). `bytes` is the full file when the
 *  caller already has it; otherwise promotion fetches it from B2
 *  (range requests never hold the whole file). Runs in waitUntil;
 *  failures only lose the cache/recents update, never the read. */
export async function recordMaterialOpen(
    env: Env, userId: string | null, row: MaterialRow, bytes: Uint8Array | null,
): Promise<void> {
    try {
        const now = new Date().toISOString();
        if (userId) {
            await env.gpa_db.prepare(
                `INSERT INTO user_recent_files (user_id, material_id, opened_at)
                 VALUES (?, ?, ?)
                 ON CONFLICT(user_id, material_id) DO UPDATE SET opened_at = excluded.opened_at`,
            ).bind(userId, row.id, now).run();
            // Trim to the latest 10 for this student.
            await env.gpa_db.prepare(
                `DELETE FROM user_recent_files
                 WHERE user_id = ? AND material_id NOT IN (
                     SELECT material_id FROM user_recent_files
                     WHERE user_id = ?
                     ORDER BY opened_at DESC, material_id DESC LIMIT ?)`,
            ).bind(userId, userId, RECENTS_LIMIT).run();
        }
        await env.gpa_db.prepare(
            'UPDATE course_materials SET last_accessed_at = ? WHERE id = ?',
        ).bind(now, row.id).run();

        if (!env.PAPERS || !row.storage_key) return;
        const settings = await loadStorageSettings(env.gpa_db);
        if (settings.cacheMode === 'off') return;
        const popular = await env.gpa_db.prepare(
            `SELECT COUNT(DISTINCT user_id) AS n FROM user_recent_files
             WHERE material_id = ?`,
        ).bind(row.id).first<{ n: number }>();
        if (!shouldCache(settings, popular?.n ?? 0)) return;
        // Already cached and still present: nothing to do. A set
        // is_cached with a missing KV value (30-day TTL expired)
        // re-promotes — the flag alone is never trusted.
        if (row.is_cached && await env.PAPERS.get(kvKey(row.id), 'arrayBuffer')) return;

        let full = bytes;
        if (!full) {
            const config = storageConfig(env);
            if (!config) return;
            const res = await getObject(config, row.storage_key);
            if (!res.ok) return;
            full = new Uint8Array(await res.arrayBuffer());
        }
        await writeCacheCopy(env, 'material', row.id, full, settings);
    } catch (e) {
        console.error('material open bookkeeping failed', e);
    }
}

function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
    const match = header?.match(/^bytes=(\d*)-(\d*)$/);
    if (!match || (!match[1] && !match[2])) return null;
    let start: number;
    let end: number;
    if (!match[1]) { // suffix range: last N bytes
        const suffix = Number(match[2]);
        if (suffix <= 0) return null;
        start = Math.max(0, size - suffix);
        end = size - 1;
    } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    }
    return start <= end && start < size ? { start, end } : null;
}

function pdfResponse(
    bytes: Uint8Array, row: MaterialRow, rangeHeader: string | undefined,
): Response {
    const filename = `${row.course_id}-${row.kind}-${row.id}.pdf`;
    const headers: Record<string, string> = {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=86400',
    };
    const range = rangeHeader ? parseRange(rangeHeader, bytes.length) : null;
    if (rangeHeader && !range) {
        return new Response(null, {
            status: 416,
            headers: { ...headers, 'Content-Range': `bytes */${bytes.length}` },
        });
    }
    if (range) {
        const slice = bytes.subarray(range.start, range.end + 1);
        return new Response(slice as BodyInit, {
            status: 206,
            headers: {
                ...headers,
                'Content-Range': `bytes ${range.start}-${range.end}/${bytes.length}`,
                'Content-Length': String(slice.length),
            },
        });
    }
    return new Response(bytes as BodyInit, {
        headers: { ...headers, 'Content-Length': String(bytes.length) },
    });
}

// GET /api/materials/:id/file — guest allowed. KV first, else B2
// with the viewer's Range passed through. Link-only resources
// have no file: 404 (the client opens linkUrl instead).
materialRoutes.get('/api/materials/:id/file', async (c) => {
    await ensureMaterialsSchema(c.env.gpa_db);
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    const row = await findMaterial(c.env, id);
    if (!row) return c.json({ error: 'Not found' }, 404);
    if (!row.storage_key) {
        // PPT/PPTX still converting (or failed): no PDF to serve
        // yet, and the original is never served as a file.
        if (row.conversion_status === 'converting' || row.conversion_status === 'failed') {
            return c.json({
                error: row.conversion_status === 'converting'
                    ? 'Still converting to PDF. Try again in a moment.'
                    : 'Conversion failed.',
                conversionStatus: row.conversion_status,
            }, 409);
        }
        return c.json({ error: 'Not found' }, 404);
    }

    const userId = c.get('user')?.id ?? null;
    const rangeHeader = c.req.header('Range');
    const bookkeeping = (bytes: Uint8Array | null) => {
        const work = recordMaterialOpen(c.env, userId, row, bytes);
        try {
            c.executionCtx.waitUntil(work);
            return null;
        } catch {
            return work; // no execution context (tests): run inline
        }
    };

    // KV popularity cache first.
    if (c.env.PAPERS) {
        const cached = await c.env.PAPERS.get(kvKey(id), 'arrayBuffer').catch(() => null);
        if (cached) {
            const bytes = new Uint8Array(cached);
            const inline = bookkeeping(bytes);
            if (inline) await inline;
            return pdfResponse(bytes, row, rangeHeader);
        }
    }

    const config = storageConfig(c.env);
    if (!config) return c.json({ error: 'File storage not configured' }, 503);
    let upstream: Response;
    try {
        upstream = await getObject(config, row.storage_key, rangeHeader);
    } catch (e) {
        console.error('material fetch from B2 failed', e);
        return c.json({ error: 'Could not load the file. Please retry.' }, 502);
    }
    if (upstream.status === 404) return c.json({ error: 'File missing' }, 404);
    if (upstream.status === 416) {
        // Unsatisfiable range: pass B2's 416 through, same as the
        // KV path answers, instead of masking it as a 502.
        const headers: Record<string, string> = { 'Accept-Ranges': 'bytes' };
        const contentRange = upstream.headers.get('Content-Range');
        if (contentRange) headers['Content-Range'] = contentRange;
        return new Response(null, { status: 416, headers });
    }
    if (!upstream.ok && upstream.status !== 206) {
        return c.json({ error: 'Could not load the file. Please retry.' }, 502);
    }

    if (upstream.status === 206) {
        // Range passthrough: stream B2's slice as-is; promotion
        // (if this open crosses the threshold) fetches the full
        // file inside bookkeeping.
        const inline = bookkeeping(null);
        if (inline) await inline;
        const headers: Record<string, string> = {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="${row.course_id}-${row.kind}-${row.id}.pdf"`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=86400',
        };
        for (const name of ['Content-Range', 'Content-Length']) {
            const value = upstream.headers.get(name);
            if (value) headers[name] = value;
        }
        return new Response(upstream.body, { status: 206, headers });
    }

    const bytes = new Uint8Array(await upstream.arrayBuffer());
    const inline = bookkeeping(bytes);
    if (inline) await inline;
    return pdfResponse(bytes, row, rangeHeader);
});
