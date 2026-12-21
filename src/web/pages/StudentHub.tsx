import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { homeTapDelta, settingsFromSearch, tabForHistoryEntry, tabHistoryMode } from '@shared/backNavigation';
import { localDateString, weekdayOfDate } from '@shared/makeup';
import { applyClassExceptions, isHeroEligible } from '@shared/classExceptions';
import { applyQueuedOps } from '@shared/offlineQueue';
import type { AuthUser } from '@shared/types';
import type { AppData, GradeScaleEntry } from '@shared/types';
import BottomNavBar from '@/components/nav/BottomNavBar';
import type { NavDefaults } from '@shared/navTabs';
import { destinationForTab, pairDefaultFor, pairLevelFor, type PairToggleMode } from '@shared/secondaryNav';
import PapersPage, { loadRecentPapers, rememberRecentPaper } from '@/components/papers/PapersPage';
import TasksPage from '@/components/tasks/TasksPage';
import StudyPlansPage from '@/components/study/StudyPlansPage';
import PaperViewer from '@/components/papers/PaperViewer';
import FloatingInstallToast from '@/components/install/FloatingInstallToast';
import OnboardingTour from '@/components/onboarding/OnboardingTour';
import TimetableTab from '@/components/schedule/TimetableTab';
import TodayTab from '@/components/schedule/TodayTab';
import YouTab from '@/components/you/YouTab';
import ErrorBoundary from '@/components/shared/ErrorBoundary';
import type { StudentHubExam } from '@/lib/studentHubApi';
import {
  APP_INSTALLED_KEY,
  cacheStudentHubSchedule,
  fetchRemovedCourseCodes,
  fetchStudentHubExams,
  fetchStudentHubPapers,
  fetchStudentHubTasks,
  createStudentHubTask,
  updateStudentHubTask,
  deleteStudentHubTask,
  toggleStudentHubTaskDone,
  createStudentHubTaskTag,
  updateStudentHubTaskTag,
  deleteStudentHubTaskTag,
  type StudentHubTask,
  type StudentHubTaskTag,
  type StudentHubPaper,
  type StudentHubPaperCourse,
  fetchStudentHubSchedule,
  getDroppedCoursesStorageKey,
  getHiddenCoursesStorageKey,
  fetchHiddenCourseCodes,
  fetchPreferences,
  updatePreferences,
  hasPendingNavTabsSync,
  setPendingNavTabsSync,
  loadStudentHubTabsOwner,
  loadOnboardingSeen, loadOnboardingOwner, saveOnboardingSeen, syncOnboardingSeen,
  loadActiveSemesterId, saveActiveSemesterId, syncActiveSemesterId,
  hasPendingPreferenceSync,
  updateHiddenCourseCodes,
  getStoredFlag,
  installPromptStore,
  hasPendingAcademicProfileSync,
  hasPendingDroppedCourseSync,
  INSTALL_DISMISSED_KEY,
  loadDroppedCourseCodes,
  loadAcademicProfile,
  loadStudentHubSchedule,
  loadLastStudentHubTab,
  loadStudentHubTabs,
  loadNavDefaults,
  saveNavDefaults,
  migrateLegacyDroppedCourseCodes,
  resetRoutineOverrides,
  saveDroppedCourseCodes,
  saveAcademicProfileForUser,
  saveAcademicProfileLocally,
  saveRoutineOverride,
  saveLastStudentHubTab,
  saveStudentHubTabs,
  setPendingAcademicProfileSync,
  setPendingDroppedCourseSync,
  setStoredFlag,
  fetchStudentHubAvailability,
  loadCachedExams,
  loadCachedPapers,
  loadCachedTasks,
  loadTaskQueue,
  enqueueTaskMutation,
  replayTaskQueue,
  isNetworkError,
  updateRemovedCourseCodes,
  updateAcademicProfile,
  fetchCrStatus,
  applyForCr,
  type CrApplication,
  type CrSection,
} from '@/lib/studentHubApi';
import { loadMode, loadTheme, saveMode, saveTheme, loadThemeOwner, saveThemeOwner, hasPendingThemeSync, setPendingThemeSync, THEME_CHANGE_EVENT } from '@/lib/theme';
import type {
  BeforeInstallPromptEvent,
  RoutineSectionChoice,
  RoutineSlot,
  SavedAcademicProfile,
  StudentHubSchedule,
  StudentHubTab,
} from '@/types/studentHub';
import {
  NULL_SECTION_SELECTION,
  isStudentHubTab,
  studentHubWeekDays,
} from '@/types/studentHub';

export type { StudentHubTab } from '@/types/studentHub';
export { default as StudentHubNavigation } from '@/components/nav/BottomNavBar';

// Avoid duplicating semester prefix when section already starts with it (e.g., "2B" in semester 2)
function formatProfileLine(program: string, semester: number, section: string | null | undefined): string {
  const cleanSection = section?.trim().toUpperCase() || '';
  if (!cleanSection) return `${program}-${semester}`;
  const suffix = cleanSection.startsWith(String(semester)) ? cleanSection : `${semester}${cleanSection}`;
  return `${program}-${suffix}`;
}

export default function StudentHub({
  user,
  data,
  updateGradeScale,
  resetGradeScale,
  onLogout,
  onUserUpdated,
  onProgramSemesterSelect,
}: {
  user: AuthUser | null;
  data: AppData;
  updateGradeScale: (scale: Omit<GradeScaleEntry, 'id' | 'user_id'>[]) => void;
  resetGradeScale: () => void;
  onLogout: () => void;
  onUserUpdated: (user: AuthUser) => void;
  onProgramSemesterSelect: (program: string, semester: number) => Promise<void>;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const routeState = location.state && typeof location.state === 'object'
    ? location.state as Record<string, unknown>
    : {};
  const requestedTab = routeState.activeTab;
  const requestedYouSubpage = routeState.studentHubYouPage;
  const isYouSubpage =
    requestedYouSubpage === 'teachers'
    || requestedYouSubpage === 'courses'
    || requestedYouSubpage === 'settings'
    || settingsFromSearch(location.search).page !== null;
  const [activeTab, setActiveTab] = useState<StudentHubTab>(
    () => isYouSubpage ? 'You' : isStudentHubTab(requestedTab) ? requestedTab : loadLastStudentHubTab() ?? 'Today',
  );
  const [navigationTabs, setNavigationTabs] = useState<StudentHubTab[]>(loadStudentHubTabs);
  const [navDefaults, setNavDefaults] = useState<NavDefaults>(loadNavDefaults);
  useEffect(() => { if (activeTab !== 'Gpa') saveLastStudentHubTab(activeTab); }, [activeTab]);
  // GPA is a movable navbar slot but a route page: a stale
  // 'Gpa' tab state (refresh/deep link) lands on /gpa, not blank.
  // Level follows the chosen default; BottomNavBar seeds the
  // default below when GPA is the upper page.
  useEffect(() => {
    if (activeTab === 'Gpa') {
      navigate('/gpa', {
        replace: true,
        state: { activeTab: 'Gpa', pairLevel: pairLevelFor('gpa', navDefaults), pairBase: null },
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, navigate]);

  // Phone back-button rules: Home (Today) is the bottom of the
  // history stack, at most one navbar page sits above it, subpages
  // push on top of their parent. Back from a subpage returns to its
  // parent, back from a navbar page returns Home, back from Home
  // exits the app. See src/shared/backNavigation.ts.
  const seededRef = useRef(false);
  // History index of the bottom (Today) entry, so a navbar Home tap
  // can pop straight to it from a navbar page or a subpage.
  const bottomIdxRef = useRef<number | null>(null);
  const pendingTabRef = useRef<StudentHubTab | null>(null);
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    const hasSubpage = isYouSubpage || typeof routeState.studentHubCrPage === 'string';
    const initialTab = hasSubpage
      ? 'You'
      : isStudentHubTab(requestedTab) ? requestedTab : loadLastStudentHubTab() ?? 'Today';
    if (routeState.seeded) {
      // Reload mid-stack: the stack is already shaped
      // [Today, navbar?, subpage?], so the bottom is below us.
      // Plans pushed above Tasks (pair upper level) sits two
      // entries above Today, like a subpage.
      const depth = hasSubpage || routeState.pairLevel === 1 ? 2 : 1;
      bottomIdxRef.current = initialTab === 'Today' && !hasSubpage
        ? idx
        : Math.max(0, idx - depth);
      return;
    }
    // Shape the stack even when arriving from another route (idx > 0)
    // or landing on Today: the bottom entry must carry its tab, or
    // popping back to it leaves the previous tab on screen.
    bottomIdxRef.current = idx;
    navigate('/', { replace: true, state: { activeTab: 'Today', seeded: true } });
    if (initialTab !== 'Today') {
      navigate('/', { state: { activeTab: initialTab, seeded: true } });
    }
    if (hasSubpage) {
      navigate('/', { state: { ...routeState, activeTab: initialTab, seeded: true } });
    }
    // Runs once on mount to shape the initial history stack.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Back/forward: the history entry carries the tab to show.
  useEffect(() => {
    const pendingTab = pendingTabRef.current;
    if (pendingTab) {
      // Navbar tap from a subpage popped to the bottom first; now
      // push the tapped tab above Today so back still goes Home.
      pendingTabRef.current = null;
      navigate('/', {
        state: {
          activeTab: pendingTab,
          seeded: true,
          pairLevel: pairLevelFor(destinationForTab(pendingTab), navDefaults),
          pairBase: null,
        },
      });
      setActiveTab(pendingTab);
      return;
    }
    const entryTab = tabForHistoryEntry(requestedTab);
    if (isStudentHubTab(entryTab) && entryTab !== activeTab) {
      setActiveTab(entryTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
  const selectTab = (tab: StudentHubTab, pairMode?: PairToggleMode) => {
    const subpageOpen = isYouSubpage || typeof routeState.studentHubCrPage === 'string';
    // A plan detail sits one entry above All plans; tapping
    // Plans again pops back to All plans, and any other navbar
    // tap collapses past it like a subpage (Jim, 20 Dec 2026).
    const planDetailOpen = typeof routeState.planDetail === 'string';
    if (tab === activeTab) {
      if (subpageOpen || planDetailOpen) navigate(-1);
      return;
    }
    // A navbar tap always switches, Home included — never rely on
    // the history entry below to tell us which tab to show.
    setActiveTab(tab);
    const idx = (window.history.state as { idx?: number } | null)?.idx
      ?? bottomIdxRef.current ?? 0;
    // Pair toggle default -> other pushes the upper page one
    // level above the default (Jim, 20 + 22 Dec 2026, levels
    // flip with the chosen default); upper -> default with no
    // default entry below replaces. Toggling back with the
    // default below is a history pop in BottomNavBar, never
    // reaches here. From a plan detail, a toggle push replaces
    // the detail entry instead of stacking above it, so back
    // from the upper page lands on All plans, not the detail.
    const mode = pairMode === 'push' && planDetailOpen
      ? 'replace'
      : pairMode === 'push' || pairMode === 'replace'
        ? pairMode
        : tabHistoryMode(activeTab, tab);
    if (mode === 'back') {
      const delta = homeTapDelta(idx, bottomIdxRef.current);
      if (delta < 0) navigate(delta);
      else navigate('/', { replace: true, state: { activeTab: 'Today', seeded: true } });
      return;
    }
    // Navbar tap from the pair upper level (Plans above Tasks)
    // collapses the pair like a subpage: pop to Today first,
    // then push the tapped tab, so back still goes Home.
    const pairUpperOpen = routeState.pairLevel === 1 && !pairMode;
    if ((subpageOpen || pairUpperOpen || planDetailOpen) && pairMode !== 'push') {
      // Pop the subpage and its parent first, then push the tapped
      // tab above Today (see pendingTabRef in the pop effect).
      const delta = homeTapDelta(idx, bottomIdxRef.current);
      if (delta < 0) {
        pendingTabRef.current = tab;
        navigate(delta);
        return;
      }
    }
    navigate('/', {
      replace: mode === 'replace',
      state: {
        activeTab: tab,
        seeded: true,
        // Pair level flips with the chosen default: default
        // page 0, other page 1. pairBase only on a toggle push,
        // proving the default entry sits below this one.
        pairLevel: pairLevelFor(destinationForTab(tab), navDefaults),
        pairBase: pairMode === 'push'
          ? pairDefaultFor(destinationForTab(tab), navDefaults)
          : null,
      },
    });
  };
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installDismissed, setInstallDismissed] = useState(
    () => getStoredFlag(INSTALL_DISMISSED_KEY),
  );
  const [appInstalled, setAppInstalled] = useState(() => getStoredFlag(APP_INSTALLED_KEY));
  const [editingAcademicProfile, setEditingAcademicProfile] = useState(false);
  const [academicProfile, setAcademicProfile] = useState({ program: '', semester: '', section: '' });
  const [localAcademicProfile, setLocalAcademicProfile] = useState<SavedAcademicProfile | null>(
    () => loadAcademicProfile(user?.id),
  );
  const [savingAcademicProfile, setSavingAcademicProfile] = useState(false);
  const [academicProfileError, setAcademicProfileError] = useState('');
  const [schedule, setSchedule] = useState<StudentHubSchedule>({ courses: [], slots: [] });
  const [droppedCourseState, setDroppedCourseState] = useState<{ storageKey: string; codes: string[] }>({
    storageKey: '',
    codes: [],
  });
  const [hiddenCourseState, setHiddenCourseState] = useState<{ storageKey: string; codes: string[] }>({
    storageKey: '',
    codes: [],
  });
  const [coursePreferenceError, setCoursePreferenceError] = useState('');
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const [availablePrograms, setAvailablePrograms] = useState<string[]>([]);
  const [hasConfiguredAvailability, setHasConfiguredAvailability] = useState(false);
  const [profileAvailability, setProfileAvailability] = useState<{
    key: string;
    semesters: number[];
    sectionChoices: RoutineSectionChoice[];
  }>({ key: '', semesters: [], sectionChoices: [] });
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [exams, setExams] = useState<StudentHubExam[]>([]);
  const [papers, setPapers] = useState<StudentHubPaper[]>([]);
  const [paperCourses, setPaperCourses] = useState<StudentHubPaperCourse[]>([]);
  const [openPaper, setOpenPaper] = useState<StudentHubPaper | null>(null);
  const [openPaperSet, setOpenPaperSet] = useState<StudentHubPaper[]>([]);
  const [openAddSignal, setOpenAddSignal] = useState(0);
  const [openPaperCourse, setOpenPaperCourse] = useState<{ code: string; signal: number } | null>(null);
  const [recentPapers, setRecentPapers] = useState<StudentHubPaper[]>(loadRecentPapers);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [crSections, setCrSections] = useState<CrSection[]>([]);
  const [crApplication, setCrApplication] = useState<CrApplication | null>(null);
  const [openProgramPickerSignal, setOpenProgramPickerSignal] = useState(0);
  const [tasks, setTasks] = useState<StudentHubTask[]>([]);
  const [taskTags, setTaskTags] = useState<StudentHubTaskTag[]>([]);
  useEffect(() => {
    if (!user) { setIsAdmin(false); return; }
    let cancelled = false;
    void fetch('/api/admin/whoami')
      .then(async (r): Promise<{ isAdmin?: boolean }> => (r.ok ? await r.json() : { isAdmin: false }))
      .then((d: { isAdmin?: boolean }) => { if (!cancelled) setIsAdmin(Boolean(d.isAdmin)); })
      .catch(() => { if (!cancelled) setIsAdmin(false); });
    return () => { cancelled = true; };
  }, [user]);
  useEffect(() => {
    if (!user) { setIsOwner(false); setCrSections([]); setCrApplication(null); return; }
    let cancelled = false;
    void fetchCrStatus()
      .then((status) => {
        if (cancelled) return;
        setIsOwner(status.isOwner);
        if (status.isOwner) setIsAdmin(true);
        setCrSections(status.crSections);
        setCrApplication(status.application);
      })
      .catch(() => { /* CR status is optional; tasks fetch also carries it */ });
    return () => { cancelled = true; };
  }, [user]);

  // Phone back should close the paper viewer, not exit the app.
  const paperTrapRef = useRef(false);
  useEffect(() => {
    if (!openPaper) return;
    window.history.pushState({ paperViewer: true }, '');
    paperTrapRef.current = true;
    const onPop = () => { paperTrapRef.current = false; setOpenPaper(null); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [openPaper]);
  const closePaper = () => {
    if (paperTrapRef.current) window.history.back();
    else setOpenPaper(null);
  };
  const [navigationError, setNavigationError] = useState('');
  const [onboardingSyncReady, setOnboardingSyncReady] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  const droppedCourseSyncRef = useRef<Promise<void>>(Promise.resolve());
  const hiddenCourseSyncRef = useRef<Promise<void>>(Promise.resolve());
  const navTabsSyncRef = useRef<Promise<void>>(Promise.resolve());
  // Session owner right now, for owner-binding the removed-courses
  // sync chain below (M18).
  const userIdRef = useRef<string | null>(user?.id ?? null);
  userIdRef.current = user?.id ?? null;

  useEffect(() => {
    if (editingAcademicProfile) return;
    // Same source the schedule uses: saved user profile if complete,
    // otherwise the local profile. A signed-in user with no saved
    // programme used to see a blank form over a working timetable.
    const currentProfile = user?.program && user.semester ? user : localAcademicProfile;
    setAcademicProfile({
      program: currentProfile?.program ?? '',
      semester: currentProfile?.semester ? String(currentProfile.semester) : '',
      section: currentProfile?.section ?? '',
    });
  }, [editingAcademicProfile, user, localAcademicProfile]);

  useEffect(() => {
    const handleInstallPrompt = () => {
      // studentHubApi captured the event (possibly before this page mounted)
      // and already cleared the installed flag if it fired again.
      const stored = installPromptStore.event;
      if (stored) {
        setAppInstalled(false);
        setInstallPrompt(stored as BeforeInstallPromptEvent);
      }
    };
    handleInstallPrompt();
    const handleInstalled = () => {
      setAppInstalled(true);
      setInstallPrompt(null);
      installPromptStore.event = null;
      setStoredFlag(APP_INSTALLED_KEY);
    };

    window.addEventListener('studenthub:install-prompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('studenthub:install-prompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchStudentHubAvailability()
      .then(({ programs }) => {
        if (cancelled) return;
        setAvailablePrograms(programs);
        setHasConfiguredAvailability(programs.length > 0);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error('Unable to load timetable program availability:', error);
          setAvailabilityError('Could not load programmes. Check your connection and reopen this tab.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!academicProfile.program) {
      setProfileAvailability({ key: '', semesters: [], sectionChoices: [] });
      setAvailabilityLoading(false);
      return;
    }

    const semester = Number(academicProfile.semester);
    const validSemester = Number.isInteger(semester) && semester > 0 ? semester : undefined;
    const key = `${academicProfile.program}-${validSemester ?? ''}`;
    let cancelled = false;
    setAvailabilityLoading(true);
    setAvailabilityError('');
    void fetchStudentHubAvailability(academicProfile.program, validSemester)
      .then((availability) => {
        if (cancelled) return;
        if (availability.programs.length) {
          setAvailablePrograms(availability.programs);
          setHasConfiguredAvailability(true);
        }
        setProfileAvailability({
          key,
          semesters: availability.semesters,
          sectionChoices: availability.sectionChoices,
        });
        if (validSemester !== undefined) {
          setAcademicProfile((current) => {
            if (
              current.program !== academicProfile.program
              || current.semester !== academicProfile.semester
            ) return current;
            if (availability.sectionChoices.length === 1) {
              return { ...current, section: availability.sectionChoices[0].section ?? NULL_SECTION_SELECTION };
            }
            if (
              !availability.sectionChoices.some(
                (choice) => choice.section === (
                  current.section === NULL_SECTION_SELECTION
                    ? null
                    : current.section.trim() || null
                ),
              )
            ) {
              return { ...current, section: '' };
            }
            return current;
          });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error('Unable to load timetable sections:', error);
          setAvailabilityError('Could not load semesters/sections. Check your connection and try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setAvailabilityLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [academicProfile.program, academicProfile.semester, availabilityRetry]);

  const hour = new Date().getHours();
  const greeting =
    hour >= 5 && hour < 12
      ? 'Good morning'
      : hour >= 12 && hour < 17
        ? 'Good afternoon'
        : hour >= 17 && hour < 21
          ? 'Good evening'
          : 'Good night';

  const today = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date());
  const hasSavedUserProfile = Boolean(user?.program && user.semester);
  const currentProgram = hasSavedUserProfile ? user?.program : localAcademicProfile?.program;
  const currentSemester = hasSavedUserProfile ? user?.semester : localAcademicProfile?.semester;
  const currentSection = hasSavedUserProfile ? user?.section : localAcademicProfile?.section;
  const activeSectionChoices =
    profileAvailability.key === `${academicProfile.program}-${academicProfile.semester}`
      ? profileAvailability.sectionChoices
      : [];
  const selectedSectionShort = activeSectionChoices.find(
    (choice) => choice.section === (currentSection?.trim() || null),
  )?.short;
  const academicProfileLine = currentProgram && currentSemester
    ? (selectedSectionShort ?? formatProfileLine(currentProgram, currentSemester, currentSection))
    : 'Program and semester not set';
  const droppedCoursesStorageKey = getDroppedCoursesStorageKey(
    user?.id ?? null,
    currentProgram ?? undefined,
    currentSemester ?? undefined,
  );
  const droppedCourseCodes = droppedCourseState.storageKey === droppedCoursesStorageKey
    ? droppedCourseState.codes
    : loadDroppedCourseCodes(droppedCoursesStorageKey);
  const droppedCourseSet = new Set(droppedCourseCodes);
  const visibleSchedule: StudentHubSchedule = {
    ...schedule,
    courses: schedule.courses.filter((course) => !droppedCourseSet.has(course.code.toUpperCase())),
    slots: schedule.slots.filter((slot) => !droppedCourseSet.has(slot.course_code.toUpperCase())),
  };
  // Hidden courses: class slots leave the timetable/Today views only.
  // Courses stay in visibleSchedule, so deadlines (slot-matched tasks),
  // exams, papers and profile course/credit counts are unchanged.
  const hiddenCoursesStorageKey = getHiddenCoursesStorageKey(
    user?.id ?? null,
    currentProgram ?? undefined,
    currentSemester ?? undefined,
  );
  const hiddenCourseCodes = hiddenCourseState.storageKey === hiddenCoursesStorageKey
    ? hiddenCourseState.codes
    : loadDroppedCourseCodes(hiddenCoursesStorageKey);
  const hiddenCourseSet = new Set(hiddenCourseCodes);
  const timetableSchedule: StudentHubSchedule = {
    ...visibleSchedule,
    slots: visibleSchedule.slots.filter((slot) => !hiddenCourseSet.has(slot.course_code.toUpperCase())),
  };
  const refreshExams = async () => {
    if (!currentProgram || !currentSemester) { setExams([]); return; }
    try {
      setExams(await fetchStudentHubExams(currentProgram, currentSemester, currentSection ?? null));
    } catch { /* keep whatever is on screen (cached datesheet) */ }
  };
  useEffect(() => {
    if (!currentProgram || !currentSemester) {
      setExams([]);
      return;
    }
    let cancelled = false;
    // Offline-first: last loaded datesheet instantly, refresh behind it.
    const cached = loadCachedExams(currentProgram, currentSemester, currentSection ?? null);
    if (cached) setExams(cached);
    const refresh = () => {
      void fetchStudentHubExams(currentProgram, currentSemester, currentSection ?? null)
        .then((list) => { if (!cancelled) setExams(list); })
        .catch(() => { /* cached list stays */ });
    };
    refresh();
    window.addEventListener('online', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('online', refresh);
    };
  }, [currentProgram, currentSemester, currentSection]);

  const visibleSlotIds = visibleSchedule.slots.map((slot) => slot.id);
  const visibleSlotIdsKey = visibleSlotIds.join(',');
  // Server/cached tasks with still-queued offline mutations applied,
  // so what the student did offline is what they see after a reload.
  const appliedTasksJsonRef = useRef('');
  const applyTasksData = (data: Awaited<ReturnType<typeof fetchStudentHubTasks>>) => {
    const queue = user ? loadTaskQueue(user.id) : [];
    const nextTasks = applyQueuedOps(data.tasks, queue, (op) => {
      const body = op.body;
      const tags = Array.isArray(body.tags) ? body.tags as StudentHubTask['tags'] : [];
      return {
        id: op.tempId,
        scope: body.scope === 'section' ? 'section' : 'personal',
        kind: body.scope === 'section' ? 'deadline' : typeof body.kind === 'string' && body.kind ? body.kind : 'personal',
        program: typeof body.program === 'string' ? body.program : null,
        semester: typeof body.semester === 'number' ? body.semester : null,
        section: typeof body.section === 'string' ? body.section : null,
        title: typeof body.title === 'string' ? body.title : '',
        tag: tags?.[0]?.title ?? '',
        tagColor: tags?.[0]?.color ?? '#16336d',
        tags,
        courseCode: typeof body.courseCode === 'string' ? body.courseCode : null,
        slotIds: [],
        dueAt: typeof body.dueAt === 'string' ? body.dueAt : new Date().toISOString(),
        place: typeof body.place === 'string' ? body.place : null,
        createdBy: user?.id ?? '',
        done: op.done,
      } satisfies StudentHubTask;
    });
    // Entering Tasks refetches for tag sync; when nothing
    // changed, skip the state writes so the whole shell does
    // not re-render mid-toggle-transition (Jim, 22 Dec 2026).
    const json = JSON.stringify([nextTasks, data.tags]);
    if (json !== appliedTasksJsonRef.current) {
      appliedTasksJsonRef.current = json;
      setTasks(nextTasks);
      setTaskTags(data.tags);
    }
    if (data.isAdmin) setIsAdmin(true);
    if (data.crSections?.length) setCrSections(data.crSections);
    if (data.isOwner) setIsOwner(true);
  };
  const refreshTasks = async () => {
    if (!user || !currentProgram || !currentSemester) { setTasks([]); setTaskTags([]); return; }
    const data = await fetchStudentHubTasks(currentProgram, currentSemester, currentSection ?? null, user.id, visibleSlotIds);
    applyTasksData(data);
  };
  useEffect(() => {
    if (!user || !currentProgram || !currentSemester) { setTasks([]); setTaskTags([]); return; }
    let cancelled = false;
    const cached = loadCachedTasks(currentProgram, currentSemester, currentSection ?? null, user.id);
    if (cached) applyTasksData(cached);
    const refresh = () => {
      // Replay anything queued offline first, then pull fresh data.
      void replayTaskQueue(user.id)
        .catch(() => 0)
        .then(() => fetchStudentHubTasks(currentProgram, currentSemester, currentSection ?? null, user.id, visibleSlotIdsKey ? visibleSlotIdsKey.split(',') : []))
        .then((data) => { if (!cancelled) applyTasksData(data); })
        .catch(() => { /* cached tasks stay on screen */ });
    };
    refresh();
    window.addEventListener('online', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('online', refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, currentProgram, currentSemester, currentSection, visibleSlotIdsKey]);

  // Re-read tasks/tags when entering Tasks: a tag created in
  // Plan settings writes the same task_tags table, but this
  // parent state was fetched once and went stale (Jim found
  // his Plan-made "Test" tag missing in Tasks, 20 Dec 2026).
  useEffect(() => {
    if (activeTab === 'Tasks') void refreshTasks().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const toggleTask = async (task: StudentHubTask) => {
    const done = !task.done;
    setTasks((cur) => cur.map((x) => x.id === task.id ? { ...x, done, doneAt: done ? new Date().toISOString() : null } : x));
    if (task.id < 0) {
      // Not on the server yet: fold into its queued create.
      if (user) enqueueTaskMutation(user.id, { kind: 'done', id: task.id, done });
      return;
    }
    try {
      await toggleStudentHubTaskDone(task.id, done);
    } catch (error) {
      if (user && isNetworkError(error)) {
        enqueueTaskMutation(user.id, { kind: 'done', id: task.id, done });
      } else {
        await refreshTasks().catch(() => {});
      }
    }
  };

  // Dropped-course deadlines leave student views instantly, even
  // from the offline cache and even for the Owner/creator/CR who
  // added them for others (server filters too; CR manage list is
  // separate and unfiltered). Hidden courses keep their deadlines.
  const visibleTasks = tasks.filter((task) =>
    task.scope !== 'section' || !task.courseCode
    || !droppedCourseSet.has(task.courseCode.toUpperCase()));

  const myCourseCodes = schedule.courses
    .map((course) => course.code.toUpperCase())
    .filter((code) => !droppedCourseSet.has(code));
  const myCourseCodesKey = myCourseCodes.join(',');
  useEffect(() => {
    if (!myCourseCodesKey) return;
    let cancelled = false;
    const codes = myCourseCodesKey.split(',');
    const cached = loadCachedPapers(codes);
    if (cached) {
      setPapers(cached.papers);
      setPaperCourses(cached.allCourses);
    }
    const refresh = () => {
      void fetchStudentHubPapers(codes)
        .then((result) => {
          if (cancelled) return;
          setPapers(result.papers);
          setPaperCourses(result.allCourses);
        })
        .catch(() => { /* cached papers list stays */ });
    };
    refresh();
    window.addEventListener('online', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('online', refresh);
    };
  }, [myCourseCodesKey]);

  const removedCourses = schedule.courses.filter((course) => droppedCourseSet.has(course.code.toUpperCase()));

  useEffect(() => {
    if (user?.program && user.semester) {
      const profile = {
        program: user.program,
        semester: user.semester,
        section: user.section ?? null,
      };
      setLocalAcademicProfile(profile);
      try {
        saveAcademicProfileForUser(profile, user.id);
      } catch (error) {
        console.error('Unable to cache the account academic profile:', error);
      }
    } else {
      setLocalAcademicProfile(loadAcademicProfile(user?.id));
    }
  }, [user]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    const sync = async () => {
      if (!hasPendingAcademicProfileSync(user.id)) return;
      const profile = loadAcademicProfile(user.id);
      if (!profile) return;
      try {
        const updatedUser = await updateAcademicProfile(profile);
        if (cancelled) return;
        setPendingAcademicProfileSync(user.id, false);
        onUserUpdated(updatedUser);
      } catch (error) {
        if (!cancelled) console.error('Unable to sync the cached academic profile:', error);
      }
    };
    const handleOnline = () => { void sync(); };
    void sync();
    window.addEventListener('online', handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
  }, [user?.id]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    // Fixed five slots: every main tab always exists; You opens from the profile avatar.
  }, [activeTab, navigationTabs]);

  const syncRemovedCourses = (codes: string[], storageKey: string) => {
    const ownerId = user?.id ?? null;
    const request = droppedCourseSyncRef.current.then(async () => {
      // Account switched while this sync waited: skip the PUT so the
      // previous account's list cannot overwrite the next account's.
      // The pending flag stays set, so the owner's next sign-in
      // re-syncs from local storage.
      if (userIdRef.current !== ownerId) return;
      const savedCodes = await updateRemovedCourseCodes(codes);
      if (JSON.stringify(loadDroppedCourseCodes(storageKey)) === JSON.stringify(codes)) {
        saveDroppedCourseCodes(storageKey, savedCodes);
        setPendingDroppedCourseSync(storageKey, false);
        setDroppedCourseState({ storageKey, codes: savedCodes });
      }
    });
    droppedCourseSyncRef.current = request.catch(() => undefined);
    return request;
  };

  useEffect(() => {
    const storedCodes = user
      ? migrateLegacyDroppedCourseCodes(user.id, currentProgram ?? undefined, currentSemester ?? undefined)
      : loadDroppedCourseCodes(droppedCoursesStorageKey);
    setDroppedCourseState({
      storageKey: droppedCoursesStorageKey,
      codes: storedCodes,
    });
    setCoursePreferenceError('');
    if (!user) return;

    let cancelled = false;
    const sync = async () => {
      try {
        if (hasPendingDroppedCourseSync(droppedCoursesStorageKey)) {
          await syncRemovedCourses(
            loadDroppedCourseCodes(droppedCoursesStorageKey),
            droppedCoursesStorageKey,
          );
          return;
        }
        const localCodesAtFetchStart = loadDroppedCourseCodes(droppedCoursesStorageKey);
        await droppedCourseSyncRef.current;
        const serverCodes = await fetchRemovedCourseCodes();
        if (
          cancelled
          || hasPendingDroppedCourseSync(droppedCoursesStorageKey)
          || JSON.stringify(loadDroppedCourseCodes(droppedCoursesStorageKey)) !== JSON.stringify(localCodesAtFetchStart)
        ) return;
        saveDroppedCourseCodes(droppedCoursesStorageKey, serverCodes);
        setDroppedCourseState({ storageKey: droppedCoursesStorageKey, codes: serverCodes });
      } catch (error) {
        if (!cancelled) {
          setCoursePreferenceError(
            `Removed courses are saved on this device but could not sync: ${error instanceof Error ? error.message : 'Please try again.'}`,
          );
        }
      }
    };
    const handleOnline = () => { void sync(); };
    void sync();
    window.addEventListener('online', handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
  }, [currentProgram, currentSemester, droppedCoursesStorageKey, user?.id]);

  useEffect(() => {
    if (!currentProgram || !currentSemester) {
      setSchedule({ courses: [], slots: [] });
      setScheduleError('');
      setScheduleLoading(false);
      return;
    }
    let cancelled = false;
    const cachedSchedule = loadStudentHubSchedule(
      currentProgram,
      currentSemester,
      currentSection ?? null,
      user?.id ?? null,
    );
    setSchedule(cachedSchedule ?? { courses: [], slots: [] });
    setScheduleLoading(!cachedSchedule);
    setScheduleError('');
    const refresh = () => {
      void fetchStudentHubSchedule(currentProgram, currentSemester, currentSection ?? null)
        .then((result) => {
          if (!cancelled) {
            cacheStudentHubSchedule(
              currentProgram,
              currentSemester,
              currentSection ?? null,
              result,
              user?.id ?? null,
            );
            setSchedule(result);
            setScheduleError('');
          }
        })
        .catch((error: unknown) => {
          if (!cancelled && !cachedSchedule) {
            setScheduleError(error instanceof Error ? error.message : 'Unable to load your timetable');
          }
        })
        .finally(() => {
          if (!cancelled) setScheduleLoading(false);
        });
    };
    refresh();
    window.addEventListener('online', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('online', refresh);
    };
  }, [currentProgram, currentSemester, currentSection, user?.id]);

  const todayDay = studentHubWeekDays[(clock.getDay() + 6) % 7];
  // Makeup classes: dropped/hidden courses hide them like regular
  // slots; past dates never reach student views (CR list keeps them).
  const todayDate = localDateString(clock);
  const visibleMakeup = (schedule.makeupClasses ?? [])
    .filter((makeup) => makeup.date >= todayDate
      && !droppedCourseSet.has(makeup.courseCode.toUpperCase())
      && !hiddenCourseSet.has(makeup.courseCode.toUpperCase()))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const upcomingMakeup = visibleMakeup.filter((makeup) => makeup.date > todayDate);
  // On its day a makeup joins today's classes (hero/rest) as a
  // tagged slot; before that it lives in Upcoming Makeup Class.
  const todayMakeupSlots: RoutineSlot[] = visibleMakeup
    .filter((makeup) => makeup.date === todayDate)
    .map((makeup) => ({
      id: `makeup:${makeup.id}`,
      section: makeup.section,
      course_code: makeup.courseCode,
      day_of_week: weekdayOfDate(makeup.date) as RoutineSlot['day_of_week'],
      start_time: makeup.start,
      end_time: makeup.end,
      room: makeup.room,
      teacher_name: makeup.teacher,
      slot_type: makeup.type,
      course: { code: makeup.courseCode, name: makeup.courseName, credits: 0, has_lab: false },
      makeup: true,
      makeupDate: makeup.date,
      makeupNote: makeup.note,
    }));
  // Class changes for today: cancelled stays greyed in the list,
  // online keeps day/time with room Online, class off is removed.
  // Makeup slots are separate classes and never take the change.
  const todaySlots = [
    ...applyClassExceptions(
      timetableSchedule.slots.filter((slot) => slot.day_of_week === todayDay),
      timetableSchedule.classExceptions ?? [],
      todayDate,
    ),
    ...todayMakeupSlots,
  ].sort((a, b) => {
      const [ah, am] = a.start_time.split(':').map(Number);
      const [bh, bm] = b.start_time.split(':').map(Number);
      return (ah * 60 + am || 0) - (bh * 60 + bm || 0);
    });
  const nowMinutes = clock.getHours() * 60 + clock.getMinutes();
  // Hero picks skip cancelled classes; they stay greyed in Rest of
  // today. (Before class changes, hero took the first active/next
  // slot with no status check.)
  const heroSlots = todaySlots.filter(isHeroEligible);
  const activeSlot = heroSlots.find((slot) => {
    const [startHour, startMinute] = slot.start_time.split(':').map(Number);
    const [endHour, endMinute] = slot.end_time.split(':').map(Number);
    return nowMinutes >= startHour * 60 + startMinute && nowMinutes < endHour * 60 + endMinute;
  });
  const nextSlot = activeSlot ?? heroSlots.find((slot) => {
    const [hour, minute] = slot.start_time.split(':').map(Number);
    return hour * 60 + minute > nowMinutes;
  });
  // End time, not start: a second class already running alongside the
  // hero class must still appear in "Rest of today".
  const remainingSlots = todaySlots.filter((slot) => {
    const [hour, minute] = slot.end_time.split(':').map(Number);
    return hour * 60 + minute > nowMinutes;
  });

  const installApp = async (): Promise<boolean> => {
    if (!installPrompt) return false;
    try {
      await installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      if (outcome === 'accepted') {
        setAppInstalled(true);
        setStoredFlag(APP_INSTALLED_KEY);
      }
      setInstallPrompt(null);
      installPromptStore.event = null;
      return true;
    } catch (error) {
      console.error('Unable to open the StudentHub install prompt:', error);
      return false;
    }
  };

  const dismissInstallPrompt = () => {
    setInstallDismissed(true);
    setStoredFlag(INSTALL_DISMISSED_KEY);
  };

  const changeDroppedCourse = (courseCode: string, remove: boolean) => {
    const normalizedCode = courseCode.trim().toUpperCase();
    const nextCodes = remove
      ? [...new Set([...droppedCourseCodes, normalizedCode])]
      : droppedCourseCodes.filter((code) => code !== normalizedCode);
    setDroppedCourseState({ storageKey: droppedCoursesStorageKey, codes: nextCodes });
    setCoursePreferenceError('');
    try {
      if (user) setPendingDroppedCourseSync(droppedCoursesStorageKey, true);
      saveDroppedCourseCodes(droppedCoursesStorageKey, nextCodes);
    } catch (error) {
      console.error('Unable to save dropped courses locally:', error);
      setCoursePreferenceError('This change applies for this session, but could not be saved on this device.');
      return;
    }
    if (user) {
      void syncRemovedCourses(nextCodes, droppedCoursesStorageKey).catch((error: unknown) => {
        setCoursePreferenceError(
          `Removed courses are saved on this device but could not sync: ${error instanceof Error ? error.message : 'Please try again.'}`,
        );
      });
    }
  };

  const syncHiddenCourses = (codes: string[], storageKey: string) => {
    const ownerId = user?.id ?? null;
    const request = hiddenCourseSyncRef.current.then(async () => {
      if (userIdRef.current !== ownerId) return;
      const savedCodes = await updateHiddenCourseCodes(codes);
      if (JSON.stringify(loadDroppedCourseCodes(storageKey)) === JSON.stringify(codes)) {
        saveDroppedCourseCodes(storageKey, savedCodes);
        setPendingDroppedCourseSync(storageKey, false);
        setHiddenCourseState({ storageKey, codes: savedCodes });
      }
    });
    hiddenCourseSyncRef.current = request.catch(() => undefined);
    return request;
  };

  useEffect(() => {
    const storedCodes = loadDroppedCourseCodes(hiddenCoursesStorageKey);
    setHiddenCourseState({ storageKey: hiddenCoursesStorageKey, codes: storedCodes });
    if (!user) return;
    let cancelled = false;
    const sync = async () => {
      try {
        if (hasPendingDroppedCourseSync(hiddenCoursesStorageKey)) {
          await syncHiddenCourses(
            loadDroppedCourseCodes(hiddenCoursesStorageKey),
            hiddenCoursesStorageKey,
          );
          return;
        }
        const localCodesAtFetchStart = loadDroppedCourseCodes(hiddenCoursesStorageKey);
        await hiddenCourseSyncRef.current;
        const serverCodes = await fetchHiddenCourseCodes();
        if (
          cancelled
          || hasPendingDroppedCourseSync(hiddenCoursesStorageKey)
          || JSON.stringify(loadDroppedCourseCodes(hiddenCoursesStorageKey)) !== JSON.stringify(localCodesAtFetchStart)
        ) return;
        saveDroppedCourseCodes(hiddenCoursesStorageKey, serverCodes);
        setHiddenCourseState({ storageKey: hiddenCoursesStorageKey, codes: serverCodes });
      } catch (error) {
        if (!cancelled) {
          setCoursePreferenceError(
            `Hidden courses are saved on this device but could not sync: ${error instanceof Error ? error.message : 'Please try again.'}`,
          );
        }
      }
    };
    const handleOnline = () => { void sync(); };
    void sync();
    window.addEventListener('online', handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProgram, currentSemester, hiddenCoursesStorageKey, user?.id]);

  const changeHiddenCourse = (courseCode: string, hide: boolean) => {
    const normalizedCode = courseCode.trim().toUpperCase();
    const nextCodes = hide
      ? [...new Set([...hiddenCourseCodes, normalizedCode])]
      : hiddenCourseCodes.filter((code) => code !== normalizedCode);
    setHiddenCourseState({ storageKey: hiddenCoursesStorageKey, codes: nextCodes });
    setCoursePreferenceError('');
    try {
      if (user) setPendingDroppedCourseSync(hiddenCoursesStorageKey, true);
      saveDroppedCourseCodes(hiddenCoursesStorageKey, nextCodes);
    } catch (error) {
      console.error('Unable to save hidden courses locally:', error);
      setCoursePreferenceError('This change applies for this session, but could not be saved on this device.');
      return;
    }
    if (user) {
      void syncHiddenCourses(nextCodes, hiddenCoursesStorageKey).catch((error: unknown) => {
        setCoursePreferenceError(
          `Hidden courses are saved on this device but could not sync: ${error instanceof Error ? error.message : 'Please try again.'}`,
        );
      });
    }
  };

  const showInstallToast =
    Boolean(installPrompt) &&
    !installDismissed &&
    !appInstalled &&
    (activeTab === 'Today' || (activeTab === 'You' && !isYouSubpage));

  const saveAcademicProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (activeSectionChoices.length > 0 && !academicProfile.section) {
      setAcademicProfileError('Please select your section.');
      return;
    }

    setSavingAcademicProfile(true);
    setAcademicProfileError('');
    const updatedProfile = {
      program: academicProfile.program,
      semester: Number(academicProfile.semester),
      section: academicProfile.section === NULL_SECTION_SELECTION
        ? null
        : academicProfile.section || null,
    };

    try {
      if (user) saveAcademicProfileForUser(updatedProfile, user.id);
      else saveAcademicProfileLocally(updatedProfile);
    } catch (error) {
      console.error('Unable to save the academic profile locally:', error);
      setAcademicProfileError('Could not save your profile on this device. Check your browser storage settings and try again.');
      setSavingAcademicProfile(false);
      return;
    }

    setLocalAcademicProfile(updatedProfile);
    if (!user) {
      try {
        await onProgramSemesterSelect(updatedProfile.program, updatedProfile.semester);
        setEditingAcademicProfile(false);
      } catch (error) {
        setAcademicProfileError(error instanceof Error ? error.message : 'Could not select the GPA semester.');
      } finally {
        setSavingAcademicProfile(false);
      }
      return;
    }

    onUserUpdated({ ...user, ...updatedProfile });
    try {
      setPendingAcademicProfileSync(user.id, true);
      const updatedUser = await updateAcademicProfile(updatedProfile);
      setPendingAcademicProfileSync(user.id, false);
      onUserUpdated(updatedUser);
      await onProgramSemesterSelect(updatedProfile.program, updatedProfile.semester);
      setEditingAcademicProfile(false);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Please try again.';
      setAcademicProfileError(`Saved on this device, but could not sync your account or select its GPA semester: ${detail}`);
    } finally {
      setSavingAcademicProfile(false);
    }
  };

  const toggleAcademicProfile = () => {
    setAcademicProfileError('');
    if (editingAcademicProfile) {
      setEditingAcademicProfile(false);
    } else {
      const currentProfile = user ?? localAcademicProfile;
      setAcademicProfile({
        program: currentProfile?.program ?? '',
        semester: currentProfile?.semester ? String(currentProfile.semester) : '',
        section: currentProfile?.section ?? '',
      });
      setEditingAcademicProfile(true);
    }
  };

  // Customization follows the account (navbar tabs, theme, mode in
  // one preferences row): local cache renders instantly
  // (guest/offline), the DB copy wins on sign-in, pending flags
  // retry an offline change when connection returns.
  const syncNavTabs = (tabs: StudentHubTab[], ownerId: string, defaults: NavDefaults = loadNavDefaults()) => {
    const request = navTabsSyncRef.current.then(async () => {
      if (userIdRef.current !== ownerId) return;
      const saved = await updatePreferences({ navTabs: tabs as never, navDefaults: defaults });
      if (JSON.stringify(loadStudentHubTabs()) === JSON.stringify(tabs)
        && JSON.stringify(loadNavDefaults()) === JSON.stringify(defaults)) {
        if (saved.navTabs) { saveStudentHubTabs(saved.navTabs, ownerId); setNavigationTabs(saved.navTabs); }
        if (saved.navDefaults) { saveNavDefaults(saved.navDefaults); setNavDefaults(saved.navDefaults); }
        setPendingNavTabsSync(ownerId, false);
      }
    });
    navTabsSyncRef.current = request.catch(() => undefined);
    return request;
  };

  const syncTheme = (ownerId: string) => {
    const theme = loadTheme();
    const mode = loadMode();
    const request = navTabsSyncRef.current.then(async () => {
      if (userIdRef.current !== ownerId) return;
      await updatePreferences({ theme, mode });
      if (loadTheme() === theme && loadMode() === mode) {
        saveThemeOwner(ownerId);
        setPendingThemeSync(ownerId, false);
      }
    });
    navTabsSyncRef.current = request.catch(() => undefined);
    return request;
  };

  // Theme/mode changed in Settings or the Home toggle: remember it
  // on the account too (guest stays local-only).
  useEffect(() => {
    const onThemeChange = (event: Event) => {
      if ((event as CustomEvent).detail?.fromServer) return;
      const ownerId = userIdRef.current;
      if (!ownerId) return;
      saveThemeOwner(ownerId);
      setPendingThemeSync(ownerId, true);
      void syncTheme(ownerId).catch(() => undefined);
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!user) return;
    const ownerId = user.id;
    let cancelled = false;
    setOnboardingSyncReady(false);
    const sync = async () => {
      try {
        await navTabsSyncRef.current;
        if (cancelled || userIdRef.current !== ownerId) return;
        if (hasPendingNavTabsSync(ownerId)) {
          await syncNavTabs(loadStudentHubTabs(), ownerId);
        }
        if (hasPendingThemeSync(ownerId)) {
          await syncTheme(ownerId);
        }
        if (hasPendingPreferenceSync(ownerId, 'onboardingSeen')) {
          await syncOnboardingSeen(ownerId, loadOnboardingSeen());
        }
        if (hasPendingPreferenceSync(ownerId, 'activeSemesterId')) {
          await syncActiveSemesterId(ownerId, loadActiveSemesterId(ownerId));
        }
        if (hasPendingNavTabsSync(ownerId) || hasPendingThemeSync(ownerId)) return;
        const localAtStart = loadStudentHubTabs();
        const themeAtStart = loadTheme();
        const modeAtStart = loadMode();
        const onboardingAtStart = loadOnboardingSeen();
        const semesterAtStart = loadActiveSemesterId(ownerId);
        const prefs = await fetchPreferences();
        if (cancelled || userIdRef.current !== ownerId) return;
        if (hasPendingNavTabsSync(ownerId) || hasPendingThemeSync(ownerId)
          || hasPendingPreferenceSync(ownerId, 'onboardingSeen')
          || hasPendingPreferenceSync(ownerId, 'activeSemesterId')) return;
        if (JSON.stringify(loadStudentHubTabs()) !== JSON.stringify(localAtStart)) return;
        if (loadTheme() !== themeAtStart || loadMode() !== modeAtStart) return;
        const serverTabs = prefs?.navTabs ?? null;
        if (prefs?.navDefaults) {
          saveNavDefaults(prefs.navDefaults);
          setNavDefaults(prefs.navDefaults);
        }
        if (serverTabs) {
          saveStudentHubTabs(serverTabs, ownerId);
          setNavigationTabs(serverTabs);
          if (!prefs?.navDefaults) {
            setPendingNavTabsSync(ownerId, true);
            await syncNavTabs(serverTabs, ownerId, loadNavDefaults());
          }
        } else if (loadStudentHubTabsOwner() === null || loadStudentHubTabsOwner() === ownerId) {
          // First save for this account: migrate the local choice up.
          setPendingNavTabsSync(ownerId, true);
          await syncNavTabs(localAtStart, ownerId);
        } else {
          // Local cache belongs to another account on this device and
          // this account has none saved: start from the default set.
          const defaults = saveStudentHubTabs(['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa'], ownerId);
          setNavigationTabs(defaults);
          setPendingNavTabsSync(ownerId, true);
          await syncNavTabs(defaults, ownerId);
        }
        if (cancelled || userIdRef.current !== ownerId) return;
        if (prefs?.theme || prefs?.mode) {
          if (prefs.theme) saveTheme(prefs.theme, { silent: true });
          if (prefs.mode) saveMode(prefs.mode, { silent: true });
          saveThemeOwner(ownerId);
          // Settings/Home toggles re-read on this event.
          window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: { fromServer: true } }));
        } else if (loadThemeOwner() === null || loadThemeOwner() === ownerId) {
          setPendingThemeSync(ownerId, true);
          await syncTheme(ownerId);
        } else {
          saveTheme('glass', { silent: true });
          saveMode('light', { silent: true });
          saveThemeOwner(ownerId);
          window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: { fromServer: true } }));
          setPendingThemeSync(ownerId, true);
          await syncTheme(ownerId);
        }
        if (cancelled || userIdRef.current !== ownerId) return;
        // Onboarding: DB wins; migrate local seen up on first save;
        // another account's seen flag never hides this user's tour.
        if (prefs && 'onboardingSeen' in prefs) {
          if (loadOnboardingSeen() === onboardingAtStart) {
            saveOnboardingSeen(Boolean(prefs.onboardingSeen), ownerId);
          }
        } else if (onboardingAtStart
          && (loadOnboardingOwner() === null || loadOnboardingOwner() === ownerId)) {
          saveOnboardingSeen(true, ownerId);
          await syncOnboardingSeen(ownerId, true);
        } else if (loadOnboardingOwner() !== null && loadOnboardingOwner() !== ownerId) {
          saveOnboardingSeen(false, ownerId);
        }
        // Active semester: DB wins into the per-user local cache
        // (Dashboard reads it); migrate local choice up if unsaved.
        if (prefs && 'activeSemesterId' in prefs) {
          if (loadActiveSemesterId(ownerId) === semesterAtStart) {
            saveActiveSemesterId(ownerId, prefs.activeSemesterId ?? null);
          }
        } else if (semesterAtStart) {
          await syncActiveSemesterId(ownerId, semesterAtStart);
        }
      } catch {
        // Offline or server error: local cache keeps working, the
        // pending flag (if any) retries on reconnect.
      } finally {
        if (!cancelled && userIdRef.current === ownerId) setOnboardingSyncReady(true);
      }
    };
    const handleOnline = () => { void sync(); };
    void sync();
    window.addEventListener('online', handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const updateNavigationTabs = (tabs: StudentHubTab[], defaults: NavDefaults = navDefaults) => {
    try {
      const savedTabs = saveStudentHubTabs(tabs, user?.id ?? null);
      const savedDefaults = saveNavDefaults(defaults);
      setNavigationTabs(savedTabs);
      setNavDefaults(savedDefaults);
      setNavigationError('');
      if (!savedTabs.includes(activeTab) && activeTab !== 'You' && activeTab !== 'Plans') { navigate('/', { replace: true, state: { activeTab: 'Today', seeded: true } }); setActiveTab('Today'); }
      if (user) {
        setPendingNavTabsSync(user.id, true);
        void syncNavTabs(savedTabs, user.id, savedDefaults).catch(() => {
          setNavigationError('Tabs are saved on this device and will sync when you are back online.');
        });
      }
    } catch (error) {
      console.error('Unable to save customized navigation tabs:', error);
      setNavigationError('Could not save your tab preferences on this device.');
    }
  };

  const refreshScheduleAfterRoutineChange = async () => {
    if (!currentProgram || !currentSemester) {
      throw new Error('Choose a program and semester before editing the timetable.');
    }
    const updatedSchedule = await fetchStudentHubSchedule(
      currentProgram,
      currentSemester,
      currentSection ?? null,
    );
    cacheStudentHubSchedule(
      currentProgram,
      currentSemester,
      currentSection ?? null,
      updatedSchedule,
      user?.id ?? null,
    );
    setSchedule(updatedSchedule);
  };

  const applyRoutineOption = async (
    action: 'add' | 'edit' | 'drop' | 'restore',
    courseCode: string,
    optionId?: string,
  ) => {
    if (!user) throw new Error('Sign in to save timetable changes.');
    if (!currentProgram || !currentSemester) {
      throw new Error('Choose a program and semester before editing the timetable.');
    }
    await saveRoutineOverride({
      program: currentProgram,
      semester: currentSemester,
      section: currentSection ?? null,
      action,
      courseCode,
      optionId,
    });
    await refreshScheduleAfterRoutineChange();
  };

  const resetRoutine = async () => {
    if (!user) throw new Error('Sign in to reset timetable changes.');
    if (!currentProgram || !currentSemester) {
      throw new Error('Choose a program and semester before resetting the timetable.');
    }
    await resetRoutineOverrides(currentProgram, currentSemester, currentSection ?? null);
    await refreshScheduleAfterRoutineChange();
  };

  // No section assigned yet: unset programme/semester, or several
  // sections exist and none is chosen. Single-section programmes
  // (section legitimately null) are not nagged.
  const needsSectionGuide = !currentProgram || !currentSemester || schedule.needsSection === true;
  const openSectionSetup = () => {
    selectTab('You');
    setEditingAcademicProfile(true);
    setOpenProgramPickerSignal((n) => n + 1);
  };
  const handleApplyCr = async (message: string, screenshots: Blob[]) => {
    await applyForCr(message, screenshots);
    const status = await fetchCrStatus().catch(() => null);
    if (status) {
      setCrSections(status.crSections);
      setCrApplication(status.application);
      setIsOwner(status.isOwner);
    }
  };
  return (
    <div className={`studenthub-shell mx-auto min-h-screen w-full max-w-md px-5 text-[#1d2939] sm:px-6 ${isYouSubpage ? 'pb-6 pt-5' : activeTab === 'Today' ? 'pb-32 pt-4' : 'pb-32 pt-6'}`}>
      {showInstallToast && <FloatingInstallToast onInstall={installApp} onDismiss={dismissInstallPrompt} />}
      <OnboardingTour isGuest={!user} userId={user?.id ?? null} waitForSync={Boolean(user) && !onboardingSyncReady && !loadOnboardingSeen()} />
      <ErrorBoundary resetKey={`${activeTab}-${location.key}`} onBack={() => selectTab('Today')}>
      {/* Top-right trio lives on Home only (TodayTab header); other
          pages keep their original headers (Jim, 20 Dec 2026). */}
      {activeTab === 'Today' && (
        <TodayTab
          greeting={greeting}
          name={user?.name}
          today={today}
          activeSlot={activeSlot}
          nextSlot={nextSlot}
          todaySlots={todaySlots}
          remainingSlots={remainingSlots}
          schedule={timetableSchedule}
          scheduleLoading={scheduleLoading}
          scheduleError={scheduleError}
          exams={exams.filter((exam) => !droppedCourseSet.has(exam.courseCode.toUpperCase()))}
          nextExamPapers={(() => {
            const now = new Date(); now.setHours(0, 0, 0, 0);
            const upcoming = exams
              .filter((exam) => !droppedCourseSet.has(exam.courseCode.toUpperCase()))
              .map((exam) => ({ exam, days: Math.round((new Date(`${exam.date}T00:00:00`).getTime() - now.getTime()) / 86400000) }))
              .filter((x) => x.days >= 0)
              .sort((a, b) => a.days - b.days)[0];
            if (!upcoming) return null;
            return {
              courseCode: upcoming.exam.courseCode,
              days: upcoming.days,
              papers: papers.filter((paper) => paper.courseCode === upcoming.exam.courseCode.toUpperCase()).length,
            };
          })()}
          onOpenPapers={() => {
            const now = new Date(); now.setHours(0, 0, 0, 0);
            const upcoming = exams
              .filter((exam) => !droppedCourseSet.has(exam.courseCode.toUpperCase()))
              .map((exam) => ({ exam, days: Math.round((new Date(`${exam.date}T00:00:00`).getTime() - now.getTime()) / 86400000) }))
              .filter((x) => x.days >= 0)
              .sort((a, b) => a.days - b.days)[0];
            if (upcoming) setOpenPaperCourse({ code: upcoming.exam.courseCode, signal: Date.now() });
            selectTab('Papers');
          }}
          onOpenPapersPage={() => { setOpenPaperCourse(null); selectTab('Papers'); }}
          paperCount={papers.length}
          showPapersCard={false}
          onOpenTimetable={() => selectTab('Timetable')}
          onOpenTasks={() => selectTab('Tasks')}
          userId={user?.id ?? null}
          onOpenPlans={() => selectTab('Plans')}
          onOpenProfile={() => selectTab('You')}
          tasks={visibleTasks}
          onToggleTask={(task) => void toggleTask(task)}
          isGuest={!user}
          needsSectionGuide={needsSectionGuide}
          onSetSection={openSectionSetup}
          upcomingMakeup={upcomingMakeup}
        />
      )}
      {activeTab === 'Timetable' && (
        <TimetableTab
          today={today}
          todayDay={todayDay}
          profileLine={academicProfileLine}
          program={currentProgram ?? undefined}
          semester={currentSemester ?? undefined}
          schedule={timetableSchedule}
          scheduleLoading={scheduleLoading}
          scheduleError={scheduleError}
          canEdit={Boolean(user)}
          onApplyRoutineOption={applyRoutineOption}
          onDropRoutineGroup={(courseCode) => applyRoutineOption('drop', courseCode)}
          onRestoreRoutineGroup={(courseCode) => applyRoutineOption('restore', courseCode)}
          onResetRoutine={resetRoutine}
          openAddSignal={openAddSignal}
          makeupClasses={visibleMakeup}
          deadlines={visibleTasks.filter((task) => task.scope === 'section')}
          ownTasks={visibleTasks.filter((task) => task.scope === 'personal')}
          exams={exams.filter((exam) => !droppedCourseSet.has(exam.courseCode.toUpperCase()))}
          courses={visibleSchedule.courses}
          onToggleDeadline={(task) => void toggleTask(task)}
          userId={user?.id ?? null}
          needsSectionGuide={needsSectionGuide}
          onSetSection={openSectionSetup}
        />
      )}
      {activeTab === 'Papers' && (
        <PapersPage
          papers={papers}
          allCourses={paperCourses}
          myCourses={visibleSchedule.courses}
          recent={recentPapers}
          isAdmin={isAdmin}
          canBookmark={Boolean(user)}
          userId={user?.id ?? null}
          openCourse={openPaperCourse}
          onUploaded={() => {
            void fetchStudentHubPapers(myCourseCodesKey.split(','))
              .then((result) => { setPapers(result.papers); setPaperCourses(result.allCourses); })
              .catch(() => {});
          }}
          onOpenPaper={(paper, set) => {
            setRecentPapers(rememberRecentPaper(paper));
            setOpenPaperSet(set);
            setOpenPaper(paper);
          }}
        />
      )}
      {activeTab === 'Tasks' && (
        <TasksPage
          tasks={visibleTasks}
          tags={taskTags}
          courses={visibleSchedule.courses.map((c) => ({ code: c.code, title: c.name }))}
          canUse={Boolean(user)}
          onToggle={toggleTask}
          onSave={async (draft, editing) => {
            // Optimistic: show the task and close the form instantly;
            // the request runs in the background (no refetch — the
            // create response carries the real task). On failure the
            // refresh below reverts to server truth.
            const body = { scope: draft.scope, kind: draft.kind, title: draft.title, tags: draft.tags, courseCode: draft.courseCode || null, dueAt: draft.dueAt, place: draft.place };
            const optimistic: StudentHubTask = {
              id: editing?.id ?? -Date.now(), scope: draft.scope, kind: draft.kind,
              program: null, semester: null, section: null,
              title: draft.title, tag: draft.tags[0]?.title ?? '', tagColor: draft.tags[0]?.color ?? '#16336d',
              tags: draft.tags, courseCode: draft.courseCode || null, slotIds: editing?.slotIds ?? [],
              dueAt: draft.dueAt, place: draft.place || null, createdBy: user?.id ?? '', done: editing?.done ?? false,
            };
            setTasks((cur) => [...cur.filter((x) => x.id !== optimistic.id), optimistic]
              .sort((a, b) => a.dueAt.localeCompare(b.dueAt)));
            void (async () => {
              // Editing a task that only exists in the offline queue:
              // fold the edit into its queued create.
              if (editing && editing.id < 0) {
                if (user) enqueueTaskMutation(user.id, { kind: 'update', id: editing.id, body });
                return;
              }
              try {
                if (editing) { await updateStudentHubTask(editing.id, body); }
                else {
                  const res = await createStudentHubTask(body) as { task?: StudentHubTask };
                  if (res.task) setTasks((cur) => cur.map((x) => x.id === optimistic.id ? res.task! : x));
                }
              } catch (error) {
                if (user && isNetworkError(error)) {
                  // No internet: keep the optimistic task, replay later.
                  if (editing) enqueueTaskMutation(user.id, { kind: 'update', id: editing.id, body });
                  else enqueueTaskMutation(user.id, { kind: 'create', tempId: optimistic.id, body, done: optimistic.done });
                } else {
                  await refreshTasks().catch(() => {});
                }
              }
            })();
          }}
          onDelete={async (task) => {
            setTasks((cur) => cur.filter((x) => x.id !== task.id));
            if (task.id < 0) {
              if (user) enqueueTaskMutation(user.id, { kind: 'delete', id: task.id });
              return;
            }
            void deleteStudentHubTask(task.id).catch((error: unknown) => {
              if (user && isNetworkError(error)) {
                enqueueTaskMutation(user.id, { kind: 'delete', id: task.id });
              } else {
                void refreshTasks().catch(() => {});
              }
            });
          }}
          onCreateTag={async (scope, title, color, target) => {
            setTaskTags((cur) => [...cur, { id: -Date.now(), scope, title, color }]);
            void createStudentHubTaskTag({ scope, title, color, program: target?.program ?? currentProgram, semester: target?.semester ?? currentSemester, section: target ? target.section : currentSection })
              .then(() => refreshTasks()).catch(() => refreshTasks().catch(() => {}));
          }}
          onUpdateTag={async (tag) => {
            setTaskTags((cur) => cur.map((x) => (tag.id && x.id === tag.id) || x.title === tag.baseTitle ? { ...x, title: tag.title, color: tag.color } : x));
            void updateStudentHubTaskTag({ ...tag, program: tag.target?.program ?? currentProgram, semester: tag.target?.semester ?? currentSemester, section: tag.target ? tag.target.section : currentSection })
              .then(() => refreshTasks()).catch(() => refreshTasks().catch(() => {}));
          }}
          onDeleteTag={async (tag) => {
            setTaskTags((cur) => cur.filter((x) => !(tag.id && x.id === tag.id) && x.title !== tag.baseTitle && x.title !== tag.title));
            void deleteStudentHubTaskTag({ ...tag, program: tag.target?.program ?? currentProgram, semester: tag.target?.semester ?? currentSemester, section: tag.target ? tag.target.section : currentSection })
              .then(() => refreshTasks()).catch(() => refreshTasks().catch(() => {}));
          }}
        />
      )}
      {activeTab === 'Plans' && <StudyPlansPage user={user} />}
      {openPaper && <PaperViewer paper={openPaper} set={openPaperSet} canBookmark={Boolean(user)} userId={user?.id ?? null} onNavigate={(paper) => { setRecentPapers(rememberRecentPaper(paper)); setOpenPaper(paper); }} onBack={closePaper} />}
      {activeTab === 'You' && (
        <YouTab
          user={user}
          data={data}
          updateGradeScale={updateGradeScale}
          resetGradeScale={resetGradeScale}
          onUserUpdated={onUserUpdated}
          onLogout={onLogout}
          profileLine={academicProfileLine}
          schedule={visibleSchedule}
          scheduleLoading={scheduleLoading}
          scheduleError={scheduleError}
          removedCourses={removedCourses}
          preferenceError={coursePreferenceError}
          onRemoveCourse={(courseCode) => changeDroppedCourse(courseCode, true)}
          onRestoreCourse={(courseCode) => changeDroppedCourse(courseCode, false)}
          hiddenCourseCodes={hiddenCourseCodes}
          onHideCourse={(courseCode) => changeHiddenCourse(courseCode, true)}
          onUnhideCourse={(courseCode) => changeHiddenCourse(courseCode, false)}
          onAddCourse={() => { selectTab('Timetable'); setOpenAddSignal((n) => n + 1); }}
          navigationTabs={navigationTabs}
          navDefaults={navDefaults}
          navigationError={navigationError}
          onNavigationTabsChange={updateNavigationTabs}
          programOptions={
            hasConfiguredAvailability
              ? [...new Set([...availablePrograms, academicProfile.program].filter(Boolean))]
              : [...new Set([academicProfile.program].filter(Boolean))]
          }
          semesterOptions={
            hasConfiguredAvailability
              ? profileAvailability.semesters
              : Array.from({ length: 8 }, (_, index) => index + 1)
          }
          sectionChoices={
            hasConfiguredAvailability
              ? activeSectionChoices
              : []
          }
          availabilityLoading={availabilityLoading}
          availabilityError={availabilityError}
          onRetryAvailability={() => setAvailabilityRetry((n) => n + 1)}
          editing={editingAcademicProfile}
          academicProfile={academicProfile}
          saving={savingAcademicProfile}
          error={academicProfileError}
          onToggleEdit={toggleAcademicProfile}
          onProfileChange={(update) => {
            setAcademicProfile((current) => {
              const next = update(current);
              if (next.program !== current.program) {
                return { ...next, semester: '', section: '' };
              }
              if (next.semester !== current.semester) return { ...next, section: '' };
              return next;
            });
          }}
          onSave={saveAcademicProfile}
          canPromptInstall={Boolean(installPrompt)}
          appInstalled={appInstalled}
          onInstallApp={installApp}
          crSections={crSections}
          isOwner={isOwner}
          crApplication={crApplication}
          onApplyCr={handleApplyCr}
          profileTarget={{
            program: currentProgram ?? null,
            semester: currentSemester ?? null,
            section: currentSection ?? null,
          }}
          onCrTimetableChanged={() => {
            if (currentProgram && currentSemester) {
              void refreshScheduleAfterRoutineChange().catch(() => {});
            }
          }}
          onCrExamsChanged={() => void refreshExams()}
          onCrDeadlinesChanged={() => void refreshTasks().catch(() => {})}
          openProgramPickerSignal={openProgramPickerSignal}
          needsSectionGuide={needsSectionGuide}
          onSetSection={openSectionSetup}
        />
      )}
      </ErrorBoundary>
      {!isYouSubpage && (
        <BottomNavBar
          activeTab={activeTab}
          visibleTabs={navigationTabs}
          navDefaults={navDefaults}
          onTabSelect={selectTab}
        />
      )}
    </div>
  );
}
