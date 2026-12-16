import { useEffect, useRef, useState } from 'react';
import {
  resolveTaskSettings, validateTaskSettings,
  type ResolvedTaskSettings, type TaskSettings,
} from '@shared/preferences';
import { fetchPreferences, updatePreferences } from '@/lib/studentHubApi';

const CACHE_KEY = 'studenthub_task_settings_v1';

/** Cached settings render instantly (and guest/offline keeps
 *  working); the account copy in user_preferences wins on load
 *  and every change syncs back to that one preferences row. */
export function loadCachedTaskSettings(): ResolvedTaskSettings {
  try {
    return resolveTaskSettings(validateTaskSettings(JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null')));
  } catch { return resolveTaskSettings(null); }
}

function cache(settings: ResolvedTaskSettings) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(settings)); } catch { /* cache only */ }
}

export function useTaskSettings(canUse: boolean, onAccountLoad?: (settings: ResolvedTaskSettings) => void) {
  const [settings, setSettings] = useState<ResolvedTaskSettings>(loadCachedTaskSettings);
  const loadRef = useRef(onAccountLoad);
  loadRef.current = onAccountLoad;
  useEffect(() => {
    if (!canUse) return;
    let cancelled = false;
    fetchPreferences().then((prefs) => {
      if (cancelled || !prefs?.taskSettings) return;
      const resolved = resolveTaskSettings(prefs.taskSettings);
      setSettings(resolved);
      cache(resolved);
      loadRef.current?.(resolved);
    }).catch(() => { /* cached settings stay */ });
    return () => { cancelled = true; };
  }, [canUse]);
  const update = (patch: TaskSettings) => {
    setSettings((prev) => {
      const next = resolveTaskSettings({ ...prev, ...patch });
      cache(next);
      if (canUse) void updatePreferences({ taskSettings: next }).catch(() => { /* local copy kept */ });
      return next;
    });
  };
  return { settings, updateTaskSettings: update };
}
