import { useEffect, useRef, useState } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { useData, clearUserOfflineData } from '@/hooks/useData';
import Layout from '@/components/shared/Layout';
import Dashboard from '@/pages/Dashboard';
import GpaPage from '@/pages/GpaPage';
import Profile from '@/pages/Profile';
import Auth from '@/pages/Auth';
import type { AuthUser } from '@shared/types';
import StudentHub from '@/pages/StudentHub';
import TargetGpaPage from '@/components/gpa/TargetGpaPage';
import AttendancePage from '@/components/attendance/AttendancePage';
import StudyPlansPage from '@/components/study/StudyPlansPage';
// Side effect: registers the beforeinstallprompt capture (L14).
import '@/lib/studentHubApi';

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
  const [authLoading, setAuthLoading] = useState(() => !loadCachedUser());
  const dataHook = useData(user?.id ?? null);
  const navigate = useNavigate();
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

  const handleAuthenticated = (authenticatedUser: AuthUser) => {
    authGenerationRef.current += 1;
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
    if (user?.id) clearUserOfflineData(user.id);
    localStorage.removeItem(CACHED_USER_KEY);
    // Keep guest data: signing out must not silently delete work made
    // as a guest on this device (M5).
    setUser(null);
    navigate('/auth', { replace: true });
  };

  if (authLoading) {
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
    <Routes>
      <Route path="/" element={<StudentHub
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
          <GpaPage>
            <Dashboard {...dataHook} program={user?.program} userId={user?.id} />
          </GpaPage>
        }
      />
      <Route
        path="/target-gpa"
        element={
          <GpaPage title="Target GPA" backTab="Explore">
            <TargetGpaPage data={dataHook.data} userId={user?.id ?? null} />
          </GpaPage>
        }
      />
      <Route
        path="/attendance"
        element={
          <GpaPage title="Attendance" backTab="Explore">
            <AttendancePage user={user} />
          </GpaPage>
        }
      />
      <Route
        path="/study-plans"
        element={
          <GpaPage title="Study Plans" backTab="Explore">
            <StudyPlansPage user={user} />
          </GpaPage>
        }
      />
      <Route
        path="/profile"
        element={
          <Layout user={user}>
            <Profile
              {...dataHook}
              user={user}
              onUserUpdate={handleUserUpdate}
              onLogout={handleLogout}
            />
          </Layout>
        }
      />
      <Route
        path="/auth"
        element={
          user ? <Navigate to="/" replace /> : <Auth onAuthenticated={handleAuthenticated} />
        }
      />
      <Route path="/settings" element={<Navigate to="/" replace state={{ activeTab: 'You', studentHubYouPage: 'settings' }} />} />
      <Route path="/contact" element={<Navigate to="/" replace state={{ activeTab: 'You', studentHubYouPage: 'settings', studentHubSettingsPage: 'contact' }} />} />
      <Route path="/privacy" element={<Navigate to="/" replace state={{ activeTab: 'You', studentHubYouPage: 'settings', studentHubSettingsPage: 'privacy' }} />} />
      <Route path="/terms" element={<Navigate to="/" replace state={{ activeTab: 'You', studentHubYouPage: 'settings', studentHubSettingsPage: 'terms' }} />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}