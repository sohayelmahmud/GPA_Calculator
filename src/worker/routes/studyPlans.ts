import { Hono } from 'hono';
import type { AppContext } from '../types';
import { validateStudyPlan, type StudyPlan } from '../../shared/studyPlan.ts';

// Study Plans V1: personal plans only, whole-plan upsert so offline
// replay is idempotent (client-made id, latest snapshot wins).
export const studyPlanRoutes = new Hono<AppContext>();

const MAX_PLANS_PER_USER = 50;

// Same runtime-ensure pattern as tasks: migration 0022 creates these
// properly; ensuring here means deploy order never breaks the page.
let ensured = false;
async function ensure(c: any): Promise<void> {
  if (ensured) return;
  try {
    for (const sql of [
      `CREATE TABLE IF NOT EXISTS study_plans (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, target_date TEXT, course_code TEXT, topics_per_day INTEGER NOT NULL DEFAULT 2, rest_days_json TEXT NOT NULL DEFAULT '[]', revision_buffer_days INTEGER NOT NULL DEFAULT 0, tags_json TEXT NOT NULL DEFAULT '[]', archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS idx_study_plans_user ON study_plans(user_id, archived, updated_at)`,
      `CREATE TABLE IF NOT EXISTS study_plan_items (id TEXT NOT NULL, plan_id TEXT NOT NULL, title TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, scheduled_date TEXT, done INTEGER NOT NULL DEFAULT 0, done_at TEXT, PRIMARY KEY (plan_id, id))`,
      `CREATE INDEX IF NOT EXISTS idx_study_plan_items_plan ON study_plan_items(plan_id, scheduled_date)`,
      // Idempotent 409 remap: original conflicting id -> the one
      // replacement id this account's plan lives under, forever.
      `CREATE TABLE IF NOT EXISTS study_plan_remaps (user_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, PRIMARY KEY (user_id, from_id))`,
    ]) { try { await c.env.gpa_db.prepare(sql).run(); } catch { /* exists */ } }
    // Tags column for tables created before 20 Dec 2026.
    try { await c.env.gpa_db.prepare(`ALTER TABLE study_plans ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'`).run(); } catch { /* exists */ }
    ensured = true;
  } catch (e) { console.error('study plans ensure failed', e); }
}

type PlanRow = {
  id: string; name: string; target_date: string | null; course_code: string | null;
  topics_per_day: number; rest_days_json: string; revision_buffer_days: number; tags_json?: string;
  archived: number; created_at: string; updated_at: string;
};
type ItemRow = {
  id: string; plan_id: string; title: string; sort_order: number;
  scheduled_date: string | null; done: number; done_at: string | null;
};

function rowToPlan(row: PlanRow, items: ItemRow[]): StudyPlan {
  let restDays: number[] = [];
  try { restDays = JSON.parse(row.rest_days_json || '[]'); } catch { restDays = []; }
  let tags: StudyPlan['tags'] = [];
  try { const parsed = JSON.parse(row.tags_json || '[]'); if (Array.isArray(parsed)) tags = parsed; } catch { tags = []; }
  return {
    id: row.id, name: row.name, tags, targetDate: row.target_date, courseCode: row.course_code,
    topicsPerDay: row.topics_per_day, restDays: Array.isArray(restDays) ? restDays : [],
    revisionBufferDays: row.revision_buffer_days, archived: row.archived === 1,
    createdAt: row.created_at, updatedAt: row.updated_at,
    items: items.map((item) => ({
      id: item.id, title: item.title, sortOrder: item.sort_order,
      scheduledDate: item.scheduled_date, done: item.done === 1, doneAt: item.done_at,
    })),
  };
}

studyPlanRoutes.get('/api/studenthub/study-plans', async (c) => {
  await ensure(c);
  const user = c.get('user');
  const plans = await c.env.gpa_db
    .prepare('SELECT * FROM study_plans WHERE user_id = ? ORDER BY archived ASC, updated_at DESC')
    .bind(user.id).all<PlanRow>();
  const rows = plans.results ?? [];
  if (!rows.length) return c.json({ plans: [] });
  const marks = rows.map(() => '?').join(',');
  const items = await c.env.gpa_db
    .prepare(`SELECT * FROM study_plan_items WHERE plan_id IN (${marks}) ORDER BY sort_order ASC`)
    .bind(...rows.map((row) => row.id)).all<ItemRow>();
  const byPlan = new Map<string, ItemRow[]>();
  for (const item of items.results ?? []) {
    const list = byPlan.get(item.plan_id) ?? [];
    list.push(item);
    byPlan.set(item.plan_id, list);
  }
  return c.json({ plans: rows.map((row) => rowToPlan(row, byPlan.get(row.id) ?? [])) });
});

// Deterministic replacement id for a conflicting plan id: the same
// account + original id always remaps to the same plan, so a client
// retrying the remap on every edit updates one plan instead of
// minting a duplicate each time.
async function remapIdFor(userId: string, fromId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(`study-plan-remap:${userId}:${fromId}`));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

studyPlanRoutes.put('/api/studenthub/study-plans/:id', async (c) => {
  await ensure(c);
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const validated = validateStudyPlan(body);
  if (!validated || validated.id !== c.req.param('id')) {
    return c.json({ error: 'That plan is not valid. Check the name, date and topics.' }, 400);
  }
  // Remap contract: after a 409 the client retries with the
  // response's remapId as the plan id, and/or sends
  // remappedFromId naming the original conflicting id. Either way
  // the server resolves to ONE stable replacement id (recorded in
  // study_plan_remaps); repeat edits converge on it even if the
  // client mints a fresh random id each time.
  let plan = validated;
  const remappedFromId = typeof body?.remappedFromId === 'string' && body.remappedFromId
    ? body.remappedFromId : null;
  if (remappedFromId && remappedFromId !== plan.id) {
    const recorded = await c.env.gpa_db
      .prepare('SELECT to_id FROM study_plan_remaps WHERE user_id = ? AND from_id = ?')
      .bind(user.id, remappedFromId).first<{ to_id: string }>().catch(() => null);
    const toId = recorded?.to_id ?? await remapIdFor(user.id, remappedFromId);
    if (!recorded) {
      await c.env.gpa_db.prepare(
        'INSERT OR IGNORE INTO study_plan_remaps (user_id, from_id, to_id) VALUES (?, ?, ?)',
      ).bind(user.id, remappedFromId, toId).run().catch(() => undefined);
      const winner = await c.env.gpa_db
        .prepare('SELECT to_id FROM study_plan_remaps WHERE user_id = ? AND from_id = ?')
        .bind(user.id, remappedFromId).first<{ to_id: string }>().catch(() => null);
      plan = { ...plan, id: winner?.to_id ?? toId };
    } else {
      plan = { ...plan, id: toId };
    }
  }
  const existing = await c.env.gpa_db
    .prepare('SELECT user_id, created_at FROM study_plans WHERE id = ?')
    .bind(plan.id).first<{ user_id: string; created_at: string }>();
  if (existing && existing.user_id !== user.id) {
    return c.json({
      error: 'That plan belongs to another account.', code: 'plan_conflict',
      remapId: await remapIdFor(user.id, plan.id),
    }, 409);
  }
  const now = new Date().toISOString();
  // Ownership-guarded upsert: the check above is only the friendly
  // path. Two accounts first-writing the same client-made id at
  // once must not overwrite each other, so the UPDATE half only
  // fires for the owner's row, and the item replace only runs
  // while the plan row is the caller's — all in one batch.
  const owned = 'EXISTS (SELECT 1 FROM study_plans WHERE id = ? AND user_id = ?)';
  const statements = [
    c.env.gpa_db.prepare(
      // Cap is enforced inside the insert (count checked in the
      // same statement), so parallel creates cannot both pass a
      // separate count check and exceed MAX_PLANS_PER_USER.
      `INSERT INTO study_plans (id, user_id, name, target_date, course_code, topics_per_day, rest_days_json, revision_buffer_days, tags_json, archived, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM study_plans WHERE id = ? AND user_id = ?)
          OR (SELECT COUNT(*) FROM study_plans WHERE user_id = ?) < ${MAX_PLANS_PER_USER}
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, target_date = excluded.target_date,
         course_code = excluded.course_code, topics_per_day = excluded.topics_per_day,
         rest_days_json = excluded.rest_days_json, revision_buffer_days = excluded.revision_buffer_days, tags_json = excluded.tags_json,
         archived = excluded.archived, updated_at = excluded.updated_at
       WHERE study_plans.user_id = excluded.user_id`,
    ).bind(
      plan.id, user.id, plan.name, plan.targetDate, plan.courseCode, plan.topicsPerDay,
      JSON.stringify(plan.restDays), plan.revisionBufferDays, JSON.stringify(plan.tags ?? []), plan.archived ? 1 : 0,
      existing?.created_at ?? plan.createdAt, now,
      plan.id, user.id, user.id,
    ),
    c.env.gpa_db.prepare(
      `DELETE FROM study_plan_items WHERE plan_id = ? AND ${owned}`,
    ).bind(plan.id, plan.id, user.id),
    ...plan.items.map((item) => c.env.gpa_db.prepare(
      `INSERT INTO study_plan_items (id, plan_id, title, sort_order, scheduled_date, done, done_at)
       SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${owned}`,
    ).bind(item.id, plan.id, item.title, item.sortOrder, item.scheduledDate, item.done ? 1 : 0, item.doneAt, plan.id, user.id)),
  ];
  const results = await c.env.gpa_db.batch(statements);
  if (!results[0]?.meta?.changes) {
    // Nothing was written: either the first-write race was lost to
    // another account (409 + stable remapId) or the atomic cap
    // check refused a new plan.
    const owner = await c.env.gpa_db
      .prepare('SELECT user_id FROM study_plans WHERE id = ?')
      .bind(plan.id).first<{ user_id: string }>().catch(() => null);
    if (owner && owner.user_id !== user.id) {
      return c.json({
        error: 'That plan belongs to another account.', code: 'plan_conflict',
        remapId: await remapIdFor(user.id, plan.id),
      }, 409);
    }
    return c.json({ error: `You already have ${MAX_PLANS_PER_USER} plans. Delete an old one first.` }, 400);
  }
  return c.json({ ok: true, plan: { ...plan, updatedAt: now } });
});

studyPlanRoutes.delete('/api/studenthub/study-plans/:id', async (c) => {
  await ensure(c);
  const user = c.get('user');
  const id = c.req.param('id');
  await c.env.gpa_db.batch([
    c.env.gpa_db.prepare(
      'DELETE FROM study_plan_items WHERE plan_id IN (SELECT id FROM study_plans WHERE id = ? AND user_id = ?)',
    ).bind(id, user.id),
    c.env.gpa_db.prepare('DELETE FROM study_plans WHERE id = ? AND user_id = ?').bind(id, user.id),
  ]);
  return c.json({ ok: true });
});
