import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatStudentHubTime, type StudentHubExam } from '@/lib/studentHubApi';
import ExamCard from '../exams/ExamCard';
import TasksCard from '../tasks/TasksCard';
import PapersCard from '../papers/PapersCard';
import type { StudentHubTask } from '@/lib/studentHubApi';
import type { MakeupClass, RoutineSlot, StudentHubSchedule } from '@/types/studentHub';
import { Card, Icon, titleCaseName } from '../shared';
import { loadMode, spreadMode, THEME_CHANGE_EVENT, type AppMode } from '@/lib/theme';
import { applyClassExceptions, isHeroEligible } from '@shared/classExceptions';
import { localDateString } from '@shared/makeup';

const accentPalette = ['bg-[#b8864b]', 'bg-[#2e8b6e]', 'bg-[#16336d]'];

function parseMinutes(timeStr?: string): number | null {
  if (!timeStr) return null;
  const trimmed = timeStr.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();

  if (meridiem === 'PM' && hours < 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;

  return hours * 60 + minutes;
}

function formatDuration(diffMins: number): string {
  if (diffMins <= 0) return 'NOW';
  const h = Math.floor(diffMins / 60);
  const m = diffMins % 60;
  if (h > 0 && m > 0) return `${h}H ${m}M`;
  if (h > 0) return `${h}H`;
  return `${m}M`;
}

function formatHeroTimeRange(start: string, end: string): string {
  const startFormatted = formatStudentHubTime(start);
  const endFormatted = formatStudentHubTime(end);
  const startParts = startFormatted.split(' ');
  const endParts = endFormatted.split(' ');

  if (startParts.length === 2 && endParts.length === 2 && startParts[1] === endParts[1]) {
    return `${startParts[0]} – ${endFormatted}`;
  }
  return `${startFormatted} – ${endFormatted}`;
}

function MakeupTag() {
  return (
    <span className="ml-1.5 shrink-0 rounded bg-violet-100 px-1.5 py-0.5 align-middle text-[9px] font-bold tracking-wide text-violet-800">
      MAKEUP
    </span>
  );
}

function CancelledTag() {
  return (
    <span className="ml-1.5 shrink-0 rounded bg-red-100 px-1.5 py-0.5 align-middle text-[9px] font-bold tracking-wide text-red-800">
      CANCELLED
    </span>
  );
}

function OnlineTag() {
  return (
    <span className="ml-1.5 shrink-0 rounded bg-blue-100 px-1.5 py-0.5 align-middle text-[9px] font-bold tracking-wide text-blue-800">
      ONLINE
    </span>
  );
}

function ClassStatusTag({ slot }: { slot: RoutineSlot }) {
  if (slot.classStatus === 'cancelled') return <CancelledTag />;
  if (slot.classStatus === 'online') return <OnlineTag />;
  return null;
}

export default function TodayTab({
  greeting,
  name,
  today,
  activeSlot,
  nextSlot,
  todaySlots,
  remainingSlots,
  schedule,
  scheduleLoading,
  scheduleError,
  exams,
  nextExamPapers,
  paperCount,
  showPapersCard,
  onOpenPapers,
  onOpenPapersPage,
  onOpenTimetable,
  onOpenTasks,
  tasks,
  onToggleTask,
  isGuest,
  needsSectionGuide = false,
  onSetSection,
  upcomingMakeup = [],
}: {
  greeting: string;
  name?: string | null;
  today: string;
  activeSlot: RoutineSlot | undefined;
  nextSlot: RoutineSlot | undefined;
  todaySlots: RoutineSlot[];
  remainingSlots: RoutineSlot[];
  schedule: StudentHubSchedule;
  scheduleLoading: boolean;
  scheduleError: string;
  exams: StudentHubExam[];
  nextExamPapers?: { courseCode: string; days: number; papers: number } | null;
  paperCount: number;
  showPapersCard: boolean;
  onOpenPapers: () => void;
  onOpenPapersPage: () => void;
  onOpenTimetable: () => void;
  onOpenTasks?: () => void;
  tasks: StudentHubTask[];
  onToggleTask: (task: StudentHubTask) => void;
  isGuest?: boolean;
  needsSectionGuide?: boolean;
  onSetSection?: () => void;
  upcomingMakeup?: MakeupClass[];
}) {
  const [showNotifications, setShowNotifications] = useState(false);
  const [mode, setMode] = useState<AppMode>(loadMode);
  useEffect(() => {
    const refresh = () => setMode(loadMode());
    window.addEventListener(THEME_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, refresh);
  }, []);
  const [nowMinutes, setNowMinutes] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });

  useEffect(() => {
    const update = () => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    };
    const timer = window.setInterval(update, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const heroSlot = activeSlot ?? nextSlot;

  // No class left today: at night (8pm onwards) preview tomorrow's
  // first class. Otherwise keep the plain "NO CLASSES" hero, and if
  // tomorrow has no class it stays "NO CLASSES" all night.
  const weekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const todayIndex = (new Date().getDay() + 6) % 7; // Mon=0 … Sun=6
  const tomorrowName = weekDays[(todayIndex + 1) % 7];
  const isNight = nowMinutes >= 20 * 60;
  const tomorrowDate = localDateString(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const upcomingSlot = heroSlot || !isNight
    ? undefined
    : applyClassExceptions(
        schedule.slots.filter((slot) => slot.day_of_week === tomorrowName),
        schedule.classExceptions ?? [],
        tomorrowDate,
      )
      .filter(isHeroEligible)
      .map((slot) => ({ slot, startMins: parseMinutes(slot.start_time) ?? 0 }))
      .sort((a, b) => a.startMins - b.startMins)[0];
  const upcomingLabel = upcomingSlot ? 'Tomorrow' : '';
  const heroMetaTypography = 'text-xs font-bold';

  const restSlots = remainingSlots.filter(
    (slot) => slot.id !== nextSlot?.id && slot.id !== activeSlot?.id
  );

  let heroStatusBadge = upcomingSlot ? `NEXT CLASS · ${upcomingLabel.toUpperCase()}` : 'NO CLASSES';
  if (heroSlot) {
    const startMins = parseMinutes(heroSlot.start_time);
    const endMins = parseMinutes(heroSlot.end_time);

    if (activeSlot && endMins !== null) {
      const rem = endMins - nowMinutes;
      heroStatusBadge = rem > 0 ? `NOW · ${formatDuration(rem)} LEFT` : 'NOW';
    } else if (startMins !== null) {
      const diff = startMins - nowMinutes;
      heroStatusBadge = diff > 0 ? `UP NEXT · IN ${formatDuration(diff)}` : 'UP NEXT';
    } else {
      heroStatusBadge = activeSlot ? 'NOW' : 'UP NEXT';
    }
  }

  // Before its day: own section, no MAKEUP tag (title says it).
  // On the day it joins hero/rest instead, with the tag.
  const upcomingMakeupSection = upcomingMakeup.length > 0 && (
    <Card compact dense className="mt-2">
      <h2 className="text-sm font-semibold text-[#172235]">Upcoming Makeup Class</h2>
      <div className="mt-2 space-y-2">
        {upcomingMakeup.map((makeup) => (
          <div key={makeup.id} className="flex items-stretch gap-2 border-t border-[#eef0ec] pt-2 first:border-0 first:pt-0">
            <div className="w-[64px] shrink-0 text-xs font-semibold text-[#16336d]">
              {new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${makeup.date}T12:00:00`))}
              <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">
                {formatStudentHubTime(makeup.start)} – {formatStudentHubTime(makeup.end)}
              </span>
            </div>
            <span aria-hidden="true" className="w-1 shrink-0 rounded-md bg-[#c48b45]" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[#172235]">
                {makeup.courseCode} · {makeup.courseName}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-[#667085]">
                {[makeup.type, makeup.room, makeup.teacher].filter(Boolean).join(' · ')}
              </p>
              {makeup.note && (
                <p className="mt-0.5 text-[11px] text-[#667085]">{makeup.note}</p>
              )}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );

  return (
    <>
      <header className="mb-2.5 flex items-center justify-between">
        <div>
          <p className="text-xs font-medium text-[#667085]">
            {greeting}, {name?.trim() ? titleCaseName(name.trim().split(/\s+/)[0]) : 'Student'}
          </p>
          <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.03em] text-[#172235]">
            {today}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Toggle dark mode"
            title="Dark mode"
            onClick={(e) => {
              const next = mode === 'dark' ? 'light' : 'dark';
              spreadMode(next, { x: e.clientX, y: e.clientY });
              setMode(next);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d] transition-transform duration-300 active:scale-90"
          >
            <span key={mode} className="dark-icon-anim flex">
              <Icon name={mode === 'dark' ? 'sun' : 'moon'} className="h-[22px] w-[22px]" />
            </span>
          </button>
          <button
            type="button"
            aria-label="Notifications"
            aria-expanded={showNotifications}
            title="No new notifications"
            onClick={() => setShowNotifications((prev) => !prev)}
            className="relative flex h-9 w-9 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d]"
          >
            <Icon name="bell" className="h-[22px] w-[22px]" />
          </button>
          {isGuest && (
            <Link
              to="/auth"
              className="flex h-9 items-center rounded-full bg-[#16336d] px-3.5 text-xs font-bold text-white"
            >
              Sign in
            </Link>
          )}
        </div>
      </header>

      {showNotifications && (
        <p className="mb-2.5 rounded-lg border border-[#e6e8e3] bg-white px-3 py-2.5 text-center text-sm text-[#667085]">
          No notifications yet.
        </p>
      )}

      <section className="relative overflow-hidden rounded-xl bg-[#103274] p-4 text-white shadow-[0_8px_20px_rgba(16,50,116,0.14)]">
        <div className="relative">
          <div className="flex items-center justify-between gap-2">
            <span className={`${heroMetaTypography} uppercase tracking-[0.06em] text-[#dce6ff]`}>
              {heroStatusBadge}
            </span>
            <span className={`${heroMetaTypography} text-white`}>
              {heroSlot
                ? formatHeroTimeRange(heroSlot.start_time, heroSlot.end_time)
                : upcomingSlot
                  ? formatHeroTimeRange(upcomingSlot.slot.start_time, upcomingSlot.slot.end_time)
                  : 'Today'}
            </span>
          </div>

          {heroSlot ? (
            <>
              <h2 className="mt-2.5 text-[19px] font-bold leading-snug tracking-[-0.02em] text-white">
                {heroSlot.course_code} -{' '}
                {heroSlot.course?.name ??
                  schedule.courses.find((course) => course.code === heroSlot.course_code)?.name ??
                  'Class'}
                {heroSlot.makeup && <MakeupTag />}
                <ClassStatusTag slot={heroSlot} />
              </h2>
              <p className="mt-1 text-xs font-medium text-white/80">
                {heroSlot.makeup && !heroSlot.room && heroSlot.slot_type
                  ? `${heroSlot.slot_type} · ${heroSlot.teacher_name || 'Instructor not set'}`
                  : heroSlot.teacher_name || 'Instructor not set'}
              </p>
              {heroSlot.makeup && heroSlot.makeupNote && (
                <p className="mt-1 text-xs text-white/75">{heroSlot.makeupNote}</p>
              )}
              {heroSlot.exceptionNote && (
                <p className="mt-1 text-xs text-white/75">{heroSlot.exceptionNote}</p>
              )}
              {heroSlot.exceptionLink && (
                <a href={heroSlot.exceptionLink} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs font-semibold text-[#dce6ff] underline">
                  Join online class
                </a>
              )}
              {heroSlot.room && (
                <div className="mt-3">
                  <span className="hero-room-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold shadow-2xs">
                    <Icon name="pin" className="h-3.5 w-3.5" />
                    {heroSlot.room}
                    {heroSlot.slot_type
                      ? ` (${heroSlot.slot_type.toLowerCase() === 'lecture' ? 'Class' : heroSlot.slot_type})`
                      : ''}
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="mt-2">
              <h2 className="text-base font-semibold">
                {scheduleLoading
                  ? 'Loading your schedule…'
                  : upcomingSlot
                    ? `${upcomingSlot.slot.course_code} - ${upcomingSlot.slot.course?.name ??
                    schedule.courses.find((course) => course.code === upcomingSlot.slot.course_code)?.name ??
                    'Class'
                    }`
                    : 'You’re all caught up'}
              </h2>
              <p className="mt-1 text-xs text-white/75">
                {scheduleError ||
                  (upcomingSlot
                    ? `${todaySlots.length ? 'No classes remain today. ' : ''}Next: ${upcomingLabel}${upcomingSlot.slot.room ? ` · ${upcomingSlot.slot.room}` : ''
                    }${upcomingSlot.slot.teacher_name ? ` · ${upcomingSlot.slot.teacher_name}` : ''}`
                    : todaySlots.length
                      ? 'No classes remain today.'
                      : 'No classes scheduled for today.')}
              </p>
            </div>
          )}
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={onOpenTimetable}
              className="inline-flex items-center gap-1 text-xs font-bold text-white"
              style={{ minHeight: 0, background: 'transparent', border: 'none', padding: 0 }}
            >
              Full Calendar <Icon name="arrow" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>


      {restSlots.length > 0 && (
        <Card compact dense className="mt-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#172235]">Rest of today</h2>
            <button
              type="button"
              onClick={onOpenTimetable}
              className="inline-flex items-center gap-1 rounded-full px-2 text-xs font-semibold text-[#16336d]"
            >
              Full week <Icon name="arrow" className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2 space-y-2">
            {restSlots.map((slot, index) => {
              const barColor =
                slot.slot_type?.toLowerCase() === 'lab'
                  ? 'bg-[#2e8b6e]'
                  : accentPalette[index % accentPalette.length];
              const courseTitle =
                slot.course?.name ??
                schedule.courses.find((course) => course.code === slot.course_code)?.name ??
                'Class';

              return (
                <div
                  key={slot.id}
                  className={`flex items-stretch gap-2 border-t border-[#eef0ec] pt-2 first:border-0 first:pt-0 ${slot.classStatus === 'cancelled' ? 'opacity-55' : ''}`}
                >
                  <div className="w-[64px] shrink-0 text-xs font-semibold text-[#16336d]">
                    {formatStudentHubTime(slot.start_time)}
                    <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">
                      {formatStudentHubTime(slot.end_time)}
                    </span>
                  </div>

                  <span
                    aria-hidden="true"
                    className={`w-1 shrink-0 rounded-md ${barColor}`}
                  />

                  <div className="min-w-0 flex-1">
                    <p className={`flex items-center text-xs font-semibold text-[#172235] ${slot.classStatus === 'cancelled' ? 'line-through' : ''}`}>
                      <span className="min-w-0 truncate">{slot.course_code} · {courseTitle}</span>
                      {slot.makeup && <MakeupTag />}
                      <ClassStatusTag slot={slot} />
                      {slot.classStatus !== 'cancelled' && (parseMinutes(slot.start_time) ?? Infinity) <= nowMinutes && (
                        <span className="ml-1.5 rounded bg-emerald-100 px-1 py-0.5 text-[9px] font-bold text-emerald-800">
                          NOW
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-[#667085]">
                      {[slot.slot_type, slot.teacher_name].filter(Boolean).join(' · ')}
                    </p>
                    {slot.makeup && slot.makeupNote && (
                      <p className="mt-0.5 text-[11px] text-[#667085]">{slot.makeupNote}</p>
                    )}
                    {slot.exceptionNote && (
                      <p className="mt-0.5 text-[11px] text-[#667085]">{slot.exceptionNote}</p>
                    )}
                    {slot.exceptionLink && (
                      <a href={slot.exceptionLink} target="_blank" rel="noreferrer" className="mt-0.5 block truncate text-[11px] font-semibold text-[#16336d] underline">
                        Join online class
                      </a>
                    )}
                    {slot.room && (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-[#dce4f2] bg-[#eef2fa] px-2 py-0.5 text-[11px] font-semibold text-[#16336d]">
                        <Icon name="pin" className="h-3 w-3 text-[#16336d]" />
                        {slot.room}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {upcomingMakeupSection}
      {needsSectionGuide ? (
        <Card compact dense className="mt-2">
          <h2 className="text-sm font-semibold text-[#172235]">Set a section first</h2>
          <p className="mt-1 text-xs text-[#667085]">
            Set a section first from your profile to see your timetable, exams and deadlines.
          </p>
          <button
            type="button"
            onClick={() => onSetSection?.()}
            className="mt-3 w-full rounded-full bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white"
          >
            Set my section
          </button>
        </Card>
      ) : (
        <>
          <ExamCard exams={exams} nextExamPapers={nextExamPapers} onOpenPapers={onOpenPapers} />
          <TasksCard tasks={tasks} courses={schedule.courses} onOpen={onOpenTimetable} onOpenTasks={onOpenTasks} onToggle={onToggleTask} />
        </>
      )}
      {showPapersCard && <PapersCard count={paperCount} onOpen={onOpenPapersPage} />}


      <Link
        to="/gpa"
        className="mt-2 flex items-center justify-between gap-3 rounded-2xl border border-[#dce4f2] bg-[#eef2fa] px-4 py-3.5 transition hover:bg-[#e6ecf7]"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-xs font-bold text-[#16336d] shadow-2xs">
            GPA
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#1c2f54]">GPA Calculator</h3>
            <p className="text-xs text-[#475467]">Calculate SGPA, CGPA &amp; marks</p>
          </div>
        </div>
        <Icon name="arrow" className="h-4 w-4 text-[#16336d]" />
      </Link>
    </>
  );
}
