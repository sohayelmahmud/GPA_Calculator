import type { AuthUser } from '@/pages/Auth';
import type { AcademicProfile, SavedAcademicProfile, StudentHubSchedule } from '@/types/studentHub';
import { studentHubPrograms, studentHubSections } from '@/types/studentHub';

export const ACADEMIC_PROFILE_KEY = 'studenthub_academic_profile_v1';
export const INSTALL_DISMISSED_KEY = 'studenthub_install_dismissed_v1';
export const APP_INSTALLED_KEY = 'studenthub_app_installed_v1';
const DROPPED_COURSES_KEY = 'studenthub_dropped_courses_v1';
const SCHEDULE_CACHE_KEY = 'studenthub_schedule_v1';
const USER_ACADEMIC_PROFILE_KEY = 'studenthub_academic_profile_user_v1';
const USER_ACADEMIC_PROFILE_SYNC_KEY = 'studenthub_academic_profile_pending_sync_v1';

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

  if (!response.ok) {
    const serverError =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : '';
    throw new Error(serverError || `${fallbackMessage} (HTTP ${response.status})`);
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('The server response is invalid.');
  }

  return parsed as T;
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
): string {
  return `${SCHEDULE_CACHE_KEY}:${encodeURIComponent(program)}:${semester}:${encodeURIComponent(section ?? 'all')}`;
}

export function loadStudentHubSchedule(
  program: string,
  semester: number,
  section: string | null,
): StudentHubSchedule | null {
  try {
    const raw = localStorage.getItem(getStudentHubScheduleStorageKey(program, semester, section));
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
    return schedule as StudentHubSchedule;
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
): void {
  try {
    localStorage.setItem(
      getStudentHubScheduleStorageKey(program, semester, section),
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
    const section = profile.section;
    if (
      typeof profile.program !== 'string' ||
      !studentHubPrograms.some((program) => program === profile.program) ||
      typeof profile.semester !== 'number' ||
      !Number.isInteger(profile.semester) ||
      profile.semester < 1 ||
      profile.semester > 8 ||
      (section !== null &&
        (typeof section !== 'string' ||
          !studentHubSections.some((validSection) => validSection === section)))
    ) {
      return null;
    }

    return {
      program: profile.program,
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

export function setStoredFlag(key: string): void {
  try {
    localStorage.setItem(key, 'true');
  } catch (error) {
    console.error(`Unable to save ${key} in local storage:`, error);
  }
}

export async function fetchStudentHubSchedule(
  program: string,
  semester: number,
  section: string | null,
): Promise<StudentHubSchedule> {
  const response = await fetch(
    `/api/studenthub/schedule?program=${encodeURIComponent(program)}&semester=${semester}&section=${encodeURIComponent(section ?? '')}`,
  );
  const result = await parseJsonResponse<Partial<StudentHubSchedule>>(
    response,
    'Unable to load your timetable',
  );
  return { courses: result.courses ?? [], slots: result.slots ?? [] };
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
  const [hours, minutes] = value.split(':').map(Number);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return value;
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(
    new Date(2000, 0, 1, hours, minutes),
  );
}
