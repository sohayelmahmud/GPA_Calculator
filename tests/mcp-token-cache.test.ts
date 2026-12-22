// MCP token list cache: brief, account-bound, server truth wins.
// Pure cache logic is unit-tested; the view wiring (owner-scoped
// key, instant render, background refresh, mutations only after
// server confirmation) is pinned by source guards, house style.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  cacheableMcpTokens, parseCachedMcpTokens, validateMcpTokens,
  MCP_TOKEN_CACHE_TTL_MS, type McpTokenSummary,
} from '../src/shared/mcpTokenCache.ts';
import { isDeletedAccountKey, ownerScopedKey } from '../src/shared/accountScope.ts';

const NOW = 1_800_000_000_000;
const token: McpTokenSummary = {
  id: 'tok-1', name: 'My AI assistant', hint: '…ab12',
  scopes: ['tasks:read', 'tasks:write'],
  expiresAt: NOW + 86_400_000, lastUsedAt: null, revokedAt: null,
  createdAt: NOW - 86_400_000,
};

test('fresh cached list parses; empty list is a valid cache', () => {
  assert.deepEqual(parseCachedMcpTokens(cacheableMcpTokens([token], NOW), NOW), [token]);
  assert.deepEqual(parseCachedMcpTokens(cacheableMcpTokens([], NOW), NOW), []);
  const justInside = cacheableMcpTokens([token], NOW - MCP_TOKEN_CACHE_TTL_MS);
  assert.deepEqual(parseCachedMcpTokens(justInside, NOW), [token]);
});

test('expired, future-dated and malformed caches never render', () => {
  const expired = cacheableMcpTokens([token], NOW - MCP_TOKEN_CACHE_TTL_MS - 1);
  assert.equal(parseCachedMcpTokens(expired, NOW), null);
  assert.equal(parseCachedMcpTokens(cacheableMcpTokens([token], NOW + 1), NOW), null);
  for (const junk of [null, 'x', {}, { savedAt: NOW }, { savedAt: 'now', tokens: [] },
    { savedAt: NOW, tokens: [{}] },
    { savedAt: NOW, tokens: [{ ...token, scopes: ['bogus:read'] }] },
    { savedAt: NOW, tokens: [{ ...token, createdAt: 'yesterday' }] },
    { savedAt: NOW, tokens: [{ ...token, hint: '' }] }]) {
    assert.equal(parseCachedMcpTokens(junk, NOW), null, JSON.stringify(junk));
  }
});

test('cache keeps summary fields only — a plain token can never be stored', () => {
  const withSecret = { ...token, token: 'sh_mcp_secret', token_hash: 'abc' } as McpTokenSummary;
  const stored = cacheableMcpTokens([withSecret], NOW);
  assert.deepEqual(Object.keys(stored.tokens[0]).sort(),
    ['createdAt', 'expiresAt', 'hint', 'id', 'lastUsedAt', 'name', 'revokedAt', 'scopes']);
  assert.doesNotMatch(JSON.stringify(stored), /sh_mcp_secret|token_hash/);
  // Same stripping on the read side and for the server list.
  assert.deepEqual(validateMcpTokens([withSecret]), [token]);
  assert.equal(validateMcpTokens('nope'), null);
  assert.equal(validateMcpTokens([{ ...token, scopes: 'tasks:read' }]), null);
});

test('cache key is account-bound and purged on account deletion', () => {
  const keyA = ownerScopedKey('studenthub_mcp_tokens_v1', 'user-a');
  const keyB = ownerScopedKey('studenthub_mcp_tokens_v1', 'user-b');
  assert.notEqual(keyA, keyB);
  assert.equal(isDeletedAccountKey(keyA, 'user-a'), true);
  assert.equal(isDeletedAccountKey(keyA, 'user-b'), false);
});

const view = readFileSync(
  new URL('../src/web/components/settings/AiAccessView.tsx', import.meta.url), 'utf8',
);
const between = (start: string, end: string) => {
  const i = view.indexOf(start);
  assert.ok(i >= 0, `marker not found: ${start}`);
  const j = view.indexOf(end, i + start.length);
  assert.ok(j > i, `marker not found: ${end}`);
  return view.slice(i, j);
};

test('view: cached list renders instantly, background fetch always refreshes', () => {
  // Initial state comes from this account's cache; loading only
  // when there is no usable cache.
  assert.match(view, /readCachedTokens\(getActiveAccountOwner\(\)\)/);
  assert.match(view, /useState<Token\[\]>\(cachedTokens \?\? \[\]\)/);
  assert.match(view, /useState\(cachedTokens === null\)/);
  // Mount still fetches (deduped once), server list replaces cache
  // and rewrites it; a mid-load account switch drops the result.
  assert.match(view, /useEffect\(\(\) => \{ void load\(\); \}, \[load\]\)/);
  const load = between('const load = useCallback', 'useEffect(() => { void load(); }');
  assert.match(load, /fetch\('\/api\/user\/mcp-tokens'/);
  assert.match(load, /setTokens\(fresh\);[\s\S]*writeCachedTokens\(owner, fresh\);/);
  assert.match(load, /isActiveAccountOwner\(owner\)/);
  // Failed background refresh keeps a shown cached list quietly;
  // forced (post-mutation) refresh still surfaces the error.
  assert.match(load, /if \(force \|\| !shownRef\.current\)/);
  // Cache read/write are owner-scoped; guests get no cache.
  assert.match(view, /ownerScopedKey\(TOKEN_CACHE_KEY, owner\)/);
  assert.match(view, /if \(!owner\) return null;/);
});

test('view: create/edit/revoke update list+cache only after server confirmation', () => {
  for (const [start, end, okCheck] of [
    ['const create = async', 'const saveScopes', /if \(!res\.ok\) throw/],
    ['const saveScopes = async', 'const [revoking', /if \(!res\.ok\) throw/],
    ['const revoke = async', 'const copyTimerRef', /if \(!res\.ok\) \{/],
  ] as const) {
    const fn = between(start, end);
    const okAt = fn.search(okCheck);
    const refreshAt = fn.indexOf('await load(true);');
    assert.ok(okAt >= 0 && refreshAt > okAt, `${start}: refresh must follow the ok check`);
    // No optimistic list/cache mutation anywhere in the handler.
    assert.doesNotMatch(fn, /setTokens\(|writeCachedTokens\(/, start);
  }
});
