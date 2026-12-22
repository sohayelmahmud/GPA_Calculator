import { Hono } from 'hono';
import type { AppContext } from '../types';
import { canonSection, canManageSection, getCrSections, isAppointed, isOwner } from '../cr.ts';

export const taskRoutes = new Hono<AppContext>();

function isAdmin(c: any): boolean {
  return isOwner(c);
}
// Cache only the success flag, never the promise: a promise created in
// one request must not be awaited by another (Workers forbids I/O on
// behalf of a different request, which 500s task saves). Concurrent
// first requests each run the idempotent DDL in their own context.
// Ensure failures are non-fatal: tables/columns already exist in prod,
// and the real query below surfaces any genuine DB error.
let ensured = false;
async function ensure(c: any): Promise<void> {
  if (ensured) return;
  try { await ensureTasksSchema(c.env.gpa_db); ensured = true; }
  catch (e) { console.error('tasks ensure failed', e); }
}
// created_by is nullable: when a CR deletes their account, section
// deadlines/tags stay for the section with a null (ownerless)
// creator instead of cascade-deleting with the account. Personal
// rows are deleted explicitly by account deletion, so no cascade
// is relied on anywhere. Recorded in migration 0025.
export async function ensureTasksSchema(db: D1Database): Promise<void> {
  for (const sql of [
    `CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, program TEXT, semester INTEGER, section TEXT, title TEXT NOT NULL, tag TEXT NOT NULL, tag_color TEXT NOT NULL DEFAULT '#16336d', due_at TEXT NOT NULL, place TEXT, created_by TEXT, created_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS task_done (task_id INTEGER NOT NULL, user_id TEXT NOT NULL, done_at TEXT NOT NULL, PRIMARY KEY(task_id,user_id))`,
    `CREATE TABLE IF NOT EXISTS task_tags (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, program TEXT, semester INTEGER, section TEXT, title TEXT NOT NULL, color TEXT NOT NULL, created_by TEXT, UNIQUE(scope,program,semester,section,title,created_by))`,
  ]) { try { await db.prepare(sql).run(); } catch { /* exists */ } }
  for (const sql of ["ALTER TABLE tasks ADD COLUMN tags_json TEXT", "ALTER TABLE tasks ADD COLUMN course_code TEXT", "ALTER TABLE task_tags ADD COLUMN base_title TEXT", "ALTER TABLE task_tags ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0", "ALTER TABLE tasks ADD COLUMN slot_ids_json TEXT", "ALTER TABLE tasks ADD COLUMN kind TEXT",
    // client_id: stable idempotency key for offline-queue create
    // replay (see POST /tasks). Unique per creator, so a replayed
    // create returns the original task instead of a duplicate.
    "ALTER TABLE tasks ADD COLUMN client_id TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_client_id ON tasks(created_by, client_id) WHERE client_id IS NOT NULL",
  ]) { try { await db.prepare(sql).run(); } catch { /* exists */ } }
  await makeCreatorNullable(db);
  // Ownerless section tags (creator deleted their account): the
  // table UNIQUE includes created_by, and NULLs never conflict in
  // SQLite, so ownerless duplicates could pile up. Dedupe (keep
  // the oldest; tasks reference tags by title, not id) and add a
  // partial unique index for the ownerless shape. Recorded in
  // migration 0026.
  for (const sql of [
    `DELETE FROM task_tags WHERE created_by IS NULL AND id NOT IN (
       SELECT MIN(id) FROM task_tags WHERE created_by IS NULL
       GROUP BY scope, COALESCE(program, ''), COALESCE(semester, -1),
                COALESCE(section, ''), lower(title))`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_task_tags_ownerless
       ON task_tags(scope, COALESCE(program, ''), COALESCE(semester, -1),
                    COALESCE(section, ''), lower(title))
       WHERE created_by IS NULL`,
  ]) { try { await db.prepare(sql).run(); } catch { /* exists / raced */ } }
}

// One-time rebuild for databases created before created_by became
// nullable (migration 0016 / the old runtime CREATE both had
// NOT NULL + ON DELETE CASCADE). SQLite cannot drop a NOT NULL in
// place, so the table is copied into the new shape in one batch
// (one transaction: a failure leaves the old table untouched).
// Dropping tasks would cascade-delete task_done (its FK points at
// tasks), so done marks are backed up and restored in the same batch.
async function makeCreatorNullable(db: D1Database): Promise<void> {
  const rebuilds: Array<{ table: string; create: string; columns: string; indexes: string[] }> = [
    {
      table: 'tasks',
      create: `CREATE TABLE tasks_ownerless (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, program TEXT, semester INTEGER, section TEXT, title TEXT NOT NULL, tag TEXT NOT NULL, tag_color TEXT NOT NULL DEFAULT '#16336d', due_at TEXT NOT NULL, place TEXT, created_by TEXT, created_at TEXT NOT NULL, tags_json TEXT, course_code TEXT, slot_ids_json TEXT, kind TEXT, client_id TEXT)`,
      columns: 'id, scope, program, semester, section, title, tag, tag_color, due_at, place, created_by, created_at, tags_json, course_code, slot_ids_json, kind, client_id',
      indexes: [
        'CREATE INDEX IF NOT EXISTS idx_tasks_section ON tasks(scope, program, semester, section, due_at)',
        'CREATE INDEX IF NOT EXISTS idx_tasks_personal ON tasks(scope, created_by, due_at)',
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_client_id ON tasks(created_by, client_id) WHERE client_id IS NOT NULL',
      ],
    },
    {
      table: 'task_tags',
      create: `CREATE TABLE task_tags_ownerless (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, program TEXT, semester INTEGER, section TEXT, title TEXT NOT NULL, color TEXT NOT NULL, created_by TEXT, base_title TEXT, deleted INTEGER NOT NULL DEFAULT 0, UNIQUE(scope, program, semester, section, title, created_by))`,
      columns: 'id, scope, program, semester, section, title, color, created_by, base_title, deleted',
      indexes: [],
    },
  ];
  for (const rebuild of rebuilds) {
    const cols = await db.prepare(`PRAGMA table_info(${rebuild.table})`).all<any>();
    const creator = (cols.results ?? []).find((col: any) => col.name === 'created_by');
    if (!creator || !creator.notnull) continue;
    const preserveDone = rebuild.table === 'tasks';
    await db.batch([
      ...(preserveDone ? [
        db.prepare('DROP TABLE IF EXISTS task_done_ownerless_backup'),
        db.prepare('CREATE TABLE task_done_ownerless_backup AS SELECT * FROM task_done'),
      ] : []),
      db.prepare(`DROP TABLE IF EXISTS ${rebuild.table}_ownerless`),
      db.prepare(rebuild.create),
      db.prepare(`INSERT INTO ${rebuild.table}_ownerless (${rebuild.columns}) SELECT ${rebuild.columns} FROM ${rebuild.table}`),
      db.prepare(`DROP TABLE ${rebuild.table}`),
      db.prepare(`ALTER TABLE ${rebuild.table}_ownerless RENAME TO ${rebuild.table}`),
      ...rebuild.indexes.map((sql) => db.prepare(sql)),
      ...(preserveDone ? [
        db.prepare('INSERT OR IGNORE INTO task_done SELECT * FROM task_done_ownerless_backup'),
        db.prepare('DROP TABLE task_done_ownerless_backup'),
      ] : []),
    ]);
  }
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
// Section writes need an explicit target in the body: a CR may only
// write to an appointed section, never wherever their profile (or a
// query param) happens to point. The owner may fall back to profile.
function sectionTarget(c: any, body: any) {
  const program = norm(body?.program)?.toUpperCase();
  const semester = Number(body?.semester);
  if (program && Number.isInteger(semester) && semester > 0) {
    return { program, semester, section: norm(body?.section)?.toUpperCase() ?? null };
  }
  return isOwner(c) ? profile(c, body) : null;
}
// SQL clause + binds matching one appointed section in any spelling.
function appointedClause(entry: { program: string; semester: number; section: string }) {
  const canon = canonSection(entry.section, entry.semester);
  const variants = [...new Set([entry.section, canon, canon?.replace(/^\d+/, '')].filter(Boolean))] as string[];
  const marks = variants.map(() => '?').join(',');
  const single = canon === String(entry.semester);
  return {
    sql: `(program=? AND semester=? AND (UPPER(section) IN (${marks})${single ? ' OR section IS NULL' : ''}))`,
    binds: [entry.program, entry.semester, ...variants],
  };
}
// Section may be stored as "B", "2B" or null; match every spelling.
function sectionVariants(p: any): string[] {
  const s = (p.section ?? '').toUpperCase(); if (!s) return [];
  const bare = p.semester && s.startsWith(String(p.semester)) ? s.slice(String(p.semester).length) : s;
  return [...new Set([s, bare, p.semester ? `${p.semester}${bare}` : s].filter(Boolean))];
}
// CR's routine slots for a course in his program/semester/section
// (shared null-section slots included). Covers legacy routine_slots
// and imported routine_option_slots; ids match schedule slot ids.
// Returns [] when the timetable has no matching slot, null when the
// lookup itself failed (unknown) — neither may hide the deadline:
// callers store null (section-visible, legacy behaviour) and flag
// slotWarning so the CR UI can warn that slots could not be matched.
async function slotIdsForCourse(c: any, p: any, courseCode: string): Promise<string[] | null> {
  try {
  const variants = sectionVariants(p);
  const marks = variants.map(() => '?').join(',');
  const shorts = [...new Set(variants.map((v) => `${p.program}-${p.semester}${v.replace(new RegExp(`^${p.semester}`), '')}`))];
  const shortMarks = shorts.map(() => '?').join(',');
  const [legacy, imported] = await Promise.all([
    c.env.gpa_db.prepare(
      `SELECT id FROM routine_slots WHERE UPPER(program)=? AND semester=? AND UPPER(course_code)=?
       AND (section IS NULL ${variants.length ? `OR UPPER(section) IN (${marks})` : ''})`)
      .bind(p.program, p.semester, courseCode, ...variants).all().catch(() => null),
    c.env.gpa_db.prepare(
      `SELECT s.id FROM routine_option_slots s JOIN routine_options o ON o.id=s.option_id
       WHERE UPPER(o.program)=? AND o.semester_no=? AND UPPER(o.course_code)=?
       ${shorts.length ? `AND UPPER(o.section_short) IN (${shortMarks})` : ''}`)
      .bind(p.program, p.semester, courseCode, ...shorts).all().catch(() => null),
  ]);
  if (!legacy && !imported) return null;
  return [...new Set([...(legacy?.results ?? []), ...(imported?.results ?? [])].map((r: any) => String(r.id)))];
  } catch { return null; }
}
// True when a section deadline has a course but no matched routine
// slots (unknown legacy null, stored [], or lookup found none): it
// stays visible to the whole section and the CR UI should warn.
const slotWarningFor = (scope: unknown, courseCode: unknown, slotIds: string[] | null) =>
  scope === 'section' && Boolean(courseCode) && !(slotIds && slotIds.length);
function parseSlotIds(raw: unknown): string[] | null {
  if (typeof raw !== 'string' || !raw) return null;
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v.map(String) : null; } catch { return null; }
}
function clean(body: any) {
  const scope = body.scope === 'section' ? 'section' : 'personal';
  // Own tasks split Study | Personal; section rows are deadlines.
  // Legacy personal rows have no kind and read as Personal.
  const rawKind = typeof body.kind === 'string' ? body.kind.trim().toLowerCase() : '';
  const kind = scope === 'section' ? 'deadline' : rawKind && rawKind !== 'deadline' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(rawKind) ? rawKind : 'personal';
  const title = norm(body.title)?.slice(0, 160);
  const rawTags = Array.isArray(body.tags) ? body.tags : (body.tag ? [{ title: body.tag, color: body.tag_color ?? body.tagColor }] : []);
  const seen = new Set<string>(); const tags: Array<{title:string;color:string;group:string}> = [];
  for (const item of rawTags.slice(0, 6)) {
    const title = norm(item?.title)?.slice(0, 40); if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    tags.push({ title, color: item?.color === 'none' || /^#[0-9a-f]{6}$/i.test(item?.color ?? '') ? item.color : '#16336d', group: ['Academic','Priority','Personal'].includes(item?.group) ? item.group : 'Academic' });
  }
  const tag = tags[0]?.title || '';
  const tagColor = tags[0]?.color || '#16336d';
  const courseCode = norm(body.course_code ?? body.courseCode)?.toUpperCase().slice(0, 20) || null;
  const dueAt = norm(body.due_at ?? body.dueAt);
  // App labels this field "Note / place"; DB column is place.
  // Accept note as alias so MCP clients need not guess.
  const place = norm(body.place ?? body.note)?.slice(0, 120);
  if (!title || !dueAt || Number.isNaN(Date.parse(dueAt))) return null;
  return { scope, kind, title, tag, tagColor, tags, courseCode, dueAt: new Date(dueAt).toISOString(), place };
}
// Durable row caps (Round 4): the rate limiter brakes bursts, these
// bound total growth per account/section. Far above real use — a
// student with 2,000 personal tasks or a section with 1,000
// deadlines has a runaway client, not a busy semester.
export const MAX_PERSONAL_TASKS = 2000;
export const MAX_SECTION_TASKS = 1000;
export const MAX_TAGS = 200;

async function countRows(c: any, sql: string, binds: unknown[]): Promise<number> {
  const row = await c.env.gpa_db.prepare(sql).bind(...binds).first().catch(() => null);
  return Number(row?.n ?? 0);
}
function sectionClause(p: any): { sql: string; binds: unknown[] } {
  const variants = sectionVariants(p);
  if (!variants.length) return { sql: 'section IS NULL', binds: [] };
  const marks = variants.map(() => '?').join(',');
  return { sql: `(UPPER(section) IN (${marks}) OR section IS NULL)`, binds: variants };
}
// Task cap is enforced atomically inside the create insert (below).
async function tagCapReached(c: any, scope: string, p: any, userId: string): Promise<boolean> {
  if (scope === 'personal') {
    return await countRows(c,
      "SELECT COUNT(*) AS n FROM task_tags WHERE scope='personal' AND created_by=? AND deleted=0",
      [userId]) >= MAX_TAGS;
  }
  const section = sectionClause(p);
  return await countRows(c,
    `SELECT COUNT(*) AS n FROM task_tags WHERE scope='section' AND program=? AND semester=? AND deleted=0 AND ${section.sql}`,
    [p.program, p.semester, ...section.binds]) >= MAX_TAGS;
}

const mapTask = (r: any) => { let tags: any[] = []; try { tags = JSON.parse(r.tags_json || '[]'); } catch { tags = []; }
  if (!Array.isArray(tags) || !tags.length) tags = r.tag ? [{ title: r.tag, color: r.tag_color, group: 'Academic' }] : [];
  return { id: r.id, slotIds: parseSlotIds(r.slot_ids_json) ?? [], slotWarning: slotWarningFor(r.scope, r.course_code, parseSlotIds(r.slot_ids_json)), scope: r.scope, kind: r.scope === 'section' ? 'deadline' : typeof r.kind === 'string' && r.kind !== 'deadline' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(r.kind) ? r.kind : 'personal', program: r.program, semester: r.semester, section: r.section, title: r.title, tag: r.tag, tagColor: r.tag_color, tags, courseCode: r.course_code ?? null, dueAt: r.due_at, place: r.place ?? null, note: r.place ?? null, createdBy: r.created_by, done: Boolean(r.done), doneAt: r.done_at ?? null }; };

taskRoutes.get('/api/studenthub/tasks', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const p = profile(c);
  const crSections = await getCrSections(c);
  const appointed = crSections.map(appointedClause);
  const appointedSql = appointed.length ? ` OR (t.scope='section' AND (${appointed.map((a) => a.sql.replace(/program/g, 't.program').replace(/semester/g, 't.semester').replace(/section/g, 't.section')).join(' OR ')}))` : '';
  const appointedBinds = appointed.flatMap((a) => a.binds);
  const tagAppointedSql = appointed.length ? ` OR (scope='section' AND (${appointed.map((a) => a.sql).join(' OR ')}))` : '';
  const [rows, tags] = await Promise.all([
    c.env.gpa_db.prepare(
      `SELECT t.*, CASE WHEN d.task_id IS NULL THEN 0 ELSE 1 END AS done, d.done_at AS done_at FROM tasks t
       LEFT JOIN task_done d ON d.task_id=t.id AND d.user_id=?
       WHERE (t.scope='personal' AND t.created_by=?)
          OR (t.scope='section' AND t.created_by=?)
          OR (t.scope='section' AND t.program=? AND t.semester=?)${appointedSql}
       ORDER BY t.due_at ASC`).bind(user.id, user.id, user.id, p.program, p.semester, ...appointedBinds).all(),
    c.env.gpa_db.prepare(
      `SELECT id,scope,program,semester,section,title,color,base_title AS baseTitle,deleted FROM task_tags WHERE (scope='personal' AND created_by=?)
       OR (scope='section' AND program=? AND semester=?)${tagAppointedSql} ORDER BY title`)
      .bind(user.id, p.program, p.semester, ...appointedBinds).all(),
  ]);
  const profileMatch = (r: any) =>
    String(r.program ?? '').toUpperCase() === p.program && Number(r.semester) === p.semester
    && canonSection(r.section, r.semester) === canonSection(p.section, p.semester);
  const appointedMatch = (r: any) => isAppointed(crSections, r.program, r.semester, r.section);
  const sectionRows = (rows.results as any[]).filter((r) =>
    r.scope !== 'section' || r.created_by === user.id || isAdmin(c) || profileMatch(r) || appointedMatch(r));
  const visibleTags = (tags.results as any[]).filter((t) => {
    if (t.scope !== 'section') return true;
    // Whole-semester tags (section null) belong to every section in it.
    const wholeSemester = !t.section
      && ((String(t.program ?? '').toUpperCase() === p.program && Number(t.semester) === p.semester)
        || crSections.some((e) => e.program === String(t.program ?? '').toUpperCase() && e.semester === Number(t.semester)));
    return wholeSemester || profileMatch(t) || appointedMatch(t);
  });
  // Dropped courses hide their deadlines in every student view
  // (Home/Calendar/Tasks/MCP ride this response), even for the
  // Owner/creator/CR who added them for others. The CR manage list
  // (/cr/deadlines) is separate and still shows everything. Hidden
  // courses are not in user_removed_courses, so their deadlines stay.
  let droppedCodes = new Set<string>();
  try {
    const droppedRows = await c.env.gpa_db.prepare(
      'SELECT course_code FROM user_removed_courses WHERE user_id = ?',
    ).bind(user.id).all();
    droppedCodes = new Set((droppedRows.results as any[]).map((r) => String(r.course_code).toUpperCase()));
  } catch { /* table not created yet: nothing dropped */ }
  // Course section tasks: only students whose visible schedule
  // (overrides/dropped/added applied client-side) contains a CR slot.
  // No-course section tasks: whole same section. Legacy course tasks
  // (no slot ids stored yet) stay section-visible until edited,
  // unless their course is dropped (checked above).
  // Old logic: Owner/creator and the section's CR always saw theirs
  // here for CRUD — that leaked dropped-course deadlines (e.g.
  // Pre-Calculus) into the Owner's own Home. CRUD lives on the CR
  // manage list now, so the exception only applies to courses the
  // user has not dropped.
  const mySlots = new Set((c.req.query('slotIds') ?? '').split(',').map((s: string) => s.trim()).filter(Boolean));
  const visibleRows = sectionRows.filter((r) => {
    if (r.scope !== 'section' || !r.course_code) return true;
    if (droppedCodes.has(String(r.course_code).toUpperCase())) return false;
    if (isAdmin(c) || r.created_by === user.id || appointedMatch(r)) return true;
    const ids = parseSlotIds(r.slot_ids_json);
    // Unknown (legacy null) or no matching slots (stored []): never
    // hide the deadline from the section — it is flagged slotWarning
    // for the CR instead. Only known slot ids narrow visibility.
    if (ids === null || ids.length === 0) return true;
    return ids.some((id) => mySlots.has(id));
  });
  return c.json({ tasks: visibleRows.map(mapTask), tags: visibleTags, isAdmin: isAdmin(c), isOwner: isOwner(c), crSections });
});


// CR Section deadlines page: every deadline of one section,
// past included (greyed in CR list until CR deletes). Owner any
// section, CR appointed only. Students never use this — their
// deadlines ride the normal tasks response + offline cache.
taskRoutes.get('/api/studenthub/cr/deadlines', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const program = norm(c.req.query('program'))?.toUpperCase();
  const semester = Number(c.req.query('semester'));
  const section = norm(c.req.query('section'))?.toUpperCase() ?? null;
  if (!program || !Number.isInteger(semester) || semester <= 0) return c.json({ error: 'Section target required' }, 400);
  if (!(await canManageSection(c, program, semester, section))) return c.json({ error: 'Forbidden' }, 403);
  const variants = sectionVariants({ program, semester, section });
  const marks = variants.map(() => '?').join(',');
  const single = canonSection(section, semester) === String(semester);
  const sectionSql = variants.length
    ? `(UPPER(section) IN (${marks})${single ? ' OR section IS NULL' : ''})`
    : 'section IS NULL';
  const [rows, tags] = await Promise.all([
    c.env.gpa_db.prepare(
      `SELECT t.*, CASE WHEN d.task_id IS NULL THEN 0 ELSE 1 END AS done, d.done_at AS done_at FROM tasks t
       LEFT JOIN task_done d ON d.task_id=t.id AND d.user_id=?
       WHERE t.scope='section' AND UPPER(t.program)=? AND t.semester=? AND ${sectionSql.replace(/section/g, 't.section')}
       ORDER BY t.due_at ASC`).bind(user.id, program, semester, ...variants).all(),
    c.env.gpa_db.prepare(
      `SELECT id,scope,program,semester,section,title,color,base_title AS baseTitle,deleted FROM task_tags
       WHERE scope='section' AND UPPER(program)=? AND semester=? AND (${sectionSql} OR section IS NULL) ORDER BY title`)
      .bind(program, semester, ...variants).all(),
  ]);
  return c.json({ tasks: (rows.results as any[]).map(mapTask), tags: tags.results });
});

taskRoutes.post('/api/studenthub/tasks', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const body = await c.req.json().catch(() => ({}));
  const v = clean(body); if (!v) return c.json({ error: 'Title and valid due date required' }, 400);
  const target = v.scope === 'section' ? sectionTarget(c, body) : null;
  if (v.scope === 'section' && (!target || !target.program || !target.semester)) return c.json({ error: 'Section target required' }, 400);
  const p = target ?? profile(c, body);
  if (v.scope === 'section' && !(await canManageSection(c, p.program, p.semester, p.section))) return c.json({ error: 'Only the section CR can create section tasks for that section' }, 403);
  const slotIds = v.scope === 'section' && v.courseCode ? await slotIdsForCourse(c, p, v.courseCode) : null;
  // Idempotency for offline replay: the client sends a stable
  // clientId (body clientId / idempotencyKey, or Idempotency-Key
  // header) generated once per create and kept in the queued op.
  // If the first attempt actually reached the server but the
  // response was lost, the replay hits the (created_by, client_id)
  // unique index, inserts nothing, and gets the original task
  // back with deduped: true instead of creating a duplicate.
  // Creates without a clientId keep the original behaviour.
  const rawClientId = body.clientId ?? body.idempotencyKey ?? c.req.header('Idempotency-Key');
  const clientId = typeof rawClientId === 'string' && /^[A-Za-z0-9._:-]{8,128}$/.test(rawClientId.trim())
    ? rawClientId.trim() : null;
  if (rawClientId !== undefined && rawClientId !== null && !clientId) {
    return c.json({ error: 'Invalid clientId' }, 400);
  }
  // Replay of an already-created task returns it even at the cap:
  // the offline queue must be able to drain, not retry forever.
  if (clientId) {
    const existing = await c.env.gpa_db.prepare(
      `SELECT t.*, CASE WHEN d.task_id IS NULL THEN 0 ELSE 1 END AS done, d.done_at AS done_at
       FROM tasks t LEFT JOIN task_done d ON d.task_id=t.id AND d.user_id=?
       WHERE t.created_by=? AND t.client_id=?`)
      .bind(user.id, user.id, clientId).first().catch(() => null);
    if (existing) return c.json({ id: existing.id, task: mapTask(existing), deduped: true }, 200);
  }
  // Atomic cap: the count is checked inside the insert statement,
  // so parallel creates cannot both pass a separate count check
  // and exceed the cap. changes=0 with no clientId duplicate means
  // the cap refused it.
  const section = sectionClause(p);
  const capWhere = v.scope === 'personal'
    ? `WHERE (SELECT COUNT(*) FROM tasks WHERE scope='personal' AND created_by=?) < ${MAX_PERSONAL_TASKS}`
    : `WHERE (SELECT COUNT(*) FROM tasks WHERE scope='section' AND program=? AND semester=? AND ${section.sql}) < ${MAX_SECTION_TASKS}`;
  const capBinds = v.scope === 'personal' ? [user.id] : [p.program, p.semester, ...section.binds];
  const cols = 'scope,kind,program,semester,section,title,tag,tag_color,tags_json,course_code,slot_ids_json,due_at,place,created_by,created_at';
  const insertSql = clientId
    ? `INSERT INTO tasks (${cols},client_id) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? ${capWhere} ON CONFLICT(created_by, client_id) WHERE client_id IS NOT NULL DO NOTHING`
    : `INSERT INTO tasks (${cols}) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? ${capWhere}`;
  const insertBinds = [v.scope, v.kind, v.scope === 'section' ? p.program : null, v.scope === 'section' ? p.semester : null, v.scope === 'section' ? p.section : null, v.title, v.tag ?? '', v.tagColor ?? '#16336d', JSON.stringify(v.tags ?? []), v.courseCode ?? null, slotIds?.length ? JSON.stringify(slotIds) : null, v.dueAt, v.place ?? null, user.id, new Date().toISOString(), ...(clientId ? [clientId] : []), ...capBinds];
  const r = await c.env.gpa_db.prepare(insertSql).bind(...insertBinds).run();
  if (!r.meta.changes && !clientId) {
    return c.json({
      error: v.scope === 'section'
        ? 'This section already has the maximum number of deadlines. Delete old ones first.'
        : 'You already have the maximum number of tasks. Delete old ones first.',
    }, 409);
  }
  if (clientId && !r.meta.changes) {
    const existing = await c.env.gpa_db.prepare(
      `SELECT t.*, CASE WHEN d.task_id IS NULL THEN 0 ELSE 1 END AS done, d.done_at AS done_at
       FROM tasks t LEFT JOIN task_done d ON d.task_id=t.id AND d.user_id=?
       WHERE t.created_by=? AND t.client_id=?`)
      .bind(user.id, user.id, clientId).first();
    if (existing) return c.json({ id: existing.id, task: mapTask(existing), deduped: true }, 200);
    // No duplicate row: the atomic cap refused this create.
    return c.json({
      error: v.scope === 'section'
        ? 'This section already has the maximum number of deadlines. Delete old ones first.'
        : 'You already have the maximum number of tasks. Delete old ones first.',
    }, 409);
  }
  return c.json({ id: r.meta.last_row_id, task: { id: r.meta.last_row_id, slotIds: slotIds ?? [], slotWarning: slotWarningFor(v.scope, v.courseCode, slotIds), scope: v.scope, kind: v.kind, program: v.scope === 'section' ? p.program : null, semester: v.scope === 'section' ? p.semester : null, section: v.scope === 'section' ? p.section : null, title: v.title, tag: v.tag, tagColor: v.tagColor, tags: v.tags, courseCode: v.courseCode, dueAt: v.dueAt, place: v.place ?? null, note: v.place ?? null, createdBy: user.id, done: false } }, 201);
});

async function visible(c: any, id: number) {
  const user = c.get('user');
  return c.env.gpa_db.prepare('SELECT * FROM tasks WHERE id=?').bind(id).first().then((t: any) => {
    if (!t) return null;
    if (t.scope === 'personal' && t.created_by !== user.id) return null;
    return t;
  });
}
async function canEdit(c: any, t: any) {
  return t.scope === 'personal'
    ? t.created_by === c.get('user').id
    : canManageSection(c, t.program, t.semester, t.section);
}

// :id is digits-only so PUT/DELETE /tasks/tags (registered below)
// can never be captured here as id="tags" — that silently 404'd
// every tag edit/delete, personal and section alike.
taskRoutes.put('/api/studenthub/tasks/:id{[0-9]+}', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const t = await visible(c, Number(c.req.param('id'))); if (!t) return c.json({ error: 'Not found' }, 404);
  if (!(await canEdit(c, t))) return c.json({ error: 'Forbidden' }, 403);
  const body = await c.req.json().catch(() => ({}));
  const v = clean({ ...body, scope: t.scope }); if (!v) return c.json({ error: 'Title and valid due date required' }, 400);
  // Moving a section task needs permission for the destination too
  // (owner: any section; CR: only appointed sections).
  let dest = { program: t.program, semester: t.semester, section: t.section };
  if (t.scope === 'section') {
    const target = sectionTarget(c, body);
    if (target && target.program && target.semester) {
      if (!(await canManageSection(c, target.program, target.semester, target.section))) {
        return c.json({ error: 'Only the section CR can move tasks to that section' }, 403);
      }
      dest = target;
    }
  }
  const slotIds = t.scope === 'section' && v.courseCode
    ? await slotIdsForCourse(c, dest, v.courseCode) : null;
  await c.env.gpa_db.prepare('UPDATE tasks SET title=?,tag=?,tag_color=?,tags_json=?,course_code=?,slot_ids_json=?,due_at=?,place=?,program=?,semester=?,section=?,kind=? WHERE id=?')
    .bind(v.title, v.tag, v.tagColor, JSON.stringify(v.tags), v.courseCode, slotIds?.length ? JSON.stringify(slotIds) : null, v.dueAt, v.place ?? null,
      t.scope === 'section' ? dest.program : t.program,
      t.scope === 'section' ? dest.semester : t.semester,
      t.scope === 'section' ? dest.section : t.section, v.kind, t.id).run();
  return c.json({ ok: true, slotWarning: slotWarningFor(t.scope, v.courseCode, slotIds) });
});

taskRoutes.delete('/api/studenthub/tasks/:id{[0-9]+}', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const t = await visible(c, Number(c.req.param('id'))); if (!t) return c.json({ error: 'Not found' }, 404);
  if (!(await canEdit(c, t))) return c.json({ error: 'Forbidden' }, 403);
  await c.env.gpa_db.batch([
    c.env.gpa_db.prepare('DELETE FROM task_done WHERE task_id=?').bind(t.id),
    c.env.gpa_db.prepare('DELETE FROM tasks WHERE id=?').bind(t.id),
  ]);
  return c.json({ ok: true });
});

taskRoutes.post('/api/studenthub/tasks/:id{[0-9]+}/done', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const t = await visible(c, Number(c.req.param('id'))); if (!t) return c.json({ error: 'Not found' }, 404);
  const existing = await c.env.gpa_db.prepare('SELECT task_id FROM task_done WHERE task_id=? AND user_id=?').bind(t.id, user.id).first();
  // Offline queue replay sends the desired state ({ done }) so a
  // retried request can never flip the task back; no body = toggle.
  const body = await c.req.json().catch(() => null) as { done?: unknown } | null;
  if (typeof body?.done === 'boolean') {
    if (body.done && !existing) {
      await c.env.gpa_db.prepare('INSERT OR IGNORE INTO task_done (task_id,user_id,done_at) VALUES (?,?,?)').bind(t.id, user.id, new Date().toISOString()).run();
    } else if (!body.done && existing) {
      await c.env.gpa_db.prepare('DELETE FROM task_done WHERE task_id=? AND user_id=?').bind(t.id, user.id).run();
    }
    return c.json({ done: body.done });
  }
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
  const title = norm(body.title)?.slice(0, 40);
  const color = body.color === 'none' || /^#[0-9a-f]{6}$/i.test(body.color ?? '') ? body.color : null;
  if (!title || !color) return c.json({ error: 'Tag title and color required' }, 400);
  const target = scope === 'section' ? sectionTarget(c, body) : null;
  if (scope === 'section' && (!target || !target.program || !target.semester)) return c.json({ error: 'Section target required' }, 400);
  const p = target ?? profile(c, body);
  if (scope === 'section' && !(await canManageSection(c, p.program, p.semester, p.section))) return c.json({ error: 'Only the section CR can create section tags for that section' }, 403);
  // Re-creating an existing tag is a no-op (INSERT OR IGNORE), so
  // it stays allowed at the cap; only a genuinely new tag counts.
  const existingTag = scope === 'personal'
    ? await c.env.gpa_db.prepare("SELECT id FROM task_tags WHERE scope='personal' AND created_by=? AND lower(title)=lower(?)")
      .bind(user.id, title).first().catch(() => null)
    : await c.env.gpa_db.prepare("SELECT id FROM task_tags WHERE scope='section' AND program=? AND semester=? AND section IS ? AND created_by=? AND lower(title)=lower(?)")
      .bind(p.program, p.semester, p.section, user.id, title).first().catch(() => null);
  if (!existingTag && await tagCapReached(c, scope, p, user.id)) {
    return c.json({ error: 'Tag limit reached. Delete unused tags first.' }, 409);
  }
  await c.env.gpa_db.prepare('INSERT OR IGNORE INTO task_tags (scope,program,semester,section,title,color,created_by) VALUES (?,?,?,?,?,?,?)')
    .bind(scope, scope === 'section' ? p.program : null, scope === 'section' ? p.semester : null, scope === 'section' ? p.section : null, title, color, user.id).run();
  return c.json({ ok: true }, 201);
});

const PRIORITY_TITLES = ['high', 'mid', 'low'];
async function retagTasks(c: any, scope: string, p: any, userId: string, oldTitle: string, next: { title: string; color: string } | null) {
  const rows = scope === 'personal'
    ? await c.env.gpa_db.prepare("SELECT id,tag,tag_color,tags_json FROM tasks WHERE scope='personal' AND created_by=?").bind(userId).all()
    : await (async () => {
        const canon = canonSection(p.section, p.semester);
        const variants = [...new Set([p.section, canon, canon?.replace(/^\d+/, '')].filter(Boolean))] as string[];
        const marks = variants.map(() => '?').join(',');
        return c.env.gpa_db.prepare(`SELECT id,tag,tag_color,tags_json FROM tasks WHERE scope='section' AND program=? AND semester=? AND (${variants.length ? `UPPER(section) IN (${marks}) OR ` : ''}section IS NULL)`).bind(p.program, p.semester, ...variants).all();
      })();
  const updates: any[] = [];
  for (const r of rows.results as any[]) {
    let tags: any[] = []; try { tags = JSON.parse(r.tags_json || '[]'); } catch { tags = []; }
    if (!Array.isArray(tags) || !tags.length) tags = r.tag ? [{ title: r.tag, color: r.tag_color, group: 'Academic' }] : [];
    if (!tags.some((x) => String(x.title).toLowerCase() === oldTitle.toLowerCase())) continue;
    const updated = next
      ? tags.map((x) => String(x.title).toLowerCase() === oldTitle.toLowerCase() ? { ...x, title: next.title, color: next.color } : x)
      : tags.filter((x) => String(x.title).toLowerCase() !== oldTitle.toLowerCase());
    updates.push(c.env.gpa_db.prepare('UPDATE tasks SET tag=?,tag_color=?,tags_json=? WHERE id=?')
      .bind(updated[0]?.title || '', updated[0]?.color || '#16336d', JSON.stringify(updated), r.id));
  }
  if (updates.length) await c.env.gpa_db.batch(updates);
}
async function upsertTag(c: any, body: any, remove: boolean) {
  const user = c.get('user');
  let scope = body.scope === 'section' ? 'section' : 'personal';
  const baseTitle = norm(body.baseTitle ?? body.base_title)?.slice(0, 40) || null;
  const id = Number(body.id) || null;
  const title = norm(body.title)?.slice(0, 40);
  const color = body.color === 'none' || /^#[0-9a-f]{6}$/i.test(body.color ?? '') ? body.color : null;
  if (!remove && (!title || !color)) return { error: 'Tag title and color required', status: 400 };
  if (PRIORITY_TITLES.includes((baseTitle || title || '').toLowerCase())) return { error: 'Priority tags are fixed', status: 400 };
  let p: any = scope === 'section' ? sectionTarget(c, body) : profile(c, body);
  let existing: any = null;
  if (id) existing = await c.env.gpa_db.prepare('SELECT * FROM task_tags WHERE id=?').bind(id).first();
  else if (baseTitle) existing = scope === 'personal'
    ? await c.env.gpa_db.prepare("SELECT * FROM task_tags WHERE scope='personal' AND created_by=? AND lower(base_title)=lower(?)").bind(user.id, baseTitle).first()
    : p ? await c.env.gpa_db.prepare("SELECT * FROM task_tags WHERE scope='section' AND program=? AND semester=? AND (section=? OR section IS NULL) AND lower(base_title)=lower(?)").bind(p.program, p.semester, p.section, baseTitle).first() : null;
  if (existing && existing.scope === 'personal' && existing.created_by !== user.id) return { error: 'Forbidden', status: 403 };
  if (existing) {
    scope = existing.scope;
    if (existing.scope === 'section') {
      // Authorize against the tag's own section. A whole-semester
      // tag (section null) only matches an appointment covering the
      // whole semester, otherwise it is owner-only.
      if (!(await canManageSection(c, existing.program, existing.semester, existing.section))) return { error: 'Forbidden', status: 403 };
      p = { program: existing.program, semester: existing.semester, section: existing.section };
    }
  } else if (scope === 'section') {
    if (!p || !p.program || !p.semester) return { error: 'Section target required', status: 400 };
    if (!(await canManageSection(c, p.program, p.semester, p.section))) return { error: 'Forbidden', status: 403 };
  }
  const oldTitle = existing?.title || baseTitle || title;
  if (remove) {
    if (existing?.base_title || baseTitle) {
      if (existing) await c.env.gpa_db.prepare('UPDATE task_tags SET deleted=1 WHERE id=?').bind(existing.id).run();
      else await c.env.gpa_db.prepare('INSERT INTO task_tags (scope,program,semester,section,title,color,created_by,base_title,deleted) VALUES (?,?,?,?,?,?,?,?,1)')
        .bind(scope, scope === 'section' ? p.program : null, scope === 'section' ? p.semester : null, scope === 'section' ? p.section : null, baseTitle, color || '#16336d', user.id, baseTitle).run();
    } else if (existing) {
      await c.env.gpa_db.prepare('DELETE FROM task_tags WHERE id=?').bind(existing.id).run();
    } else return { error: 'Not found', status: 404 };
    if (oldTitle) await retagTasks(c, scope, p, user.id, oldTitle, null);
    return { ok: true };
  }
  if (existing) {
    await c.env.gpa_db.prepare('UPDATE task_tags SET title=?,color=?,deleted=0 WHERE id=?').bind(title, color, existing.id).run();
  } else if (await tagCapReached(c, scope, p, user.id)) {
    return { error: 'Tag limit reached. Delete unused tags first.', status: 409 };
  } else {
    await c.env.gpa_db.prepare('INSERT INTO task_tags (scope,program,semester,section,title,color,created_by,base_title,deleted) VALUES (?,?,?,?,?,?,?,?,0)')
      .bind(scope, scope === 'section' ? p.program : null, scope === 'section' ? p.semester : null, scope === 'section' ? p.section : null, title, color, user.id, baseTitle).run();
  }
  if (oldTitle && title) await retagTasks(c, scope, p, user.id, oldTitle, { title, color: color! });
  return { ok: true };
}
taskRoutes.put('/api/studenthub/tasks/tags', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const r: any = await upsertTag(c, await c.req.json().catch(() => ({})), false);
  return r.error ? c.json({ error: r.error }, r.status) : c.json({ ok: true });
});
taskRoutes.delete('/api/studenthub/tasks/tags', async (c) => {
  const user = c.get('user'); if (!user) return c.json({ error: 'Unauthorized' }, 401);
  await ensure(c);
  const r: any = await upsertTag(c, await c.req.json().catch(() => ({})), true);
  return r.error ? c.json({ error: r.error }, r.status) : c.json({ ok: true });
});
