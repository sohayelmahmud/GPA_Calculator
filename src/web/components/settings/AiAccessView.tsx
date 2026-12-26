import { useCallback, useEffect, useRef, useState } from 'react';
import { type McpScope } from '@shared/mcpScopes';
import {
  cacheableMcpTokens, parseCachedMcpTokens, validateMcpTokens,
  type McpTokenSummary,
} from '@shared/mcpTokenCache';
import { ownerScopedKey } from '@shared/accountScope';
import { historyStateWith, settingsFromSearch, settingsSearch } from '@shared/backNavigation';
import { BackButton, Card, Icon } from '../shared';
import { confirmDialog } from '../shared/ConfirmDialog';
import { fetchCrStatus } from '../../lib/studentHubApi';
import { getActiveAccountOwner, isActiveAccountOwner } from '../../lib/activeAccount';

// MCP Server page: standard clean layout, not the stylish cards.
// Active tokens first, tap an entry to manage it (permissions,
// activity, revoke inside), revoked/expired collapse into History.

type Token = McpTokenSummary;

// Brief owner-scoped cache of the last server-confirmed list: it
// renders instantly on reopen while the background fetch replaces
// it with server truth. Account A's list never renders under
// account B (owner-scoped key, read only for the active owner),
// and create/revoke/edit never touch it before the server confirms.
const TOKEN_CACHE_KEY = 'studenthub_mcp_tokens_v1';

function readCachedTokens(owner: string | null): Token[] | null {
  if (!owner) return null;
  try {
    const key = ownerScopedKey(TOKEN_CACHE_KEY, owner);
    const raw = localStorage.getItem(key);
    const cached = raw ? parseCachedMcpTokens(JSON.parse(raw), Date.now()) : null;
    if (raw && !cached) localStorage.removeItem(key); // expired/malformed
    return cached;
  } catch { return null; }
}

function writeCachedTokens(owner: string | null, tokens: Token[]) {
  if (!owner || !isActiveAccountOwner(owner)) return;
  try {
    localStorage.setItem(
      ownerScopedKey(TOKEN_CACHE_KEY, owner),
      JSON.stringify(cacheableMcpTokens(tokens, Date.now())),
    );
  } catch { /* cache only */ }
}

type Activity = { id: string; tool: string; ok: boolean; detail: string | null; createdAt: number };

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
function formatWhen(ms: number): string {
  const d = new Date(ms);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return today ? `Today ${time}` : `${formatDate(ms)} ${time}`;
}
const isExpired = (t: Token) => t.expiresAt !== null && t.expiresAt <= Date.now();
const isDead = (t: Token) => Boolean(t.revokedAt) || isExpired(t);
const statusOf = (t: Token) => (t.revokedAt ? 'Revoked' : isExpired(t) ? 'Expired' : 'Active');

type Area = { label: string; detail: string; read?: McpScope; write?: McpScope; cr?: boolean };
const AREAS: Area[] = [
  { label: 'Profile', detail: 'Name, roll, program, semester, section', read: 'profile:read' },
  { label: 'Schedule', detail: 'Weekly classes and makeup classes', read: 'schedule:read' },
  { label: 'Deadlines', detail: 'Section deadlines and submitted state', read: 'deadlines:read' },
  { label: 'My tasks', detail: 'Study and Personal tasks', read: 'tasks:read', write: 'tasks:write' },
  { label: 'Study plans', detail: 'Plans, topics, today and progress', read: 'plans:read', write: 'plans:write' },
  { label: 'Exams', detail: 'Exam datesheet for your section', read: 'exams:read' },
  { label: 'GPA & courses', detail: 'Semesters, courses, marks, grade scale, attendance, target GPA', read: 'gpa:read', write: 'gpa:write' },
  { label: 'Past papers', detail: 'Paper list and your saved papers', read: 'papers:read' },
  { label: 'Notes & materials', detail: 'Slides, notes and resources list (read-only)', read: 'notes:read' },
  { label: 'CR: section deadlines', detail: 'Create, edit and delete deadlines for your section', write: 'cr:deadlines:write', cr: true },
  { label: 'CR: makeup classes', detail: 'Create, edit and delete makeup classes', write: 'cr:makeup:write', cr: true },
  { label: 'CR: timetable', detail: 'Create, edit and delete timetable slots', write: 'cr:timetable:write', cr: true },
  { label: 'CR: exams', detail: 'Create, edit and delete exam entries', write: 'cr:exams:write', cr: true },
];

function levelOf(area: Area, scopes: McpScope[]): 'none' | 'read' | 'write' {
  if (area.write && scopes.includes(area.write)) return 'write';
  if (area.read && scopes.includes(area.read)) return 'read';
  return 'none';
}
const LEVEL_LABEL = { none: 'No access', read: 'Read', write: 'Read + Write' } as const;

function SimplePicker({ label, value, options, open, onToggle, onChange }: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  open: boolean;
  onToggle: () => void;
  onChange: (value: string) => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onToggle(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onToggle]);
  const selected = options.find((option) => option.value === value);
  return (
    <span className="relative block">
      <button type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 rounded-[10px] border border-[#d0d5dd] bg-white px-3 py-1.5 text-sm font-bold text-[#172235]" style={{ minHeight: 0 }}>
        <span className="truncate">{selected?.label ?? 'No access'}</span>
        <span className="flex shrink-0 flex-col items-center leading-none text-[#98a2b3]">
          <Icon name="chevron" className="h-3 w-3 -rotate-90" />
          <Icon name="chevron" className="h-3 w-3 rotate-90" />
        </span>
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close picker" onClick={onToggle}
            className="fixed inset-0 z-[59] cursor-default" style={{ minHeight: 0, minWidth: 0 }} />
          <span role="listbox" className="picker-overlay absolute right-0 top-full z-[60] mt-1 block w-[148px] overflow-hidden rounded-xl border border-[#e1e4df] shadow-xl">
            {options.map((option) => (
              <button key={option.value} type="button" role="option" aria-selected={option.value === value}
                onClick={() => onChange(option.value)}
                className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm ${option.value === value ? 'bg-[#e8eefc] font-extrabold text-[#16336d]' : 'font-semibold text-[#344054]'}`} style={{ minHeight: 0 }}>
                {option.label}
                {option.value === value && <Icon name="check" className="h-4 w-4 shrink-0" />}
              </button>
            ))}
          </span>
        </>
      )}
    </span>
  );
}

function ScopePicker({ value, onChange, showCr }: { value: McpScope[]; onChange: (next: McpScope[]) => void; showCr: boolean }) {
  const [openLabel, setOpenLabel] = useState<string | null>(null);
  const setLevel = (area: Area, level: string) => {
    const own = [area.read, area.write].filter(Boolean) as McpScope[];
    const rest = value.filter((s) => !own.includes(s));
    if (level === 'read' && area.read) onChange([...rest, area.read]);
    else if (level === 'write') onChange([...rest, ...(area.read ? [area.read] : []), ...(area.write ? [area.write] : [])]);
    else onChange(rest);
  };
  const rows = (cr: boolean) => AREAS.filter((a) => Boolean(a.cr) === cr).map((area) => {
    const options = [
      { value: 'none', label: 'No access' },
      ...(area.read ? [{ value: 'read', label: 'Read' }] : []),
      ...(area.write ? [{ value: 'write', label: 'Read + Write' }] : []),
    ];
    return (
      <div key={area.label} className="flex items-center gap-3 border-b border-[#e4e9f2] px-3 py-2.5 last:border-b-0">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[#172235]">{area.label}</span>
          <span className="block text-xs text-[#667085]">{area.detail}</span>
        </span>
        <span className="w-[148px] shrink-0">
          <SimplePicker label={area.label} value={levelOf(area, value)} options={options}
            open={openLabel === area.label}
            onToggle={() => setOpenLabel(openLabel === area.label ? null : area.label)}
            onChange={(v) => { setLevel(area, v); setOpenLabel(null); }} />
        </span>
      </div>
    );
  });
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="text-[10px] font-semibold tracking-[0.14em] text-[#667085] uppercase">Permissions</legend>
        <div className="mt-1.5 rounded-xl border border-[#e4e9f2] bg-white">{rows(false)}</div>
      </fieldset>
      {showCr && (
        <fieldset>
          <legend className="text-[10px] font-semibold tracking-[0.14em] text-[#667085] uppercase">CR only</legend>
          <div className="mt-1.5 rounded-xl border border-[#e4e9f2] bg-white">{rows(true)}</div>
        </fieldset>
      )}
    </div>
  );
}

export default function AiAccessView({ onBack, showCr: showCrProp }: {
  onBack: () => void;
  // Parent already knows CR/owner state; when passed, this page
  // does not refetch /cr/status just to show CR scope rows.
  showCr?: boolean;
}) {
  // Cached list (this account only, minutes old at most) renders
  // instantly; the mount fetch below always refreshes from the
  // server in the background and replaces it.
  const [cachedTokens] = useState<Token[] | null>(() => readCachedTokens(getActiveAccountOwner()));
  const [tokens, setTokens] = useState<Token[]>(cachedTokens ?? []);
  const [loading, setLoading] = useState(cachedTokens === null);
  // Deep-link restore waits for the first server answer, not the
  // cache: a token created on another device is not in the cache.
  const [serverLoaded, setServerLoaded] = useState(false);
  const shownRef = useRef(cachedTokens !== null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<McpScope[]>(['schedule:read', 'deadlines:read', 'tasks:read', 'exams:read']);
  const [expiryDays, setExpiryDays] = useState<number | null>(90);
  const [freshToken, setFreshToken] = useState('');
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editScopes, setEditScopes] = useState<McpScope[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showCrFetched, setShowCrFetched] = useState(false);
  const showCr = showCrProp ?? showCrFetched;

  const loadStartedRef = useRef(false);
  // Server truth wins over the cache on every load. A failed
  // background refresh keeps the cached list on screen (no scary
  // error over a usable list); a forced refresh after a confirmed
  // create/revoke/edit still surfaces its failure.
  const load = useCallback(async (force = false) => {
    if (!force && loadStartedRef.current) return;
    loadStartedRef.current = true;
    const owner = getActiveAccountOwner();
    try {
      const res = await fetch('/api/user/mcp-tokens', { credentials: 'include' });
      if (!res.ok) throw new Error('load failed');
      const data = await res.json() as { tokens?: unknown };
      const fresh = validateMcpTokens(data.tokens);
      if (!fresh) throw new Error('load failed');
      if (owner && !isActiveAccountOwner(owner)) return; // account switched mid-load
      setTokens(fresh);
      shownRef.current = true;
      writeCachedTokens(owner, fresh);
      setError('');
    } catch {
      if (owner && !isActiveAccountOwner(owner)) return;
      if (force || !shownRef.current) {
        setError('Could not load your tokens. Check your connection and reopen this page.');
      }
    } finally {
      if (!owner || isActiveAccountOwner(owner)) {
        setLoading(false);
        setServerLoaded(true);
      }
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (showCrProp !== undefined) return;
    void fetchCrStatus()
      .then((st) => setShowCrFetched(st.isOwner || st.crSections.length > 0))
      .catch(() => setShowCrFetched(false));
  }, [showCrProp]);

  const selected = tokens.find((t) => t.id === selectedId) ?? null;

  // Phone/browser back from a token detail returns to the list,
  // not out of Settings: detail gets its own history entry. The
  // entry keeps the router state and the settings page marker, or
  // the pop reads as an entry with no tab and lands on app Home.
  useEffect(() => {
    if (!selectedId) return;
    const onPop = (event: PopStateEvent) => {
      const state = event.state as { mcpToken?: string } | null;
      if (!state?.mcpToken && !settingsFromSearch(window.location.search).token) {
        setSelectedId(null);
        setEditing(false);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [selectedId]);

  const fetchActivity = useCallback((tokenId: string) => {
    setActivity([]);
    setActivityError('');
    setActivityLoading(true);
    void fetch(`/api/user/mcp-tokens/${tokenId}/activity`, { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) throw new Error('activity failed');
        const data = await res.json() as { activity: Activity[] };
        setActivity(data.activity);
      })
      .catch(() => setActivityError('Could not load activity. Check your connection and reopen this token.'))
      .finally(() => setActivityLoading(false));
  }, []);

  const openToken = (token: Token) => {
    window.history.pushState(
      historyStateWith(window.history.state, { settingsPage: 'aiAccess', mcpToken: token.id }),
      '',
      settingsSearch('aiAccess', token.id),
    );
    setSelectedId(token.id);
    setEditing(false);
    setActivityOpen(false);
    fetchActivity(token.id);
  };

  // Refresh inside a token entry: ?token= in the URL restores it.
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current || !serverLoaded) return;
    restoredRef.current = true;
    const tokenId = settingsFromSearch(window.location.search).token;
    if (tokenId && tokens.some((t) => t.id === tokenId)) {
      setSelectedId(tokenId);
      fetchActivity(tokenId);
    }
  }, [serverLoaded, tokens, fetchActivity]);

  // Create/edit/revoke update the list and its cache only after
  // the server confirms (load(true) below each success check) —
  // never optimistically, so a failed request changes nothing.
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
      await load(true);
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
      setEditing(false);
      await load(true);
    } catch {
      setError('Could not save permissions. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const [revoking, setRevoking] = useState(false);
  const revoke = async (token: Token) => {
    const ok = await confirmDialog(
      `Revoke “${token.name}”? Any assistant using it loses access immediately.`,
      { title: 'Revoke token', confirmLabel: 'Revoke', danger: true },
    );
    if (!ok) return;
    setRevoking(true);
    setError('');
    try {
      const res = await fetch(`/api/user/mcp-tokens/${token.id}`, {
        method: 'DELETE', credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error ?? `Revoke failed (HTTP ${res.status}).`);
      }
      // Success only now: refresh the list and go back. On any
      // failure the token stays listed as active with a retryable
      // error — never a false "revoked".
      await load(true);
      window.history.back();
    } catch (e) {
      setError(e instanceof Error && e.message && !/fetch|network/i.test(e.message)
        ? `${e.message} The token is still active — try again.`
        : 'Could not revoke the token. Check your connection and try again — the token is still active.');
    } finally {
      setRevoking(false);
    }
  };

  const copyTimerRef = useRef<number | undefined>(undefined);
  const copySetterRef = useRef<((v: boolean) => void) | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimerRef.current), []);
  const flashCopied = (set: (v: boolean) => void) => {
    // Re-tap resets the revert timer; switching labels clears the
    // previous one instead of leaving its "Copied" up forever.
    if (copySetterRef.current && copySetterRef.current !== set) copySetterRef.current(false);
    copySetterRef.current = set;
    window.clearTimeout(copyTimerRef.current);
    set(true);
    copyTimerRef.current = window.setTimeout(() => set(false), 2000);
  };
  const copyText = async (text: string, set: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      flashCopied(set);
    } catch {
      set(false);
      setError('Could not copy. Long-press the text to copy it manually.');
    }
  };
  const mcpUrl = `${window.location.origin}/mcp`;
  const active = tokens.filter((t) => !isDead(t));
  const history = tokens.filter(isDead);

  const entry = (token: Token) => (
    <button
      key={token.id}
      type="button"
      onClick={() => openToken(token)}
      className={`w-full rounded-xl border border-[#e4e9f2] bg-white px-3.5 py-3 text-left ${isDead(token) ? 'opacity-55' : ''}`}
    >
      <span className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate font-semibold text-[#172235]">{token.name}</span>
        <span className={`shrink-0 text-xs font-semibold ${isDead(token) ? 'text-[#667085]' : 'text-emerald-600'}`}>
          ● {statusOf(token)} ›
        </span>
      </span>
      <span className="mt-1 block text-xs leading-5 text-[#667085]">
        Token {token.hint} · {token.revokedAt ? 'Revoked' : isExpired(token) ? 'Expired' : `Expires ${formatDate(token.expiresAt)}`}
        <br />
        Last used {token.lastUsedAt ? formatDate(token.lastUsedAt) : 'never'} · {token.scopes.length} permission{token.scopes.length === 1 ? '' : 's'}
      </span>
    </button>
  );

  // ─── Token detail ───
  if (selected) {
    const dead = isDead(selected);
    const visibleAreas = AREAS.filter((a) => showCr || !a.cr || levelOf(a, selected.scopes) !== 'none');
    return (
      <main className="space-y-3">
        <header className="flex items-center gap-3">
          <BackButton onClick={() => window.history.back()} aria-label="Back to MCP Server" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">{selected.name}</h1>
            <p className="mt-0.5 text-xs text-[#667085]">MCP token</p>
          </div>
          <span className={`shrink-0 text-xs font-semibold ${dead ? 'text-[#667085]' : 'text-emerald-600'}`}>● {statusOf(selected)}</span>
        </header>

        {error && (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        )}

        <div className="overflow-hidden rounded-xl border border-[#e4e9f2] bg-white text-sm">
          {[
            ['Token', selected.hint],
            ['Created', formatDate(selected.createdAt)],
            ['Expires', formatDate(selected.expiresAt)],
            ['Last used', selected.lastUsedAt ? formatWhen(selected.lastUsedAt) : 'never'],
          ].map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 border-b border-[#e4e9f2] px-3.5 py-2.5 last:border-b-0">
              <span className="font-semibold text-[#172235]">{label}</span>
              <span className="text-[#667085]">{value}</span>
            </div>
          ))}
        </div>

        <section className="space-y-2">
          <h2 className="px-1 text-sm font-semibold text-[#172235]">Permissions</h2>
          {editing && !dead ? (
            <>
              <ScopePicker value={editScopes} onChange={setEditScopes} showCr={showCr} />
              <div className="flex gap-2">
                <button
                  type="button" disabled={busy}
                  className="flex-1 rounded-[10px] bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                  onClick={() => void saveScopes(selected)}
                >
                  Save permissions
                </button>
                <button
                  type="button"
                  className="rounded-[10px] border border-[#d8dde3] bg-white px-4 py-2.5 text-sm font-semibold text-[#172235]"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="overflow-hidden rounded-xl border border-[#e4e9f2] bg-white text-sm">
                {visibleAreas.map((area) => (
                  <div key={area.label} className="flex justify-between gap-3 border-b border-[#e4e9f2] px-3.5 py-2.5 last:border-b-0">
                    <span className="text-[#172235]">{area.label}</span>
                    <span className={`font-semibold ${levelOf(area, selected.scopes) === 'none' ? 'text-[#98a2b3]' : 'text-[#172235]'}`}>
                      {LEVEL_LABEL[levelOf(area, selected.scopes)]}
                    </span>
                  </div>
                ))}
              </div>
              {!dead && (
                <button
                  type="button"
                  className="w-full rounded-[10px] border border-[#d8dde3] bg-white px-4 py-2.5 text-sm font-semibold text-[#172235]"
                  onClick={() => { setEditScopes(selected.scopes); setEditing(true); }}
                >
                  Edit permissions
                </button>
              )}
            </>
          )}
        </section>

        <section className="space-y-2 border-t border-[#e4e9f2] pt-3">
          <button
            type="button"
            aria-expanded={activityOpen}
            className="flex w-full items-center justify-between px-1 text-sm font-semibold text-[#172235]"
            style={{ minHeight: 0 }}
            onClick={() => setActivityOpen(!activityOpen)}
          >
            <span>Activity{activity.length ? ` (${activity.length})` : ''}</span>
            <span className="text-[#667085]">{activityOpen ? '▾' : '▸'}</span>
          </button>
          {activityOpen && (
          <div className="overflow-hidden rounded-xl border border-[#e4e9f2] bg-white text-sm">
            {activityLoading ? (
              <p className="px-3.5 py-3 text-[#667085]">Loading…</p>
            ) : activity.length ? activity.map((row) => (
              <div key={row.id} className="flex items-start gap-2.5 border-b border-[#e4e9f2] px-3.5 py-2.5 last:border-b-0">
                <span className={row.ok ? 'text-emerald-600' : 'text-red-600'}>{row.ok ? '✓' : '×'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[13px] text-[#172235]">{row.tool}</span>
                  {!row.ok && row.detail && <span className="block text-xs text-[#667085]">{row.detail}</span>}
                </span>
                <span className="shrink-0 text-xs text-[#667085]">{formatWhen(row.createdAt)}</span>
              </div>
            )) : activityError ? (
              <p className="px-3.5 py-3 text-red-600">{activityError}</p>
            ) : (
              <p className="px-3.5 py-3 text-[#667085]">No activity yet. Tool calls with this token will appear here.</p>
            )}
          </div>
          )}
        </section>

        {!dead && (
          <button
            type="button"
            disabled={revoking}
            className="w-full rounded-[10px] border border-red-300 bg-white px-4 py-2.5 text-sm font-semibold text-red-700 disabled:opacity-60"
            onClick={() => void revoke(selected)}
          >
            {revoking ? 'Revoking…' : 'Revoke token'}
          </button>
        )}
      </main>
    );
  }

  // ─── Token list ───
  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to settings" />
        <div className="min-w-0 flex-1">
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">MCP Server</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Let an AI assistant use your StudentHub data</p>
        </div>
        {!creating && (
          <button
            type="button"
            className="flex shrink-0 items-center gap-1.5 rounded-[10px] bg-[#16336d] px-3.5 py-2 text-sm font-semibold text-white"
            onClick={() => setCreating(true)}
          >
            <Icon name="key" className="h-4 w-4" /> + Token
          </button>
        )}
      </header>

      <Card primary dense className="space-y-2 text-sm leading-6 text-[#5e6876]">
        <p>
          Create a token, choose exactly what it may read or change, and give it to your AI
          assistant. It connects to{' '}
          <button
            type="button"
            title="Tap to copy"
            className="font-mono text-[13px] font-semibold text-[#16336d] underline decoration-dotted underline-offset-2"
            style={{ minHeight: 0, minWidth: 0 }}
            onClick={() => void copyText(mcpUrl, setLinkCopied)}
          >
            {mcpUrl}
          </button>
          {linkCopied && <span aria-live="polite" className="font-semibold text-emerald-700"> Copied ✓</span>}{' '}
          with the token — never your password. Change permissions or revoke any time; the same
          token keeps working with its new permissions.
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
              className="rounded-[10px] bg-[#16336d] px-4 py-2 text-sm font-semibold text-white"
              onClick={() => void copyText(freshToken, setCopied)}
            >
              {copied ? 'Copied' : 'Copy token'}
            </button>
            <button
              type="button"
              className="rounded-[10px] border border-[#d8dde3] bg-white px-4 py-2 text-sm font-semibold text-[#172235]"
              onClick={() => setFreshToken('')}
            >
              Done
            </button>
          </div>
        </Card>
      )}

      {creating && (
        <Card primary dense className="space-y-3">
          <h2 className="font-semibold text-[#172235]">New token</h2>
          <label className="block">
            <span className="text-xs font-semibold text-[#667085]">Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. My AI assistant"
              maxLength={60}
              className="mt-1 w-full rounded-[10px] border border-[#d8dde3] bg-white px-3 py-2.5 text-sm text-[#172235]"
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
              type="button" disabled={busy}
              className="flex-1 rounded-[10px] bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              onClick={() => void create()}
            >
              Create token
            </button>
            <button
              type="button"
              className="rounded-[10px] border border-[#d8dde3] bg-white px-4 py-2.5 text-sm font-semibold text-[#172235]"
              onClick={() => setCreating(false)}
            >
              Cancel
            </button>
          </div>
        </Card>
      )}

      {loading ? (
        <p className="px-1 text-sm text-[#667085]">Loading…</p>
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="px-1 text-sm font-semibold text-[#172235]">Active</h2>
            {active.length ? active.map(entry) : (
              <p className="px-1 text-sm text-[#667085]">No active tokens.</p>
            )}
          </section>
          {history.length > 0 && (
            <section className="space-y-2 border-t border-[#e4e9f2] pt-3">
              <button
                type="button"
                aria-expanded={historyOpen}
                className="flex w-full items-center justify-between px-1 text-sm font-semibold text-[#172235]"
                style={{ minHeight: 0 }}
                onClick={() => setHistoryOpen(!historyOpen)}
              >
                <span>History ({history.length})</span>
                <span className="text-[#667085]">{historyOpen ? '▾' : '▸'}</span>
              </button>
              {historyOpen && history.map(entry)}
            </section>
          )}
        </>
      )}
    </main>
  );
}
