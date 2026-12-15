import { useCallback, useEffect, useState } from 'react';
import { MCP_SCOPES, type McpScope } from '@shared/mcpScopes';
import { BackButton, Card, Icon } from '../shared';
import { confirmDialog } from '../shared/ConfirmDialog';
import { fetchCrStatus } from '../../lib/studentHubApi';

type Token = {
  id: string;
  name: string;
  hint: string;
  scopes: McpScope[];
  expiresAt: number | null;
  lastUsedAt: number | null;
  revokedAt: number | null;
  createdAt: number;
};

const EXPIRY_OPTIONS = [
  { label: '30 days', days: 30 },
  { label: '90 days', days: 90 },
  { label: '1 year', days: 365 },
  { label: 'No expiry', days: null },
] as const;

function formatDate(ms: number | null): string {
  if (!ms) return 'never';
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function ScopePicker({ value, onChange, showCr }: { value: McpScope[]; onChange: (next: McpScope[]) => void; showCr: boolean }) {
  const toggle = (id: McpScope) =>
    onChange(value.includes(id) ? value.filter((s) => s !== id) : [...value, id]);
  const groups: Array<{ id: string; title: string }> = [
    { id: 'read', title: 'Can read' },
    { id: 'write', title: 'Can change' },
    { id: 'cr', title: 'CR tools' },
  ].filter((g) => g.id !== 'cr' || showCr);
  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <fieldset key={group.id}>
          <legend className="text-[10px] font-semibold tracking-[0.14em] text-[#667085] uppercase">
            {group.title}
          </legend>
          <div className="mt-1.5 space-y-1">
            {MCP_SCOPES.filter((s) => s.group === group.id).map((scope) => {
              const on = value.includes(scope.id);
              return (
                <button
                  key={scope.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(scope.id)}
                  className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition ${
                    on ? 'border-[#16336d] bg-[#eef2fa]' : 'border-[#e4e9f2] bg-white'
                  }`}
                >
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                    on ? 'border-[#16336d] bg-[#16336d] text-white' : 'border-[#cbd5e1] text-transparent'
                  }`}>
                    <Icon name="check" className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#172235]">{scope.label}</span>
                    <span className="block text-xs text-[#667085]">{scope.detail}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

export default function AiAccessView({ onBack }: { onBack: () => void }) {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<McpScope[]>(['schedule:read', 'deadlines:read', 'tasks:read', 'exams:read']);
  const [expiryDays, setExpiryDays] = useState<number | null>(90);
  const [freshToken, setFreshToken] = useState('');
  const [copied, setCopied] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editScopes, setEditScopes] = useState<McpScope[]>([]);
  const [busy, setBusy] = useState(false);
  const [showCr, setShowCr] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/user/mcp-tokens', { credentials: 'include' });
      if (!res.ok) throw new Error('load failed');
      const data = await res.json() as { tokens: Token[] };
      setTokens(data.tokens);
      setError('');
    } catch {
      setError('Could not load your tokens. Check your connection and reopen this page.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    void fetchCrStatus()
      .then((st) => setShowCr(st.isOwner || st.crSections.length > 0))
      .catch(() => setShowCr(false));
  }, []);

  const create = async () => {
    if (!name.trim()) { setError('Give the token a name first.'); return; }
    setBusy(true);
    try {
      const res = await fetch('/api/user/mcp-tokens', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), scopes: showCr ? scopes : scopes.filter((x) => !x.startsWith('cr:')), expiryDays }),
      });
      const data = await res.json().catch(() => ({})) as any;
      if (!res.ok) throw new Error(data.error ?? 'Could not create the token.');
      setFreshToken(data.token);
      setCopied(false);
      setCreating(false);
      setName('');
      setError('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the token.');
    } finally {
      setBusy(false);
    }
  };

  const saveScopes = async (token: Token) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/user/mcp-tokens/${token.id}`, {
        method: 'PUT', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopes: showCr ? editScopes : editScopes.filter((x) => !x.startsWith('cr:')) }),
      });
      if (!res.ok) throw new Error('save failed');
      setEditingId(null);
      await load();
    } catch {
      setError('Could not save permissions. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (token: Token) => {
    const ok = await confirmDialog(
      `Revoke “${token.name}”? Any assistant using it loses access immediately.`,
      { title: 'Revoke token', confirmLabel: 'Revoke', danger: true },
    );
    if (!ok) return;
    await fetch(`/api/user/mcp-tokens/${token.id}`, { method: 'DELETE', credentials: 'include' }).catch(() => null);
    await load();
  };

  const mcpUrl = `${window.location.origin}/mcp`;

  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to settings" />
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">MCP Server</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Let an AI assistant use your StudentHub data</p>
        </div>
      </header>

      <Card primary dense className="space-y-2 text-sm leading-6 text-[#5e6876]">
        <p>
          Create a token, choose exactly what it may read or change, and give it to your AI
          assistant. It connects to <span className="font-mono text-[13px] text-[#172235]">{mcpUrl}</span> with
          the token — never your password. Change permissions or revoke any time; the same token
          keeps working with its new permissions.
        </p>
      </Card>

      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      {freshToken && (
        <Card primary dense className="space-y-2 border border-[#16336d]">
          <h2 className="font-semibold text-[#172235]">Copy your token now</h2>
          <p className="text-sm text-[#5e6876]">Shown once only. Anyone with it has the permissions you chose.</p>
          <p className="rounded-xl bg-[#eef2fa] px-3 py-2 font-mono text-[12px] break-all text-[#172235]">{freshToken}</p>
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-full bg-[#16336d] px-4 py-2 text-sm font-semibold text-white"
              onClick={async () => {
                await navigator.clipboard.writeText(freshToken).catch(() => undefined);
                setCopied(true);
              }}
            >
              {copied ? 'Copied' : 'Copy token'}
            </button>
            <button
              type="button"
              className="rounded-full border border-[#d8dde3] bg-white px-4 py-2 text-sm font-semibold text-[#172235]"
              onClick={() => setFreshToken('')}
            >
              Done
            </button>
          </div>
        </Card>
      )}

      {loading ? (
        <p className="px-1 text-sm text-[#667085]">Loading…</p>
      ) : (
        <div className="space-y-2">
          {tokens.map((token) => {
            const expired = token.expiresAt !== null && token.expiresAt <= Date.now();
            const dead = Boolean(token.revokedAt) || expired;
            return (
              <Card key={token.id} primary dense className={dead ? 'opacity-60' : undefined}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate font-semibold text-[#172235]">{token.name}</h2>
                    <p className="mt-0.5 text-xs text-[#667085]">
                      Token {token.hint} · Created {formatDate(token.createdAt)}
                      {token.revokedAt ? ' · Revoked' : expired ? ' · Expired' : ` · Expires ${formatDate(token.expiresAt)}`}
                      {' · Last used '}{token.lastUsedAt ? formatDate(token.lastUsedAt) : 'never'}
                    </p>
                    <p className="mt-1 text-xs text-[#667085]">
                      {token.scopes.length
                        ? MCP_SCOPES.filter((s) => token.scopes.includes(s.id)).map((s) => s.label).join(' · ')
                        : 'No permissions'}
                    </p>
                  </div>
                  {!dead && (
                    <div className="flex shrink-0 flex-col gap-1.5">
                      <button
                        type="button"
                        className="rounded-full border border-[#d8dde3] bg-white px-3 py-1.5 text-xs font-semibold text-[#172235]"
                        onClick={() => {
                          setEditingId(editingId === token.id ? null : token.id);
                          setEditScopes(token.scopes);
                        }}
                      >
                        Permissions
                      </button>
                      <button
                        type="button"
                        className="rounded-full border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700"
                        onClick={() => void revoke(token)}
                      >
                        Revoke
                      </button>
                    </div>
                  )}
                </div>
                {editingId === token.id && !dead && (
                  <div className="mt-3 space-y-3 border-t border-[#e4e9f2] pt-3">
                    <ScopePicker value={editScopes} onChange={setEditScopes} showCr={showCr} />
                    <button
                      type="button"
                      disabled={busy}
                      className="w-full rounded-full bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                      onClick={() => void saveScopes(token)}
                    >
                      Save permissions
                    </button>
                  </div>
                )}
              </Card>
            );
          })}
          {!tokens.length && !creating && (
            <p className="px-1 text-sm text-[#667085]">No tokens yet.</p>
          )}
        </div>
      )}

      {creating ? (
        <Card primary dense className="space-y-3">
          <h2 className="font-semibold text-[#172235]">New token</h2>
          <label className="block">
            <span className="text-xs font-semibold text-[#667085]">Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. My AI assistant"
              maxLength={60}
              className="mt-1 w-full rounded-xl border border-[#d8dde3] bg-white px-3 py-2.5 text-sm text-[#172235]"
            />
          </label>
          <ScopePicker value={scopes} onChange={setScopes} showCr={showCr} />
          <label className="block">
            <span className="text-xs font-semibold text-[#667085]">Expires</span>
            <span className="mt-1.5 flex flex-wrap gap-1.5">
              {EXPIRY_OPTIONS.map((option) => (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={expiryDays === option.days}
                  onClick={() => setExpiryDays(option.days)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
                    expiryDays === option.days
                      ? 'border-[#16336d] bg-[#16336d] text-white'
                      : 'border-[#d8dde3] bg-white text-[#172235]'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </span>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              className="flex-1 rounded-full bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              onClick={() => void create()}
            >
              Create token
            </button>
            <button
              type="button"
              className="rounded-full border border-[#d8dde3] bg-white px-4 py-2.5 text-sm font-semibold text-[#172235]"
              onClick={() => setCreating(false)}
            >
              Cancel
            </button>
          </div>
        </Card>
      ) : (
        <button
          type="button"
          className="flex w-full items-center justify-center gap-2 rounded-full bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white"
          onClick={() => setCreating(true)}
        >
          <Icon name="key" className="h-4 w-4" /> Create token
        </button>
      )}
    </main>
  );
}
