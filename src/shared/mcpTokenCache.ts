import { parseMcpScopes, type McpScope } from './mcpScopes.ts';

// Brief cache for the MCP token list, so reopening the page shows
// the last server-confirmed list instantly while a background fetch
// replaces it with server truth. Metadata only (name, hint, scopes,
// dates) — the plain token is shown once at creation and is never
// cached. The view stores this under an owner-scoped key, so one
// account's list can never render under another account.

export type McpTokenSummary = {
  id: string;
  name: string;
  hint: string;
  scopes: McpScope[];
  expiresAt: number | null;
  lastUsedAt: number | null;
  revokedAt: number | null;
  createdAt: number;
};

/** How long a cached list may render before it must wait for the
 *  server again. Short: a token revoked elsewhere stops showing as
 *  active within minutes even if the background refresh fails. */
export const MCP_TOKEN_CACHE_TTL_MS = 5 * 60_000;

const isTime = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isFinite(value));

/** Validate a token list from the server or the cache, keeping only
 *  the summary fields. Null = malformed; the caller falls back to
 *  waiting for the server instead of rendering junk. */
export function validateMcpTokens(value: unknown): McpTokenSummary[] | null {
  if (!Array.isArray(value)) return null;
  const tokens: McpTokenSummary[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const t = item as Record<string, unknown>;
    const scopes = parseMcpScopes(t.scopes);
    if (typeof t.id !== 'string' || !t.id
      || typeof t.name !== 'string' || !t.name
      || typeof t.hint !== 'string' || !t.hint
      || !scopes
      || !isTime(t.expiresAt) || !isTime(t.lastUsedAt) || !isTime(t.revokedAt)
      || typeof t.createdAt !== 'number' || !Number.isFinite(t.createdAt)) return null;
    tokens.push({
      id: t.id, name: t.name, hint: t.hint, scopes,
      expiresAt: t.expiresAt, lastUsedAt: t.lastUsedAt,
      revokedAt: t.revokedAt, createdAt: t.createdAt,
    });
  }
  return tokens;
}

/** The stored shape: summary fields only, stamped when the server
 *  confirmed the list. */
export function cacheableMcpTokens(tokens: McpTokenSummary[], now: number) {
  return { savedAt: now, tokens: validateMcpTokens(tokens) ?? [] };
}

/** A cached list is usable only while fresh. Expired, future-dated
 *  or malformed entries return null and the page loads normally. */
export function parseCachedMcpTokens(value: unknown, now: number): McpTokenSummary[] | null {
  if (!value || typeof value !== 'object') return null;
  const { savedAt, tokens } = value as Record<string, unknown>;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)
    || savedAt > now || now - savedAt > MCP_TOKEN_CACHE_TTL_MS) return null;
  return validateMcpTokens(tokens);
}
