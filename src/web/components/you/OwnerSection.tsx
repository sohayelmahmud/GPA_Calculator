import { useCallback, useEffect, useState } from 'react';
import { BackButton, Card, Icon, type IconName } from '../shared';

// Owner section (Jim, 26 Dec 2026): below Teacher info / Visible
// courses in his profile, like the CR section — a few option rows
// only (Storage, Converters, Cache, Email); tapping one opens its
// own page with the details/controls, back returns to profile.
// Rendered only for the owner; every endpoint re-checks server-side.
// Values are live on page open/refresh — converter and email credits
// are fetched by the Worker (it holds the keys), never from here.

export type OwnerPage = 'storage' | 'converters' | 'cache' | 'email';
const OWNER_ROWS: Array<{ page: OwnerPage; title: string; subtitle: string; icon: IconName }> = [
  { page: 'storage', title: 'Storage', subtitle: 'B2, KV cache and database usage', icon: 'download-inbox' },
  { page: 'converters', title: 'Converters', subtitle: 'Credits, routing and failed conversions', icon: 'presentation' },
  { page: 'cache', title: 'Cache settings', subtitle: 'Cache mode, budget, TTL and upload limit', icon: 'sliders' },
  { page: 'email', title: 'Email', subtitle: 'Brevo email credits', icon: 'mail' },
];

type Provider = {
  id: string; label: string; note: string; cost: number; lowAt: number;
  configured: boolean; disabled: boolean; forced: boolean;
  credits: { remaining: number | null; total: number | null; used: number | null };
  error: string | null;
  lastSuccessAt: string | null; lastFailureAt: string | null; lastFailure: string | null;
};
type Overview = {
  fetchedAt: string;
  storage: {
    b2: { actual: boolean; files: number; uniqueFiles: number; originals: { count: number; bytes: number }; pdfs: { count: number; bytes: number }; bytes: number; folders: Array<{ name: string; count: number; bytes: number }>; materials: { count: number; bytes: number }; papers: { count: number; bytes: number } };
    kv: { cachedFiles: number; cachedBytes: number; budgetMb: number; legacyPapers: { count: number; bytes: number } };
    db: { bytes: number | null };
  };
  settings: { cacheMode: string; popularityThreshold: number; cacheBudgetMb: number; cacheTtlDays: number; maxUploadMb: number };
  conversion: {
    config: { order: string[]; disabled: string[]; force: string | null };
    providers: Provider[]; converting: number;
    failed: Array<{ id: number; courseId: string; title: string; error: string | null; updatedAt: string }>;
  };
  brevo: { configured: boolean; credits: number | null; plan: string | null; error: string | null };
};

const fmtBytes = (bytes: number | null) => {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024; let unit = units[0];
  for (let i = 1; value >= 1024 && i < units.length; i += 1) { value /= 1024; unit = units[i]; }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${unit}`;
};
const fmtWhen = (iso: string | null) => iso
  ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : 'Never';

function Bar({ label, bytes, limitBytes, detail, onToggle, expanded, markerBytes, children }: {
  label: string; bytes: number | null; limitBytes: number; detail: string;
  onToggle?: () => void; expanded?: boolean; markerBytes?: number;
  children?: React.ReactNode;
}) {
  const pct = bytes == null ? 0 : Math.min(100, (bytes / limitBytes) * 100);
  const hot = bytes != null && bytes >= (markerBytes ?? limitBytes) * 0.85;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        {onToggle ? (
          <button type="button" onClick={onToggle} aria-expanded={expanded}
            className="flex items-center gap-1 text-sm font-semibold text-[#172235]">
            {label}
            <Icon name="chevron" className={`h-3.5 w-3.5 text-[#667085] transition ${expanded ? 'rotate-90' : ''}`} />
          </button>
        ) : <span className="text-sm font-semibold text-[#172235]">{label}</span>}
        <span className={`text-xs font-semibold ${hot ? 'text-red-600' : 'text-[#667085]'}`}>
          {fmtBytes(bytes)} of {fmtBytes(limitBytes)}
        </span>
      </div>
      <div className="relative mt-1.5">
        <div className="h-2 overflow-hidden rounded-full bg-[#e8edf7]" role="progressbar"
          aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
          <div className={`h-full rounded-full ${hot ? 'bg-red-500' : 'bg-[#16336d]'}`}
            style={{ width: `${Math.max(pct, bytes ? 1.5 : 0)}%` }} />
        </div>
        {markerBytes != null && markerBytes < limitBytes && (
          <span aria-hidden="true" title="Cache budget"
            className="absolute -top-[3px] h-[14px] w-[2px] -translate-x-1/2 rounded-full bg-yellow-400"
            style={{ left: `${(markerBytes / limitBytes) * 100}%` }} />
        )}
      </div>
      <p className="mt-1 text-xs text-[#667085]">{detail}</p>
      {expanded && children}
    </div>
  );
}

function SectionTitle({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <p className="text-[11px] font-bold uppercase tracking-wider text-[#667085]">{title}</p>
      {action}
    </div>
  );
}

const pillBtn = 'rounded-full bg-[#e8edf7] px-2.5 py-1 text-[11px] font-semibold text-[#16336d] transition hover:bg-[#dce4f2] disabled:opacity-50';
// Reorder up/down must read at a glance (Jim, 26 Dec 2026): active is
// a solid navy pill with a white chevron, disabled (first row up,
// last row down) is truly faded — near-white pill, muted chevron.
const reorderBtn = (off: boolean) => off
  ? 'cursor-not-allowed rounded-full bg-[#eef2fa] px-2.5 py-1 text-[#aab4c4] opacity-60 transition'
  : 'rounded-full bg-[#16336d] px-2.5 py-1 text-white transition hover:bg-[#102958]';
const numInput = 'w-full rounded-xl border border-[#dce4f2] bg-white px-3 py-2 text-sm text-[#172235] outline-none focus:border-[#16336d]';

export default function OwnerSection({ page = null, onOpen, onBack }: {
  page?: OwnerPage | null;
  onOpen?: (page: OwnerPage) => void;
  onBack?: () => void;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Overview['settings'] | null>(null);
  const [b2Open, setB2Open] = useState(false);
  const [migrating, setMigrating] = useState('');
  const migrateOldPapers = async () => {
    setMigrating('Starting…');
    try {
      for (;;) {
        const res = await fetch('/api/owner/migrate-old-papers', {
          method: 'POST', credentials: 'include',
        });
        if (!res.ok) throw new Error('Migration failed. Try again.');
        const body = await res.json() as { migrated: number; remaining: number; failures: unknown[] };
        setMigrating(body.remaining > 0
          ? `Migrating… ${body.remaining} old papers left`
          : 'All old papers are in B2 now.');
        if (body.remaining === 0 || (body.migrated === 0 && body.failures.length > 0)) {
          if (body.failures.length > 0 && body.remaining > 0) {
            setMigrating(`${body.remaining} could not be copied — they stay safe in KV. Tap again to retry.`);
          }
          break;
        }
      }
      await load();
    } catch (e: any) { setMigrating(e?.message ?? 'Migration failed.'); }
  };

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/owner/overview', { credentials: 'include' });
      if (!res.ok) throw new Error('Could not load owner data.');
      const json = await res.json() as Overview;
      setData(json); setDraft(json.settings); setError('');
    } catch (e: any) {
      setError(e?.message ?? 'Could not load owner data.');
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { if (page) void load(); }, [load, page]);

  const put = async (url: string, body: unknown) => {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: 'PUT', credentials: 'include',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error('Save failed. Try again.');
      await load();
    } catch (e: any) { setError(e?.message ?? 'Save failed.'); setBusy(false); }
  };

  // Save stays faded until a value/mode actually changes (Jim,
  // 26 Dec 2026, like admin); after save, load() resets draft to the
  // saved settings, so it fades again on its own.
  const cacheDirty = Boolean(data && draft
    && JSON.stringify(draft) !== JSON.stringify(data.settings));
  const config = data?.conversion.config;
  const saveConfig = (next: Overview['conversion']['config']) =>
    void put('/api/owner/conversion-config', next);
  const move = (index: number, dir: -1 | 1) => {
    if (!config) return;
    const order = [...config.order];
    const target = index + dir;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    saveConfig({ ...config, order });
  };
  const retry = async (id: number) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/owner/conversions/${id}/retry`, {
        method: 'POST', credentials: 'include',
      });
      if (!res.ok) throw new Error('Retry failed.');
      await load();
    } catch (e: any) { setError(e?.message ?? 'Retry failed.'); setBusy(false); }
  };

  if (!page) {
    return (
      <Card primary flush className="mt-2.5 divide-y divide-[#eef0ec] overflow-hidden [border-radius:12px_!important]">
        <div className="px-3.5 py-3">
          <p className="flex items-center gap-1.5 text-sm font-bold text-[#172235]">
            <Icon name="crown" className="h-4 w-4 text-[#16336d]" /> Owner
          </p>
          <p className="mt-0.5 text-xs text-[#667085]">
            Storage, converters, cache and email — only you see this.
          </p>
        </div>
        {OWNER_ROWS.map((row) => (
          <button
            key={row.page}
            type="button"
            onClick={() => onOpen?.(row.page)}
            className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-[#f7f8f5] focus-visible:ring-2 focus-visible:ring-[#16336d]"
          >
            <span className="cr-row-tile flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]">
              <Icon name={row.icon} className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-[#172235]">{row.title}</span>
              <span className="mt-0.5 block truncate text-xs text-[#667085]">{row.subtitle}</span>
            </span>
            <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#667085]" />
          </button>
        ))}
      </Card>
    );
  }

  const pageTitle = OWNER_ROWS.find((row) => row.page === page)?.title ?? 'Owner';
  return (
    <main className="min-h-[calc(100vh-48px)]">
      <header className="mb-3 flex items-center gap-3">
        <BackButton onClick={() => onBack?.()} aria-label="Back to profile" />
        <div className="min-w-0 flex-1">
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">{pageTitle}</h1>
          <p className="mt-0.5 text-sm text-[#667085]">
            {data ? `Live values · updated ${fmtWhen(data.fetchedAt)}` : 'Owner only'}
          </p>
        </div>
        <button type="button" onClick={() => void load()} disabled={busy} className={pillBtn}>
          {busy ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-red-600">{error}</p>}
      {!data && !error && <p className="mt-3 text-sm text-[#667085]">Loading…</p>}

      {data && (
        <div className="mt-2.5 grid gap-2.5">
          {page === 'storage' && (
          <Card compact dense>
            <SectionTitle title="Storage" />
            <div className="mt-3 grid gap-3.5">
              <Bar label="Backblaze B2" bytes={data.storage.b2.bytes} limitBytes={10 * 1024 ** 3}
                onToggle={() => setB2Open(!b2Open)} expanded={b2Open}
                detail={`${data.storage.b2.files} actual files · ${data.storage.b2.uniqueFiles} unique files${data.storage.b2.actual ? '' : ' · counted from records, B2 listing unavailable'} · tap for folders`}>
                <div className="mt-2 grid gap-1 rounded-xl border border-[#eef0ec] p-2.5">
                  {data.storage.b2.folders.length === 0 && (
                    <p className="text-xs text-[#667085]">No folder breakdown available.</p>
                  )}
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#172235]">Originals (PPT/PPTX)</span>
                    <span className="text-[#667085]">{data.storage.b2.originals.count} files · {fmtBytes(data.storage.b2.originals.bytes)}</span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#172235]">PDFs</span>
                    <span className="text-[#667085]">{data.storage.b2.pdfs.count} files · {fmtBytes(data.storage.b2.pdfs.bytes)}</span>
                  </div>
                  {data.storage.b2.folders.map((folder) => (
                    <div key={folder.name} className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#172235]">{folder.name}/</span>
                      <span className="text-[#667085]">{folder.count} files · {fmtBytes(folder.bytes)}</span>
                    </div>
                  ))}
                </div>
              </Bar>
              <Bar label="KV cache" bytes={data.storage.kv.cachedBytes}
                limitBytes={1024 ** 3}
                markerBytes={data.storage.kv.budgetMb * 1024 ** 2}
                detail={`${data.storage.kv.cachedFiles} cached copies · budget ${data.storage.kv.budgetMb} MB`} />
              {data.storage.kv.legacyPapers.count > 0 && (
                <div className="rounded-xl border border-[#eef0ec] p-3">
                  <p className="text-sm font-semibold text-[#172235]">Old papers in KV</p>
                  <p className="mt-0.5 text-xs text-[#667085]">
                    {data.storage.kv.legacyPapers.count} papers · {fmtBytes(data.storage.kv.legacyPapers.bytes)} · not in B2 yet, not counted above
                  </p>
                  <button type="button" disabled={busy || migrating.startsWith('Migrating')}
                    onClick={() => void migrateOldPapers()}
                    className="mt-2 rounded-full bg-[#16336d] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#102958] disabled:opacity-50">
                    Migrate old papers to B2
                  </button>
                  {migrating && <p className="mt-2 text-xs font-semibold text-[#16336d]">{migrating}</p>}
                </div>
              )}
              {data.storage.kv.legacyPapers.count === 0 && migrating && (
                <p className="text-xs font-semibold text-[#16336d]">{migrating}</p>
              )}
              <Bar label="Database" bytes={data.storage.db.bytes} limitBytes={5 * 1024 ** 3}
                detail="D1 · 5 GB free" />
            </div>
          </Card>
          )}

          {page === 'converters' && (
          <Card compact dense>
            <SectionTitle title="Converters"
              action={<span className="text-xs text-[#667085]">Converting {data.conversion.converting}</span>} />
            <div className="mt-3 grid gap-3">
              {data.conversion.providers.map((provider, index) => {
                const remaining = provider.credits.remaining;
                const low = remaining != null && remaining <= provider.lowAt;
                return (
                  <div key={provider.id} className="rounded-xl border border-[#eef0ec] p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#172235]">
                          {index + 1}. {provider.label}
                          {provider.forced && <span className="ml-1.5 rounded-full bg-[#16336d] px-1.5 py-0.5 text-[10px] font-bold text-white">FORCED</span>}
                          {provider.disabled && <span className="ml-1.5 rounded-full bg-[#e8edf7] px-1.5 py-0.5 text-[10px] font-bold text-[#667085]">OFF</span>}
                        </p>
                        <p className="mt-0.5 text-xs text-[#667085]">{provider.note} · {provider.cost} credits/file</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" aria-label={`Move ${provider.label} up`} disabled={busy || index === 0}
                          onClick={() => move(index, -1)} className={reorderBtn(busy || index === 0)}><Icon name="chevron" className="h-3.5 w-3.5 -rotate-90" /></button>
                        <button type="button" aria-label={`Move ${provider.label} down`} disabled={busy || index === data.conversion.providers.length - 1}
                          onClick={() => move(index, 1)} className={reorderBtn(busy || index === data.conversion.providers.length - 1)}><Icon name="chevron" className="h-3.5 w-3.5 rotate-90" /></button>
                      </div>
                    </div>
                    {!provider.configured ? (
                      <p className="mt-2 text-sm font-semibold text-red-600">Key not set</p>
                    ) : provider.error ? (
                      <p className="mt-2 text-sm font-semibold text-red-600">{provider.error}</p>
                    ) : (
                      <p className={`mt-2 text-sm font-bold ${low ? 'text-red-600' : 'text-[#172235]'}`}>
                        {remaining == null ? 'Credits unknown' : `${remaining} credits left${low ? ' — low' : ''}`}
                        {provider.credits.total != null && provider.credits.used != null
                          ? <span className="font-normal text-[#667085]"> · used {provider.credits.used} of {provider.credits.total}</span> : null}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-[#667085]">
                      Last success {fmtWhen(provider.lastSuccessAt)}
                      {provider.lastFailureAt ? ` · Last failure ${fmtWhen(provider.lastFailureAt)}${provider.lastFailure ? `: ${provider.lastFailure}` : ''}` : ''}
                    </p>
                    {config && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button type="button" disabled={busy} className={pillBtn}
                          onClick={() => saveConfig({
                            ...config,
                            disabled: provider.disabled
                              ? config.disabled.filter((id) => id !== provider.id)
                              : [...config.disabled, provider.id],
                          })}>
                          {provider.disabled ? 'Turn on' : 'Turn off'}
                        </button>
                        <button type="button" disabled={busy} className={pillBtn}
                          onClick={() => saveConfig({ ...config, force: provider.forced ? null : provider.id })}>
                          {provider.forced ? 'Unforce' : 'Force this one'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {data.conversion.failed.length > 0 && (
              <div className="mt-3 border-t border-[#eef0ec] pt-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#667085]">
                  Failed · {data.conversion.failed.length}
                </p>
                <div className="mt-2 grid gap-2">
                  {data.conversion.failed.map((item) => (
                    <div key={item.id} className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-[#172235]">{item.title}</p>
                        <p className="truncate text-xs text-[#667085]">
                          {item.courseId}{item.error ? ` · ${item.error}` : ''}
                        </p>
                      </div>
                      <button type="button" disabled={busy} onClick={() => void retry(item.id)}
                        className="shrink-0 rounded-full bg-[#16336d] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#102958] disabled:opacity-50">
                        Retry
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
          )}

          {page === 'cache' && (
          <Card compact dense>
            <SectionTitle title="Cache settings" />
            {draft && (
              <div className="mt-3 grid gap-3">
                <div className="grid grid-cols-3 gap-1 rounded-full bg-[#e8edf7] p-1" role="group" aria-label="Cache mode">
                  {([['always', 'Always'], ['popular', 'Popular'], ['off', 'Off']] as const).map(([mode, label]) => (
                    <button key={mode} type="button" aria-pressed={draft.cacheMode === mode}
                      onClick={() => setDraft({ ...draft, cacheMode: mode })}
                      className={`rounded-full px-2 py-1.5 text-xs font-semibold transition ${draft.cacheMode === mode ? 'bg-white text-[#16336d] shadow-sm' : 'text-[#667085]'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {([
                    ['popularityThreshold', 'Popular after (openers)'],
                    ['cacheBudgetMb', 'Cache budget (MB)'],
                    ['cacheTtlDays', 'Cache TTL (days, 0 = forever)'],
                    ['maxUploadMb', 'Max upload (MB)'],
                  ] as const).map(([key, label]) => {
                    // Only fields relevant to the selected mode stay open:
                    // Always needs no opener count; Off needs no cache fields.
                    // Max upload always applies. Values stay visible either way.
                    const fieldDisabled =
                      (key === 'popularityThreshold' && draft.cacheMode !== 'popular') ||
                      ((key === 'cacheBudgetMb' || key === 'cacheTtlDays') && draft.cacheMode === 'off');
                    return (
                    <label key={key} aria-disabled={fieldDisabled}
                      className={`block text-xs font-semibold text-[#172235] transition ${fieldDisabled ? 'opacity-40' : ''}`}>
                      {label}
                      <input type="number" inputMode="numeric" value={draft[key]} disabled={fieldDisabled}
                        onChange={(event) => setDraft({ ...draft, [key]: Number(event.target.value) })}
                        className={`${numInput} mt-1 ${fieldDisabled ? 'cursor-not-allowed' : ''}`} />
                    </label>
                    );
                  })}
                </div>
                <button type="button" disabled={busy || !cacheDirty}
                  aria-disabled={busy || !cacheDirty}
                  onClick={() => void put('/api/owner/storage-settings', draft)}
                  className={`w-full rounded-full px-4 py-2 text-sm font-semibold text-white transition ${cacheDirty && !busy ? 'bg-[#16336d] hover:bg-[#102958]' : 'cursor-not-allowed bg-[#16336d] opacity-40'}`}>
                  {busy ? 'Saving…' : 'Save cache settings'}
                </button>
              </div>
            )}
          </Card>
          )}

          {page === 'email' && (
          <Card compact dense>
            <SectionTitle title="Email · Brevo" />
            {!data.brevo.configured ? (
              <p className="mt-2 text-sm font-semibold text-red-600">Key not set</p>
            ) : data.brevo.error ? (
              <p className="mt-2 text-sm font-semibold text-red-600">{data.brevo.error}</p>
            ) : (
              <p className="mt-2 text-sm font-bold text-[#172235]">
                {data.brevo.credits == null ? 'Credits unknown' : `${data.brevo.credits} email credits left`}
                {data.brevo.plan ? <span className="font-normal text-[#667085]"> · {data.brevo.plan} plan</span> : null}
              </p>
            )}
          </Card>
          )}
        </div>
      )}
    </main>
  );
}
