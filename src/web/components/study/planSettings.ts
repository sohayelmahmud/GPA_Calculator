import { useEffect, useRef, useState } from 'react';
import {
  resolvePlanSettings, validatePlanSettings,
  type ResolvedPlanSettings, type PlanSettings,
} from '@shared/preferences';
import { fetchPreferences, updatePreferences } from '@/lib/studentHubApi';
import { ownerScopedKey } from '@shared/accountScope';

const CACHE_KEY = 'studenthub_plan_settings_v1';

/** Same pattern as Task settings, owner-scoped: cached settings render instantly (guest/offline
 *  keeps working); the account copy in user_preferences wins on load
 *  and every change syncs back to that one preferences row. The
 *  cache is per account: settings of account A never render or
 *  upload under account B on a shared phone. */
export function loadCachedPlanSettings(ownerId: string | null = null): ResolvedPlanSettings {
  try {
    return resolvePlanSettings(validatePlanSettings(
      JSON.parse(localStorage.getItem(ownerScopedKey(CACHE_KEY, ownerId)) ?? 'null'),
    ));
  } catch { return resolvePlanSettings(null); }
}

function cache(ownerId: string | null, settings: ResolvedPlanSettings) {
  try { localStorage.setItem(ownerScopedKey(CACHE_KEY, ownerId), JSON.stringify(settings)); } catch { /* cache only */ }
}

export function usePlanSettings(ownerId: string | null, onAccountLoad?: (settings: ResolvedPlanSettings) => void) {
  const [settings, setSettings] = useState<ResolvedPlanSettings>(() => loadCachedPlanSettings(ownerId));
  const loadRef = useRef(onAccountLoad);
  loadRef.current = onAccountLoad;
  useEffect(() => {
    setSettings(loadCachedPlanSettings(ownerId));
    if (!ownerId) return;
    let cancelled = false;
    fetchPreferences(ownerId).then((prefs) => {
      if (cancelled || !prefs?.planSettings) return;
      const resolved = resolvePlanSettings(prefs.planSettings);
      setSettings(resolved);
      cache(ownerId, resolved);
      loadRef.current?.(resolved);
    }).catch(() => { /* cached settings stay */ });
    return () => { cancelled = true; };
  }, [ownerId]);
  const update = (patch: PlanSettings) => {
    setSettings((prev) => {
      const next = resolvePlanSettings({ ...prev, ...patch });
      cache(ownerId, next);
      if (ownerId) void updatePreferences({ planSettings: next }, ownerId).catch(() => { /* local copy kept */ });
      return next;
    });
  };
  return { settings, updatePlanSettings: update };
}
