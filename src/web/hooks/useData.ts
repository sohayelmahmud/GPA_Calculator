import { useCallback, useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  DEFAULT_GRADE_SCALE,
  type AppData,
  type Course,
  type GradeScaleEntry,
  type GradingScheme,
  type PreviousSemester,
} from '@shared/types';

const GUEST_STORAGE_KEY = 'gpa_calc_guest_v1';
const userCacheKey = (userId: string) => `gpa_calc_user_${userId}`;
const userQueueKey = (userId: string) => `gpa_calc_queue_${userId}`;
const ACTIVE_SEMESTER_KEY = 'gpa_calc_active_semester_v1';

type ProgramCourse = {
  code: string;
  name: string;
  credits: number;
  has_lab: boolean;
  theory_credits: number;
  lab_credits: number;
  scheme?: GradingScheme;
};

function chooseSemester(data: AppData, courses: ProgramCourse[], semesterNumber: number) {
  const namePattern = new RegExp(`^(?:semester|sem)\\s*0?${semesterNumber}$`, 'i');
  const named = data.semesters.find((semester) => namePattern.test(semester.name.trim()));
  if (named) return named.id;
  const codes = new Set(courses.map((course) => course.code.trim().toUpperCase()));
  const names = new Set(courses.map((course) => course.name.trim().toUpperCase()));
  const matchedCourse = data.courses.find((course) =>
    codes.has((course.code ?? '').trim().toUpperCase()) ||
    codes.has(course.name.trim().toUpperCase()) ||
    names.has(course.name.trim().toUpperCase()),
  );
  return matchedCourse?.semester_id ?? null;
}

function selectSemester(id: string, userId: string | null) {
  try {
    // Same per-owner key Dashboard reads (M15).
    localStorage.setItem(`${ACTIVE_SEMESTER_KEY}_${userId ?? 'guest'}`, id);
    window.dispatchEvent(new CustomEvent('gpa:semester-selected', { detail: id }));
  } catch (error) {
    console.error('Unable to save selected GPA semester:', error);
  }
}

interface QueuedOp {
  id: string;
  path: string;
  method: string;
  body?: string;
  ownerId?: string;
}

function buildDefaultScale(): GradeScaleEntry[] {
  return DEFAULT_GRADE_SCALE.map((entry, idx) => ({
    id: `default-${idx}`,
    user_id: '',
    min_percent: entry.min_percent,
    grade_point: entry.grade_point,
    letter: entry.letter,
  }));
}

function createEmptyData(): AppData {
  return {
    semesters: [],
    courses: [],
    marks: [],
    gradeScale: buildDefaultScale(),
    previousSemesters: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

// Drop malformed elements instead of white-screening the GPA tab on
// every load: one bad stored record must not lock a student out.
function normalizeAppData(raw: string | null): AppData | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AppData>;
    const semesters = (Array.isArray(parsed.semesters) ? parsed.semesters : []).filter(
      (semester) => isRecord(semester) && typeof semester.id === 'string' && typeof semester.name === 'string',
    );
    const courses = (Array.isArray(parsed.courses) ? parsed.courses : []).filter(
      (course) =>
        isRecord(course)
        && typeof course.id === 'string'
        && typeof course.semester_id === 'string'
        && typeof course.name === 'string'
        && isFiniteNumber(course.credits)
        && isRecord(course.scheme)
        && isRecord(course.scheme.theory),
    );
    const marks = (Array.isArray(parsed.marks) ? parsed.marks : []).filter(
      (mark) =>
        isRecord(mark)
        && typeof mark.id === 'string'
        && typeof mark.course_id === 'string'
        && isFiniteNumber(mark.max)
        && (mark.obtained === null || isFiniteNumber(mark.obtained)),
    );
    const gradeScale = (Array.isArray(parsed.gradeScale) ? parsed.gradeScale : []).filter(
      (entry) =>
        isRecord(entry)
        && isFiniteNumber(entry.min_percent)
        && isFiniteNumber(entry.grade_point)
        && typeof entry.letter === 'string',
    );
    const previousSemesters = (Array.isArray(parsed.previousSemesters) ? parsed.previousSemesters : []).filter(
      (entry) =>
        isRecord(entry)
        && typeof entry.id === 'string'
        && isFiniteNumber(entry.credits)
        && isFiniteNumber(entry.sgpa),
    );
    return {
      semesters,
      courses,
      marks,
      gradeScale: gradeScale.length > 0 ? gradeScale : buildDefaultScale(),
      previousSemesters,
    };
  } catch {
    return null;
  }
}

export function loadGuestData(): AppData {
  try {
    return normalizeAppData(localStorage.getItem(GUEST_STORAGE_KEY)) ?? createEmptyData();
  } catch {
    return createEmptyData();
  }
}

export function clearGuestData() {
  try {
    localStorage.removeItem(GUEST_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function clearUserOfflineData(userId: string) {
  try {
    localStorage.removeItem(userCacheKey(userId));
    localStorage.removeItem(userQueueKey(userId));
  } catch {
    // ignore storage errors
  }
}

function loadUserCache(userId: string): AppData | null {
  try {
    return normalizeAppData(localStorage.getItem(userCacheKey(userId)));
  } catch {
    return null;
  }
}

function saveUserCache(userId: string, data: AppData) {
  try {
    localStorage.setItem(userCacheKey(userId), JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

function loadQueue(userId: string): QueuedOp[] {
  try {
    const raw = localStorage.getItem(userQueueKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveQueue(userId: string, queue: QueuedOp[]) {
  try {
    if (queue.length === 0) {
      localStorage.removeItem(userQueueKey(userId));
    } else {
      localStorage.setItem(userQueueKey(userId), JSON.stringify(queue));
    }
  } catch {
    // ignore storage errors
  }
}

export function hasGuestData(): boolean {
  const g = loadGuestData();
  return g.semesters.length > 0 || g.courses.length > 0 || g.previousSemesters.length > 0;
}

async function apiRequest(path: string, options: RequestInit = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string; code?: string } | null;
    const err = new Error(body?.error || 'Request failed') as Error & { status?: number; code?: string };
    err.status = response.status;
    err.code = body?.code;
    throw err;
  }
  return response.status === 204 ? null : response.json();
}

export function useData(userId: string | null) {
  const isAuthenticated = Boolean(userId);
  const [data, setData] = useState<AppData>(() =>
    userId ? loadUserCache(userId) ?? createEmptyData() : loadGuestData(),
  );
  const canPersistGuest = useRef(!isAuthenticated);
  // Per-owner flush state: one global flag let account A's flush
  // make account B skip flushing (and skip the server snapshot).
  const syncingByOwnerRef = useRef(new Map<string, Promise<void>>());
  // Which owner the current `data` belongs to ('guest' or a userId).
  // On login/logout/account-switch, `data` still holds the previous
  // owner's blob for one render; without this guard the persist effect
  // would save it into the new owner's cache.
  const dataOwnerRef = useRef<string>(userId ?? 'guest');
  // Serialise mutations so they reach the server in edit order (M12),
  // and count them so a stale refetch cannot overwrite newer edits (M13).
  const mutationChainRef = useRef<Promise<void>>(Promise.resolve());
  const mutationCountRef = useRef(0);
  const dataRef = useRef(data);
  dataRef.current = data;
  // Session owner right now. Queued/in-flight edits belong to the user
  // who made them; if the account switches before they send, they must
  // wait in that user's queue instead of executing under the new
  // session (H4).
  const currentUserRef = useRef<string | null>(userId);
  currentUserRef.current = userId;

  const enqueueOp = useCallback((uid: string, op: Omit<QueuedOp, 'id' | 'ownerId'>) => {
    const current = loadQueue(uid);
    // Bind the entry to its owner (see task/plan queues).
    current.push({ id: uuidv4(), ...op, ownerId: uid });
    saveQueue(uid, current);
  }, []);

  const flushQueue = useCallback((uid: string): Promise<void> => {
    const existing = syncingByOwnerRef.current.get(uid);
    if (existing) return existing;
    const run = (async () => {
      // Entries stamped for another account return to that owner's
      // quarantined queue — held, never sent under this account.
      const foreign = loadQueue(uid).filter((op) => op.ownerId && op.ownerId !== uid);
      if (foreign.length) {
        saveQueue(uid, loadQueue(uid).filter((op) => !op.ownerId || op.ownerId === uid));
        for (const op of foreign) saveQueue(op.ownerId!, [...loadQueue(op.ownerId!), op]);
      }
      while (true) {
        const current = loadQueue(uid);
        if (current.length === 0) break;
        const next = current[0];
        // Account switched mid-flush: stop, ops stay in owner's
        // quarantined queue and never send under the new session.
        if (currentUserRef.current !== uid) break;
        try {
          await apiRequest(next.path, {
            method: next.method,
            // Name the queue owner: a session that switched accounts
            // gets 409 owner_mismatch, nothing applied cross-account.
            headers: { 'X-StudentHub-Owner-Id': uid },
            ...(next.body !== undefined ? { body: next.body } : {}),
          });
          // Remove only the synced op from a fresh load, so edits
          // queued during the flush survive.
          saveQueue(uid, loadQueue(uid).filter((item) => item.id !== next.id));
        } catch (err: unknown) {
          const status = (err as { status?: number })?.status;
          if ((err as { code?: string })?.code === 'owner_mismatch') {
            // Belongs to another account: keep it quarantined for
            // its owner, never drop it as a genuine 4xx.
            break;
          } else if (status && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429) {
            // Drop invalid 4xx request (e.g., already deleted) so queue isn't blocked.
            // 401 (session expired), 408 and 429 are retryable: keep them queued
            // so edits survive until the user signs in again / limit clears.
            saveQueue(uid, loadQueue(uid).filter((item) => item.id !== next.id));
          } else {
            // Network still offline or 401/5xx: stop and retry later
            break;
          }
        }
      }
    })().finally(() => { syncingByOwnerRef.current.delete(uid); });
    syncingByOwnerRef.current.set(uid, run);
    return run;
  }, []);

  const sendOrQueue = useCallback(
    (uid: string, path: string, method: string, bodyObj?: unknown) => {
      mutationCountRef.current += 1;
      const body = bodyObj !== undefined ? JSON.stringify(bodyObj) : undefined;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueOp(uid, { path, method, body });
        return;
      }

      // If previous offline ops exist, preserve order by queueing behind them
      if (loadQueue(uid).length > 0) {
        enqueueOp(uid, { path, method, body });
        void flushQueue(uid);
        return;
      }

      mutationChainRef.current = mutationChainRef.current.then(async () => {
        // Account switched while this edit waited its turn: park it in
        // the owner's queue instead of sending under the new session.
        if (currentUserRef.current !== uid) {
          enqueueOp(uid, { path, method, body });
          return;
        }
        // An earlier chained edit failed retryably and is queued:
        // queue behind it instead of overtaking (M13).
        if (loadQueue(uid).length > 0) {
          enqueueOp(uid, { path, method, body });
          return;
        }
        await apiRequest(path, {
          method,
          ...(body !== undefined ? { body } : {}),
        }).catch((err: unknown) => {
        const status = (err as { status?: number })?.status;
        // Queue retryable failures instead of silently dropping the edit:
        // offline/network, 5xx, 401 (session expired — retry after sign-in),
        // 408 timeout, 429 rate-limited.
        if (!status || status >= 500 || status === 401 || status === 408 || status === 429) {
          enqueueOp(uid, { path, method, body });
        } else {
          console.error('Edit rejected by server and not queued:', status, method, path);
        }
        });
      });
    },
    [enqueueOp, flushQueue],
  );

  // Sync guest changes or cache logged-in user changes to localStorage
  useEffect(() => {
    if (dataOwnerRef.current !== (userId ?? 'guest')) return;
    if (!userId) {
      if (!canPersistGuest.current) return;
      try {
        localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(data));
      } catch {
        // ignore storage errors
      }
      return;
    }
    saveUserCache(userId, data);
  }, [data, userId]);

  // Guest data in another tab: adopt its changes instead of letting
  // this tab's stale blob overwrite them on the next edit.
  useEffect(() => {
    if (userId) return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== GUEST_STORAGE_KEY) return;
      dataOwnerRef.current = 'guest';
      setData(loadGuestData());
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [userId]);

  // Load cloud data on login (after flushing pending offline ops), or guest data on logout
  useEffect(() => {
    if (!userId) {
      dataOwnerRef.current = 'guest';
      setData(loadGuestData());
      canPersistGuest.current = true;
      return;
    }

    dataOwnerRef.current = userId;
    canPersistGuest.current = false;
    const cached = loadUserCache(userId);
    // Always replace: on cache miss the previous owner's data must not
    // stay on screen or get persisted into this user's cache (H3).
    setData(cached ?? createEmptyData());

    let cancelled = false;
    const syncAndFetch = async () => {
      await flushQueue(userId);
      const mutationsAtFetchStart = mutationCountRef.current;
      try {
        const response = await fetch('/api/data', { credentials: 'include' });
        if (!response.ok) throw new Error('Unable to load data');
        const appData = (await response.json()) as AppData;
        // Skip a snapshot that predates edits made while it was in
        // flight, or that belongs to an account no longer signed in.
        if (!cancelled && currentUserRef.current === userId && loadQueue(userId).length === 0 && mutationCountRef.current === mutationsAtFetchStart) {
          setData(appData);
          saveUserCache(userId, appData);
        }
      } catch {
        // Offline: keep cached user data if present
        if (!cancelled && !cached) {
          setData(createEmptyData());
        }
      }
    };

    void syncAndFetch();

    const handleOnline = () => {
      void syncAndFetch();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
  }, [userId, flushQueue]);

  const addSemester = useCallback(
    (name: string) => {
      const id = uuidv4();
      setData((d) => ({
        ...d,
        semesters: [...d.semesters, { id, user_id: '', name, sort_order: d.semesters.length }],
      }));
      if (userId) {
        sendOrQueue(userId, '/api/semesters', 'POST', { id, name });
      }
      return id;
    },
    [userId, sendOrQueue],
  );

  const updateSemester = useCallback(
    (id: string, name: string) => {
      setData((d) => ({
        ...d,
        semesters: d.semesters.map((semester) =>
          semester.id === id ? { ...semester, name } : semester,
        ),
      }));
      if (userId) {
        sendOrQueue(userId, `/api/semesters/${encodeURIComponent(id)}`, 'PUT', { name });
      }
    },
    [userId, sendOrQueue],
  );

  const reorderSemesters = useCallback(
    (ids: string[]) => {
      setData((d) => {
        const byId = new Map(d.semesters.map((semester) => [semester.id, semester]));
        const ordered = ids.map((id) => byId.get(id)).filter(Boolean) as typeof d.semesters;
        const rest = d.semesters.filter((semester) => !ids.includes(semester.id));
        return {
          ...d,
          semesters: [...ordered, ...rest].map((semester, index) => ({ ...semester, sort_order: index })),
        };
      });
      if (userId) {
        ids.forEach((id, index) => {
          sendOrQueue(userId, `/api/semesters/${encodeURIComponent(id)}`, 'PUT', { sort_order: index });
        });
      }
    },
    [userId, sendOrQueue],
  );

  const deleteSemester = useCallback(
    (id: string) => {
      setData((d) => {
        const courseIds = d.courses
          .filter((course) => course.semester_id === id)
          .map((course) => course.id);
        return {
          ...d,
          semesters: d.semesters.filter((semester) => semester.id !== id),
          courses: d.courses.filter((course) => course.semester_id !== id),
          marks: d.marks.filter((mark) => !courseIds.includes(mark.course_id)),
        };
      });
      if (userId) {
        sendOrQueue(userId, `/api/semesters/${encodeURIComponent(id)}`, 'DELETE');
      }
    },
    [userId, sendOrQueue],
  );

  const addCourse = useCallback(
    (
      semesterId: string,
      name: string,
      credits: number,
      hasLab: boolean,
      theoryCredits: number | null,
      labCredits: number | null,
      scheme: GradingScheme,
    ) => {
      const id = uuidv4();
      setData((d) => ({
        ...d,
        courses: [
          ...d.courses,
          {
            id,
            user_id: '',
            semester_id: semesterId,
            name,
            credits,
            has_lab: hasLab,
            theory_credits: theoryCredits,
            lab_credits: labCredits,
            scheme,
          },
        ],
      }));
      if (userId) {
        sendOrQueue(userId, '/api/courses', 'POST', {
          id,
          semester_id: semesterId,
          name,
          credits,
          has_lab: hasLab,
          theory_credits: theoryCredits,
          lab_credits: labCredits,
          scheme,
        });
      }
    },
    [userId, sendOrQueue],
  );

  const updateCourse = useCallback(
    (
      id: string,
      updates: {
        name?: string;
        credits?: number;
        has_lab?: boolean;
        theory_credits?: number | null;
        lab_credits?: number | null;
        scheme?: GradingScheme;
      },
    ) => {
      setData((d) => ({
        ...d,
        courses: d.courses.map((course) =>
          course.id === id ? { ...course, ...updates } : course,
        ),
      }));
      if (userId) {
        sendOrQueue(userId, `/api/courses/${encodeURIComponent(id)}`, 'PUT', updates);
      }
    },
    [userId, sendOrQueue],
  );

  const deleteCourse = useCallback(
    (id: string) => {
      setData((d) => ({
        ...d,
        courses: d.courses.filter((course) => course.id !== id),
        marks: d.marks.filter((mark) => mark.course_id !== id),
      }));
      if (userId) {
        sendOrQueue(userId, `/api/courses/${encodeURIComponent(id)}`, 'DELETE');
      }
    },
    [userId, sendOrQueue],
  );

  const addMark = useCallback(
    (
      courseId: string,
      part: 'theory' | 'lab',
      kind: 'assignment' | 'quiz' | 'mid' | 'final',
      label: string | null,
      max: number,
      obtained?: number | null,
    ) => {
      const id = uuidv4();
      setData((d) => ({
        ...d,
        marks: [
          ...d.marks,
          {
            id,
            user_id: '',
            course_id: courseId,
            part,
            kind,
            label,
            obtained: obtained ?? null,
            max,
            sort_order: d.marks.filter(
              (mark) => mark.course_id === courseId && mark.part === part && mark.kind === kind,
            ).length,
          },
        ],
      }));
      if (userId) {
        sendOrQueue(userId, '/api/marks', 'POST', {
          id,
          course_id: courseId,
          part,
          kind,
          label,
          obtained: obtained ?? null,
          max,
        });
      }
    },
    [userId, sendOrQueue],
  );

  const updateMark = useCallback(
    (id: string, updates: { label?: string | null; obtained?: number | null; max?: number }) => {
      setData((d) => ({
        ...d,
        marks: d.marks.map((mark) => (mark.id === id ? { ...mark, ...updates } : mark)),
      }));
      if (userId) {
        sendOrQueue(userId, `/api/marks/${encodeURIComponent(id)}`, 'PUT', updates);
      }
    },
    [userId, sendOrQueue],
  );

  const deleteMark = useCallback(
    (id: string) => {
      setData((d) => ({
        ...d,
        marks: d.marks.filter((mark) => mark.id !== id),
      }));
      if (userId) {
        sendOrQueue(userId, `/api/marks/${encodeURIComponent(id)}`, 'DELETE');
      }
    },
    [userId, sendOrQueue],
  );

  const updateGradeScale = useCallback(
    (scale: Omit<GradeScaleEntry, 'id' | 'user_id'>[]) => {
      setData((d) => ({
        ...d,
        gradeScale: scale.map((entry) => ({ ...entry, id: uuidv4(), user_id: '' })),
      }));
      if (userId) {
        sendOrQueue(userId, '/api/grade-scale', 'PUT', scale);
      }
    },
    [userId, sendOrQueue],
  );

  const resetGradeScale = useCallback(() => {
    setData((d) => ({
      ...d,
      gradeScale: buildDefaultScale(),
    }));
    if (userId) {
      sendOrQueue(userId, '/api/grade-scale', 'DELETE');
    }
  }, [userId, sendOrQueue]);

  const resetData = useCallback(() => {
    if (!userId) {
      clearGuestData();
    } else {
      clearUserOfflineData(userId);
    }
    setData(createEmptyData());
  }, [userId]);

  const ensureProgramSemester = useCallback(async (program: string, semesterNumber: number) => {
    if (userId) {
      const response = await apiRequest('/api/semesters/ensure-program', {
        method: 'POST',
        body: JSON.stringify({ program, semester: semesterNumber }),
      }) as { semesterId: string | null };
      if (!response.semesterId) return;
      selectSemester(response.semesterId, userId);
      await mutationChainRef.current;
      await flushQueue(userId);
      const refreshed = await apiRequest('/api/data') as AppData;
      if (loadQueue(userId).length === 0) {
        setData(refreshed);
        saveUserCache(userId, refreshed);
      }
      return;
    }

    const response = await fetch(
      `/api/studenthub/schedule?program=${encodeURIComponent(program)}&semester=${semesterNumber}`,
    );
    if (!response.ok) throw new Error('Unable to load program course template');
    const result = await response.json() as { courses: ProgramCourse[] };
    // Current state, not storage: a quota-failed persist would
    // otherwise discard newer work.
    const currentData = dataRef.current;
    const existingId = chooseSemester(currentData, result.courses, semesterNumber);
    if (existingId) {
      selectSemester(existingId, userId);
      return;
    }
    if (result.courses.length === 0) return;

    const semesterId = uuidv4();
    const newCourses: Course[] = result.courses.map((course) => ({
      id: uuidv4(),
      user_id: '',
      semester_id: semesterId,
      code: course.code,
      name: course.name,
      credits: course.credits,
      has_lab: course.has_lab,
      theory_credits: course.theory_credits,
      lab_credits: course.lab_credits,
      scheme: course.scheme ?? {
        theory: { assignment: 10, quiz: 15, mid: 25, final: 50 },
        ...(course.has_lab ? { lab: { assignment: 25, quiz: 0, mid: 25, final: 50 } } : {}),
      },
    }));
    const nextData = {
      ...currentData,
      semesters: [
        ...currentData.semesters,
        { id: semesterId, user_id: '', name: `Semester ${semesterNumber}`, sort_order: currentData.semesters.length },
      ],
      courses: [...currentData.courses, ...newCourses],
    };
    setData(nextData);
    selectSemester(semesterId, userId);
  }, [userId, flushQueue]);

  const updatePreviousSemesters = useCallback(
    (previousSemesters: PreviousSemester[]) => {
      setData((d) => ({ ...d, previousSemesters }));
      if (userId) {
        sendOrQueue(userId, '/api/previous-semesters', 'PUT', previousSemesters);
      }
    },
    [userId, sendOrQueue],
  );

  // Re-pull the signed-in account's GPA data (e.g. after an explicit
  // guest merge added semesters server-side).
  const refreshData = useCallback(async () => {
    const uid = currentUserRef.current;
    if (!uid) return;
    await flushQueue(uid);
    if (currentUserRef.current !== uid || loadQueue(uid).length > 0) return;
    const appData = await apiRequest('/api/data') as AppData;
    if (currentUserRef.current !== uid) return;
    dataOwnerRef.current = uid;
    setData(appData);
    saveUserCache(uid, appData);
  }, [flushQueue]);

  return {
    data,
    refreshData,
    addSemester,
    updateSemester,
    reorderSemesters,
    deleteSemester,
    addCourse,
    updateCourse,
    deleteCourse,
    addMark,
    updateMark,
    deleteMark,
    updateGradeScale,
    resetGradeScale,
    resetData,
    ensureProgramSemester,
    updatePreviousSemesters,
  };
}