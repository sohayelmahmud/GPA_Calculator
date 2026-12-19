import { useEffect, useState } from 'react';
import {
  resolvePlanSettings, validatePlanSettings,
  type PlanSettings, type ResolvedPlanSettings,
} from '@shared/preferences';
import { fetchPreferences, updatePreferences } from '@/lib/studentHubApi';

const CACHE_KEY = 'studenthub_plan_settings_v1';

/** Same pattern as Task settings: cached copy renders instantly
 *  (guest/offline keeps working), the account copy in
 *  user_preferences wins on load, changes sync back to that row. */
export function loadCachedPlanSettings(): ResolvedPlanSettings {
  try {
    return resolvePlanSettings(validatePlanSettings(JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null')));
  } catch { return resolvePlanSettings(null); }
}

function cache(settings: ResolvedPlanSettings) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(settings)); } catch { /* cache only */ }
}

export function usePlanSettings(canUse: boolean) {
  const [settings, setSettings] = useState<ResolvedPlanSettings>(loadCachedPlanSettings);
  useEffect(() => {
    if (!canUse) return;
    let cancelled = false;
    fetchPreferences().then((prefs) => {
      if (cancelled || !prefs?.planSettings) return;
      const resolved = resolvePlanSettings(prefs.planSettings);
      setSettings(resolved);
      cache(resolved);
    }).catch(() => { /* cached settings stay */ });
    return () => { cancelled = true; };
  }, [canUse]);
  const update = (patch: PlanSettings) => {
    setSettings((prev) => {
      const next = resolvePlanSettings({ ...prev, ...patch });
      cache(next);
      if (canUse) void updatePreferences({ planSettings: next }).catch(() => { /* local copy kept */ });
      return next;
    });
  };
  return { settings, updatePlanSettings: update };
}
