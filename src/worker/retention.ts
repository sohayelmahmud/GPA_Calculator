// Round 4 retention cleanup (report/02: "No cleanup for expired
// sessions/attempts/OTP/messages/revoked tokens/CR screenshots").
//
// Runs from the daily Cron Trigger (wrangler.jsonc `triggers.crons`,
// wired in index.ts `scheduled`). Every delete is bounded to one
// batch per run, so a huge backlog drains over days instead of one
// long transaction; the next day's run takes the next batch.
// Missing tables (fresh database, runtime table not created yet)
// count as zero, never as a failed run.
//
// What is kept, deliberately:
// - MCP tokens revoked/expired in the last 30 days, so the AI
//   access page can still show recent activity for them.
// - CR applications themselves (the decision record) and pending
//   applications' screenshots, however old: only decided
//   applications lose their verification screenshots, 30 days
//   after the DECISION (decided_at), never 30 days after filing —
//   a slow review must not delete evidence mid-review. Decided
//   rows with no decided_at (decided before the column existed)
//   are stamped when first observed, so their grace period runs
//   from then. The owner may still be reviewing a pending one.
//
// Failures are counted and logged, never silent: a missing table
// (fresh database) is not a failure, anything else is, and the
// counts carry `failures` + `failedSections` for the cron log.
// - Contact/report messages younger than a year: the owner's
//   inbox record. Older ones are deleted (bounded batch), so
//   names/emails in old contact mail do not pile up forever.
import type { Env } from './types';

const DAY = 24 * 60 * 60 * 1000;
export const RETENTION_BATCH = 500;
const SCREENSHOT_BATCH = 50;

export type RetentionCounts = {
    sessions: number;
    otpCodes: number;
    loginAttempts: number;
    otpSendLimits: number;
    mcpTokens: number;
    mcpActivity: number;
    messages: number;
    crScreenshots: number;
    failures: number;
    failedSections: string[];
};

const isMissingTable = (error: unknown) =>
    /no such table|no such column/i.test(error instanceof Error ? error.message : '');

async function deleteBatch(
    db: D1Database, table: string, where: string, binds: unknown[], limit: number,
    failures: string[],
): Promise<number> {
    try {
        const result = await db
            .prepare(
                `DELETE FROM ${table} WHERE rowid IN (
                    SELECT rowid FROM ${table} WHERE ${where} LIMIT ?
                )`,
            )
            .bind(...binds, limit)
            .run();
        return Number(result.meta.changes ?? 0);
    } catch (error) {
        if (isMissingTable(error)) return 0; // fresh database
        failures.push(table);
        console.error('retention cleanup failed for', table, error);
        return 0;
    }
}

async function cleanCrScreenshots(
    env: Env, now: number, failures: string[],
): Promise<number> {
    if (!env.PAPERS) return 0;
    const cutoff = new Date(now - 30 * DAY).toISOString();
    // Ensure the column (migration 0026 records it; the guarded
    // runtime ALTER is how existing databases get it).
    await env.gpa_db.prepare(
        'ALTER TABLE cr_applications ADD COLUMN decided_at TEXT',
    ).run().catch(() => undefined);
    // Stamp decided rows that predate decided_at: their 30-day
    // grace runs from first observation, not from filing.
    try {
        await env.gpa_db.prepare(
            `UPDATE cr_applications SET decided_at = ?
             WHERE status != 'pending' AND decided_at IS NULL`,
        ).bind(new Date(now).toISOString()).run();
    } catch (error) {
        if (!isMissingTable(error)) {
            failures.push('crScreenshots:stamp');
            console.error('retention decided_at stamp failed', error);
            return 0;
        }
        // Column/table missing: fall through; the select below
        // will report it the same way.
    }
    let applications: Array<{ id: number; screenshots: string | null }> = [];
    try {
        const rows = await env.gpa_db
            .prepare(
                `SELECT id, screenshots FROM cr_applications
                 WHERE status != 'pending' AND screenshots IS NOT NULL
                   AND decided_at IS NOT NULL AND decided_at < ?
                 ORDER BY id LIMIT ?`,
            )
            .bind(cutoff, SCREENSHOT_BATCH)
            .all<{ id: number; screenshots: string | null }>();
        applications = rows.results ?? [];
    } catch (error) {
        if (!isMissingTable(error)) {
            failures.push('crScreenshots:select');
            console.error('retention screenshot select failed', error);
        }
        return 0;
    }
    let cleaned = 0;
    for (const application of applications) {
        const keys = new Set<string>();
        try {
            const stored: unknown = application.screenshots
                ? JSON.parse(application.screenshots) : [];
            if (Array.isArray(stored)) {
                for (const key of stored) if (typeof key === 'string') keys.add(key);
            }
        } catch { /* fall through to the prefix listing */ }
        // Stored keys can be missing (upload interrupted); the
        // application id prefix is the authoritative sweep, same
        // as account deletion.
        const listed = await env.PAPERS
            .list({ prefix: `cr-verify/${application.id}/` })
            .catch((error: unknown) => {
                failures.push(`crScreenshots:list:${application.id}`);
                console.error('retention screenshot list failed', application.id, error);
                return null;
            });
        if (!listed) continue; // leave the row; next run retries
        for (const object of listed.keys ?? []) keys.add(object.name);
        try {
            await Promise.all([...keys].map((key) => env.PAPERS!.delete(key)));
        } catch (error) {
            failures.push(`crScreenshots:delete:${application.id}`);
            console.error('retention screenshot delete failed', application.id, error);
            continue; // screenshots column stays set; next run retries
        }
        try {
            await env.gpa_db
                .prepare('UPDATE cr_applications SET screenshots = NULL WHERE id = ?')
                .bind(application.id)
                .run();
        } catch (error) {
            failures.push(`crScreenshots:update:${application.id}`);
            console.error('retention screenshot update failed', application.id, error);
            continue;
        }
        cleaned += 1;
    }
    return cleaned;
}

export async function runRetentionCleanup(
    env: Env, now: number = Date.now(), limit: number = RETENTION_BATCH,
): Promise<RetentionCounts> {
    const db = env.gpa_db;
    const failures: string[] = [];
    const counts: RetentionCounts = {
        sessions: await deleteBatch(db, 'sessions', 'expires_at < ?', [now], limit, failures),
        otpCodes: await deleteBatch(db, 'otp_codes', 'expires_at < ?', [now], limit, failures),
        // Login window is 15 minutes; a day-old counter is dead.
        loginAttempts: await deleteBatch(
            db, 'login_attempts', 'window_start < ?', [now - DAY], limit, failures),
        // OTP send window is 24h; past it the counter resets on the
        // next claim anyway, so deleting changes nothing. Inside
        // the window the cap survives account deletion on purpose.
        otpSendLimits: await deleteBatch(
            db, 'otp_send_limits', 'window_start < ?', [now - DAY], limit, failures),
        mcpTokens: await deleteBatch(
            db, 'mcp_tokens',
            '(revoked_at IS NOT NULL AND revoked_at < ?)'
            + ' OR (expires_at IS NOT NULL AND expires_at < ?)',
            [now - 30 * DAY, now - 30 * DAY], limit, failures),
        mcpActivity: await deleteBatch(
            db, 'mcp_activity', 'created_at < ?', [now - 90 * DAY], limit, failures),
        // Contact rows store epoch-ms created_at, paper-report rows
        // store ISO text; compare each in its own type (in SQLite a
        // number always sorts below text, so one comparison would
        // miss or over-delete the other kind).
        messages: await deleteBatch(
            db, 'messages',
            "(typeof(created_at) = 'integer' AND created_at < ?)"
            + " OR (typeof(created_at) = 'text' AND created_at < ?)",
            [now - 365 * DAY, new Date(now - 365 * DAY).toISOString()], limit, failures),
        crScreenshots: await cleanCrScreenshots(env, now, failures),
        failures: failures.length,
        failedSections: failures,
    };
    return counts;
}
