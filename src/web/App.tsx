import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Skeleton } from '@/components/shared';
import { useData, clearUserOfflineData } from '@/hooks/useData';
import GpaPage from '@/pages/GpaPage';
import Auth from '@/pages/Auth';
import type { AuthUser } from '@shared/types';
import StudentHub from '@/pages/StudentHub';

// GPA/Target/Attendance are route pages, not Home: load on first
// open (idle-prefetched below) instead of parsing them with Home.
const loadDashboard = () => import('@/pages/Dashboard');
const loadTargetGpaPage = () => import('@/components/gpa/TargetGpaPage');
const loadAttendancePage = () => import('@/components/attendance/AttendancePage');
const Dashboard = lazy(loadDashboard);
const TargetGpaPage = lazy(loadTargetGpaPage);
const AttendancePage = lazy(loadAttendancePage);
// Side effect: registers the beforeinstallprompt capture (L14).
import '@/lib/studentHubApi';
import { setActiveAccountOwner } from '@/lib/activeAccount';
import { prefetchOnIdle } from '@/lib/idlePrefetch';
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
  // Warm GPA/Target/Attendance one chunk per idle slice, only once
  // the session check settled and Home is usable (see idlePrefetch).
  useEffect(() => {
    if (authLoading) return;
    // Priorities interleave with StudentHub's tabs: GPA is a navbar
    // tab (4th), Target/Attendance are deep pages (last).
    prefetchOnIdle([[3, loadDashboard], [6, loadTargetGpaPage], [7, loadAttendancePage]]);
  }, [authLoading]);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const authGenerationRef = useRef(0);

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

  if (gateError) {
    return (
      <ErrorPage
        kind={gateError}
        onBack={gateError === 'offline' ? () => setGateError(null) : undefined}
        backLabel={gateError === 'offline' ? 'Continue offline' : undefined}
      />
    );
  }

  if (authLoading) {
    // Cold direct load of GPA/Attendance: same shell (header +
    // navbar) and skeleton cards as the tabs, not a blank spinner.
    if (pathname === '/gpa') return <GpaPage topLevel><Skeleton rows={4} card /></GpaPage>;
    if (pathname === '/attendance') return <GpaPage title="Attendance" backTab="Today"><Skeleton rows={4} card /></GpaPage>;
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div
          className="h-8 w-8 animate-spin rounded-md border-2 border-indigo-600 border-t-transparent"
          aria-label="Loading"
        />
      </div>
    );
  }

  return (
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
        updateGradeScale={dataHook.updateGradeScale}
        resetGradeScale={dataHook.resetGradeScale}
        onLogout={handleLogout}
        onUserUpdated={handleUserUpdate}
        onProgramSemesterSelect={dataHook.ensureProgramSemester}
      />} />
      <Route
        path="/gpa"
        element={
          <GpaPage topLevel>
            <Suspense fallback={<Skeleton rows={4} card />}><Dashboard {...dataHook} program={user?.program} userId={user?.id} /></Suspense>
          </GpaPage>
        }
      />
      <Route
        path="/target-gpa"
        element={
          <GpaPage title="Target GPA" topLevel>
            <Suspense fallback={null}><TargetGpaPage data={dataHook.data} userId={user?.id ?? null} /></Suspense>
          </GpaPage>
        }
      />
      <Route
        path="/attendance"
        element={
          <GpaPage title="Attendance" backTab="Today">
            <Suspense fallback={<Skeleton rows={4} card />}><AttendancePage user={user} /></Suspense>
          </GpaPage>
        }
      />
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