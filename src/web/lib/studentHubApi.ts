import type { AuthUser } from '@/pages/Auth';
import type {
  AcademicProfile,
  RoutineSectionChoice,
  SavedAcademicProfile,
  StudentHubAvailability,
  MakeupClass,
  ClassException,
  StudentHubSchedule,
  StudentHubTab,
} from '@/types/studentHub';
import { isStudentHubTab } from '@/types/studentHub';
import type { CrSection } from '@shared/crSections';
import { preferencePatchBody, validateAttendance, validatePreferences, validateTargetGpa, type AttendancePreference, type TargetGpaPreference, type UserPreferences } from '@shared/preferences';
import { validateGridFavourites, type GridFeature } from '@shared/gridMenu';
export type { GridFeature } from '@shared/gridMenu';
export type { AttendancePreference, TargetGpaPreference } from '@shared/preferences';
export type { UserPreferences } from '@shared/preferences';
import { enqueueTaskOp, isRetryableReplayStatus, isValidTaskQueue, replayTaskOps, type ReplayResult, type TaskQueueOp } from '@shared/offlineQueue';
import { acquireReplayLease, assertActiveAccountOwner, getActiveAccountOwner, isActiveAccountOwner, isOwnerMismatch } from './activeAccount';
import { ownerScopedKey, partitionByOwner } from '@shared/accountScope';
import { apiErrorMessage, isFailureBody, preferenceVersionOf, serverCodeOf, serverErrorOf } from '@shared/apiErrors';
export type { TaskQueueOp, ReplayResult } from '@shared/offlineQueue';
export { nextTempId } from '@shared/offlineQueue';

export const ACADEMIC_PROFILE_KEY = 'studenthub_academic_profile_v1';
export const INSTALL_DISMISSED_KEY = 'studenthub_install_dismissed_v1';
export const APP_INSTALLED_KEY = 'studenthub_app_installed_v1';
const DROPPED_COURSES_KEY = 'studenthub_dropped_courses_v1';
const HIDDEN_COURSES_KEY = 'studenthub_hidden_courses_v1';
const SCHEDULE_CACHE_KEY = 'studenthub_schedule_v1';
const USER_ACADEMIC_PROFILE_KEY = 'studenthub_academic_profile_user_v1';
const USER_ACADEMIC_PROFILE_SYNC_KEY = 'studenthub_academic_profile_pending_sync_v1';
const LAST_TAB_STORAGE_KEY = 'studenthub_last_tab_v1';
const ONBOARDING_SEEN_KEY = 'studenthub_onboarding_seen_v1';
const ONBOARDING_OWNER_KEY = 'studenthub_onboarding_owner_v1';
const PREF_PENDING_SYNC_KEY = 'studenthub_preferences_pending_sync_v1';
export const ONBOARDING_CHANGE_EVENT = 'studenthub:onboarding-change';

export function loadLastStudentHubTab(): StudentHubTab | null {
  try {
    const raw = sessionStorage.getItem(LAST_TAB_STORAGE_KEY);
    // You/Gpa/Target/Attendance are never restored as the last
    // tab: a plain "/" must land on Home, not leak Profile.
    return isStudentHubTab(raw) && raw !== 'Gpa' && raw !== 'Target' && raw !== 'Attendance' && raw !== 'You' ? raw : null;
  } catch {
    return null;
  }
}

export function saveLastStudentHubTab(tab: StudentHubTab): void {
  if (tab === 'You' || tab === 'Gpa' || tab === 'Target' || tab === 'Attendance') return; // keep the previous restorable tab
  try {
    sessionStorage.setItem(LAST_TAB_STORAGE_KEY, tab);
  } catch {
    // Session storage unavailable; back falls back to Today.
  }
}

// Latest server preferences + version this device has seen, per
// owner. Concurrent writers (theme vs attendance vs target…) merge
// over this instead of overwriting each other's keys; the version
// is only sent back when the backend provided one.
const lastKnownPreferences = new Map<string, { prefs: UserPreferences; version?: string | number }>();

function rememberPreferences(ownerId: string | undefined, body: unknown, prefs: UserPreferences): void {
  const owner = ownerId ?? getActiveAccountOwner();
  if (!owner) return;
  lastKnownPreferences.set(owner, { prefs, version: preferenceVersionOf(body) });
}

/** Account customization, or null when never saved. */
export async function fetchPreferences(ownerId?: string): Promise<UserPreferences | null> {
  // Owner-bound: a fetch started for account A must not deliver A's
  // preferences into account B's UI after a shared-phone switch.
  if (ownerId) assertActiveAccountOwner(ownerId);
  const response = await fetch('/api/user/preferences', { credentials: 'include' });
  if (ownerId) assertActiveAccountOwner(ownerId);
  const result = await parseJsonResponse<{ preferences?: unknown }>(response, 'Unable to load preferences');
  if (result.preferences === null || result.preferences === undefined) return null;
  const prefs = validatePreferences(result.preferences);
  if (!prefs) throw new Error('The preference response is invalid.');
  rememberPreferences(ownerId, result, prefs);
  return prefs;
}

let preferenceWriteChain: Promise<unknown> = Promise.resolve();

/** Merge a patch (theme/mode/…) into account customization.
 *  Serialized with other preference writes on this device, merged
 *  over the latest known server prefs, and retried once on a 409
 *  version conflict with the server's newest prefs underneath the
 *  patch — so a concurrent write never silently loses a key. Works
 *  unchanged against a backend with no version/409 (plain success). */
export function updatePreferences(patch: UserPreferences, ownerId?: string): Promise<UserPreferences> {
  const request = preferenceWriteChain.then(async (): Promise<UserPreferences> => {
    const owner = ownerId ?? getActiveAccountOwner() ?? undefined;
    const send = async (version: string | number | undefined) => {
      if (ownerId) assertActiveAccountOwner(ownerId);
      const response = await fetch('/api/user/preferences', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        // Patch + base version only, never a stale full copy of
        // every key (that overwrote newer keys from other devices).
        body: JSON.stringify(preferencePatchBody(patch, version)),
      });
      const body = await response.json().catch(() => null) as
        { preferences?: unknown; error?: unknown } | null;
      return { response, body };
    };
    const known = owner ? lastKnownPreferences.get(owner) : undefined;
    let { response, body } = await send(known?.version);
    if (response.status === 409) {
      // Someone else saved first. Merge on conflict instead of
      // overwriting: re-send only our patch against the newest
      // server version (from the 409 body, else a fresh GET) so
      // their keys survive underneath ours. Retry exactly once.
      let version = preferenceVersionOf(body);
      if (!validatePreferences(body?.preferences)) {
        await fetchPreferences(ownerId).catch(() => null);
        version = owner ? lastKnownPreferences.get(owner)?.version : undefined;
      }
      ({ response, body } = await send(version));
    }
    if (!response.ok || isFailureBody(body)) {
      const error = new Error(apiErrorMessage(
        response.status, serverErrorOf(body), 'Unable to save preferences',
      )) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }
    const saved = validatePreferences(body?.preferences);
    if (!saved) throw new Error('The preference response is invalid.');
    rememberPreferences(ownerId, body, saved);
    return saved;
  });
  preferenceWriteChain = request.catch(() => undefined);
  return request;
}


// --- Onboarding + active GPA semester local cache ---
// Same pattern as theme: local renders instantly (guest stays
// local-only), account copy in user_preferences wins on sign-in,
// per-user pending flag retries an offline change on reconnect.
export function loadOnboardingSeen(ownerId?: string | null): boolean {
  try {
    return localStorage.getItem(
      ownerScopedKey(ONBOARDING_SEEN_KEY, ownerId === undefined ? getActiveAccountOwner() : ownerId),
    ) === '1';
  } catch { return true; }
}
export function saveOnboardingSeen(seen: boolean, ownerId?: string | null): void {
  try {
    const key = ownerScopedKey(
      ONBOARDING_SEEN_KEY,
      ownerId === undefined ? getActiveAccountOwner() : ownerId,
    );
    if (seen) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
    if (ownerId !== undefined) {
      if (ownerId) localStorage.setItem(ONBOARDING_OWNER_KEY, ownerId);
      else localStorage.removeItem(ONBOARDING_OWNER_KEY);
    }
  } catch { /* storage unavailable */ }
  try { window.dispatchEvent(new CustomEvent(ONBOARDING_CHANGE_EVENT, { detail: { seen } })); } catch {}
}
export function loadOnboardingOwner(): string | null {
  try { return localStorage.getItem(ONBOARDING_OWNER_KEY); } catch { return null; }
}

export function activeSemesterStorageKey(userId?: string | null): string {
  return `gpa_calc_active_semester_v1_${userId ?? 'guest'}`;
}
export function loadActiveSemesterId(userId?: string | null): string | null {
  try { return localStorage.getItem(activeSemesterStorageKey(userId)); } catch { return null; }
}
export function saveActiveSemesterId(userId: string | null | undefined, id: string | null): void {
  try {
    if (id) localStorage.setItem(activeSemesterStorageKey(userId), id);
    else localStorage.removeItem(activeSemesterStorageKey(userId));
  } catch { /* storage unavailable */ }
}

export type PreferenceSyncKey = 'onboardingSeen' | 'activeSemesterId' | 'targetGpa' | 'attendance' | 'gridFavourites';
export function hasPendingPreferenceSync(userId: string, key: PreferenceSyncKey): boolean {
  try { return localStorage.getItem(`${PREF_PENDING_SYNC_KEY}:${userId}:${key}`) === 'true'; } catch { return false; }
}
export function setPendingPreferenceSync(userId: string, key: PreferenceSyncKey, pending: boolean): void {
  try {
    if (pending) localStorage.setItem(`${PREF_PENDING_SYNC_KEY}:${userId}:${key}`, 'true');
    else localStorage.removeItem(`${PREF_PENDING_SYNC_KEY}:${userId}:${key}`);
  } catch { /* next sign-in fetch reconciles */ }
}

let preferenceSyncChain: Promise<unknown> = Promise.resolve();
/**
 * Push one preference key to the account, serialized with other
 * preference pushes. Pending flag clears only when the local value
 * still matches what was sent (isCurrent), so a newer offline
 * change is never marked synced by an older request.
 */
export function syncPreferenceKey(
  ownerId: string,
  key: PreferenceSyncKey,
  patch: UserPreferences,
  isCurrent: () => boolean,
): Promise<void> {
  setPendingPreferenceSync(ownerId, key, true);
  const request = preferenceSyncChain.then(async () => {
    // Recheck at send time, not queue time: account A may have
    // signed out and B signed in while this push waited its turn.
    // The pending flag stays set, so A retries on their next sign-in.
    assertActiveAccountOwner(ownerId);
    await updatePreferences(patch, ownerId);
    if (isCurrent()) setPendingPreferenceSync(ownerId, key, false);
  });
  preferenceSyncChain = request.catch(() => undefined);
  return request;
}

export function syncOnboardingSeen(ownerId: string, seen: boolean): Promise<void> {
  return syncPreferenceKey(ownerId, 'onboardingSeen', { onboardingSeen: seen },
    () => loadOnboardingSeen(ownerId) === seen && loadOnboardingOwner() === ownerId);
}

const GRID_FAVOURITES_KEY = 'studenthub_grid_favourites_v1';
export function loadGridFavourites(userId?: string | null): GridFeature[] {
  try { const raw = localStorage.getItem(`${GRID_FAVOURITES_KEY}_${userId ?? 'guest'}`); return raw ? validateGridFavourites(JSON.parse(raw)) ?? [] : []; } catch { return []; }
}
export function saveGridFavourites(userId: string | null | undefined, value: GridFeature[]): void {
  try { localStorage.setItem(`${GRID_FAVOURITES_KEY}_${userId ?? 'guest'}`, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
export function syncGridFavourites(ownerId: string, value: GridFeature[]): Promise<void> {
  return syncPreferenceKey(ownerId, 'gridFavourites', { gridFavourites: value },
    () => JSON.stringify(loadGridFavourites(ownerId)) === JSON.stringify(value));
}

const TARGET_GPA_KEY = 'studenthub_target_gpa_v1';
export function loadTargetGpa(userId?: string | null): TargetGpaPreference | null {
  try { const raw = localStorage.getItem(`${TARGET_GPA_KEY}_${userId ?? 'guest'}`); return raw ? validateTargetGpa(JSON.parse(raw)) : null; } catch { return null; }
}
export function saveTargetGpa(userId: string | null | undefined, value: TargetGpaPreference): void {
  try { localStorage.setItem(`${TARGET_GPA_KEY}_${userId ?? 'guest'}`, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
export function syncTargetGpa(ownerId: string, value: TargetGpaPreference): Promise<void> {
  return syncPreferenceKey(ownerId, 'targetGpa', { targetGpa: value },
    () => JSON.stringify(loadTargetGpa(ownerId)) === JSON.stringify(value));
}
const ATTENDANCE_KEY = 'studenthub_attendance_v1';
export function loadAttendance(userId?: string | null): AttendancePreference | null {
  try { const raw = localStorage.getItem(`${ATTENDANCE_KEY}_${userId ?? 'guest'}`); return raw ? validateAttendance(JSON.parse(raw)) : null; } catch { return null; }
}
export function saveAttendance(userId: string | null | undefined, value: AttendancePreference): void {
  try { localStorage.setItem(`${ATTENDANCE_KEY}_${userId ?? 'guest'}`, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
export function syncAttendance(ownerId: string, value: AttendancePreference): Promise<void> {
  return syncPreferenceKey(ownerId, 'attendance', { attendance: value },
    () => JSON.stringify(loadAttendance(ownerId)) === JSON.stringify(value));
}
export function syncActiveSemesterId(ownerId: string, id: string | null): Promise<void> {
  return syncPreferenceKey(ownerId, 'activeSemesterId', { activeSemesterId: id },
    () => loadActiveSemesterId(ownerId) === id);
}

async function parseJsonResponse<T>(response: Response, fallbackMessage: string): Promise<T> {
  const rawText = await response.text();
  let parsed: unknown = null;

  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 120);
      throw new Error(
        snippet
          ? `${fallbackMessage} (HTTP ${response.status}: ${snippet})`
          : `${fallbackMessage} (HTTP ${response.status})`,
      );
    }
  }

  // Non-2xx, or a 2xx body saying ok:false (partial mirror/upload
  // failure): both are failures. Callers keep the form open and
  // show this retryable error — never a false success.
  if (!response.ok || isFailureBody(parsed)) {
    const error = new Error(apiErrorMessage(
      response.status, serverErrorOf(parsed), fallbackMessage,
    )) as Error & { status?: number; code?: string };
    error.status = response.status;
    error.code = serverCodeOf(parsed);
    throw error;
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('The server response is invalid.');
  }

  return parsed as T;
}

// True when the request never reached the server (offline / DNS /
// connection dropped) as opposed to the server answering with an
// error. Only network failures are queued for offline replay.
export function isNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  return error instanceof TypeError;
}

function readCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeCache(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full/blocked: app still works online.
  }
}

export function getDroppedCoursesStorageKey(
  userId: string | null,
  program: string | undefined,
  semester: number | undefined,
): string {
  return [
    DROPPED_COURSES_KEY,
    encodeURIComponent(userId ?? 'guest'),
    userId ? 'user' : encodeURIComponent(program ?? 'none'),
    userId ? 'all' : semester ?? 'none',
  ].join(':');
}

export function getHiddenCoursesStorageKey(
  userId: string | null,
  program: string | undefined,
  semester: number | undefined,
): string {
  return [
    HIDDEN_COURSES_KEY,
    encodeURIComponent(userId ?? 'guest'),
    userId ? 'user' : encodeURIComponent(program ?? 'none'),
    userId ? 'all' : semester ?? 'none',
  ].join(':');
}

export function migrateLegacyDroppedCourseCodes(
  userId: string,
  program: string | undefined,
  semester: number | undefined,
): string[] {
  const storageKey = getDroppedCoursesStorageKey(userId, program, semester);
  try {
    if (localStorage.getItem(storageKey) !== null) return loadDroppedCourseCodes(storageKey);
    const legacyKey = [
      DROPPED_COURSES_KEY,
      encodeURIComponent(userId),
      encodeURIComponent(program ?? 'none'),
      semester ?? 'none',
    ].join(':');
    if (localStorage.getItem(legacyKey) === null) return [];
    const legacyCodes = loadDroppedCourseCodes(legacyKey);
    saveDroppedCourseCodes(storageKey, legacyCodes);
    setPendingDroppedCourseSync(storageKey, true);
    return legacyCodes;
  } catch (error) {
    console.error('Unable to migrate removed-course preferences:', error);
    return [];
  }
}

function getAcademicProfileStorageKey(userId: string): string {
  return `${USER_ACADEMIC_PROFILE_KEY}:${encodeURIComponent(userId)}`;
}

function getAcademicProfileSyncStorageKey(userId: string): string {
  return `${USER_ACADEMIC_PROFILE_SYNC_KEY}:${encodeURIComponent(userId)}`;
}

export function hasPendingAcademicProfileSync(userId: string): boolean {
  try {
    return localStorage.getItem(getAcademicProfileSyncStorageKey(userId)) === 'true';
  } catch (error) {
    console.error('Unable to check academic-profile sync state:', error);
    return false;
  }
}

export function setPendingAcademicProfileSync(userId: string, pending: boolean): void {
  const syncKey = getAcademicProfileSyncStorageKey(userId);
  if (pending) localStorage.setItem(syncKey, 'true');
  else localStorage.removeItem(syncKey);
}

export function getStudentHubScheduleStorageKey(
  program: string,
  semester: number,
  section: string | null,
  userId: string | null = null,
): string {
  return `${SCHEDULE_CACHE_KEY}:${encodeURIComponent(userId ?? 'guest')}:${encodeURIComponent(program)}:${semester}:${encodeURIComponent(section ?? 'all')}`;
}

// Old cached schedules predate makeup type/note — default them.
export function normalizeMakeupClasses(list: unknown): MakeupClass[] {
  if (!Array.isArray(list)) return [];
  return list.map((m: any) => ({
    id: String(m?.id ?? ''),
    program: String(m?.program ?? ''),
    semester: Number(m?.semester ?? 0),
    section: m?.section ?? null,
    courseCode: String(m?.courseCode ?? ''),
    courseName: String(m?.courseName ?? m?.courseCode ?? ''),
    date: String(m?.date ?? ''),
    start: String(m?.start ?? ''),
    end: String(m?.end ?? ''),
    room: String(m?.room ?? ''),
    teacher: String(m?.teacher ?? ''),
    type: String(m?.type ?? '').toLowerCase().includes('lab') ? 'Lab'
      : String(m?.type ?? '').toLowerCase().includes('hybrid') ? 'Hybrid' : 'Lecture',
    note: String(m?.note ?? ''),
  }));
}

// Old cached schedules predate class changes — default them.
export function normalizeClassExceptions(list: unknown): ClassException[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((e: any) => ['cancelled', 'online', 'off'].includes(String(e?.type ?? '')))
    .map((e: any) => ({
      id: String(e?.id ?? ''),
      program: String(e?.program ?? ''),
      semester: Number(e?.semester ?? 0),
      section: e?.section ?? null,
      slotId: String(e?.slotId ?? ''),
      courseCode: String(e?.courseCode ?? ''),
      day: String(e?.day ?? ''),
      start: String(e?.start ?? ''),
      end: String(e?.end ?? ''),
      type: e.type,
      startDate: String(e?.startDate ?? ''),
      endDate: e?.endDate ?? null,
      permanent: e?.permanent === true,
      note: String(e?.note ?? ''),
      link: String(e?.link ?? ''),
      groupId: String(e?.groupId ?? ''),
      scope: e?.scope === 'whole-day' || e?.scope === 'classes-off' ? e.scope : 'single',
    }));
}

export function loadStudentHubSchedule(
  program: string,
  semester: number,
  section: string | null,
  userId: string | null = null,
): StudentHubSchedule | null {
  try {
    const raw = localStorage.getItem(getStudentHubScheduleStorageKey(program, semester, section, userId));
    if (!raw) return null;
    const schedule: unknown = JSON.parse(raw);
    if (
      !schedule ||
      typeof schedule !== 'object' ||
      !Array.isArray((schedule as StudentHubSchedule).courses) ||
      !Array.isArray((schedule as StudentHubSchedule).slots)
    ) {
      console.error('Ignoring invalid cached StudentHub schedule.');
      return null;
    }
    const parsed = schedule as StudentHubSchedule;
    return {
      ...parsed,
      makeupClasses: normalizeMakeupClasses(parsed.makeupClasses),
      classExceptions: normalizeClassExceptions(parsed.classExceptions),
    };
  } catch (error) {
    console.error('Unable to load the cached StudentHub schedule:', error);
    return null;
  }
}

export function cacheStudentHubSchedule(
  program: string,
  semester: number,
  section: string | null,
  schedule: StudentHubSchedule,
  userId: string | null = null,
): void {
  try {
    localStorage.setItem(
      getStudentHubScheduleStorageKey(program, semester, section, userId),
      JSON.stringify(schedule),
    );
  } catch (error) {
    console.error('Unable to cache the StudentHub schedule:', error);
  }
}

export function loadDroppedCourseCodes(storageKey: string): string[] {
  try {
    const stored = localStorage.getItem(storageKey);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return [
      ...new Set(
        parsed
          .filter((code): code is string => typeof code === 'string')
          .map((code) => code.trim().toUpperCase())
          .filter(Boolean),
      ),
    ];
  } catch (error) {
    console.error('Unable to load removed courses from local storage:', error);
    return [];
  }
}

export function saveDroppedCourseCodes(storageKey: string, courseCodes: string[]): void {
  const normalizedCodes = [
    ...new Set(courseCodes.map((code) => code.trim().toUpperCase()).filter(Boolean)),
  ];
  localStorage.setItem(storageKey, JSON.stringify(normalizedCodes));
}

function getDroppedCoursesSyncStorageKey(storageKey: string): string {
  return `${storageKey}:pending-sync`;
}

export function hasPendingDroppedCourseSync(storageKey: string): boolean {
  try {
    return localStorage.getItem(getDroppedCoursesSyncStorageKey(storageKey)) === 'true';
  } catch (error) {
    console.error('Unable to check removed-course sync state:', error);
    return false;
  }
}

export function setPendingDroppedCourseSync(storageKey: string, pending: boolean): void {
  const syncKey = getDroppedCoursesSyncStorageKey(storageKey);
  if (pending) localStorage.setItem(syncKey, 'true');
  else localStorage.removeItem(syncKey);
}

export function loadAcademicProfile(userId?: string | null): SavedAcademicProfile | null {
  try {
    const raw = userId
      ? localStorage.getItem(getAcademicProfileStorageKey(userId))
      : localStorage.getItem(ACADEMIC_PROFILE_KEY);
    if (!raw) return null;

    const profile = JSON.parse(raw) as Record<string, unknown>;
    const normalizedProgram =
      typeof profile.program === 'string' ? profile.program.trim().toUpperCase() : '';
    const rawSection = profile.section;
    const section =
      typeof rawSection === 'string' && rawSection.trim()
        ? rawSection.trim().toUpperCase()
        : null;
    if (
      !normalizedProgram ||
      typeof profile.semester !== 'number' ||
      !Number.isInteger(profile.semester) ||
      profile.semester < 1 ||
      profile.semester > 8 ||
      (rawSection !== undefined && rawSection !== null && typeof rawSection !== 'string') ||
      (section !== null && section.length > 20)
    ) {
      return null;
    }

    return {
      program: normalizedProgram,
      semester: profile.semester,
      section,
    };
  } catch (error) {
    console.error('Unable to load the cached academic profile:', error);
    return null;
  }
}

export function saveAcademicProfileLocally(profile: AcademicProfile): void {
  localStorage.setItem(ACADEMIC_PROFILE_KEY, JSON.stringify(profile));
}

export function saveAcademicProfileForUser(profile: AcademicProfile, userId: string): void {
  localStorage.setItem(getAcademicProfileStorageKey(userId), JSON.stringify(profile));
}

export function getStoredFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

// Capture beforeinstallprompt as soon as the app bundle loads so
// landing on /gpa or /auth does not miss it; StudentHub consumes the
// stored event (L14). If the prompt fires again after an uninstall,
// clear the installed flag so the install card/toast can return (L13).
export const installPromptStore: { event: Event | null } = { event: null };
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    try {
      localStorage.removeItem(APP_INSTALLED_KEY);
    } catch {
      // ignore storage errors
    }
    installPromptStore.event = event;
    window.dispatchEvent(new CustomEvent('studenthub:install-prompt'));
  });
}

export function setStoredFlag(key: string): void {
  try {
    localStorage.setItem(key, 'true');
  } catch (error) {
    console.error(`Unable to save ${key} in local storage:`, error);
  }
}

function normalizeSectionChoices(value: unknown): RoutineSectionChoice[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item): RoutineSectionChoice[] => {
    if (!item || typeof item !== 'object') return [];
    const choice = item as Record<string, unknown>;
    const rawSection = 'section' in choice ? choice.section : choice.section_code;
    const rawShort = 'short' in choice ? choice.short : choice.section_short;
    if (
      (rawSection !== null && typeof rawSection !== 'string') ||
      typeof rawShort !== 'string' ||
      !rawShort.trim()
    ) {
      return [];
    }

    return [{
      section: typeof rawSection === 'string' && rawSection.trim()
        ? rawSection.trim().toUpperCase()
        : null,
      short: rawShort.trim().toUpperCase(),
    }];
  });
}

function availabilityCacheKey(program?: string, semester?: number): string {
  return `studenthub_availability_v1:${program ?? ''}:${semester ?? ''}`;
}

export function loadCachedAvailability(
  program?: string,
  semester?: number,
): StudentHubAvailability | null {
  const cached = readCache<StudentHubAvailability>(availabilityCacheKey(program, semester));
  if (!cached || !Array.isArray(cached.programs)) return null;
  return {
    programs: cached.programs ?? [],
    semesters: cached.semesters ?? [],
    sectionChoices: normalizeSectionChoices(cached.sectionChoices),
  };
}

export async function fetchStudentHubAvailability(
  program?: string,
  semester?: number,
): Promise<StudentHubAvailability> {
  const ownerAtStart = getActiveAccountOwner();
  const query = new URLSearchParams();
  if (program) query.set('program', program);
  if (semester) query.set('semester', String(semester));
  const suffix = query.size ? `?${query.toString()}` : '';
  try {
    // The availability endpoint can 500 transiently (D1 contention on a
    // cold isolate); one quiet retry keeps the profile form from
    // blaming the user's connection for a server hiccup.
    let response = await fetch(`/api/studenthub/availability${suffix}`);
    if (response.status >= 500) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      response = await fetch(`/api/studenthub/availability${suffix}`);
    }
    const result = await parseJsonResponse<
      Partial<Omit<StudentHubAvailability, 'sectionChoices'>> & { sectionChoices?: unknown }
    >(
      response,
      'Unable to load program and section options',
    );
    const availability = {
      programs: result.programs ?? [],
      semesters: result.semesters ?? [],
      sectionChoices: normalizeSectionChoices(result.sectionChoices),
    };
    if (isActiveAccountOwner(ownerAtStart)) writeCache(availabilityCacheKey(program, semester), availability);
    return availability;
  } catch (error) {
    const cached = loadCachedAvailability(program, semester);
    if (cached) return cached;
    throw error;
  }
}

export async function fetchStudentHubSchedule(
  program: string,
  semester: number,
  section: string | null,
): Promise<StudentHubSchedule> {
  const response = await fetch(
    `/api/studenthub/schedule?program=${encodeURIComponent(program)}&semester=${semester}&section=${encodeURIComponent(section ?? '')}`,
    { credentials: 'include' },
  );
  const result = await parseJsonResponse<
    Partial<Omit<StudentHubSchedule, 'sectionChoices'>> & { sectionChoices?: unknown }
  >(
    response,
    'Unable to load your timetable',
  );
  return {
    courses: result.courses ?? [],
    slots: result.slots ?? [],
    term: result.term ?? null,
    options: result.options ?? [],
    groups: result.groups ?? [],
    sectionChoices: normalizeSectionChoices(result.sectionChoices),
    needsSection: result.needsSection ?? false,
    hasOverrides: result.hasOverrides ?? false,
    makeupClasses: normalizeMakeupClasses(result.makeupClasses),
    classExceptions: normalizeClassExceptions(result.classExceptions),
  };
}

export async function saveRoutineOverride(input: {
  program: string;
  semester: number;
  section: string | null;
  action: 'add' | 'edit' | 'drop' | 'restore';
  courseCode: string;
  optionId?: string;
}): Promise<void> {
  const response = await fetch('/api/studenthub/routine-overrides', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const result = await parseJsonResponse<{ ok?: boolean }>(
    response,
    'Unable to update your timetable',
  );
  if (result.ok !== true) throw new Error('Unable to update your timetable.');
}

export async function resetRoutineOverrides(
  program: string,
  semester: number,
  section?: string | null,
): Promise<void> {
  const query = new URLSearchParams({ program, semester: String(semester) });
  if (section) query.set('section', section);
  const response = await fetch(`/api/studenthub/routine-overrides?${query.toString()}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  const result = await parseJsonResponse<{ ok?: boolean }>(
    response,
    'Unable to reset your timetable',
  );
  if (result.ok !== true) throw new Error('Unable to reset your timetable.');
}

export async function fetchRemovedCourseCodes(): Promise<string[]> {
  const response = await fetch('/api/user/removed-courses', { credentials: 'include' });
  const result = await parseJsonResponse<{ courseCodes?: unknown }>(
    response,
    'Unable to load removed courses',
  );
  if (!Array.isArray(result.courseCodes) || !result.courseCodes.every((code) => typeof code === 'string')) {
    throw new Error('The removed-course response is invalid.');
  }
  return [...new Set(result.courseCodes.map((code) => code.trim().toUpperCase()).filter(Boolean))];
}

export async function updateRemovedCourseCodes(courseCodes: string[]): Promise<string[]> {
  const normalizedCodes = [
    ...new Set(courseCodes.map((code) => code.trim().toUpperCase()).filter(Boolean)),
  ];
  const response = await fetch('/api/user/removed-courses', {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ courseCodes: normalizedCodes }),
  });
  const result = await parseJsonResponse<{ courseCodes?: unknown }>(
    response,
    'Unable to save removed courses',
  );
  if (!Array.isArray(result.courseCodes) || !result.courseCodes.every((code) => typeof code === 'string')) {
    throw new Error('The removed-course response is invalid.');
  }
  return [...new Set(result.courseCodes.map((code) => code.trim().toUpperCase()).filter(Boolean))];
}

export async function fetchHiddenCourseCodes(): Promise<string[]> {
  const response = await fetch('/api/user/hidden-courses', { credentials: 'include' });
  const result = await parseJsonResponse<{ courseCodes?: unknown }>(
    response,
    'Unable to load hidden courses',
  );
  if (!Array.isArray(result.courseCodes) || !result.courseCodes.every((code) => typeof code === 'string')) {
    throw new Error('The hidden-course response is invalid.');
  }
  return [...new Set(result.courseCodes.map((code) => code.trim().toUpperCase()).filter(Boolean))];
}

export async function updateHiddenCourseCodes(courseCodes: string[]): Promise<string[]> {
  const normalizedCodes = [
    ...new Set(courseCodes.map((code) => code.trim().toUpperCase()).filter(Boolean)),
  ];
  const response = await fetch('/api/user/hidden-courses', {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ courseCodes: normalizedCodes }),
  });
  const result = await parseJsonResponse<{ courseCodes?: unknown }>(
    response,
    'Unable to save hidden courses',
  );
  if (!Array.isArray(result.courseCodes) || !result.courseCodes.every((code) => typeof code === 'string')) {
    throw new Error('The hidden-course response is invalid.');
  }
  return [...new Set(result.courseCodes.map((code) => code.trim().toUpperCase()).filter(Boolean))];
}

export async function updateAcademicProfile(profile: AcademicProfile): Promise<AuthUser> {
  const response = await fetch('/api/user/academic-profile', {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  const result = await parseJsonResponse<{ user?: AuthUser }>(
    response,
    'Unable to update academic profile.',
  );
  if (!result.user) {
    throw new Error('Unable to update academic profile.');
  }
  return result.user;
}

export function formatStudentHubTime(value: string): string {
  const text = typeof value === 'string' ? value : String(value ?? '');
  // Strict HH:MM only: an empty/null slot time must render as-is,
  // never reach Intl with an Invalid Date (it throws RangeError and
  // crashes the whole page — e.g. a hybrid slot with no end time).
  const match = /^(\d{1,2}):(\d{2})/.exec(text.trim());
  if (!match) return text;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return text;
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(
    new Date(2000, 0, 1, hours, minutes),
  );
}

export interface StudentHubExam {
  courseCode: string;
  courseTitle: string;
  teacher: string;
  date: string;
  startTime: string;
  endTime: string;
  rooms: string[];
}

function examsCacheKey(program: string, semester: number, section: string | null): string {
  const query = new URLSearchParams({ program, semester: String(semester) });
  if (section) query.set('section', section);
  return `studenthub_exams_${query.toString()}`;
}

export function loadCachedExams(
  program: string,
  semester: number,
  section: string | null,
): StudentHubExam[] | null {
  const cached = readCache<StudentHubExam[]>(examsCacheKey(program, semester, section));
  return Array.isArray(cached) ? cached : null;
}

export async function fetchStudentHubExams(
  program: string,
  semester: number,
  section: string | null,
): Promise<StudentHubExam[]> {
  const ownerAtStart = getActiveAccountOwner();
  const query = new URLSearchParams({ program, semester: String(semester) });
  if (section) query.set('section', section);
  try {
    let response = await fetch(`/api/studenthub/exams?${query.toString()}`);
    if (response.status >= 500) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      response = await fetch(`/api/studenthub/exams?${query.toString()}`);
    }
    const result = await parseJsonResponse<{ exams?: StudentHubExam[] }>(
      response,
      'Unable to load exam datesheet',
    );
    if (isActiveAccountOwner(ownerAtStart)) writeCache(examsCacheKey(program, semester, section), result.exams ?? []);
    return result.exams ?? [];
  } catch (error) {
    // Exact-section cache only: another section's datesheet offline
    // would be worse than an honest error.
    const cached = loadCachedExams(program, semester, section);
    if (cached) return cached;
    throw error;
  }
}

export type StudentHubPaper = {
  id: number;
  courseCode: string;
  term: string;
  type: string;
  title: string | null;
  sizeBytes: number | null;
};

export type StudentHubPaperCourse = { courseCode: string; count: number };

export interface StudentHubPapersData {
  papers: StudentHubPaper[];
  allCourses: StudentHubPaperCourse[];
}

function papersCacheKey(codes: string[]): string {
  return `studenthub_papers_${codes.slice().sort().join(',')}`;
}

export function loadCachedPapers(codes: string[]): StudentHubPapersData | null {
  const cached = readCache<StudentHubPapersData>(papersCacheKey(codes));
  if (!cached || !Array.isArray(cached.papers)) return null;
  return { papers: cached.papers, allCourses: cached.allCourses ?? [] };
}

export async function fetchStudentHubPapers(codes: string[]): Promise<StudentHubPapersData> {
  const ownerAtStart = getActiveAccountOwner();
  const query = new URLSearchParams({ codes: codes.join(',') });
  try {
    let response = await fetch(`/api/studenthub/papers?${query.toString()}`);
    if (response.status >= 500) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      response = await fetch(`/api/studenthub/papers?${query.toString()}`);
    }
    const result = await parseJsonResponse<{
      papers?: StudentHubPaper[];
      allCourses?: StudentHubPaperCourse[];
    }>(response, 'Unable to load past papers');
    const data = { papers: result.papers ?? [], allCourses: result.allCourses ?? [] };
    if (isActiveAccountOwner(ownerAtStart)) writeCache(papersCacheKey(codes), data);
    return data;
  } catch (error) {
    const cached = loadCachedPapers(codes);
    if (cached) return cached;
    throw error;
  }
}

export type StudentHubTask = {
  id: number; scope: 'section' | 'personal'; kind?: string; program: string | null; semester: number | null;
  section: string | null; title: string; tag: string; tagColor: string;
  tags?: Array<{ title: string; color: string; group?: string }>; courseCode?: string | null; slotIds?: string[]; dueAt: string;
  // CR deadline whose slot lookup matched no class slot (backend flag; absent = fine).
  slotWarning?: boolean | string; slot_warning?: boolean | string;
  place: string | null; createdBy: string; done: boolean; doneAt?: string | null;
};
export type StudentHubTaskTag = { id: number; scope: string; program?: string | null; semester?: number | null; section?: string | null; title: string; color: string; baseTitle?: string | null; deleted?: number };
export type StudentHubTasksData = { tasks: StudentHubTask[]; tags: StudentHubTaskTag[]; isAdmin: boolean; isOwner?: boolean; crSections?: CrSection[] };

// Cache key deliberately excludes slotIds: the slot list changes
// whenever the timetable does, and a key miss offline would blank
// the student's deadlines exactly when they need them.
function tasksCacheKey(program: string, semester: number, section: string | null, cacheId: string): string {
  return `studenthub_tasks_v2:${encodeURIComponent(cacheId || 'guest')}:${program}:${semester}:${section ?? ''}`;
}

export function loadCachedTasks(
  program: string,
  semester: number,
  section: string | null,
  cacheId = '',
): StudentHubTasksData | null {
  const cached = readCache<StudentHubTasksData>(tasksCacheKey(program, semester, section, cacheId));
  if (!cached || !Array.isArray(cached.tasks)) return null;
  return {
    tasks: cached.tasks,
    tags: cached.tags ?? [],
    isAdmin: Boolean(cached.isAdmin),
    isOwner: Boolean(cached.isOwner),
    crSections: cached.crSections ?? [],
  };
}

// Persist the tasks exactly as rendered (optimistic mutations
// included), so a reload straight after a delete/create/edit shows
// that state from cache instead of the pre-mutation snapshot until
// the fresh fetch lands. Owner-bound like the fetch cache write.
export function saveCachedTasks(
  program: string,
  semester: number,
  section: string | null,
  cacheId: string,
  data: StudentHubTasksData,
): void {
  if (!cacheId || isActiveAccountOwner(cacheId)) {
    writeCache(tasksCacheKey(program, semester, section, cacheId), data);
  }
}

export async function fetchStudentHubTasks(program: string, semester: number, section: string | null, cacheId = '', slotIds: string[] = []): Promise<StudentHubTasksData> {
  const query = new URLSearchParams({ program, semester: String(semester) });
  if (section) query.set('section', section);
  if (slotIds.length) query.set('slotIds', slotIds.join(','));
  try {
    const response = await fetch(`/api/studenthub/tasks?${query.toString()}`, { credentials: 'include' });
    const data = await parseJsonResponse<StudentHubTasksData>(response, 'Unable to load tasks');
    const normalized = { tasks: data.tasks ?? [], tags: data.tags ?? [], isAdmin: Boolean(data.isAdmin), isOwner: Boolean(data.isOwner), crSections: data.crSections ?? [] };
    if (!cacheId || isActiveAccountOwner(cacheId)) {
      writeCache(tasksCacheKey(program, semester, section, cacheId), normalized);
    }
    return normalized;
  } catch (error) {
    const cached = loadCachedTasks(program, semester, section, cacheId);
    if (cached) return cached;
    throw error;
  }
}
async function taskRequest(path: string, init: RequestInit, ownerId?: string) {
  const response = await fetch(path, {
    credentials: 'include',
    // Queue replay names its owner: if the session switched accounts
    // mid-replay the server rejects 409 owner_mismatch instead of
    // applying this account's queued work under the other account.
    headers: {
      'Content-Type': 'application/json',
      ...(ownerId ? { 'X-StudentHub-Owner-Id': ownerId } : {}),
    },
    ...init,
  });
  return parseJsonResponse<Record<string, unknown>>(response, 'Unable to save task');
}
export const createStudentHubTask = (body: Record<string, unknown>, ownerId?: string) => taskRequest('/api/studenthub/tasks', { method: 'POST', body: JSON.stringify(body) }, ownerId);
export const updateStudentHubTask = (id: number, body: Record<string, unknown>, ownerId?: string) => taskRequest(`/api/studenthub/tasks/${id}`, { method: 'PUT', body: JSON.stringify(body) }, ownerId);
export const deleteStudentHubTask = (id: number, ownerId?: string) => taskRequest(`/api/studenthub/tasks/${id}`, { method: 'DELETE' }, ownerId);
export const toggleStudentHubTaskDone = (id: number, done?: boolean, ownerId?: string) =>
  taskRequest(`/api/studenthub/tasks/${id}/done`, { method: 'POST', body: JSON.stringify(done === undefined ? {} : { done }) }, ownerId);

// --- Offline task queue -------------------------------------------------
// Mutations made with no internet wait here (per user) and replay on
// reconnect / next app load. See src/shared/offlineQueue.ts for the
// coalescing rules.

function taskQueueKey(userId: string): string {
  return `studenthub_task_queue_v1:${encodeURIComponent(userId)}`;
}

export function loadTaskQueue(userId: string): TaskQueueOp[] {
  const cached = readCache<unknown>(taskQueueKey(userId));
  return isValidTaskQueue(cached) ? cached : [];
}

export function enqueueTaskMutation(userId: string, op: TaskQueueOp): void {
  // Bind the entry to its owner: even if it is ever read from the
  // wrong queue, replay holds it for this account instead of
  // sending it under whoever is signed in then.
  writeCache(taskQueueKey(userId), enqueueTaskOp(loadTaskQueue(userId), { ...op, ownerId: userId }));
}

/** Move entries stamped for another account back to that owner's
 *  quarantined queue; they are held there, never sent or dropped. */
function holdForeignTaskOps(userId: string): void {
  const { mine, foreign } = partitionByOwner(loadTaskQueue(userId), userId);
  if (!foreign.length) return;
  writeCache(taskQueueKey(userId), mine);
  for (const op of foreign) {
    writeCache(taskQueueKey(op.ownerId!), enqueueTaskOp(loadTaskQueue(op.ownerId!), op));
  }
}

const replayInFlightByOwner = new Map<string, Promise<ReplayResult>>();

export function newClientOpId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `op-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

// Replays queued ops in order for ONE owner. Returns applied/dropped
// counts and the temp->real ID map. Stops at the first retryable
// failure — network, 5xx, and 401/408/429 exactly like the GPA queue
// — with that op and the rest still queued, so offline edits survive
// a session expiring and replay after re-login. Only a genuine
// rejection (other 4xx) drops its op. If the account switches
// mid-replay, replay stops before the next op: the rest stays in the
// owner's quarantined queue and never runs under the next account.
export function replayTaskQueue(userId: string): Promise<ReplayResult> {
  const existing = replayInFlightByOwner.get(userId);
  if (existing) return existing;
  const run = (async (): Promise<ReplayResult> => {
    if (!isActiveAccountOwner(userId)) {
      return { applied: 0, remaining: loadTaskQueue(userId), dropped: [], idMap: {} };
    }
    holdForeignTaskOps(userId);
    const lease = acquireReplayLease('tasks', userId);
    if (!lease) {
      // Another tab is replaying this queue and re-reads it each
      // round, so ops queued here are picked up there.
      return { applied: 0, remaining: loadTaskQueue(userId), dropped: [], idMap: {} };
    }
    try {
      return await replayTaskOps({
        load: () => loadTaskQueue(userId),
        save: (queue) => writeCache(taskQueueKey(userId), queue),
        shouldContinue: () => isActiveAccountOwner(userId) && lease.renew(),
        isRetryable: (error) => isOwnerMismatch(error)
          || isNetworkError(error)
          || isRetryableReplayStatus((error as { status?: number })?.status),
        apply: async (op) => {
          assertActiveAccountOwner(userId);
          if (op.kind === 'create') {
            // The queued clientOpId is the idempotency key: if the
            // first POST landed but its response was lost, the
            // replayed POST must return the same task, not create a
            // duplicate. On the wire the backend names it clientId
            // (8-128 chars of [A-Za-z0-9._:-]; newClientOpId's UUID
            // and fallback both fit).
            const body = op.clientOpId ? { ...op.body, clientId: op.clientOpId } : op.body;
            const res = await createStudentHubTask(body, userId) as { task?: StudentHubTask };
            // Server task reconciles edits/done folded in after a
            // lost first response (idempotent replay returns the
            // original task, not the edited body).
            return {
              realId: res.task?.id,
              serverTask: res.task as unknown as Record<string, unknown> | undefined,
            };
          }
          if (op.kind === 'update') await updateStudentHubTask(op.id, op.body, userId);
          else if (op.kind === 'delete') await deleteStudentHubTask(op.id, userId);
          else await toggleStudentHubTaskDone(op.id, op.done, userId);
          return undefined;
        },
      });
    } finally {
      lease.release();
    }
  })().finally(() => { replayInFlightByOwner.delete(userId); });
  replayInFlightByOwner.set(userId, run);
  return run;
}
// CR Section deadlines page list (past included). No cache: CR
// management is an online action; students read deadlines from the
// cached tasks response.
export async function fetchCrDeadlines(target: { program: string; semester: number; section: string }): Promise<{ tasks: StudentHubTask[]; tags: StudentHubTaskTag[] }> {
  const query = new URLSearchParams({ program: target.program, semester: String(target.semester), section: target.section });
  const response = await fetch(`/api/studenthub/cr/deadlines?${query.toString()}`, { credentials: 'include' });
  const data = await parseJsonResponse<{ tasks?: StudentHubTask[]; tags?: StudentHubTaskTag[] }>(response, 'Unable to load section deadlines');
  return { tasks: data.tasks ?? [], tags: data.tags ?? [] };
}
export const createStudentHubTaskTag = (body: Record<string, unknown>) => taskRequest('/api/studenthub/tasks/tags', { method: 'POST', body: JSON.stringify(body) });

export const updateStudentHubTaskTag = (body: Record<string, unknown>) => taskRequest('/api/studenthub/tasks/tags', { method: 'PUT', body: JSON.stringify(body) });
export const deleteStudentHubTaskTag = (body: Record<string, unknown>) => taskRequest('/api/studenthub/tasks/tags', { method: 'DELETE', body: JSON.stringify(body) });

export type { CrSection } from '@shared/crSections';
export { canonSection, isAppointed, crSectionLabel } from '@shared/crSections';

export interface CrApplication {
  program: string; semester: number; section: string | null;
  message: string | null; status: string; createdAt: string;
}
export interface CrStatus {
  crSections: CrSection[]; isOwner: boolean; application: CrApplication | null;
}

async function crRequest<T>(path: string, init: RequestInit, fallback: string): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  return parseJsonResponse<T>(response, fallback);
}

export async function fetchCrStatus(ownerId?: string): Promise<CrStatus> {
  const owner = ownerId ?? getActiveAccountOwner();
  if (!owner) throw new Error('Sign in to load CR status.');
  assertActiveAccountOwner(owner);
  // Owner-scoped cache: CR/owner state of account A must never render
  // under account B or a guest on a shared phone.
  const cacheKey = ownerScopedKey('studenthub_cr_status_v1', owner);
  try {
    const data = await crRequest<Partial<CrStatus>>('/api/studenthub/cr/status', {}, 'Unable to load CR status');
    assertActiveAccountOwner(owner);
    const status = {
      crSections: data.crSections ?? [],
      isOwner: Boolean(data.isOwner),
      application: data.application ?? null,
    };
    writeCache(cacheKey, status);
    return status;
  } catch (error) {
    if (isOwnerMismatch(error)) throw error;
    // Offline: this owner's last known CR/owner state keeps the
    // profile card and edit entries visible; server still enforces
    // on every write.
    const cached = readCache<CrStatus>(cacheKey);
    if (cached && Array.isArray(cached.crSections) && isActiveAccountOwner(owner)) return cached;
    throw error;
  }
}

export const applyForCr = async (message: string | undefined, screenshots: Blob[]) => {
  const form = new FormData();
  if (message?.trim()) form.set('message', message.trim());
  screenshots.forEach((shot, i) => form.append('screenshots', shot, `screenshot-${i + 1}.jpg`));
  const response = await fetch('/api/studenthub/cr/apply', {
    method: 'POST', credentials: 'include', body: form,
  });
  return parseJsonResponse<{ ok: boolean }>(response, 'Unable to send CR application');
};

export interface CourseSearchResult {
  code: string; name: string; aliases: string[];
}

// Preset-course search for CR forms ("oop" -> CSC241). Signed-in only.
export async function searchPresetCourses(q: string): Promise<CourseSearchResult[]> {
  const data = await crRequest<{ courses?: CourseSearchResult[] }>(
    `/api/studenthub/courses?q=${encodeURIComponent(q)}`, {}, 'Unable to search courses',
  );
  return (Array.isArray(data.courses) ? data.courses : [])
    .filter((course) => course?.code)
    .map((course) => ({
      code: String(course.code).toUpperCase(),
      name: String(course.name ?? course.code),
      aliases: Array.isArray(course.aliases) ? course.aliases : [],
    }));
}

export interface CrSlot {
  id: string; program: string; semester: number; section: string | null;
  courseCode: string; courseName: string; day: string;
  start: string; end: string; room: string; teacher: string; type: string;
}
export interface CrSlotInput {
  program: string; semester: number; section: string | null;
  courseCode: string; day: string; start: string; end: string;
  room: string; teacher: string; teacherId?: number | null; type: string;
}

export interface CrTeacher { id: number; name: string; designation: string | null; linked: boolean }
export async function fetchCrTeachers(course: string, q: string): Promise<CrTeacher[]> {
  const data = await crRequest<{ teachers?: CrTeacher[] }>(
    `/api/studenthub/cr/teachers?course=${encodeURIComponent(course)}&q=${encodeURIComponent(q)}`, {}, 'Unable to load teachers',
  );
  return Array.isArray(data.teachers) ? data.teachers : [];
}

export async function fetchCrSlots(target: { program: string; semester: number; section: string | null }): Promise<CrSlot[]> {
  const query = new URLSearchParams({ program: target.program, semester: String(target.semester) });
  if (target.section) query.set('section', target.section);
  const data = await crRequest<{ slots?: CrSlot[] }>(
    `/api/studenthub/cr/slots?${query.toString()}`, {}, 'Unable to load section timetable',
  );
  // Normalize defensively: one malformed slot row must never blank
  // the whole page.
  return (Array.isArray(data.slots) ? data.slots : []).map((slot) => ({
    id: String(slot?.id ?? ''),
    program: String(slot?.program ?? target.program),
    semester: Number(slot?.semester ?? target.semester),
    section: slot?.section ?? target.section,
    courseCode: String(slot?.courseCode ?? ''),
    courseName: String(slot?.courseName ?? slot?.courseCode ?? ''),
    day: String(slot?.day ?? ''),
    start: String(slot?.start ?? ''),
    end: String(slot?.end ?? ''),
    room: String(slot?.room ?? ''),
    teacher: String(slot?.teacher ?? ''),
    type: String(slot?.type ?? 'Lecture'),
  }));
}
export const createCrSlot = (input: CrSlotInput) =>
  crRequest<{ ok: boolean; id: string }>('/api/studenthub/cr/slots', { method: 'POST', body: JSON.stringify(input) }, 'Unable to add class');
export const updateCrSlot = (id: string, input: CrSlotInput) =>
  crRequest<{ ok: boolean }>(`/api/studenthub/cr/slots/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }, 'Unable to save class');
export const deleteCrSlot = (id: string) =>
  crRequest<{ ok: boolean }>(`/api/studenthub/cr/slots/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Unable to delete class');

export interface CrExamInput {
  program: string; semester: number; section: string | null;
  courseCode: string; date: string; start: string; end: string;
  rooms: string[]; teacher: string;
  originalCourseCode?: string; originalDate?: string;
  // Move destination is program/semester/section above; these name
  // where the exam currently lives (CR rights needed on both ends).
  originalProgram?: string; originalSemester?: number; originalSection?: string;
}
export const createCrExam = (input: CrExamInput) =>
  crRequest<{ ok: boolean }>('/api/studenthub/cr/exams', { method: 'POST', body: JSON.stringify(input) }, 'Unable to add exam');
export const updateCrExam = (input: CrExamInput) =>
  crRequest<{ ok: boolean }>('/api/studenthub/cr/exams', { method: 'PUT', body: JSON.stringify(input) }, 'Unable to save exam');
export const deleteCrExam = (input: { program: string; semester: number; section: string | null; courseCode: string; date: string }) =>
  crRequest<{ ok: boolean }>('/api/studenthub/cr/exams', { method: 'DELETE', body: JSON.stringify(input) }, 'Unable to delete exam');

export type { MakeupClass } from '@/types/studentHub';
export interface MakeupInput {
  program: string; semester: number; section: string | null;
  courseCode: string; date: string; start: string; end: string;
  room: string; teacher: string;
  type: 'Lecture' | 'Lab' | 'Hybrid'; note: string;
}
export async function fetchCrMakeup(target: { program: string; semester: number; section: string | null }): Promise<MakeupClass[]> {
  const query = new URLSearchParams({ program: target.program, semester: String(target.semester) });
  if (target.section) query.set('section', target.section);
  const data = await crRequest<{ makeupClasses?: MakeupClass[] }>(
    `/api/studenthub/cr/makeup?${query.toString()}`, {}, 'Unable to load makeup classes',
  );
  return normalizeMakeupClasses(data.makeupClasses).map((m) => ({
    ...m,
    program: m.program || target.program,
    semester: m.semester || target.semester,
    section: m.section ?? target.section,
  }));
}
export const createCrMakeup = (input: MakeupInput) =>
  crRequest<{ ok: boolean; id: string }>('/api/studenthub/cr/makeup', { method: 'POST', body: JSON.stringify(input) }, 'Unable to add makeup class');
export const updateCrMakeup = (id: string, input: MakeupInput) =>
  crRequest<{ ok: boolean }>(`/api/studenthub/cr/makeup/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }, 'Unable to save makeup class');
export const deleteCrMakeup = (id: string) =>
  crRequest<{ ok: boolean }>(`/api/studenthub/cr/makeup/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Unable to delete makeup class');

export type { ClassException } from '@/types/studentHub';
export interface ClassExceptionInput {
  program: string; semester: number; section: string | null;
  slotId: string; courseCode: string; day: string; start: string; end: string;
  type: 'cancelled' | 'online' | 'off';
  startDate: string; endDate: string | null; permanent: boolean;
  note: string; link: string;
}
export async function fetchCrClassExceptions(target: { program: string; semester: number; section: string | null }): Promise<ClassException[]> {
  const query = new URLSearchParams({ program: target.program, semester: String(target.semester) });
  if (target.section) query.set('section', target.section);
  const data = await crRequest<{ classExceptions?: ClassException[] }>(
    `/api/studenthub/cr/class-exceptions?${query.toString()}`, {}, 'Unable to load class changes',
  );
  return normalizeClassExceptions(data.classExceptions).map((e) => ({
    ...e,
    program: e.program || target.program,
    semester: e.semester || target.semester,
    section: e.section ?? target.section,
  }));
}
export const createCrClassException = (input: ClassExceptionInput) =>
  crRequest<{ ok: boolean; id: string }>('/api/studenthub/cr/class-exceptions', { method: 'POST', body: JSON.stringify(input) }, 'Unable to save class change');
export const updateCrClassException = (id: string, input: ClassExceptionInput) =>
  crRequest<{ ok: boolean }>(`/api/studenthub/cr/class-exceptions/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }, 'Unable to save class change');
export const deleteCrClassException = (id: string) =>
  crRequest<{ ok: boolean }>(`/api/studenthub/cr/class-exceptions/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Unable to delete class change');

export interface BulkClassExceptionInput {
  program: string; semester: number; section: string | null;
  scope: 'whole-day' | 'classes-off';
  type: 'cancelled' | 'online' | 'off';
  startDate: string; endDate: string | null; permanent: boolean;
  note: string; link: string;
}
export const createCrBulkClassException = (input: BulkClassExceptionInput) =>
  crRequest<{ ok: boolean; groupId: string; created: number; skipped: number }>(
    '/api/studenthub/cr/class-exceptions/bulk',
    { method: 'POST', body: JSON.stringify(input) },
    'Unable to save class change',
  );
export const deleteCrBulkClassException = (groupId: string) =>
  crRequest<{ ok: boolean; deleted: number }>(
    `/api/studenthub/cr/class-exceptions/bulk/${encodeURIComponent(groupId)}`,
    { method: 'DELETE' },
    'Unable to delete class change',
  );
