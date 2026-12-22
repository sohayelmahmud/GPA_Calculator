import { parseStoredScopes, type McpScope } from '../shared/mcpScopes.ts';
import type { UserRow } from './types.ts';

// AI access tokens. The plain token is shown to the user exactly
// once at creation; only its SHA-256 hash is stored, so a database
// leak does not leak usable tokens. Scopes live on the row and can
// be edited without minting a new token.

let ensured = false;
export async function ensureMcpTables(db: D1Database): Promise<void> {
    if (ensured) return;
    try {
        // One batch: three sequential DDL round trips on a cold
        // isolate made the token list crawl. The user index keeps
        // the list query off a full scan as tokens accumulate.
        await db.batch([
            db.prepare(
                `CREATE TABLE IF NOT EXISTS mcp_tokens (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    token_hash TEXT NOT NULL UNIQUE,
                    token_hint TEXT NOT NULL,
                    scopes_json TEXT NOT NULL DEFAULT '[]',
                    expires_at INTEGER,
                    last_used_at INTEGER,
                    revoked_at INTEGER,
                    created_at INTEGER NOT NULL
                )`,
            ),
            db.prepare(
                `CREATE TABLE IF NOT EXISTS mcp_activity (
                    id TEXT PRIMARY KEY,
                    token_id TEXT NOT NULL,
                    user_id TEXT NOT NULL,
                    tool TEXT NOT NULL,
                    ok INTEGER NOT NULL,
                    detail TEXT,
                    created_at INTEGER NOT NULL
                )`,
            ),
            db.prepare(
                'CREATE INDEX IF NOT EXISTS idx_mcp_activity_token ON mcp_activity(token_id, created_at DESC)',
            ),
            db.prepare(
                'CREATE INDEX IF NOT EXISTS idx_mcp_tokens_user ON mcp_tokens(user_id, created_at DESC)',
            ),
        ]);
        ensured = true;
    } catch (error) {
        console.error('mcp ensure failed', error);
    }
}

export async function hashMcpToken(token: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function generateToken(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const body = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    return `sh_mcp_${body}`;
}

export type McpTokenRow = {
    id: string;
    name: string;
    token_hint: string;
    scopes_json: string;
    expires_at: number | null;
    last_used_at: number | null;
    revoked_at: number | null;
    created_at: number;
};

export function publicToken(row: McpTokenRow) {
    return {
        id: row.id,
        name: row.name,
        hint: row.token_hint,
        scopes: parseStoredScopes(row.scopes_json),
        expiresAt: row.expires_at,
        lastUsedAt: row.last_used_at,
        revokedAt: row.revoked_at,
        createdAt: row.created_at,
    };
}

export async function createMcpToken(
    db: D1Database,
    userId: string,
    name: string,
    scopes: McpScope[],
    expiresAt: number | null,
): Promise<{ token: string; row: McpTokenRow }> {
    await ensureMcpTables(db);
    const token = generateToken();
    const row: McpTokenRow = {
        id: crypto.randomUUID(),
        name,
        token_hint: `…${token.slice(-4)}`,
        scopes_json: JSON.stringify(scopes),
        expires_at: expiresAt,
        last_used_at: null,
        revoked_at: null,
        created_at: Date.now(),
    };
    await db.prepare(
        `INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, scopes_json, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(row.id, userId, row.name, await hashMcpToken(token), row.token_hint, row.scopes_json, row.expires_at, row.created_at).run();
    return { token, row };
}

export type McpActivityRow = {
    id: string; tool: string; ok: number; detail: string | null; created_at: number;
};

/** Log one tool call for the token's Activity list. Best-effort:
 *  logging must never fail the tool call itself. Keeps the latest
 *  200 entries per token so the table cannot grow without bound. */
export async function logMcpActivity(
    db: D1Database, tokenId: string, userId: string,
    tool: string, ok: boolean, detail?: string,
): Promise<void> {
    try {
        await ensureMcpTables(db);
        await db.prepare(
            'INSERT INTO mcp_activity (id, token_id, user_id, tool, ok, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(crypto.randomUUID(), tokenId, userId, tool.slice(0, 80), ok ? 1 : 0,
            detail ? detail.slice(0, 200) : null, Date.now()).run();
        // Prune sampled, not per call: the DELETE ... NOT IN scan
        // on every tool call was pure write amplification (Round
        // 4). One call in twenty still keeps the table at ~200
        // rows per token, give or take a burst.
        if (Math.random() < 0.05) {
            await db.prepare(
                `DELETE FROM mcp_activity WHERE token_id = ? AND id NOT IN (
                    SELECT id FROM mcp_activity WHERE token_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 200
                )`,
            ).bind(tokenId, tokenId).run();
        }
    } catch { /* activity is a record, not a gate */ }
}

export type McpAuth = {
    user: UserRow & { hasPassword: boolean };
    scopes: McpScope[];
    tokenId: string;
};

/**
 * Authenticate a Bearer token. Returns null for unknown, revoked
 * or expired tokens (callers answer one generic 401 — no oracle
 * telling an attacker which case they hit). Touches last_used_at.
 */
export async function authenticateMcpToken(db: D1Database, token: string): Promise<McpAuth | null> {
    if (!token.startsWith('sh_mcp_') || token.length < 20 || token.length > 200) return null;
    await ensureMcpTables(db);
    const row = await db.prepare(
        `SELECT t.id AS token_id, t.scopes_json, t.expires_at, t.revoked_at, t.last_used_at,
                u.id, u.name, u.roll, u.email, u.program, u.semester, u.section, u.password_hash
         FROM mcp_tokens t JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = ?`,
    ).bind(await hashMcpToken(token)).first<any>().catch(() => null);
    if (!row || row.revoked_at) return null;
    if (row.expires_at && row.expires_at <= Date.now()) return null;
    // Touch last_used_at at most every 5 minutes: it is a display
    // field, and updating it on every call (plus the internal
    // dispatch re-authenticating) doubled MCP write volume.
    const now = Date.now();
    if (!row.last_used_at || now - Number(row.last_used_at) > 5 * 60 * 1000) {
        await db.prepare('UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?')
            .bind(now, row.token_id).run().catch(() => undefined);
    }
    return {
        tokenId: row.token_id,
        scopes: parseStoredScopes(row.scopes_json),
        user: {
            id: row.id, name: row.name, roll: row.roll, email: row.email,
            program: row.program, semester: row.semester, section: row.section,
            hasPassword: Boolean(row.password_hash),
        },
    };
}

// Internal dispatch guard: MCP tools call the existing /api routes
// in-process so CR authorization and validation are reused, never
// duplicated. Each internal call carries a one-time random nonce;
// the auth middleware only accepts a Bearer token alongside a live
// nonce, so a token can never be used directly against the REST
// API from outside (where scope filtering would be bypassed).
const internalNonces = new Set<string>();
export function mintInternalNonce(): string {
    const nonce = crypto.randomUUID();
    internalNonces.add(nonce);
    // Nonces are consumed on use; this only bounds a leaked one.
    setTimeout(() => internalNonces.delete(nonce), 30_000);
    return nonce;
}
export function consumeInternalNonce(nonce: string | null | undefined): boolean {
    if (!nonce || !internalNonces.has(nonce)) return false;
    internalNonces.delete(nonce);
    return true;
}
