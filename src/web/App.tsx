import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { BackButton, Skeleton } from '@/components/shared';
import BottomNavBar from '@/components/nav/BottomNavBar';
import { hasInvalidSettingsSearch, hasInvalidTabSearch, settingsFromSearch, tabFromSearch, tabSearch } from '@shared/backNavigation';
import type { PairToggleMode } from '@shared/secondaryNav';
import { isStudentHubTab, type StudentHubTab } from '@/types/studentHub';
import { useData, clearUserOfflineData } from '@/hooks/useData';
import Auth from '@/pages/Auth';
import type { AuthUser } from '@shared/types';
import StudentHub from '@/pages/StudentHub';
// Side effect: registers the beforeinstallprompt capture (L14).
import '@/lib/studentHubApi';
import { setActiveAccountOwner } from '@/lib/activeAccount';
import GuestMergePrompt from '@/components/shared/GuestMergePrompt';
import ErrorPage, { type ErrorKind } from '@/pages/ErrorPage';

const CACHED_USER_KEY = 'gpa_calc_auth_user_v1';


function loadCachedUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as Omit<AuthUser, 'hasPassword'> & { hasPassword?: boolean };
    if (!cached || typeof cached.id !== 'string' || typeof cached.name !== 'string') return null;
    return { ...cached, hasPassword: cached.hasPassword ?? true };
  } catch {
    return null;
  }
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(() => loadCachedUser());
  // Full-page error gate: offline (dismissable — cached pages work),
  // maintenance (API 503 saying maintenance), 403 (session check).
  // Feature-level 403s stay inline where they are handled.
  const [gateError, setGateError] = useState<ErrorKind | null>(
    () => (typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : null),
  );
  useEffect(() => {
    const goOffline = () => setGateError((prev) => prev ?? 'offline');
    const goOnline = () => setGateError((prev) => (prev === 'offline' ? null : prev));
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const response = await originalFetch(...args);
      try {
        const url = typeof args[0] === 'string' ? args[0] : args[0] instanceof URL ? args[0].href : args[0].url;
        if (url.includes('/api/auth/me') && response.status === 403) setGateError('403');
        else if (url.includes('/api/') && response.status === 503) {
          const body = await response.clone().text().catch(() => '');
          if (/maintenance/i.test(body)) setGateError('maintenance');
        }
      } catch { /* gate is best-effort; the caller still gets its response */ }
      return response;
    };
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
      window.fetch = originalFetch;
    };
  }, []);
  const [authLoading, setAuthLoading] = useState(() => !loadCachedUser());
  const dataHook = useData(user?.id ?? null);
  const navigate = useNavigate();
  const location = useLocation();
  const { pathname } = location;
  const authGenerationRef = useRef(0);

  // One BottomNavBar for the whole app (Jim, 22 Dec 2026),
  // mounted here outside Routes so it never remounts and its
  // slider keeps its previous position and animates between
  // slots. Every page is a StudentHub tab now (GPA/Target/
  // Attendance included); StudentHub registers its active tab,
  // visibility (hidden on You subpages / bad links) and its
  // history-aware selectTab. Design and timing in BottomNavBar
  // are untouched.
  const hubTabHandlerRef = useRef<((tab: StudentHubTab, pairMode?: PairToggleMode) => void) | null>(null);
  const [hubNav, setHubNav] = useState<{ activeTab: StudentHubTab; visible: boolean } | null>(null);
  const registerHubNav = useCallback((activeTab: StudentHubTab, visible: boolean, handler: (tab: StudentHubTab, pairMode?: PairToggleMode) => void) => {
    hubTabHandlerRef.current = handler;
    setHubNav((prev) => (prev && prev.activeTab === activeTab && prev.visible === visible ? prev : { activeTab, visible }));
  }, []);
  const unregisterHubNav = useCallback((handler: (tab: StudentHubTab, pairMode?: PairToggleMode) => void) => {
    // Identity guard: a remounted StudentHub (login/logout key
    // change) may register before the old one's cleanup runs.
    if (hubTabHandlerRef.current !== handler) return;
    hubTabHandlerRef.current = null;
    setHubNav(null);
  }, []);
  const selectTab = useCallback((tab: StudentHubTab, pairMode?: PairToggleMode) => {
    if (hubTabHandlerRef.current) { hubTabHandlerRef.current(tab, pairMode); return; }
    navigate(`/${tabSearch(tab)}`, { state: { activeTab: tab } });
  }, [navigate]);
  // Before StudentHub registers (first paint), the URL/history
  // state already names the tab, so the slider heads straight
  // there instead of via Home.
  const routeState = location.state && typeof location.state === 'object'
    ? location.state as Record<string, unknown>
    : {};
  const urlTab = pathname === '/' ? tabFromSearch(location.search) ?? routeState.activeTab : null;
  const navActiveTab: StudentHubTab | null = hubNav?.activeTab
    ?? (isStudentHubTab(urlTab) ? urlTab : pathname === '/' ? 'Today' : null);
  const hubHiddenBeforeRegister = hasInvalidTabSearch(location.search)
    || hasInvalidSettingsSearch(location.search)
    || settingsFromSearch(location.search).page !== null
    || routeState.studentHubYouPage === 'teachers'
    || routeState.studentHubYouPage === 'courses'
    || routeState.studentHubYouPage === 'settings';
  const navVisible = pathname === '/'
    && (hubNav ? hubNav.visible : !hubHiddenBeforeRegister);

  useEffect(() => {
    let cancelled = false;
    const generationAtStart = authGenerationRef.current;
    fetch('/api/auth/me', { credentials: 'include' })
      .then(async (response) => {
        if (response.status === 401) return null;
        if (!response.ok) throw new Error('Unable to check session');
        const result = (await response.json()) as { user: AuthUser };
        return result.user;
      })
      .then((authenticatedUser) => {
        // A logout/login during the check wins over this stale result.
        if (cancelled || authGenerationRef.current !== generationAtStart) return;
        // Owner registry first: clears global caches on account
        // change before any child effect for the new user runs.
        setActiveAccountOwner(authenticatedUser?.id ?? null);
        setUser(authenticatedUser);
        if (authenticatedUser) {
          localStorage.setItem(CACHED_USER_KEY, JSON.stringify(authenticatedUser));
        } else {
          localStorage.removeItem(CACHED_USER_KEY);
        }
      })
      .catch(() => {
        // Offline or network error: keep cached user session if available
        if (!cancelled) {
          setUser((prev) => prev ?? loadCachedUser());
        }
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Another tab signed in/out: swap the rendered user to match the
  // session cookie this tab now shares, instead of showing (and
  // queueing work as) the stale cached account. activeAccount's own
  // storage listener holds the previous account's queued work.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== CACHED_USER_KEY && event.key !== null) return;
      const nextUser = loadCachedUser();
      authGenerationRef.current += 1;
      setActiveAccountOwner(nextUser?.id ?? null);
      setUser(nextUser);
      setAuthLoading(false);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const handleAuthenticated = (authenticatedUser: AuthUser) => {
    authGenerationRef.current += 1;
    setActiveAccountOwner(authenticatedUser.id);
    localStorage.setItem(CACHED_USER_KEY, JSON.stringify(authenticatedUser));
    setUser(authenticatedUser);
    navigate('/', { replace: true });
  };

  const handleUserUpdate = (updatedUser: AuthUser) => {
    localStorage.setItem(CACHED_USER_KEY, JSON.stringify(updatedUser));
    setUser(updatedUser);
  };

  const handleLogout = () => {
    authGenerationRef.current += 1;
    // Clears global account caches (CR status, task lists/settings,
    // recent papers, opened-paper files) so the next account or
    // guest on this phone never sees them. Owner-scoped queues stay
    // quarantined for this account; guest work stays for its
    // explicit merge choice.
    setActiveAccountOwner(null);
    if (user?.id) clearUserOfflineData(user.id);
    localStorage.removeItem(CACHED_USER_KEY);
    // Keep guest data: signing out must not silently delete work made
    // as a guest on this device (M5).
    setUser(null);
    navigate('/auth', { replace: true });
  };

  let content: ReactNode;
  if (gateError) {
    content = (
      <ErrorPage
        kind={gateError}
        onBack={gateError === 'offline' ? () => setGateError(null) : undefined}
        backLabel={gateError === 'offline' ? 'Continue offline' : undefined}
      />
    );
  } else if (authLoading) {
    // Cold direct load of GPA/Target/Attendance: same shell
    // (header + navbar) and skeleton cards as the tabs, not a
    // blank spinner.
    const coldTab = pathname === '/' ? tabFromSearch(location.search) : null;
    if (coldTab === 'Gpa' || coldTab === 'Target' || coldTab === 'Attendance') {
      const title = coldTab === 'Gpa' ? 'GPA & Marks Calculator' : coldTab === 'Target' ? 'Target GPA' : 'Attendance';
      content = (
        <div className="studenthub-shell mx-auto min-h-screen w-full max-w-md px-5 pb-32 text-[#1d2939] sm:px-6">
          {coldTab === 'Attendance' ? (
            <header className="sticky top-0 z-10 -mx-5 border-b border-[#e7e8e3] bg-[#f3f4f1]/95 px-5 py-2 backdrop-blur sm:-mx-6 sm:px-6">
              <div className="flex items-center gap-2">
                <BackButton onClick={() => navigate('/')} aria-label="Back to Student Hub" />
                <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#172235]">{title}</h1>
              </div>
            </header>
          ) : (
            <header className="pt-3">
              <h1 className="truncate text-2xl font-bold text-[#172235]">{title}</h1>
            </header>
          )}
          <main className="gpa-calculator pt-5"><Skeleton rows={4} card /></main>
        </div>
      );
    } else content = (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div
          className="h-8 w-8 animate-spin rounded-md border-2 border-indigo-600 border-t-transparent"
          aria-label="Loading"
        />
      </div>
    );
  } else {
  content = (
    <>
    {user && (
      <GuestMergePrompt
        key={user.id}
        userId={user.id}
        userName={user.name}
        onMerged={() => dataHook.refreshData().catch(() => undefined)}
      />
    )}
    <Routes>
      <Route path="/" element={<StudentHub
        key={user?.id ?? 'guest'}
        user={user}
        data={dataHook.data}
        dataHook={dataHook}
        updateGradeScale={dataHook.updateGradeScale}
        resetGradeScale={dataHook.resetGradeScale}
        onLogout={handleLogout}
        onUserUpdated={handleUserUpdate}
        onProgramSemesterSelect={dataHook.ensureProgramSemester}
        onNavRegister={registerHubNav}
        onNavUnregister={unregisterHubNav}
      />} />
      {/* Plans is a major navbar page now (Jim, 20 Dec 2026);
          the old route lands on that tab. */}
      <Route path="/study-plans" element={<Navigate to="/?tab=plans" replace state={{ activeTab: 'Plans' }} />} />
      {/* Legacy /profile: account work lives in Settings now. */}
      <Route path="/profile" element={<Navigate to="/?tab=you&settings=accountSecurity" replace state={{ activeTab: 'You', studentHubYouPage: 'settings', studentHubSettingsPage: 'accountSecurity' }} />} />
      <Route
        path="/auth"
        element={
          user ? <Navigate to="/" replace /> : <Auth onAuthenticated={handleAuthenticated} />
        }
      />
      <Route path="/settings" element={<Navigate to="/?tab=you" replace state={{ activeTab: 'You', studentHubYouPage: 'settings' }} />} />
      <Route path="/contact" element={<Navigate to="/?tab=you&settings=contact" replace state={{ activeTab: 'You', studentHubYouPage: 'settings', studentHubSettingsPage: 'contact' }} />} />
      <Route path="/privacy" element={<Navigate to="/?tab=you&settings=privacy" replace state={{ activeTab: 'You', studentHubYouPage: 'settings', studentHubSettingsPage: 'privacy' }} />} />
      <Route path="/terms" element={<Navigate to="/?tab=you&settings=terms" replace state={{ activeTab: 'You', studentHubYouPage: 'settings', studentHubSettingsPage: 'terms' }} />} />
      <Route path="/403" element={<ErrorPage kind="403" />} />
      <Route path="/500" element={<ErrorPage kind="500" />} />
      <Route path="/offline" element={<ErrorPage kind="offline" />} />
      <Route path="/maintenance" element={<ErrorPage kind="maintenance" />} />
      <Route path="*" element={<ErrorPage kind="404" />} />
    </Routes>
    </>
  );
  }

  // The navbar lives here, outside Routes, so tab changes never
  // remount it and the slider animates between slots. Hidden
  // where it always was: auth, error pages, You subpages, bad
  // links, the error gate.
  const coldShellTab = pathname === '/' ? tabFromSearch(location.search) : null;
  const showNav = !gateError && navVisible
    && (!authLoading || coldShellTab === 'Gpa' || coldShellTab === 'Target' || coldShellTab === 'Attendance');
  return (
    <>
      {content}
      {showNav && <BottomNavBar activeTab={navActiveTab} onTabSelect={selectTab} />}
    </>
  );
}