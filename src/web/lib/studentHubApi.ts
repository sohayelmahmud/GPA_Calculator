import type { AuthUser } from '@/pages/Auth';
import type {
  AcademicProfile,
  RoutineSectionChoice,
  SavedAcademicProfile,
  StudentHubAvailability,
  MakeupClass,
  StudentHubSchedule,
  StudentHubTab,
} from '@/types/studentHub';
import { isStudentHubTab } from '@/types/studentHub';
import type { CrSection } from '@shared/crSections';

export const ACADEMIC_PROFILE_KEY = 'studenthub_academic_profile_v1';
export const INSTALL_DISMISSED_KEY = 'studenthub_install_dismissed_v1';
export const APP_INSTALLED_KEY = 'studenthub_app_installed_v1';
const DROPPED_COURSES_KEY = 'studenthub_dropped_courses_v1';
const HIDDEN_COURSES_KEY = 'studenthub_hidden_courses_v1';
const SCHEDULE_CACHE_KEY = 'studenthub_schedule_v1';
const USER_ACADEMIC_PROFILE_KEY = 'studenthub_academic_profile_user_v1';
const USER_ACADEMIC_PROFILE_SYNC_KEY = 'studenthub_academic_profile_pending_sync_v1';
const TAB_BAR_STORAGE_KEY = 'studenthub_tab_bar_tabs_v1';
const LAST_TAB_STORAGE_KEY = 'studenthub_last_tab_v1';
const DEFAULT_TAB_BAR: StudentHubTab[] = ['Today', 'Timetable', 'You'];

export function loadStudentHubTabs(): StudentHubTab[] {
  try {
    const raw = localStorage.getItem(TAB_BAR_STORAGE_KEY);
    if (!raw) return DEFAULT_TAB_BAR;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_TAB_BAR;
    const middle = [...new Set(parsed.filter(isStudentHubTab))].filter((tab) => tab !== 'Today' && tab !== 'You');
    return ['Today', ...middle, 'You'];
  } catch (error) {
    console.error('Unable to load customized navigation tabs:', error);
    return DEFAULT_TAB_BAR;
  }
}

export function loadLastStudentHubTab(): StudentHubTab | null {
  try {
    const raw = sessionStorage.getItem(LAST_TAB_STORAGE_KEY);
    return isStudentHubTab(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function saveLastStudentHubTab(tab: StudentHubTab): void {
  try {
    sessionStorage.setItem(LAST_TAB_STORAGE_KEY, tab);
  } catch {
    // Session storage unavailable; back falls back to Today.
  }
}

export function saveStudentHubTabs(tabs: StudentHubTab[]): StudentHubTab[] {
  const middle = [...new Set(tabs.filter(isStudentHubTab))].filter((tab) => tab !== 'Today' && tab !== 'You');
  const normalized: StudentHubTab[] = ['Today', ...middle, 'You'];
  localStorage.setItem(TAB_BAR_STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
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

export async function fetchStudentHubAvailability(
  program?: string,
  semester?: number,
): Promise<StudentHubAvailability> {
  const query = new URLSearchParams();
  if (program) query.set('program', program);
  if (semester) query.set('semester', String(semester));
  const suffix = query.size ? `?${query.toString()}` : '';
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
  return {
    programs: result.programs ?? [],
    semesters: result.semesters ?? [],
    sectionChoices: normalizeSectionChoices(result.sectionChoices),
  };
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
    makeupClasses: Array.isArray(result.makeupClasses) ? result.makeupClasses : [],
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

export async function fetchStudentHubExams(
  program: string,
  semester: number,
  section: string | null,
): Promise<StudentHubExam[]> {
  const query = new URLSearchParams({ program, semester: String(semester) });
  if (section) query.set('section', section);
  const cacheKey = `studenthub_exams_${query.toString()}`;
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
  try { localStorage.setItem(cacheKey, JSON.stringify(result.exams ?? [])); } catch { /* ignore */ }
  return result.exams ?? [];
  } catch (error) {
    try { for (let i=0;i<localStorage.length;i++){const k=localStorage.key(i); if(k?.startsWith('studenthub_exams_')){const v=localStorage.getItem(k); if(v) return JSON.parse(v) as StudentHubExam[];}} } catch { /* ignore */ }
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

export async function fetchStudentHubPapers(codes: string[]): Promise<{
  papers: StudentHubPaper[];
  allCourses: StudentHubPaperCourse[];
}> {
  const query = new URLSearchParams({ codes: codes.join(',') });
  const cacheKey = `studenthub_papers_${codes.slice().sort().join(',')}`;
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
  try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch { /* ignore */ }
  return data;
  } catch (error) {
    try { const exact=localStorage.getItem(cacheKey); if(exact) return JSON.parse(exact); for (let i=0;i<localStorage.length;i++){const k=localStorage.key(i); if(k?.startsWith('studenthub_papers_')){const v=localStorage.getItem(k); if(v) return JSON.parse(v);}} } catch { /* ignore */ }
    throw error;
  }
}

export type StudentHubTask = {
  id: number; scope: 'section' | 'personal'; program: string | null; semester: number | null;
  section: string | null; title: string; tag: string; tagColor: string;
  tags?: Array<{ title: string; color: string; group?: string }>; courseCode?: string | null; slotIds?: string[]; dueAt: string;
  place: string | null; createdBy: string; done: boolean;
};
export type StudentHubTaskTag = { id: number; scope: string; program?: string | null; semester?: number | null; section?: string | null; title: string; color: string; baseTitle?: string | null; deleted?: number };
export type StudentHubTasksData = { tasks: StudentHubTask[]; tags: StudentHubTaskTag[]; isAdmin: boolean; isOwner?: boolean; crSections?: CrSection[] };

export async function fetchStudentHubTasks(program: string, semester: number, section: string | null, cacheId = '', slotIds: string[] = []): Promise<StudentHubTasksData> {
  const query = new URLSearchParams({ program, semester: String(semester) });
  if (section) query.set('section', section);
  if (slotIds.length) query.set('slotIds', slotIds.join(','));
  const cacheKey = `studenthub_tasks_${cacheId}_${query.toString()}`;
  try {
    const response = await fetch(`/api/studenthub/tasks?${query.toString()}`, { credentials: 'include' });
    const data = await parseJsonResponse<StudentHubTasksData>(response, 'Unable to load tasks');
    const normalized = { tasks: data.tasks ?? [], tags: data.tags ?? [], isAdmin: Boolean(data.isAdmin), isOwner: Boolean(data.isOwner), crSections: data.crSections ?? [] };
    try { localStorage.setItem(cacheKey, JSON.stringify(normalized)); } catch { /* ignore */ }
    return normalized;
  } catch (error) {
    try { const cached = localStorage.getItem(cacheKey); if (cached) return JSON.parse(cached) as StudentHubTasksData; } catch { /* ignore */ }
    throw error;
  }
}
async function taskRequest(path: string, init: RequestInit) {
  const response = await fetch(path, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  return parseJsonResponse<Record<string, unknown>>(response, 'Unable to save task');
}
export const createStudentHubTask = (body: Record<string, unknown>) => taskRequest('/api/studenthub/tasks', { method: 'POST', body: JSON.stringify(body) });
export const updateStudentHubTask = (id: number, body: Record<string, unknown>) => taskRequest(`/api/studenthub/tasks/${id}`, { method: 'PUT', body: JSON.stringify(body) });
export const deleteStudentHubTask = (id: number) => taskRequest(`/api/studenthub/tasks/${id}`, { method: 'DELETE' });
export const toggleStudentHubTaskDone = (id: number) => taskRequest(`/api/studenthub/tasks/${id}/done`, { method: 'POST', body: '{}' });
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

export async function fetchCrStatus(): Promise<CrStatus> {
  const data = await crRequest<Partial<CrStatus>>('/api/studenthub/cr/status', {}, 'Unable to load CR status');
  return {
    crSections: data.crSections ?? [],
    isOwner: Boolean(data.isOwner),
    application: data.application ?? null,
  };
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
  room: string; teacher: string; type: string;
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
}
export async function fetchCrMakeup(target: { program: string; semester: number; section: string | null }): Promise<MakeupClass[]> {
  const query = new URLSearchParams({ program: target.program, semester: String(target.semester) });
  if (target.section) query.set('section', target.section);
  const data = await crRequest<{ makeupClasses?: MakeupClass[] }>(
    `/api/studenthub/cr/makeup?${query.toString()}`, {}, 'Unable to load makeup classes',
  );
  return (Array.isArray(data.makeupClasses) ? data.makeupClasses : []).map((m) => ({
    id: String(m?.id ?? ''),
    program: String(m?.program ?? target.program),
    semester: Number(m?.semester ?? target.semester),
    section: m?.section ?? target.section,
    courseCode: String(m?.courseCode ?? ''),
    courseName: String(m?.courseName ?? m?.courseCode ?? ''),
    date: String(m?.date ?? ''),
    start: String(m?.start ?? ''),
    end: String(m?.end ?? ''),
    room: String(m?.room ?? ''),
    teacher: String(m?.teacher ?? ''),
  }));
}
export const createCrMakeup = (input: MakeupInput) =>
  crRequest<{ ok: boolean; id: string }>('/api/studenthub/cr/makeup', { method: 'POST', body: JSON.stringify(input) }, 'Unable to add makeup class');
export const updateCrMakeup = (id: string, input: MakeupInput) =>
  crRequest<{ ok: boolean }>(`/api/studenthub/cr/makeup/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }, 'Unable to save makeup class');
export const deleteCrMakeup = (id: string) =>
  crRequest<{ ok: boolean }>(`/api/studenthub/cr/makeup/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Unable to delete makeup class');
