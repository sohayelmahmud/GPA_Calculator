import { useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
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

function Picker({ label, value, placeholder, options, onChange }: {
  label: string; value: string; placeholder: string;
  options: Array<{ value: string; label: string }>; onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);
  return (
    <div className="block text-xs font-medium text-[#5e6876]">
      {label}
      <button type="button" onClick={() => setOpen(true)}
        className="mt-1.5 flex w-full items-center justify-between rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]">
        <span>{selected?.label ?? placeholder}</span>
        <Icon name="chevron" className="h-4 w-4 rotate-90 text-[#98a2b3]" />
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#172235]/45 px-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="sheet-dialog w-full max-w-md rounded-2xl border border-[#e7e8e3] p-4 pb-6 shadow-[0_12px_32px_rgba(23,34,53,0.22)]"
            style={{
              backgroundColor: 'rgba(247, 248, 246, 0.96)',
              backdropFilter: 'blur(12px)',
              WebkitBackdropFilter: 'blur(12px)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <p className="text-base font-bold text-[#172235]">{placeholder}</p>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-transparent text-red-600 transition hover:bg-red-50"
                style={{ minHeight: 0 }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="h-5 w-5"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
            <div className="max-h-[50vh] space-y-1 overflow-y-auto">
              {options.map((o) => (
                <button key={o.value} type="button" onClick={() => { onChange(o.value); setOpen(false); }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-sm font-semibold ${o.value === value ? 'bg-[#16336d] text-white' : 'text-[#172235] hover:bg-[#eef2fa]'}`}>
                  {o.label}
                  {o.value === value && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><path d="M20 6L9 17l-5-5" /></svg>}
                </button>
              ))}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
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
  onAddCourse,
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
  onAddCourse?: () => void;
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
  const creditCount = schedule.courses.reduce((sum, course) => sum + (Number(course.credits) || 0), 0);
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
        onAddCourse={onAddCourse}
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
            onClick={() => openSubpage('settings')}
            aria-label="Open settings"
            title="Settings"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d] transition hover:bg-[#dce4f2]"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.85}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-[22px] w-[22px]"
            >
              <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
        </div>
      </header>

      <Card compact primary>
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#e8edf7] text-base font-bold text-[#16336d]">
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
            className="shrink-0 rounded-full border border-[#dce4f2] px-3 py-1 text-xs font-semibold text-[#16336d] transition hover:bg-[#eef2fa]"
          >
            {editing ? 'Close' : 'Change'}
          </button>
        </div>

        {editing && (
          <form onSubmit={onSave} className="mt-3.5 space-y-3 border-t border-[#eef0ec] pt-3.5">
            <Picker label="Program" placeholder="Select program" value={academicProfile.program}
              options={programOptions.map((program) => ({ value: program, label: program }))}
              onChange={(v) => onProfileChange((current) => ({ ...current, program: v }))} />

            <Picker label="Semester" placeholder="Select semester" value={academicProfile.semester}
              options={semesterOptions.map((semester) => ({ value: String(semester), label: `Semester ${semester}` }))}
              onChange={(v) => onProfileChange((current) => ({ ...current, semester: v }))} />

            {sectionChoices.length > 0 && (
              <Picker label="Section" placeholder="Select section" value={academicProfile.section}
                options={sectionChoices.map((choice) => ({ value: choice.section ?? NULL_SECTION_SELECTION, label: choice.short }))}
                onChange={(v) => onProfileChange((current) => ({ ...current, section: v }))} />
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
              className="w-full rounded-full bg-[#16336d] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </form>
        )}

        {!user && (
          <Link
            to="/auth"
            className="mt-4 inline-flex min-h-11 items-center gap-1 rounded-full text-xs font-semibold text-[#16336d]"
          >
            Sign in or create account <Icon name="arrow" className="h-4 w-4" />
          </Link>
        )}
      </Card>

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
          className="col-span-2 flex items-center gap-3 rounded-xl bg-[#16336d] p-3.5 text-left shadow-[0_10px_24px_rgba(22,51,109,0.18)] transition hover:bg-[#102958] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16336d]"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-white/15 text-white">
            <Icon name="sliders" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold text-white">GPA calculator</span>
            <span className="mt-0.5 block text-xs text-white/70">Marks, grades and CGPA</span>
          </span>
          <span aria-hidden="true" className="shrink-0 text-lg text-white/80">›</span>
        </Link>

        <button
          type="button"
          onClick={() => setTabCustomizerOpen(true)}
          className="col-span-2 flex items-center gap-3 rounded-xl border border-[#e7e8e3] bg-white p-3 text-left shadow-[0_2px_10px_rgba(27,39,58,0.03)] transition hover:border-[#dce4f2] hover:shadow-[0_4px_14px_rgba(27,39,58,0.06)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16336d]"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#f5f1e7] text-[#7f5d22]">
            <Icon name="compass" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-[#172235]">Edit tabs</span>
            <span className="mt-0.5 block text-xs text-[#667085]">Choose which tabs show below</span>
          </span>
          <span aria-hidden="true" className="shrink-0 text-[#98a2b3]">›</span>
        </button>
      </div>

      {shouldShowPhoneInstallCard && (
        <div className="mt-2.5 rounded-xl border border-[#dce4f2] bg-white px-3 py-2 shadow-[0_2px_10px_rgba(27,39,58,0.03)]">
          <div className="flex items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold leading-tight text-[#172235]">
                Install app on phone
              </p>
              <p className="mt-0.5 truncate text-[11px] leading-tight text-[#667085]">
                Quick home-screen access
              </p>
            </div>
            <button
              type="button"
              onClick={handlePhoneInstallClick}
              className="shrink-0 rounded-full bg-[#16336d] px-2.5 py-1 text-[11px] font-semibold leading-none text-white transition hover:bg-[#102958]"
            >
              {canPromptInstall ? 'Install' : showInstallHint ? 'Hide steps' : 'Install'}
            </button>
          </div>
          {showInstallHint && (
            <p className="mt-2 border-t border-[#eef0ec] pt-2 text-[11px] leading-snug text-[#5e6876]">
              Open browser menu (⋮ or Share) and tap <strong>Add to Home screen</strong> / <strong>Install app</strong>.
            </p>
          )}
        </div>
      )}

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
