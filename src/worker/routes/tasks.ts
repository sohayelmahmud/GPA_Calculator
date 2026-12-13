import { Hono } from 'hono';
import type { AppContext } from '../types';

export const taskRoutes = new Hono<AppContext>();

function isAdmin(c: any): boolean {
  const allowed = (c.env.ADMIN_EMAILS ?? '').split(',').map((e: string) => e.trim().toLowerCase()).filter(Boolean);
  const email = c.get('user')?.email?.toLowerCase();
  return Boolean(email && allowed.includes(email));
}
async function ensure(c: any) {
  await c.env.gpa_db.batch([
    c.env.gpa_db.prepare(`CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, program TEXT, semester INTEGER, section TEXT, title TEXT NOT NULL, tag TEXT NOT NULL, tag_color TEXT NOT NULL DEFAULT '#16336d', due_at TEXT NOT NULL, place TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL)`),
    c.env.gpa_db.prepare(`CREATE TABLE IF NOT EXISTS task_done (task_id INTEGER NOT NULL, user_id TEXT NOT NULL, done_at TEXT NOT NULL, PRIMARY KEY(task_id,user_id))`),
    c.env.gpa_db.prepare(`CREATE TABLE IF NOT EXISTS task_tags (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, program TEXT, semester INTEGER, section TEXT, title TEXT NOT NULL, color TEXT NOT NULL, created_by TEXT NOT NULL, UNIQUE(scope,program,semester,section,title,created_by))`),
  ]);
  for (const sql of ["ALTER TABLE tasks ADD COLUMN tags_json TEXT", "ALTER TABLE tasks ADD COLUMN course_code TEXT"]) { try { await c.env.gpa_db.prepare(sql).run(); } catch { /* exists */ } }
}
const norm = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : null;
function profile(c: any, body: any = {}) {
  const user = c.get('user');
  return {
    program: (norm(body.program) ?? norm(c.req.query('program')) ?? user.program ?? '').toUpperCase() || null,
    semester: Number(body.semester ?? c.req.query('semester') ?? user.semester) || null,
    section: (norm(body.section) ?? norm(c.req.query('section')) ?? user.section ?? '').toUpperCase() || null,
  };
}
function clean(body: any) {
  const scope = body.scope === 'section' ? 'section' : 'personal';
  const title = norm(body.title)?.slice(0, 160);
  const rawTags = Array.isArray(body.tags) ? body.tags : (body.tag ? [{ title: body.tag, color: body.tag_color ?? body.tagColor }] : []);
  const seen = new Set<string>(); const tags: Array<{title:string;color:string;group:string}> = [];
  for (const item of rawTags.slice(0, 6)) {
    const title = norm(item?.title)?.slice(0, 40); if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    tags.push({ title, color: /^#[0-9a-f]{6}$/i.test(item?.color ?? '') ? item.color : '#16336d', group: ['Academic','Priority','Personal'].includes(item?.group) ? item.group : 'Academic' });
  }
  const tag = tags[0]?.title || '';
  const tagColor = tags[0]?.color || '#16336d';
  const courseCode = norm(body.course_code ?? body.courseCode)?.toUpperCase().slice(0, 20) || null;
  const dueAt = norm(body.due_at ?? body.dueAt);
  const place = norm(body.place)?.slice(0, 120);
  if (!title || !dueAt || Number.isNaN(Date.parse(dueAt))) return null;
  return { scope, title, tag, tagColor, tags, courseCode, dueAt: new Date(dueAt).toISOString(), place };
}
const mapTask = (r: any) => { let tags: any[] = []; try { tags = JSON.parse(r.tags_json || '[]'); } catch { tags = []; }
  if (!Array.isArray(tags) || !tags.length) tags = r.tag ? [{ title: r.tag, color: r.tag_color, group: 'Academic' }] : [];
  return { id: r.id, scope: r.scope, program: r.program, semester: r.semester, section: r.section, title: r.title, tag: r.tag, tagColor: r.tag_color, tags, courseCode: r.course_code ?? null, dueAt: r.due_at, place: r.place, createdBy: r.created_by, done: Boolean(r.done) }; };

taskRoutes.get('/api/studenthub/tasks', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const p = profile(c);
  const rows = await c.env.gpa_db.prepare(
    `SELECT t.*, CASE WHEN d.task_id IS NULL THEN 0 ELSE 1 END AS done FROM tasks t
     LEFT JOIN task_done d ON d.task_id=t.id AND d.user_id=?
     WHERE (t.scope='personal' AND t.created_by=?)
        OR (t.scope='section' AND t.program=? AND t.semester=? AND (t.section=? OR t.section IS NULL))
     ORDER BY t.due_at ASC`).bind(user.id, user.id, p.program, p.semester, p.section).all();
  const tags = await c.env.gpa_db.prepare(
    `SELECT id,scope,title,color FROM task_tags WHERE (scope='personal' AND created_by=?)
     OR (scope='section' AND program=? AND semester=? AND (section=? OR section IS NULL)) ORDER BY title`)
    .bind(user.id, p.program, p.semester, p.section).all();
  return c.json({ tasks: rows.results.map(mapTask), tags: tags.results, isAdmin: isAdmin(c) });
});

taskRoutes.post('/api/studenthub/tasks', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const body = await c.req.json().catch(() => ({}));
  const v = clean(body); if (!v) return c.json({ error: 'Title and valid due date required' }, 400);
  if (v.scope === 'section' && !isAdmin(c)) return c.json({ error: 'Only verified CR/owner can create section tasks' }, 403);
  const p = profile(c, body);
  if (v.scope === 'section' && (!p.program || !p.semester)) return c.json({ error: 'Program and semester required' }, 400);
  const r = await c.env.gpa_db.prepare(
    `INSERT INTO tasks (scope,program,semester,section,title,tag,tag_color,tags_json,course_code,due_at,place,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(v.scope, v.scope === 'section' ? p.program : null, v.scope === 'section' ? p.semester : null, v.scope === 'section' ? p.section : null, v.title, v.tag, v.tagColor, JSON.stringify(v.tags), v.courseCode, v.dueAt, v.place, user.id, new Date().toISOString()).run();
  return c.json({ id: r.meta.last_row_id }, 201);
});

async function visible(c: any, id: number) {
  const user = c.get('user');
  return c.env.gpa_db.prepare('SELECT * FROM tasks WHERE id=?').bind(id).first().then((t: any) => {
    if (!t) return null;
    if (t.scope === 'personal' && t.created_by !== user.id) return null;
    return t;
  });
}
function canEdit(c: any, t: any) { return t.scope === 'personal' ? t.created_by === c.get('user').id : isAdmin(c); }

taskRoutes.put('/api/studenthub/tasks/:id', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const t = await visible(c, Number(c.req.param('id'))); if (!t) return c.json({ error: 'Not found' }, 404);
  if (!canEdit(c, t)) return c.json({ error: 'Forbidden' }, 403);
  const body = await c.req.json().catch(() => ({}));
  const v = clean({ ...body, scope: t.scope }); if (!v) return c.json({ error: 'Title and valid due date required' }, 400);
  await c.env.gpa_db.prepare('UPDATE tasks SET title=?,tag=?,tag_color=?,tags_json=?,course_code=?,due_at=?,place=? WHERE id=?')
    .bind(v.title, v.tag, v.tagColor, JSON.stringify(v.tags), v.courseCode, v.dueAt, v.place, t.id).run();
  return c.json({ ok: true });
});

taskRoutes.delete('/api/studenthub/tasks/:id', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const t = await visible(c, Number(c.req.param('id'))); if (!t) return c.json({ error: 'Not found' }, 404);
  if (!canEdit(c, t)) return c.json({ error: 'Forbidden' }, 403);
  await c.env.gpa_db.batch([
    c.env.gpa_db.prepare('DELETE FROM task_done WHERE task_id=?').bind(t.id),
    c.env.gpa_db.prepare('DELETE FROM tasks WHERE id=?').bind(t.id),
  ]);
  return c.json({ ok: true });
});

taskRoutes.post('/api/studenthub/tasks/:id/done', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const t = await visible(c, Number(c.req.param('id'))); if (!t) return c.json({ error: 'Not found' }, 404);
  const existing = await c.env.gpa_db.prepare('SELECT task_id FROM task_done WHERE task_id=? AND user_id=?').bind(t.id, user.id).first();
  if (existing) {
    await c.env.gpa_db.prepare('DELETE FROM task_done WHERE task_id=? AND user_id=?').bind(t.id, user.id).run();
    return c.json({ done: false });
  }
  await c.env.gpa_db.prepare('INSERT OR IGNORE INTO task_done (task_id,user_id,done_at) VALUES (?,?,?)').bind(t.id, user.id, new Date().toISOString()).run();
  return c.json({ done: true });
});

taskRoutes.post('/api/studenthub/tasks/tags', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const body = await c.req.json().catch(() => ({}));
  const scope = body.scope === 'section' ? 'section' : 'personal';
  if (scope === 'section' && !isAdmin(c)) return c.json({ error: 'Only verified CR/owner can create section tags' }, 403);
  const title = norm(body.title)?.slice(0, 40);
  const color = /^#[0-9a-f]{6}$/i.test(body.color ?? '') ? body.color : null;
  if (!title || !color) return c.json({ error: 'Tag title and color required' }, 400);
  const p = profile(c, body);
  await c.env.gpa_db.prepare('INSERT OR IGNORE INTO task_tags (scope,program,semester,section,title,color,created_by) VALUES (?,?,?,?,?,?,?)')
    .bind(scope, scope === 'section' ? p.program : null, scope === 'section' ? p.semester : null, scope === 'section' ? p.section : null, title, color, user.id).run();
  return c.json({ ok: true }, 201);
});
