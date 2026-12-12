import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatStudentHubTime, type StudentHubExam } from '@/lib/studentHubApi';
import type { RoutineSlot, StudentHubSchedule } from '@/types/studentHub';
import { Card, Icon, titleCaseName } from '../shared';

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


function formatExamDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
}

function examDaysLabel(iso: string): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const examDay = new Date(`${iso}T00:00:00`);
  const days = Math.round((examDay.getTime() - today.getTime()) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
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
  onOpenTimetable,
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
  onOpenTimetable: () => void;
}) {
  const [showNotifications, setShowNotifications] = useState(false);
  const [showAllExams, setShowAllExams] = useState(false);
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
  const upcomingSlot = heroSlot || !isNight
    ? undefined
    : schedule.slots
        .filter((slot) => slot.day_of_week === tomorrowName)
        .map((slot) => ({ slot, startMins: parseMinutes(slot.start_time) ?? 0 }))
        .sort((a, b) => a.startMins - b.startMins)[0];
  const upcomingLabel = upcomingSlot ? 'Tomorrow' : '';
  const heroMetaTypography = 'text-xs font-bold';

  const todayIso = new Date().toLocaleDateString('en-CA');
  const nextExam = exams.find((exam) => exam.date >= todayIso);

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

  return (
    <>
      <header className="mb-2.5 flex items-center justify-between">
        <div>
          <p className="text-xs font-medium text-[#667085]">
            {greeting}, {name?.trim() ? titleCaseName(name.trim().split(/\s+/)[0]) : 'Student'}
          </p>
          <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.03em] text-[#172235]">
            {today}
          </h1>
        </div>
        <button
          type="button"
          aria-label="Notifications"
          aria-expanded={showNotifications}
          title="No new notifications"
          onClick={() => setShowNotifications((prev) => !prev)}
          className="relative flex h-11 w-11 items-center justify-center rounded-full border border-[#e4e6e1] bg-white text-[#344054] shadow-2xs"
        >
          <Icon name="bell" />
        </button>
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
              </h2>
              <p className="mt-1 text-xs font-medium text-white/80">
                {heroSlot.teacher_name || 'Instructor not set'}
              </p>
              {heroSlot.room && (
                <div className="mt-3">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-[#eaedf3] px-3 py-1.5 text-xs font-bold text-[#103274] shadow-2xs">
                    <Icon name="pin" className="h-3.5 w-3.5 text-[#103274]" />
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
                    ? `${upcomingSlot.slot.course_code} - ${
                        upcomingSlot.slot.course?.name ??
                        schedule.courses.find((course) => course.code === upcomingSlot.slot.course_code)?.name ??
                        'Class'
                      }`
                    : 'You’re all caught up'}
              </h2>
              <p className="mt-1 text-xs text-white/75">
                {scheduleError ||
                  (upcomingSlot
                    ? `${todaySlots.length ? 'No classes remain today. ' : ''}Next: ${upcomingLabel}${
                        upcomingSlot.slot.room ? ` · ${upcomingSlot.slot.room}` : ''
                      }${upcomingSlot.slot.teacher_name ? ` · ${upcomingSlot.slot.teacher_name}` : ''}`
                    : todaySlots.length
                      ? 'No classes remain today.'
                      : 'No classes scheduled for today.')}
              </p>
            </div>
          )}
        </div>
      </section>


      {nextExam && (
        <Card compact dense className="mt-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#172235]">
              Next exam · {examDaysLabel(nextExam.date)}
            </h2>
            {exams.length > 1 && (
              <button
                type="button"
                onClick={() => setShowAllExams((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-md px-2 text-xs font-semibold text-[#16336d]"
              >
                {showAllExams ? 'Hide' : `All ${exams.length} exams`}
              </button>
            )}
          </div>
          <div className="mt-2 space-y-2">
            {(showAllExams ? exams : [nextExam]).map((exam) => {
              const past = exam.date < todayIso;
              return (
                <div key={exam.courseCode} className={`flex items-stretch gap-2 border-t border-[#eef0ec] pt-2 first:border-0 first:pt-0 ${past ? 'opacity-50' : ''}`}>
                  <div className="w-[64px] shrink-0 text-xs font-semibold text-[#16336d]">
                    {formatExamDate(exam.date)}
                    <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">
                      {formatStudentHubTime(exam.startTime)}
                    </span>
                  </div>
                  <span aria-hidden="true" className="w-1 shrink-0 rounded-md bg-[#b8864b]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#172235]">
                      {exam.courseCode} · {exam.courseTitle}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-[#667085]">
                      {formatStudentHubTime(exam.startTime)} – {formatStudentHubTime(exam.endTime)}
                      {exam.teacher ? ` · ${exam.teacher}` : ''}
                    </p>
                    {exam.rooms.length > 0 && (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-[#dce4f2] bg-[#eef2fa] px-2 py-0.5 text-[11px] font-semibold text-[#16336d]">
                        <Icon name="pin" className="h-3 w-3 text-[#16336d]" />
                        {exam.rooms.join(' / ')}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {restSlots.length > 0 && (
        <Card compact dense className="mt-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#172235]">Rest of today</h2>
            <button
              type="button"
              onClick={onOpenTimetable}
              className="inline-flex items-center gap-1 rounded-md px-2 text-xs font-semibold text-[#16336d]"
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
                  className="flex items-stretch gap-2 border-t border-[#eef0ec] pt-2 first:border-0 first:pt-0"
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
                    <p className="truncate text-xs font-semibold text-[#172235]">
                      {slot.course_code} · {courseTitle}
                      {(parseMinutes(slot.start_time) ?? Infinity) <= nowMinutes && (
                        <span className="ml-1.5 rounded bg-emerald-100 px-1 py-0.5 text-[9px] font-bold text-emerald-800">
                          NOW
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-[#667085]">
                      {slot.slot_type}
                      {slot.teacher_name ? ` · ${slot.teacher_name}` : ''}
                    </p>
                    {slot.room && (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-[#dce4f2] bg-[#eef2fa] px-2 py-0.5 text-[11px] font-semibold text-[#16336d]">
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

      <Link
        to="/gpa"
        className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded-md border border-[#dce4f2] bg-[#eef2fa] px-3 py-2.5 transition hover:bg-[#e6ecf7]"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-xs font-bold text-[#16336d]">
            GPA
          </div>
          <div>
            <h3 className="text-xs font-semibold text-[#1c2f54]">GPA &amp; Marks Calculator</h3>
            <p className="text-[11px] text-[#475467]">Track marks and plan your grades</p>
          </div>
        </div>
        <Icon name="arrow" className="h-4 w-4 text-[#16336d]" />
      </Link>

    </>
  );
}
