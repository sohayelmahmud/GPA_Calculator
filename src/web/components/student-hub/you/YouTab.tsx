import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { AppData, AuthUser, GradeScaleEntry } from '@shared/types';
import {
  NULL_SECTION_SELECTION,
  type RoutineSectionChoice,
  type StudentHubSchedule,
  type StudentHubTab,
} from '@/types/studentHub';
import { Card, Icon, titleCaseName } from '../shared';
import SettingsMenu, { type SettingsPage } from '../settings/SettingsMenu';
import TabBarCustomizerSheet from '../nav/TabBarCustomizerSheet';
import TeacherInfoPage from './TeacherInfoPage';
import VisibleCoursesPage from './VisibleCoursesPage';

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneDisplay = window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
  return standaloneDisplay || iosStandalone;
}

function isMobilePhoneDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPod/i.test(navigator.userAgent);
}

export default function YouTab({
  user,
  data,
  updateGradeScale,
  resetGradeScale,
  onUserUpdated,
  onLogout,
  profileLine,
  schedule,
  scheduleLoading,
  scheduleError,
  editing,
  academicProfile,
  saving,
  error,
  onToggleEdit,
  onProfileChange,
  onSave,
  removedCourses,
  preferenceError,
  onRemoveCourse,
  onRestoreCourse,
  navigationTabs,
  navigationError,
  onNavigationTabsChange,
  programOptions,
  semesterOptions,
  sectionChoices,
  availabilityLoading,
  availabilityError,
  onRetryAvailability,
  canPromptInstall = false,
  appInstalled = false,
  onInstallApp,
}: {
  user: AuthUser | null;
  data: AppData;
  updateGradeScale: (scale: Omit<GradeScaleEntry, 'id' | 'user_id'>[]) => void;
  resetGradeScale: () => void;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => void;
  profileLine: string;
  schedule: StudentHubSchedule;
  scheduleLoading: boolean;
  scheduleError: string;
  editing: boolean;
  academicProfile: { program: string; semester: string; section: string };
  saving: boolean;
  error: string;
  onToggleEdit: () => void;
  onProfileChange: (
    update: (current: { program: string; semester: string; section: string }) => {
      program: string;
      semester: string;
      section: string;
    }
  ) => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
  removedCourses: StudentHubSchedule['courses'];
  preferenceError: string;
  onRemoveCourse: (courseCode: string) => void;
  onRestoreCourse: (courseCode: string) => void;
  navigationTabs: StudentHubTab[];
  navigationError: string;
  onNavigationTabsChange: (tabs: StudentHubTab[]) => void;
  programOptions: string[];
  semesterOptions: number[];
  sectionChoices: RoutineSectionChoice[];
  availabilityLoading: boolean;
  availabilityError: string;
  onRetryAvailability?: () => void;
  canPromptInstall?: boolean;
  appInstalled?: boolean;
  onInstallApp?: () => Promise<boolean>;
}) {
  const [tabCustomizerOpen, setTabCustomizerOpen] = useState(false);
  const [showInstallHint, setShowInstallHint] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const routeState =
    location.state && typeof location.state === 'object'
      ? (location.state as Record<string, unknown>)
      : {};
  const requestedSubpage = routeState.studentHubYouPage;
  const activeSubpage =
    requestedSubpage === 'teachers' || requestedSubpage === 'courses' || requestedSubpage === 'settings'
      ? requestedSubpage
      : null;
  const requestedSettingsPage = routeState.studentHubSettingsPage;
  const initialSettingsPage: SettingsPage =
    requestedSettingsPage === 'gradeScale'
      || requestedSettingsPage === 'contact'
      || requestedSettingsPage === 'terms'
      || requestedSettingsPage === 'privacy'
      || requestedSettingsPage === 'accountSecurity'
      ? requestedSettingsPage
      : 'menu';
  const teachers = [...new Set(schedule.slots.map((slot) => slot.teacher_name).filter((name) => name && name.trim().toUpperCase() !== 'HYBRID'))];
  const courseCount = schedule.courses.length;
  const creditCount = schedule.courses.reduce((sum, course) => sum + (course.credits || 0), 0);
  // Form state can lag the saved profile; fall back to the user's
  // saved programme/semester/section so the card never drops to the
  // plain "BCS-2B" line while the form catches up.
  const detailProgram = academicProfile.program || user?.program || '';
  const detailSemester = academicProfile.semester || (user?.semester ? String(user.semester) : '');
  const detailSection = academicProfile.section || user?.section || '';
  const sectionLabel = detailSection.trim()
    ? detailSection.trim().replace(/^\d+/, '')
    : '';
  const profileDetailLine = detailProgram && detailSemester
    ? `${detailProgram} · Semester ${detailSemester}${sectionLabel ? ` · Section ${sectionLabel}` : ''}`
    : profileLine;
  const displayName = user?.name?.trim() ? titleCaseName(user.name.trim()) : 'Student';

  const shouldShowPhoneInstallCard =
    isMobilePhoneDevice() && !isStandaloneMode() && !appInstalled;

  async function handlePhoneInstallClick() {
    if (canPromptInstall && onInstallApp) {
      const triggered = await onInstallApp();
      if (triggered) return;
    }
    setShowInstallHint((prev) => !prev);
  }

  function openSubpage(page: 'teachers' | 'courses' | 'settings') {
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      state: { ...routeState, activeTab: 'You', studentHubYouPage: page },
    });
  }

  if (activeSubpage === 'teachers') {
    return (
      <TeacherInfoPage
        schedule={schedule}
        loading={scheduleLoading}
        error={scheduleError}
        onBack={() => navigate(-1)}
      />
    );
  }
  if (activeSubpage === 'courses') {
    return (
      <VisibleCoursesPage
        schedule={schedule}
        removedCourses={removedCourses}
        loading={scheduleLoading}
        error={scheduleError}
        preferenceError={preferenceError}
        onRemoveCourse={onRemoveCourse}
        onRestoreCourse={onRestoreCourse}
        onBack={() => navigate(-1)}
      />
    );
  }
  if (activeSubpage === 'settings') {
    return (
      <SettingsMenu
        user={user}
        onUserUpdated={onUserUpdated}
        data={data}
        updateGradeScale={updateGradeScale}
        resetGradeScale={resetGradeScale}
        initialPage={initialSettingsPage}
        onLogout={onLogout}
        onBack={() => navigate('/', { replace: true, state: { activeTab: 'You' } })}
      />
    );
  }

  return (
    <>
      <header className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h1 className="mt-0.5 text-[24px] font-semibold tracking-[-0.03em] text-[#172235]">
            You
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTabCustomizerOpen(true)}
            className="rounded-lg border border-[#e4e6e1] bg-white px-2.5 py-2 text-xs font-semibold text-[#344054] shadow-sm transition hover:bg-[#f7f8f5]"
          >
            Edit tabs
          </button>
          <button
            type="button"
            onClick={() => openSubpage('settings')}
            aria-label="Open settings"
            title="Settings"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#e4e6e1] bg-white text-[#344054] shadow-sm transition hover:border-[#dce4f2] hover:bg-[#f7f8f5] hover:text-[#16336d]"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.85}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-5 w-5"
            >
              <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
        </div>
      </header>

      <Card compact primary>
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#e8edf7] text-base font-bold text-[#16336d]">
            {displayName.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[17px] font-bold leading-snug text-[#172235]">
              {displayName}
            </h2>
            <p className="mt-0.5 truncate text-xs text-[#667085]">
              {user ? user.email || 'Email not provided' : 'Student account'}
            </p>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#eef0ec] pt-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-[#172235]">{profileDetailLine}</p>
            <p className="mt-0.5 text-xs text-[#667085]">
              {courseCount} {courseCount === 1 ? 'course' : 'courses'} · {creditCount} {creditCount === 1 ? 'credit' : 'credits'}
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleEdit}
            className="shrink-0 rounded-md border border-[#dce4f2] px-3 py-1 text-xs font-semibold text-[#16336d] transition hover:bg-[#eef2fa]"
          >
            {editing ? 'Close' : 'Change'}
          </button>
        </div>

        {editing && (
          <form onSubmit={onSave} className="mt-3.5 space-y-3 border-t border-[#eef0ec] pt-3.5">
            <label className="block text-xs font-medium text-[#5e6876]">
              Program
              <select
                required
                value={academicProfile.program}
                onChange={(event) =>
                  onProfileChange((current) => ({ ...current, program: event.target.value }))
                }
                className="mt-1.5 block w-full rounded-md border border-[#e1e4df] bg-white px-3 py-2 text-sm text-[#1d2939] outline-none focus:border-[#16336d]"
              >
                <option value="" disabled>
                  Select program
                </option>
                {programOptions.map((program) => (
                  <option key={program} value={program}>
                    {program}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-[#5e6876]">
              Semester
              <select
                required
                value={academicProfile.semester}
                onChange={(event) =>
                  onProfileChange((current) => ({ ...current, semester: event.target.value }))
                }
                className="mt-1.5 block w-full rounded-md border border-[#e1e4df] bg-white px-3 py-2 text-sm text-[#1d2939] outline-none focus:border-[#16336d]"
              >
                <option value="" disabled>
                  Select semester
                </option>
                {semesterOptions.map((semester) => (
                  <option key={semester} value={semester}>
                    Semester {semester}
                  </option>
                ))}
              </select>
            </label>

            {sectionChoices.length > 0 && (
              <label className="block text-xs font-medium text-[#5e6876]">
                Section
                <select
                  required
                  value={academicProfile.section}
                  onChange={(event) => {
                    const selected = event.target.value;
                    onProfileChange((current) => ({ ...current, section: selected }));
                  }}
                  className="mt-1.5 block w-full rounded-md border border-[#e1e4df] bg-white px-3 py-2 text-sm text-[#1d2939] outline-none focus:border-[#16336d]"
                >
                  <option value="" disabled>
                    Select section
                  </option>
                  {sectionChoices.map((choice, index) => {
                    const optionValue = choice.section ?? NULL_SECTION_SELECTION;
                    return (
                      <option
                        key={`${optionValue}-${choice.short}-${index}`}
                        value={optionValue}
                      >
                        {choice.short}
                      </option>
                    );
                  })}
                </select>
              </label>
            )}

            {availabilityLoading && (
              <p className="text-[11px] text-[#667085]">Loading available semesters and sections…</p>
            )}
            {availabilityError && (
              <p role="alert" className="text-xs text-red-600">
                {availabilityError}{' '}
                {onRetryAvailability && (
                  <button
                    type="button"
                    onClick={onRetryAvailability}
                    className="font-semibold text-[#16336d] underline"
                  >
                    Retry
                  </button>
                )}
              </p>
            )}
            {error && (
              <p role="alert" className="text-xs text-red-600">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={
                saving ||
                availabilityLoading ||
                !semesterOptions.includes(Number(academicProfile.semester)) ||
                (sectionChoices.length > 0 && !academicProfile.section)
              }
              className="w-full rounded-md bg-[#16336d] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </form>
        )}

        {!user && (
          <Link
            to="/auth"
            className="mt-4 inline-flex min-h-11 items-center gap-1 rounded-md text-xs font-semibold text-[#16336d]"
          >
            Sign in or create account <Icon name="arrow" className="h-4 w-4" />
          </Link>
        )}
      </Card>

      {shouldShowPhoneInstallCard && (
        <div className="mt-2.5 rounded-xl border border-[#dce4f2] bg-white p-3.5 shadow-[0_2px_10px_rgba(27,39,58,0.03)]">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#172235]">Install app on phone</p>
              <p className="mt-0.5 text-xs text-[#667085]">
                Add to home screen for faster access and offline timetable.
              </p>
            </div>
            <button
              type="button"
              onClick={handlePhoneInstallClick}
              className="shrink-0 rounded-lg bg-[#16336d] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#102958]"
            >
              {canPromptInstall ? 'Install' : showInstallHint ? 'Hide steps' : 'Install'}
            </button>
          </div>
          {showInstallHint && (
            <p className="mt-2.5 border-t border-[#eef0ec] pt-2.5 text-xs leading-relaxed text-[#5e6876]">
              Open browser menu (⋮ or Share) and tap <strong>Add to Home screen</strong> / <strong>Install app</strong>.
            </p>
          )}
        </div>
      )}

      <div className="mt-2.5 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => openSubpage('teachers')}
          className="rounded-xl border border-[#e7e8e3] bg-white p-3 text-left shadow-[0_2px_10px_rgba(27,39,58,0.03)] transition hover:border-[#dce4f2] hover:shadow-[0_4px_14px_rgba(27,39,58,0.06)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16336d]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#eef2fa] text-[#16336d]">
            <Icon name="users" />
          </span>
          <span className="mt-2.5 block text-sm font-semibold text-[#172235]">Teacher info</span>
          <span className="mt-0.5 block text-xs text-[#667085]">
            {teachers.length
              ? `${teachers.length} ${teachers.length === 1 ? 'teacher' : 'teachers'}`
              : 'No teachers yet'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => openSubpage('courses')}
          className="rounded-xl border border-[#e7e8e3] bg-white p-3 text-left shadow-[0_2px_10px_rgba(27,39,58,0.03)] transition hover:border-[#dce4f2] hover:shadow-[0_4px_14px_rgba(27,39,58,0.06)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16336d]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#f5f1e7] text-[#7f5d22]">
            <Icon name="book" />
          </span>
          <span className="mt-2.5 block text-sm font-semibold text-[#172235]">Visible courses</span>
          <span className="mt-0.5 block text-xs text-[#667085]">
            {scheduleLoading
              ? 'Loading courses…'
              : scheduleError
                ? 'Courses unavailable'
                : courseCount
                  ? `${courseCount} ${courseCount === 1 ? 'course' : 'courses'}`
                  : 'No courses yet'}
          </span>
        </button>

        <Link
          to="/gpa"
          className="rounded-xl border border-[#e7e8e3] bg-white p-3 text-left shadow-[0_2px_10px_rgba(27,39,58,0.03)] transition hover:border-[#dce4f2] hover:shadow-[0_4px_14px_rgba(27,39,58,0.06)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16336d]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#eef2fa] text-[#16336d]">
            <Icon name="sliders" />
          </span>
          <span className="mt-2.5 block text-sm font-semibold text-[#172235]">GPA calculator</span>
          <span className="mt-0.5 block text-xs text-[#667085]">Marks, grades and CGPA</span>
        </Link>

        <button
          type="button"
          onClick={() => openSubpage('settings')}
          className="rounded-xl border border-[#e7e8e3] bg-white p-3 text-left shadow-[0_2px_10px_rgba(27,39,58,0.03)] transition hover:border-[#dce4f2] hover:shadow-[0_4px_14px_rgba(27,39,58,0.06)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16336d]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#f5f1e7] text-[#7f5d22]">
            <Icon name="settings" />
          </span>
          <span className="mt-2.5 block text-sm font-semibold text-[#172235]">
            {user ? 'Settings & sign out' : 'Settings'}
          </span>
          <span className="mt-0.5 block text-xs text-[#667085]">
            {user ? 'Account, grade scale, sign out' : 'Grade scale and app info'}
          </span>
        </button>
      </div>

      {navigationError && (
        <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">
          {navigationError}
        </p>
      )}
      {tabCustomizerOpen && (
        <TabBarCustomizerSheet
          visibleTabs={navigationTabs}
          onSave={onNavigationTabsChange}
          onClose={() => setTabCustomizerOpen(false)}
        />
      )}
    </>
  );
}
