import { useEffect, useRef, useState } from 'react';
import {
  resolveTaskSettings, validateTaskSettings,
  type ResolvedTaskSettings, type TaskSettings,
} from '@shared/preferences';
import { fetchPreferences, updatePreferences } from '@/lib/studentHubApi';
import { ownerScopedKey } from '@shared/accountScope';

const CACHE_KEY = 'studenthub_task_settings_v1';

/** Owner-scoped cached settings render instantly (guest/offline
 *  keeps working); the account copy in user_preferences wins on load
 *  and every change syncs back to that one preferences row. The
 *  cache is per account: settings of account A never render or
 *  upload under account B on a shared phone. */
export function loadCachedTaskSettings(ownerId: string | null = null): ResolvedTaskSettings {
  try {
    return resolveTaskSettings(validateTaskSettings(
      JSON.parse(localStorage.getItem(ownerScopedKey(CACHE_KEY, ownerId)) ?? 'null'),
    ));
  } catch { return resolveTaskSettings(null); }
}

function cache(ownerId: string | null, settings: ResolvedTaskSettings) {
  try { localStorage.setItem(ownerScopedKey(CACHE_KEY, ownerId), JSON.stringify(settings)); } catch { /* cache only */ }
}

export function useTaskSettings(ownerId: string | null, onAccountLoad?: (settings: ResolvedTaskSettings) => void) {
  const [settings, setSettings] = useState<ResolvedTaskSettings>(() => loadCachedTaskSettings(ownerId));
  const loadRef = useRef(onAccountLoad);
  loadRef.current = onAccountLoad;
  useEffect(() => {
    setSettings(loadCachedTaskSettings(ownerId));
    if (!ownerId) return;
    let cancelled = false;
    fetchPreferences(ownerId).then((prefs) => {
      if (cancelled || !prefs?.taskSettings) return;
      const resolved = resolveTaskSettings(prefs.taskSettings);
      setSettings(resolved);
      cache(ownerId, resolved);
      loadRef.current?.(resolved);
    }).catch(() => { /* cached settings stay */ });
    return () => { cancelled = true; };
  }, [ownerId]);
  const update = (patch: TaskSettings) => {
    setSettings((prev) => {
      const next = resolveTaskSettings({ ...prev, ...patch });
      cache(ownerId, next);
      if (ownerId) void updatePreferences({ taskSettings: next }, ownerId).catch(() => { /* local copy kept */ });
      return next;
    });
  };
  return { settings, updateTaskSettings: update };
}
