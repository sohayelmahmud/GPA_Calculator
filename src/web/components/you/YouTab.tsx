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
import { settingsFromSearch } from '@shared/backNavigation';
import TabBarCustomizerSheet from '../nav/TabBarCustomizerSheet';
import TeacherInfoPage from './TeacherInfoPage';
import { CrDeadlinesPage, CrExamsPage, CrMakeupPage, CrTimetablePage, type CrProfileTarget } from './CrEditPages';
import { crSectionLabel, type CrApplication, type CrSection } from '@/lib/studentHubApi';
import VisibleCoursesPage from './VisibleCoursesPage';
import OverlayPicker from '../shared/OverlayPicker';
import ErrorBoundary from '../shared/ErrorBoundary';
import { CharCounter } from '../shared/FieldError';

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

function Picker(props: {
  label: string; value: string; placeholder: string;
  options: Array<{ value: string; label: string }>; onChange: (v: string) => void;
  openSignal?: number;
}) {
  return <OverlayPicker {...props} />;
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
  hiddenCourseCodes = [],
  onHideCourse,
  onUnhideCourse,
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
  crSections = [],
  isOwner = false,
  crApplication = null,
  onApplyCr,
  profileTarget = { program: null, semester: null, section: null },
  onCrTimetableChanged,
  onCrExamsChanged,
  onCrDeadlinesChanged,
  openProgramPickerSignal = 0,
  needsSectionGuide = false,
  onSetSection,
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
  hiddenCourseCodes?: string[];
  onHideCourse?: (courseCode: string) => void;
  onUnhideCourse?: (courseCode: string) => void;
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
  crSections?: CrSection[];
  isOwner?: boolean;
  crApplication?: CrApplication | null;
  onApplyCr?: (message: string, screenshots: Blob[]) => Promise<void>;
  profileTarget?: CrProfileTarget;
  onCrTimetableChanged?: () => void;
  onCrExamsChanged?: () => void;
  onCrDeadlinesChanged?: () => void;
  openProgramPickerSignal?: number;
  needsSectionGuide?: boolean;
  onSetSection?: () => void;
}) {
  const [tabCustomizerOpen, setTabCustomizerOpen] = useState(false);
  const [crMessage, setCrMessage] = useState('');
  const [crApplying, setCrApplying] = useState(false);
  const [crApplyError, setCrApplyError] = useState('');
  const [crShots, setCrShots] = useState<{ blob: Blob; url: string }[]>([]);
  const [showInstallHint, setShowInstallHint] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const routeState =
    location.state && typeof location.state === 'object'
      ? (location.state as Record<string, unknown>)
      : {};
  const requestedSubpage = routeState.studentHubYouPage;
  const urlSettingsPage = settingsFromSearch(location.search).page;
  const activeSubpage =
    requestedSubpage === 'teachers' || requestedSubpage === 'courses' || requestedSubpage === 'settings'
      ? requestedSubpage
      : urlSettingsPage ? 'settings' : null;
  // CR pages are history subpages: phone back returns to profile.
  const requestedCrPage = routeState.studentHubCrPage;
  const crPage = requestedCrPage === 'deadlines' || requestedCrPage === 'timetable' || requestedCrPage === 'exams' || requestedCrPage === 'makeup' || requestedCrPage === 'apply'
    ? requestedCrPage
    : null;
  const openCrPage = (page: 'deadlines' | 'timetable' | 'exams' | 'makeup' | 'apply') => {
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      state: { ...routeState, activeTab: 'You', studentHubCrPage: page },
    });
  };
  const closeCrPage = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true, state: { activeTab: 'You' } });
  };
  const requestedSettingsPage = routeState.studentHubSettingsPage;
  const initialSettingsPage: SettingsPage = urlSettingsPage
    ?? (requestedSettingsPage === 'gradeScale'
      || requestedSettingsPage === 'contact'
      || requestedSettingsPage === 'terms'
      || requestedSettingsPage === 'privacy'
      || requestedSettingsPage === 'accountSecurity'
      || requestedSettingsPage === 'about'
      || requestedSettingsPage === 'whatsNew'
      || requestedSettingsPage === 'aiAccess'
      ? requestedSettingsPage
      : 'menu');
  const teachers = [...new Set(schedule.slots.map((slot) => slot.teacher_name).filter((name) => name && name.trim().toUpperCase() !== 'HYBRID'))];
  const courseCount = schedule.courses.length;
  const creditCount = schedule.courses.reduce((sum, course) => sum + (Number(course.credits) || 0), 0);
  // Form state can lag the saved profile; fall back to the user's
  // saved programme/semester/section so the card never drops to the
  // plain "BCS-2B" line while the form catches up.
  const detailProgram = academicProfile.program || user?.program || '';
  const detailSemester = academicProfile.semester || (user?.semester ? String(user.semester) : '');
  const rawDetailSection = academicProfile.section || user?.section || '';
  // Sole-A alias display: stored "2A" shows as canonical bare section.
  const detailSection = sectionChoices.length === 1
    && detailSemester
    && rawDetailSection.trim().toUpperCase() === `${detailSemester}A`
    && sectionChoices[0].section === String(detailSemester)
    ? String(detailSemester)
    : rawDetailSection;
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
        hiddenCourseCodes={hiddenCourseCodes}
        onHideCourse={onHideCourse}
        onUnhideCourse={onUnhideCourse}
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
        onBack={closeCrPage}
      />
    );
  }

  if (crPage === 'deadlines') {
    return (
      <ErrorBoundary onBack={closeCrPage} resetKey="cr-deadlines">
      <CrDeadlinesPage
        crSections={crSections}
        isOwner={isOwner}
        profileTarget={profileTarget}
        onBack={closeCrPage}
        onChanged={() => onCrDeadlinesChanged?.()}
      />
      </ErrorBoundary>
    );
  }
  if (crPage === 'timetable') {
    return (
      <ErrorBoundary onBack={closeCrPage} resetKey="cr-timetable">
      <CrTimetablePage
        crSections={crSections}
        isOwner={isOwner}
        profileTarget={profileTarget}
        onBack={closeCrPage}
        onChanged={() => onCrTimetableChanged?.()}
      />
      </ErrorBoundary>
    );
  }
  if (crPage === 'exams') {
    return (
      <ErrorBoundary onBack={closeCrPage} resetKey="cr-exams">
      <CrExamsPage
        crSections={crSections}
        isOwner={isOwner}
        profileTarget={profileTarget}
        onBack={closeCrPage}
        onChanged={() => onCrExamsChanged?.()}
      />
      </ErrorBoundary>
    );
  }

  if (crPage === 'makeup') {
    return (
      <ErrorBoundary onBack={closeCrPage} resetKey="cr-makeup">
      <CrMakeupPage
        crSections={crSections}
        isOwner={isOwner}
        profileTarget={profileTarget}
        onBack={closeCrPage}
        onChanged={() => onCrTimetableChanged?.()}
      />
      </ErrorBoundary>
    );
  }

  const canManageCr = Boolean(user) && (isOwner || crSections.length > 0);
  const addCrShots = async (files: FileList | null) => {
    if (!files?.length) return;
    setCrApplyError('');
    const picked = [...files].slice(0, 3 - crShots.length);
    if (!picked.length) { setCrApplyError('You can add up to 3 screenshots.'); return; }
    try {
      const added: { blob: Blob; url: string }[] = [];
      for (const file of picked) {
        if (!file.type.startsWith('image/')) throw new Error('Screenshots must be images.');
        // Downscale to max 1600px JPEG so uploads stay small.
        const bitmap = await createImageBitmap(file).catch(() => null);
        let blob: Blob = file;
        if (bitmap) {
          const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(bitmap.width * scale);
          canvas.height = Math.round(bitmap.height * scale);
          canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          blob = await new Promise<Blob>((resolve) =>
            canvas.toBlob((b) => resolve(b ?? file), 'image/jpeg', 0.82));
        }
        if (blob.size > 2 * 1024 * 1024) throw new Error('Each screenshot must be under 2 MB.');
        added.push({ blob, url: URL.createObjectURL(blob) });
      }
      setCrShots((prev) => [...prev, ...added].slice(0, 3));
    } catch (shotError) {
      setCrApplyError(shotError instanceof Error ? shotError.message : 'Could not read that image.');
    }
  };
  const applyForCr = async () => {
    if (!onApplyCr) return;
    if (crShots.length < 1) {
      setCrApplyError('Upload 1-3 verification screenshots first.');
      return;
    }
    setCrApplying(true);
    setCrApplyError('');
    try {
      await onApplyCr(crMessage, crShots.map((s) => s.blob));
      setCrMessage('');
      crShots.forEach((s) => URL.revokeObjectURL(s.url));
      setCrShots([]);
      closeCrPage();
    } catch (applyError) {
      setCrApplyError(applyError instanceof Error ? applyError.message : 'Unable to send CR application');
    } finally {
      setCrApplying(false);
    }
  };

  if (crPage === 'apply') {
    const subtitle = detailProgram && detailSemester
      ? `${detailProgram} ${detailSemester}${sectionLabel}`
      : profileDetailLine;
    return (
      <div>
        <header className="mb-5 flex items-center gap-3">
          <button type="button" onClick={closeCrPage} aria-label="Back"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e8edf7] transition hover:bg-[#dce4f2]">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.03em] text-[#172235]">Become the CR</h1>
            <p className="text-xs text-[#667085]">{subtitle}</p>
          </div>
        </header>

        <Card compact dense>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#667085]">What you get</p>
          <ul className="mt-2 grid gap-2">
            {[
              "Post deadlines for your section",
              "Add makeup classes for your section",
              "Edit your section's timetable",
              "Edit your section's exams",
            ].map((item) => (
              <li key={item} className="flex items-center gap-2 text-sm text-[#1d2939]">
                <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 12.5l5 5L20 6.5" />
                </svg>
                {item}
              </li>
            ))}
          </ul>
        </Card>

        <label className="mt-5 block text-sm font-semibold text-[#172235]">
          Anything we should know? <span className="font-normal text-[#667085]">(optional)</span>
          <input
            value={crMessage}
            onChange={(event) => setCrMessage(event.target.value)}
            placeholder="e.g. I was elected CR this semester"
            maxLength={500}
            className="mt-2 w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm font-normal text-[#1d2939] outline-none focus:border-[#16336d]"
          />
          <span className="mt-1 flex justify-end"><CharCounter length={crMessage.length} showAt={450} amberAt={480} max={500} /></span>
        </label>

        <p className="mt-5 text-sm font-semibold text-[#172235]">Proof you're the CR</p>
        {crShots.length > 0 && (
          <div className="mt-2 flex gap-2">
            {crShots.map((shot, i) => (
              <span key={shot.url} className="relative">
                <img src={shot.url} alt={`Proof screenshot ${i + 1}`}
                  className="h-20 w-20 rounded-xl object-cover" />
                <button type="button" aria-label={`Remove screenshot ${i + 1}`}
                  onClick={() => {
                    URL.revokeObjectURL(shot.url);
                    setCrShots((prev) => prev.filter((_, j) => j !== i));
                  }}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-white shadow">
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="#dc2626" strokeWidth="3.5" strokeLinecap="round">
                    <path d="M5 5l14 14M19 5L5 19" />
                  </svg>
                </button>
              </span>
            ))}
          </div>
        )}
        {crShots.length < 3 && (
          <label className="mt-2 flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed border-[#c7d2e8] bg-[#f7f9fd] px-4 py-6 text-center transition hover:bg-[#eef2fa]">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="#16336d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 16V4m0 0l-4 4m4-4l4 4" />
              <path d="M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />
            </svg>
            <span className="mt-2 text-sm font-semibold text-[#16336d]">
              Attach a screenshot{crShots.length ? ` (${crShots.length}/3)` : ''}
            </span>
            <span className="mt-1 text-xs leading-4 text-[#667085]">
              A screenshot of the class WhatsApp group showing you as admin,
              or a message from your teacher or department. Up to 3.
            </span>
            <input type="file" accept="image/*" multiple className="hidden"
              onChange={(event) => { void addCrShots(event.target.files); event.target.value = ''; }} />
          </label>
        )}
        {crApplyError && <p role="alert" className="mt-3 text-xs font-semibold text-red-600">{crApplyError}</p>}
        <button
          type="button"
          disabled={crApplying || crShots.length < 1}
          onClick={() => void applyForCr()}
          className={crShots.length < 1
            ? 'mt-6 w-full rounded-full bg-[#d7dbe2] px-4 py-3 text-sm font-semibold text-[#8a94a6] disabled:cursor-not-allowed'
            : 'mt-6 w-full rounded-full bg-[#16336d] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-60'}
        >
          {crApplying ? 'Sending…' : crShots.length < 1 ? 'Attach proof to submit' : 'Submit application'}
        </button>
      </div>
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
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="min-w-0 truncate text-[17px] font-bold leading-snug text-[#172235]">
                {displayName}
              </h2>
              {user && isOwner && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#16336d] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#f5c542]">
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-3 w-3">
                    <path d="M3 18h18l-1.2-9.2-4.8 3.6L12 5l-3 7.4-4.8-3.6L3 18zm0 2h18v1.5H3V20z" />
                  </svg>
                  Owner
                </span>
              )}
              {user && !isOwner && crSections.length > 0 && (
                <span className="inline-flex shrink-0 items-center rounded-full bg-[#e8edf7] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#16336d]">
                  CR · {crSections.map((entry) => crSectionLabel(entry)).join(', ')}
                </span>
              )}
            </div>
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
            <Picker label="Program" placeholder="Select program" value={academicProfile.program} openSignal={openProgramPickerSignal}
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

      {user && canManageCr && (
        <Card primary flush className="mt-2.5 divide-y divide-[#eef0ec] overflow-hidden [border-radius:12px_!important]">
          <div className="px-3.5 py-3">
            <p className="text-sm font-bold text-[#172235]">
              {isOwner
                ? `You're the Owner`
                : `You're CR of ${crSections.map((entry) => crSectionLabel(entry)).join(', ')}`}
            </p>
            <p className="mt-0.5 text-xs text-[#667085]">
              {isOwner
                ? 'You can manage any section deadlines, makeup classes, exams and timetable here.'
                : 'You can manage your section deadlines, makeup classes, exams and timetable here.'}
            </p>
          </div>
          {([
            { page: 'deadlines' as const, title: 'Section deadlines', subtitle: 'Quizzes, assignments and labs', icon: 'flag', tone: 'cr-row-tile' },
            { page: 'makeup' as const, title: 'Makeup classes', subtitle: 'One-time classes for a specific date', icon: 'makeup', tone: 'cr-row-tile' },
            { page: 'exams' as const, title: 'Edit section exams', subtitle: 'Datesheet, times and rooms', icon: 'exam', tone: 'cr-row-tile' },
            { page: 'timetable' as const, title: 'Edit section timetable', subtitle: 'Classes, rooms and teachers', icon: 'timetable', tone: 'cr-row-tile' },
          ]).map((row) => (
            <button
              key={row.page}
              type="button"
              onClick={() => openCrPage(row.page)}
              className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-[#f7f8f5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16336d]"
            >
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] ${row.tone}`}>
                <Icon name={row.icon} className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-[#172235]">{row.title}</span>
                <span className="mt-0.5 block truncate text-xs text-[#667085]">{row.subtitle}</span>
              </span>
              <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#667085]" />
            </button>
          ))}
        </Card>
      )}

      {user && crApplication && (
        <Card compact dense className="mt-2.5">
          <p className="text-sm font-bold text-[#172235]">CR application pending</p>
          <p className="mt-0.5 text-xs text-[#667085]">
            For {crSectionLabel(crApplication)}. You will get CR access once it is approved.
          </p>
        </Card>
      )}

      {user && !canManageCr && !crApplication && (
        <Card compact dense className="mt-2.5">
          <p className="text-sm font-bold text-[#172235]">Become a CR</p>
          <p className="mt-0.5 text-xs text-[#667085]">
            Help manage your section's deadlines, timetable and exams.
          </p>
          {needsSectionGuide ? (
            <button
              type="button"
              onClick={() => onSetSection?.()}
              className="mt-3 w-full rounded-full bg-[#16336d] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#102958]"
            >
              Set your section first
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openCrPage('apply')}
              className="mt-3 w-full rounded-full bg-[#16336d] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#102958]"
            >
              Apply to be CR
            </button>
          )}
        </Card>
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
