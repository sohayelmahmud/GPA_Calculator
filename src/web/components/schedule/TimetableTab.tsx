import { useEffect, useMemo, useRef, useState } from 'react';
import { formatStudentHubTime, type StudentHubExam, type StudentHubTask } from '@/lib/studentHubApi';
import type {
  ActiveRoutineGroup,
  MakeupClass,
  RoutineOptionGroup,
  RoutineSlot,
  StudentHubSchedule,
} from '@/types/studentHub';
import { studentHubWeekDays } from '@/types/studentHub';
import { Card, EmptyState, Icon, Skeleton } from '../shared';
import { searchCourses } from '@shared/courseSearch';
import { localDateString } from '@shared/makeup';
import { applyClassExceptions, exceptionCoversDate } from '@shared/classExceptions';
import { confirmDialog } from '../shared/ConfirmDialog';
import { TaskEntry, taskGroupPosition } from '../tasks/TasksCard';
import { calendarDeadlineDates, calendarDeadlinesOnDate, deadlineTag } from '@shared/deadlines';
import { useTaskSettings } from '../tasks/taskSettings';
import { usePlanSettings } from '../study/planSettings';
import { usePlans } from '../study/usePlans';
import { WEEKDAY_LETTERS, calendarFoldHeight, clampDragOffset, expandedWeeksOf, headerMonthOf, inlineMonthLabel, isCurrentWeek, mondayOfDate, shiftWeek, snapDurationMs, snapTargetOffset, snapWeekDirection, weekDaysOf } from '@shared/calendarWeek';

const slotAccentBars = ['bg-[#7c90c9]', 'bg-[#359a7a]', 'bg-[#8c67b8]', 'bg-[#c48b45]'];

function isValidWeekDay(day: string): boolean {
  return studentHubWeekDays.some((item) => item === day);
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const dateKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseKey = (key: string) => new Date(`${key}T12:00:00`);
const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function timeInMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : Number.POSITIVE_INFINITY;
}

interface ClashDetail { courseName: string; day: string; from: string; to: string }

function getClashDetails(
  option: RoutineOptionGroup,
  slots: RoutineSlot[],
  schedule: StudentHubSchedule,
  excludedCourseCode = '',
): ClashDetail[] {
  if (option.theoryInstructor?.trim().toUpperCase() === 'HYBRID' || option.labInstructor?.trim().toUpperCase() === 'HYBRID') return [];
  const otherSlots = slots.filter(
    (slot) => slot.course_code.toUpperCase() !== excludedCourseCode.toUpperCase()
      && slot.teacher_name?.trim().toUpperCase() !== 'HYBRID'
      && slot.slot_type?.trim().toUpperCase() !== 'HYBRID',
  );
  const details: ClashDetail[] = [];
  for (const candidate of option.slots) {
    const hit = otherSlots.find(
      (slot) =>
        slot.day_of_week === candidate.day.slice(0, 3)
        && timeInMinutes(candidate.from) < timeInMinutes(slot.end_time)
        && timeInMinutes(candidate.to) > timeInMinutes(slot.start_time),
    );
    if (hit) {
      details.push({
        courseName: getCourseName(hit, schedule),
        day: candidate.day.slice(0, 3),
        from: candidate.from,
        to: candidate.to,
      });
    }
  }
  return details;
}

function groupOptions(options: RoutineOptionGroup[]): Array<{
  code: string;
  title: string;
  name: string;
  aliases: string[];
  options: RoutineOptionGroup[];
}> {
  const courses = new Map<string, { code: string; title: string; name: string; aliases: string[]; options: RoutineOptionGroup[] }>();
  for (const option of options) {
    const code = option.courseCode.toUpperCase();
    const existing = courses.get(code);
    if (existing) existing.options.push(option);
    else courses.set(code, { code, title: option.courseTitle, name: option.courseTitle, aliases: option.aliases ?? [], options: [option] });
  }
  return [...courses.values()].sort((a, b) => a.code.localeCompare(b.code));
}

function getCourseName(slot: RoutineSlot, schedule: StudentHubSchedule): string {
  return (
    slot.course?.name
    ?? schedule.courses.find((course) => course.code === slot.course_code)?.name
    ?? 'Class'
  );
}

function OptionCard({
  option,
  rank,
  clashDetails,
  onChoose,
  disabled,
  actionLabel,
  isCurrent = false,
}: {
  option: RoutineOptionGroup;
  rank: number;
  clashDetails: ClashDetail[];
  onChoose: () => void;
  disabled: boolean;
  actionLabel: string;
  isCurrent?: boolean;
}) {
  const clashes = clashDetails.length;
  return (
    <article className="rounded-lg border border-[#e5e7eb] bg-white p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-bold text-[#172235]">
            {option.sectionShort}
            {isCurrent && (
              <span className="ml-1.5 rounded bg-[#eef2fa] px-1.5 py-0.5 text-[10px] font-semibold text-[#16336d]">Current</span>
            )}
          </p>
          <p className="mt-0.5 truncate text-[11px] leading-4 text-[#667085]">
            Theory: {option.theoryInstructor || 'Not listed'}
          </p>
          {option.slots.some((slot) => slot.type.toLowerCase().includes('lab')) && (
            <p className="truncate text-[11px] leading-4 text-[#667085]">
              Lab: {option.labInstructor || option.theoryInstructor || 'Not listed'}
            </p>
          )}
        </div>
        <span
          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
            clashes === 0
              ? 'bg-emerald-50 text-emerald-700'
              : 'bg-amber-50 text-amber-800'
          }`}
        >
          {clashes === 0 ? (rank === 1 ? '#1 · Free' : 'Free') : `${clashes} clash${clashes === 1 ? '' : 'es'}`}
        </span>
      </div>
      <p className="mt-1 text-[10px] font-medium text-[#667085]">
        {option.weeklySlotCount} weekly {option.weeklySlotCount === 1 ? 'slot' : 'slots'}
      </p>
      <p className="mt-1 text-[10px] leading-4 text-[#475467]">
        {option.slots.map((slot) => `${slot.day.slice(0, 3)}: ${formatStudentHubTime(slot.from)}–${formatStudentHubTime(slot.to)}`).join(', ')}
      </p>
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#eef0ec] pt-2">
        {clashes ? (
          <ul className="text-[10px] font-medium text-amber-800">
            {clashDetails.map((d, i) => (
              <li key={i}>· {d.courseName} — {d.day} {formatStudentHubTime(d.from)}–{formatStudentHubTime(d.to)}</li>
            ))}
          </ul>
        ) : (
          <p className="text-[10px] font-medium text-emerald-700">No clashes with your current classes</p>
        )}
        <button
          type="button"
          onClick={onChoose}
          disabled={disabled || isCurrent}
          className="shrink-0 rounded-full bg-[#16336d] px-4 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isCurrent ? 'Current' : actionLabel}
        </button>
      </div>
    </article>
  );
}

export default function TimetableTab({
  profileLine,
  schedule,
  scheduleLoading,
  scheduleError,
  canEdit,
  onApplyRoutineOption,
  onDropRoutineGroup,
  onRestoreRoutineGroup,
  onResetRoutine,
  openAddSignal,
  makeupClasses = [],
  deadlines = [],
  ownTasks = [],
  exams = [],
  courses = [],
  onToggleDeadline,
  userId = null,
  needsSectionGuide = false,
  onSetSection,
}: {
  today?: string;
  todayDay?: string;
  profileLine: string;
  program?: string;
  semester?: number;
  schedule: StudentHubSchedule;
  scheduleLoading: boolean;
  scheduleError: string;
  canEdit: boolean;
  onApplyRoutineOption: (action: 'add' | 'edit', courseCode: string, optionId: string) => Promise<void>;
  onDropRoutineGroup: (courseCode: string) => Promise<void>;
  onRestoreRoutineGroup: (courseCode: string) => Promise<void>;
  onResetRoutine: () => Promise<void>;
  openAddSignal?: number;
  makeupClasses?: MakeupClass[];
  deadlines?: StudentHubTask[];
  ownTasks?: StudentHubTask[];
  exams?: StudentHubExam[];
  courses?: Array<{ code: string; name: string }>;
  onToggleDeadline?: (task: StudentHubTask) => void;
  userId?: string | null;
  needsSectionGuide?: boolean;
  onSetSection?: () => void;
}) {
  const [selectedDate, setSelectedDate] = useState<string>(() => localDateString(new Date()));
  const [calendarExpanded, setCalendarExpanded] = useState(false);
  // Expanded grid stays mounted while folding shut so the extra weeks
  // can fold away under the strip week instead of vanishing.
  const [expandedMounted, setExpandedMounted] = useState(false);
  const foldTimer = useRef<number | null>(null);
  const [visibleMonday, setVisibleMonday] = useState<Date>(() => mondayOfDate(new Date()));
  const [stripWidth, setStripWidth] = useState(0);
  // Snap target offset after release; during the drag itself the track
  // transform is mutated directly on the DOM node (see onPointerMove) so
  // the strip follows the finger 1:1 without re-rendering the whole tab
  // on every pointermove.
  const [snapOffset, setSnapOffset] = useState(0);
  const [snapMs, setSnapMs] = useState(0);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{
    pointerId: number; startX: number; startY: number;
    lastX: number; lastT: number; velocity: number; dx: number; locked: boolean;
  } | null>(null);
  const snapTimer = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const [editorMode, setEditorMode] = useState<'add' | 'edit' | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCourse, setSelectedCourse] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    if (openAddSignal) setEditorMode('add');
  }, [openAddSignal]);

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStripWidth(el.clientWidth));
    ro.observe(el);
    setStripWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => () => {
    if (foldTimer.current !== null) window.clearTimeout(foldTimer.current);
    if (snapTimer.current !== null) window.clearTimeout(snapTimer.current);
  }, []);

  const selected = parseKey(selectedDate);
  const selectedDay = WEEKDAY_SHORT[(selected.getDay() + 6) % 7];
  const todayKey = localDateString(new Date());
  const stripWeeks = [-1, 0, 1].map((w) => weekDaysOf(shiftWeek(visibleMonday, w)));
  // Expanded rows start at the strip week itself, then unfold below it.
  const expandedWeeks = expandedWeeksOf(visibleMonday);
  const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // Own tasks join Calendar only when Show on Calendar is on in
  // Task settings (default off, Jim 16 Dec 2026).
  const { settings: taskSettings } = useTaskSettings(true);
  // Dots on past dates too — Calendar keeps past deadlines (Jim, 15 Dec 2026).
  const deadlineDates = calendarDeadlineDates(
    taskSettings.showOnCalendar ? [...deadlines, ...ownTasks] : deadlines,
    taskSettings.showOnCalendar);
  // Plan topics join Calendar only when Show on Calendar is on in
  // Plan settings (default off, Jim 20 Dec 2026).
  const { settings: planSettings } = usePlanSettings(Boolean(userId));
  const { plans: studyPlans, toggleItem: togglePlanItem } = usePlans(userId);
  const planDates = new Set(planSettings.showOnCalendar
    ? studyPlans.filter((plan) => !plan.archived)
      .flatMap((plan) => plan.items.map((item) => item.scheduledDate))
    : []);
  const examDates = new Set(exams.map((exam) => exam.date));
  const makeupDates = new Set(makeupClasses.map((makeup) => makeup.date));
  const classExceptions = schedule.classExceptions ?? [];
  const hasClassChangeOn = (key: string, dayShort: string) =>
    classExceptions.some((exception) =>
      exception.day.slice(0, 3) === dayShort && exceptionCoversDate(exception, key));
  // Proportional cells: 7 x 1fr, square via aspect-ratio. Narrow
  // phones shrink peek/gap so the full week fits; >=320px strip keeps
  // the original 10px peek + 6px gap exactly.
  const peek = stripWidth && stripWidth < 320 ? 6 : 10;
  const cellGap = stripWidth && stripWidth < 320 ? 4 : 6;
  // One week page = strip width minus the peek on each side, + gap.
  const pageWidth = stripWidth ? stripWidth - peek * 2 + cellGap : 0;
  const baseX = stripWidth ? -pageWidth + peek : 0;
  // Square cells: row height = one cell width inside the peek.
  const rowHeight = stripWidth ? (stripWidth - peek * 2 - cellGap * 6) / 7 : 0;
  const foldHeight = calendarFoldHeight(rowHeight, calendarExpanded);
  const pendingSnap = useRef<-1 | 0 | 1 | null>(null);
  // The drag mutates the track transform directly on the DOM node, so
  // React's style diff cannot be trusted to put it back: when a snap
  // settles at offset 0 (slow drag returns to the same week) the style
  // prop is unchanged and React never re-applies it, leaving the strip
  // stuck mid-week. Every settle path therefore resets the DOM node
  // explicitly to the Monday-aligned base offset.
  const resetTrackDom = () => {
    const el = trackRef.current;
    if (!el) return;
    const w = stripRef.current?.clientWidth || stripWidth;
    const p = w && w < 320 ? 6 : 10;
    const base = w ? -(w - p * 2 + (w < 320 ? 4 : 6)) + p : 0;
    el.style.transition = 'none';
    el.style.transform = `translateX(${base}px)`;
  };
  const commitSnap = () => {
    if (pendingSnap.current === null) return;
    const dir = pendingSnap.current;
    pendingSnap.current = null;
    if (snapTimer.current !== null) { window.clearTimeout(snapTimer.current); snapTimer.current = null; }
    // Commit the week and reset the offset in the same render: the new
    // centre week sits exactly where the dragged neighbour landed.
    if (dir) setVisibleMonday((m) => shiftWeek(m, dir));
    setSnapMs(0);
    setSnapOffset(0);
    resetTrackDom();
  };
  const cancelSnap = () => {
    pendingSnap.current = null;
    if (snapTimer.current !== null) { window.clearTimeout(snapTimer.current); snapTimer.current = null; }
    setSnapMs(0);
    setSnapOffset(0);
    resetTrackDom();
  };
  // Safety net: whenever no drag/snap is in flight, the track must sit
  // exactly at the Monday-aligned base offset.
  useEffect(() => {
    if (!drag.current && pendingSnap.current === null && snapOffset === 0) resetTrackDom();
  });
  const selectDate = (date: Date) => {
    cancelSnap();
    setSelectedDate(dateKey(date));
    // While unfolded, picking a date must not re-anchor the grid under
    // the finger; the strip syncs to the picked week when it folds shut.
    if (!expandedMounted) setVisibleMonday(mondayOfDate(date));
  };
  const collapseCalendar = (syncMonday: Date) => {
    cancelSnap();
    if (foldTimer.current !== null) window.clearTimeout(foldTimer.current);
    setCalendarExpanded(false);
    const finish = () => {
      foldTimer.current = null;
      setExpandedMounted(false);
      setVisibleMonday(syncMonday);
    };
    if (reducedMotion) finish();
    else foldTimer.current = window.setTimeout(finish, 400);
  };
  const toggleCalendar = () => {
    cancelSnap();
    const wasFoldingShut = foldTimer.current !== null;
    if (foldTimer.current !== null) { window.clearTimeout(foldTimer.current); foldTimer.current = null; }
    if (calendarExpanded) { collapseCalendar(mondayOfDate(selected)); return; }
    if (expandedMounted && wasFoldingShut) { setCalendarExpanded(true); return; } // re-open mid-fold
    if (expandedMounted) { collapseCalendar(mondayOfDate(selected)); return; } // tapped again mid-unfold
    // Mount folded first, then unfold next frame so height animates
    // from the single strip row instead of jumping to full height.
    setExpandedMounted(true);
    if (reducedMotion) setCalendarExpanded(true);
    else requestAnimationFrame(() => requestAnimationFrame(() => setCalendarExpanded(true)));
  };
  const goToday = () => {
    const now = new Date();
    cancelSnap();
    setSelectedDate(dateKey(now));
    if (expandedMounted) collapseCalendar(mondayOfDate(now));
    else setVisibleMonday(mondayOfDate(now));
  };
  const finishSwipe = (dx: number, velocity: number) => {
    const dir = snapWeekDirection(dx, velocity, pageWidth);
    const target = snapTargetOffset(dir, pageWidth);
    if (reducedMotion || !pageWidth) {
      if (dir) setVisibleMonday((m) => shiftWeek(m, dir));
      setSnapMs(0);
      setSnapOffset(0);
      if (trackRef.current) trackRef.current.style.transform = `translateX(${baseX}px)`;
      return;
    }
    const duration = snapDurationMs(target - dx, velocity);
    pendingSnap.current = dir;
    // Drive the DOM node directly too: for dir 0 the target equals the
    // current snapOffset state, so React would not re-apply the
    // transform and the strip would stay at the dragged offset.
    if (trackRef.current) {
      trackRef.current.style.transition = `transform ${duration}ms cubic-bezier(0.22,1,0.36,1)`;
      void trackRef.current.offsetWidth;
      trackRef.current.style.transform = `translateX(${baseX + target}px)`;
    }
    setSnapMs(duration);
    setSnapOffset(target);
    // Fallback if transitionend never fires (already at target, unmounted).
    snapTimer.current = window.setTimeout(commitSnap, duration + 60);
  };
  const selectedExams = exams.filter((exam) => exam.date === selectedDate)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  // Past days keep their deadlines on Calendar (faded below, toggle
  // still works); Home Next 24/Upcoming never shows past ones.
  const selectedDeadlines = calendarDeadlinesOnDate(deadlines, selectedDate);
  // Own tasks get their own Tasks section under Deadlines when
  // Show on Calendar is on — never mixed in (Jim, 16 Dec 2026).
  const selectedOwnTasks = taskSettings.showOnCalendar
    ? calendarDeadlinesOnDate(ownTasks, selectedDate, true) : [];
  const selectedPlanTopics = planSettings.showOnCalendar
    ? studyPlans.filter((plan) => !plan.archived)
      .flatMap((plan) => plan.items
        .filter((item) => item.scheduledDate === selectedDate)
        .map((item) => ({ plan, item })))
    : [];
  const selectedIsPast = selectedDate < todayKey;
  const selectedMakeup: RoutineSlot[] = makeupClasses
    .filter((makeup) => makeup.date === selectedDate)
    .map((makeup) => ({
      id: `makeup:${makeup.id}`,
      section: makeup.section,
      course_code: makeup.courseCode,
      day_of_week: selectedDay as RoutineSlot['day_of_week'],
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
  // Class changes for the selected date: cancelled greyed, online
  // room Online, class off removed (past dates before its start
  // stay normal history).
  const selectedSlots = [
    ...applyClassExceptions(
      isValidWeekDay(selectedDay) ? schedule.slots.filter((slot) => slot.day_of_week === selectedDay) : [],
      schedule.classExceptions ?? [],
      selectedDate,
    ),
    ...selectedMakeup,
  ].sort((a, b) => timeInMinutes(a.start_time) - timeInMinutes(b.start_time));
  const availableCourses = useMemo(() => groupOptions(schedule.options ?? []), [schedule.options]);
  const matchingCourses = searchCourses(availableCourses, search, 100);
  const currentCourse = availableCourses.find((course) => course.code === selectedCourse);
  const currentGroups: ActiveRoutineGroup[] = schedule.groups ?? [];
  const hasOverrides = schedule.hasOverrides
    ?? currentGroups.some((group) => group.status !== 'default');
  const enrolledCodes = new Set(
    currentGroups.filter((group) => group.status !== 'dropped').map((group) => group.option.courseCode.toUpperCase()),
  );
  const currentOptionId = currentGroups.find(
    (group) => group.option.courseCode.toUpperCase() === selectedCourse && group.status !== 'dropped',
  )?.option.id;
  const rankedOptions = (currentCourse?.options ?? [])
    .map((option) => ({
      option,
      // Always exclude the course itself: in add mode too, a course
      // already in the timetable must not clash with its own slots.
      clashDetails: getClashDetails(option, schedule.slots, schedule, currentCourse?.code ?? ''),
    }))
    .sort((a, b) => a.clashDetails.length - b.clashDetails.length || a.option.weeklySlotCount - b.option.weeklySlotCount)
    .map((item, index) => ({ ...item, rank: index + 1 }));

  const closeEditor = () => {
    setEditorMode(null);
    setSelectedCourse('');
    setSearch('');
    setActionError('');
  };

  const performAction = async (action: () => Promise<void>, successMessage?: string) => {
    setBusyAction(true);
    setActionError('');
    try {
      await action();
      if (successMessage) setActionError(successMessage);
      if (successMessage !== 'Your timetable was reset to its default routine.') closeEditor();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to update your timetable.');
    } finally {
      setBusyAction(false);
    }
  };


  // One date cell shared by strip and unfolded rows, so the strip week
  // and the first unfolded row are pixel-identical (no jump on expand).
  // Weekday letters live in the fixed header above, never in the cell.
  const renderDateCell = (date: Date, monday: Date, tabIndex = 0) => {
    const key = dateKey(date);
    const isSelected = key === selectedDate;
    const monthLabel = inlineMonthLabel(date, monday);
    return (
      <button
        key={key}
        type="button"
        tabIndex={tabIndex}
        aria-pressed={isSelected}
        aria-label={date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        onClick={() => { if (!suppressClick.current) selectDate(date); }}
        style={{ minHeight: 0, minWidth: 0 }}
        className={`flex aspect-square w-full min-w-0 flex-col items-center justify-center rounded-[14px] border transition ${isSelected
          ? 'border-[#16336d] bg-[#16336d] text-white shadow-[0_4px_12px_rgba(22,51,109,0.16)]'
          : 'border-[#e4e6e1] bg-white text-[#172235] hover:border-[#cfd5cc]'}`}
      >
        <span className="h-[9px] text-[8px] font-extrabold leading-none text-[#d92d20]">{monthLabel ?? '\u00a0'}</span>
        <span className="mt-0.5 font-bold leading-none" style={{ fontSize: 'clamp(11px, 3.6vw, 13px)' }}>{date.getDate()}</span>
        <span className="mt-0.5 flex h-1.5 items-center gap-0.5">
          {key === todayKey && <span className={`h-1 w-1 rounded-full ${isSelected ? 'bg-[#8db2ff]' : 'bg-[#16336d]'}`} />}
          {examDates.has(key) && <span className="h-1.5 w-1.5 rounded-full bg-[#b8864b]" />}
          {deadlineDates.has(key) && <span className={`h-1.5 w-1.5 rounded-full ${isSelected ? 'bg-white' : 'deadline-dot'}`} />}
          {makeupDates.has(key) && <span className="h-1.5 w-1.5 rounded-full bg-[#8b5cf6]" />}
          {planDates.has(key) && <span className={`h-1.5 w-1.5 rounded-full ${isSelected ? 'bg-emerald-300' : 'bg-emerald-600'}`} />}
          {hasClassChangeOn(key, WEEKDAY_SHORT[(date.getDay() + 6) % 7]) && <span className="h-1.5 w-1.5 rounded-full bg-[#d92d20]" />}
        </span>
      </button>
    );
  };

  return (
    <>
      <header className="mb-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#172235]">Calendar</h1>
            <span className="truncate text-xs font-semibold text-[#667085]">
              {profileLine}
              {!canEdit && (
                <span className="ml-1.5 rounded bg-[#eef2fa] px-1.5 py-0.5 text-[10px] font-semibold text-[#16336d]">Guest view</span>
              )}
            </span>
          </div>
          <div className="flex shrink-0 gap-1.5">
            <button
              type="button"
              disabled={!canEdit || schedule.needsSection === true}
              onClick={() => { setEditorMode('add'); setSelectedCourse(''); setSearch(''); setActionError(''); }}
              className="rounded-full border border-[#dce4f2] bg-white px-4 py-1.5 text-xs font-semibold text-[#16336d] transition hover:bg-[#eef2fa] disabled:opacity-50"
            >
              Add
            </button>
            <button
              type="button"
              disabled={!canEdit || schedule.needsSection === true}
              onClick={() => { setEditorMode('edit'); setSelectedCourse(''); setSearch(''); setActionError(''); }}
              className="rounded-full border border-[#e4e6e1] bg-white px-4 py-1.5 text-xs font-semibold text-[#344054] transition hover:bg-[#f7f8f5] disabled:opacity-50"
            >
              Edit
            </button>
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-expanded={calendarExpanded}
              aria-label={calendarExpanded ? 'Collapse calendar' : 'Expand calendar'}
              onClick={toggleCalendar}
              className="-ml-2 flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-sm font-bold text-[#16336d]"
              style={{ minHeight: 0 }}
            >
              {headerMonthOf(visibleMonday).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={`h-3.5 w-3.5 transition-transform ${calendarExpanded ? 'rotate-180' : ''}`}>
                <path d="M12 16.5 4.5 8h15L12 16.5Z" />
              </svg>
            </button>
            {(selectedDate !== todayKey || !isCurrentWeek(visibleMonday, new Date())) && (
              <button
                type="button"
                aria-label="Back to today"
                title="Back to today"
                onClick={goToday}
                className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#d92d20] transition hover:bg-[#fef3f2] active:scale-95"
                style={{ minHeight: 0 }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="absolute inset-0 h-full w-full">
                  <rect x="3" y="5" width="18" height="16" rx="2.5" />
                  <path d="M3 10h18M8 3v4M16 3v4" />
                </svg>
                <span className="mt-2 text-[10px] font-extrabold leading-none">{new Date().getDate()}</span>
              </button>
            )}
          </div>
          <p className="truncate text-right text-xs font-medium text-[#667085]">
            {selected.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
            {selectedDate === todayKey ? ' · Today' : ''}
          </p>
        </div>
        {(!canEdit || schedule.needsSection) && (
          <p className="mt-2 text-[11px] text-[#667085]">
            {!canEdit
              ? 'Sign in to add or change timetable options.'
              : 'Choose your section in the You tab before editing this timetable.'}
          </p>
        )}
      </header>

      {editorMode && (
        <Card compact primary className="mb-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            {selectedCourse ? (
              <button type="button" onClick={() => setSelectedCourse('')}
                className="shrink-0 rounded-full border border-[#16336d]/30 bg-[#16336d]/5 px-3.5 py-1.5 text-sm font-semibold text-[#16336d] transition hover:bg-[#16336d]/10">
                <span className="flex items-center gap-1"><Icon name="back" className="h-4 w-4" />Courses</span>
              </button>
            ) : (
              <h2 className="text-sm font-semibold text-[#172235]">
                {editorMode === 'add' ? 'Add a course' : 'Edit timetable'}
              </h2>
            )}
            <button
              type="button"
              onClick={closeEditor}
              aria-label="Close timetable editor"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-transparent text-red-600 transition hover:bg-red-50" style={{ minHeight: 0, minWidth: 0 }}
            >
              <Icon name="close" className="h-[18px] w-[18px]" />
            </button>
          </div>

          {editorMode === 'edit' && !selectedCourse ? (
            <div className="max-h-[55vh] space-y-2 overflow-y-auto pb-24">
              {currentGroups.length ? currentGroups.map(({ option, status }) => (
                <div key={option.courseCode} className="flex items-center gap-2 rounded-lg border border-[#e5e7eb] bg-white p-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#172235]">
                      {option.courseCode} - {option.courseTitle}
                    </p>
                    <p className="mt-0.5 text-[10px] text-[#667085]">
                      {option.sectionShort} · {status === 'default' ? 'Default routine' : status}
                    </p>
                  </div>
                  {status === 'dropped' ? (
                    <button
                      type="button"
                      disabled={busyAction || !canEdit}
                      onClick={() => void performAction(() => onRestoreRoutineGroup(option.courseCode))}
                      className="rounded-full border border-emerald-200 px-2.5 py-1 text-[10px] font-semibold text-emerald-700 disabled:opacity-50"
                    >
                      Restore
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setSelectedCourse(option.courseCode.toUpperCase())}
                        className="rounded-full border border-[#dce4f2] px-2.5 py-1 text-[10px] font-semibold text-[#16336d] disabled:opacity-50"
                      >
                        Change
                      </button>
                      <button
                        type="button"
                        disabled={busyAction || !canEdit}
                        onClick={() => void performAction(() => onDropRoutineGroup(option.courseCode))}
                        className="rounded-full border border-red-200 px-2.5 py-1 text-[10px] font-semibold text-red-700 disabled:opacity-50"
                      >
                        Drop
                      </button>
                    </>
                  )}
                </div>
              )) : (
                <EmptyState>No course groups are configured for this timetable yet.</EmptyState>
              )}
              {hasOverrides && (
                <button
                  type="button"
                  disabled={busyAction || !canEdit || schedule.needsSection === true}
                  onClick={async () => {
                    if (!(await confirmDialog('Reset your timetable to the default routine? Your added, edited and dropped courses will be cleared.', { title: 'Reset timetable', confirmLabel: 'Reset', danger: true }))) return;
                    void performAction(
                      onResetRoutine,
                      'Your timetable was reset to its default routine.',
                    );
                  }}
                  className="w-full rounded-full border border-[#dce4f2] bg-white px-3 py-2 text-xs font-semibold text-[#16336d] disabled:opacity-50"
                >
                  Reset to default routine
                </button>
              )}
            </div>
          ) : !selectedCourse ? (
            <div className="max-h-[55vh] space-y-2 overflow-y-auto pb-24">
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search code, name or alias (oop, tnw…)"
                aria-label="Search courses"
                className="w-full rounded-md border border-[#e1e4df] bg-white px-3 py-2 text-xs text-[#1d2939] outline-none focus:border-[#16336d]"
              />
              {matchingCourses.length ? matchingCourses.map((course) => (
                <button
                  key={course.code}
                  type="button"
                  onClick={() => setSelectedCourse(course.code)}
                  className="flex w-full items-center gap-2 rounded-lg border border-[#e5e7eb] bg-white px-3 py-2.5 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-[#172235]">
                      {course.code} - {course.title}
                    </span>
                    <span className="mt-0.5 block text-[10px] text-[#667085]">
                      {course.options.length} {course.options.length === 1 ? 'section' : 'sections'} · best fit first
                      {enrolledCodes.has(course.code) && (
                        <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">Enrolled</span>
                      )}
                    </span>
                  </span>
                  <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#667085]" />
                </button>
              )) : (
                <EmptyState>
                  {availableCourses.length
                    ? 'No matching courses.'
                    : 'No course options are configured for this program and semester.'}
                </EmptyState>
              )}
            </div>
          ) : currentCourse ? (
            <div className="max-h-[55vh] space-y-2 overflow-y-auto pb-24">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-[11px] font-semibold text-[#172235]">
                  {currentCourse.code} - {currentCourse.title}
                </p>
              </div>
              <p className="text-[10px] text-[#667085]">
                {currentCourse.options.length} {currentCourse.options.length === 1 ? 'section' : 'sections'} · best fit first
              </p>
              {rankedOptions.map(({ option, clashDetails, rank }) => (
                <OptionCard
                  key={option.id}
                  option={option}
                  rank={rank}
                  clashDetails={clashDetails}
                  disabled={busyAction || !canEdit}
                  isCurrent={option.id === currentOptionId}
                  actionLabel={editorMode === 'edit' ? 'Switch' : 'Add'}
                  onChoose={() =>
                    void performAction(() =>
                      onApplyRoutineOption(
                        editorMode === 'edit' ? 'edit' : 'add',
                        currentCourse.code,
                        option.id,
                      ),
                    )
                  }
                />
              ))}
              {!canEdit && (
                <p className="text-[10px] text-[#667085]">Sign in to add or change timetable options.</p>
              )}
              {canEdit && schedule.needsSection && (
                <p className="text-[10px] text-[#667085]">Choose your section in the You tab before editing this timetable.</p>
              )}
            </div>
          ) : (
            <EmptyState>No options are available for this course and section.</EmptyState>
          )}
          {actionError && (
            <p role="status" className={`rounded-md px-2.5 py-2 text-[11px] ${actionError.startsWith('Your timetable was reset') ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
              {actionError}
            </p>
          )}
        </Card>
      )}

      <div ref={stripRef} className="mb-4">
        {/* Fixed weekday letters: never move, dates scroll under them. */}
        <div aria-hidden="true" className="mb-1 grid grid-cols-[repeat(7,minmax(0,1fr))] text-center font-extrabold text-[#98a2b3]" style={{ gap: cellGap, paddingInline: peek, fontSize: 'clamp(9px, 2.8vw, 10px)' }}>
          {WEEKDAY_LETTERS.map((letter, i) => <span key={i}>{letter}</span>)}
        </div>
        {/* Folded card: height grows from the strip row, following
            weeks unfold below the first; collapse folds them away. */}
        <div
          className="overflow-hidden"
          style={{
            height: stripWidth ? foldHeight : undefined,
            transition: reducedMotion ? 'none' : 'height 380ms cubic-bezier(0.22,1,0.36,1)',
          }}
        >
          {expandedMounted ? (
            <div className={calendarExpanded ? '' : 'pointer-events-none'} style={{ paddingInline: peek }}>
              <div className="flex flex-col" style={{ rowGap: cellGap }}>
                {expandedWeeks.map((days, row) => (
                  <div
                    key={dateKey(days[0])}
                    className={`grid grid-cols-[repeat(7,minmax(0,1fr))] transition duration-300 ${row > 0 && !calendarExpanded ? '-translate-y-2 opacity-0' : 'translate-y-0 opacity-100'}`}
                    style={{ gap: cellGap, transitionDelay: reducedMotion ? '0ms' : `${calendarExpanded ? row * 35 : (expandedWeeks.length - 1 - row) * 25}ms` }}
                  >
                    {days.map((date) => renderDateCell(date, days[0]))}
                  </div>
                ))}
              </div>
              <div className={`mt-2 flex h-[26px] items-center justify-between transition-opacity duration-300 ${calendarExpanded ? 'opacity-100' : 'opacity-0'}`}>
                <p className="flex flex-wrap gap-3 text-[10px] font-semibold text-[#667085]">
                  <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-[#b8864b]" />Exam</span>
                  <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full deadline-dot" />Deadline</span>
                  <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-[#8b5cf6]" />Makeup</span>
                </p>
                <div className="flex shrink-0 gap-1">
                  <button type="button" aria-label="Earlier weeks" onClick={() => setVisibleMonday((m) => shiftWeek(m, -4))} className="rounded-full border border-[#dce4f2] bg-white px-2.5 py-1 text-[10px] font-bold text-[#16336d]" style={{ minHeight: 0 }}>‹ Earlier</button>
                  <button type="button" aria-label="Later weeks" onClick={() => setVisibleMonday((m) => shiftWeek(m, 4))} className="rounded-full border border-[#dce4f2] bg-white px-2.5 py-1 text-[10px] font-bold text-[#16336d]" style={{ minHeight: 0 }}>Later ›</button>
                </div>
              </div>
            </div>
          ) : (
            <div
              className="select-none overflow-hidden"
              style={{ touchAction: 'pan-y' }}
        onPointerDown={(e) => {
          if (drag.current) return;
          // Rapid flicks: settle any in-flight snap instantly
          // (Monday-aligned) instead of swallowing this touch.
          if (pendingSnap.current !== null) commitSnap();
          drag.current = {
            pointerId: e.pointerId, startX: e.clientX, startY: e.clientY,
            lastX: e.clientX, lastT: e.timeStamp, velocity: 0, dx: 0, locked: false,
          };
          suppressClick.current = false;
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.pointerId) return;
          const rawDx = e.clientX - d.startX;
          const dy = e.clientY - d.startY;
          if (!d.locked) {
            // Vertical intent wins: hand the gesture back to page scroll.
            if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(rawDx)) { drag.current = null; return; }
            if (Math.abs(rawDx) <= 4) return;
            d.locked = true;
            suppressClick.current = true;
            // Capture only once it is clearly a drag, so plain taps
            // still reach the date buttons' click handlers.
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
          }
          const dt = e.timeStamp - d.lastT;
          if (dt > 0) {
            const instant = (e.clientX - d.lastX) / dt;
            d.velocity = d.velocity * 0.5 + instant * 0.5;
            d.lastX = e.clientX;
            d.lastT = e.timeStamp;
          }
          d.dx = clampDragOffset(rawDx, pageWidth);
          // 1:1 with the finger, straight on the DOM node: no React
          // re-render per move, no transition lagging behind.
          if (trackRef.current) {
            trackRef.current.style.transition = 'none';
            trackRef.current.style.transform = `translateX(${baseX + d.dx}px)`;
          }
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.pointerId) return;
          drag.current = null;
          if (!d.locked) return; // plain tap: button click selects the date
          // Include the final segment up to the release point.
          const dt = e.timeStamp - d.lastT;
          if (dt > 0 && dt <= 80) d.velocity = d.velocity * 0.5 + ((e.clientX - d.lastX) / dt) * 0.5;
          d.dx = clampDragOffset(e.clientX - d.startX, pageWidth);
          if (trackRef.current) trackRef.current.style.transform = `translateX(${baseX + d.dx}px)`;
          // Finger held still before release: momentum has died.
          const velocity = dt > 80 ? 0 : d.velocity;
          finishSwipe(d.dx, velocity);
        }}
        onPointerCancel={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.pointerId) return;
          drag.current = null;
          if (d.locked) finishSwipe(d.dx, 0);
        }}

            >
              <div
                ref={trackRef}
                className="flex"
                onTransitionEnd={(e) => { if (e.propertyName === 'transform') commitSnap(); }}
                style={{
                  gap: cellGap,
                  willChange: 'transform',
                  transform: `translateX(${baseX + snapOffset}px)`,
                  transition: snapMs ? `transform ${snapMs}ms cubic-bezier(0.22,1,0.36,1)` : 'none',
                }}
              >
                {stripWeeks.map((days, wi) => (
                  <div key={dateKey(days[0])} className="grid shrink-0 grid-cols-[repeat(7,minmax(0,1fr))]" style={{ gap: cellGap, width: stripWidth ? stripWidth - peek * 2 : '100%' }} aria-hidden={wi !== 1}>
                    {days.map((date) => renderDateCell(date, days[0], wi === 1 ? 0 : -1))}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {scheduleLoading ? (
        <Skeleton rows={4} />
      ) : scheduleError ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2.5 text-xs text-red-800">{scheduleError}</p>
      ) : needsSectionGuide && !schedule.slots.length && !selectedExams.length && !selectedDeadlines.length ? (
        <Card compact dense>
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#eef2fa] text-[#16336d]">
            <Icon name="calendar" className="h-5 w-5" />
          </div>
          <EmptyState>Set a section first from your profile to see your timetable, exams and deadlines.</EmptyState>
          <button type="button" onClick={() => onSetSection?.()} className="mt-3 w-full rounded-full bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white">
            Set my section
          </button>
        </Card>
      ) : (
        <>
          {selectedExams.length > 0 && (
            <section className="mb-4">
              <h2 className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-[#7f5d22]">Exam</h2>
              <div className="space-y-2">
                {selectedExams.map((exam) => (
                  <div key={`${exam.courseCode}-${exam.date}`} className={`flex items-stretch gap-2 exam-surface rounded-xl border px-3 py-2.5 ${selectedDate < todayKey ? 'opacity-55' : ''}`}>
                    <div className="w-[68px] shrink-0 text-xs font-semibold text-[#16336d]">
                      {formatStudentHubTime(exam.startTime)}
                      <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">{formatStudentHubTime(exam.endTime)}</span>
                    </div>
                    <span aria-hidden="true" className="w-1 shrink-0 rounded-md bg-[#b8864b]" />
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-xs font-semibold text-[#172235]">
                        {exam.courseCode} · {exam.courseTitle}
                      </p>
                      <p className="mt-0.5 break-words text-[11px] text-[#667085]">
                        {formatStudentHubTime(exam.startTime)} – {formatStudentHubTime(exam.endTime)}{exam.teacher ? ` · ${exam.teacher}` : ''}
                      </p>
                      {exam.rooms.length > 0 && (
                        <span className="mt-1 inline-flex items-center gap-1 exam-rooms rounded-full border px-2 py-0.5 text-[11px] font-semibold">
                          <Icon name="pin" className="h-3 w-3 shrink-0" />
                          {exam.rooms.join(' / ')}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="mb-4">
            <h2 className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">Classes</h2>
            {selectedSlots.length ? (
        <div className="space-y-2">
          {selectedSlots.map((slot, index) => (
            <div
              key={slot.id}
              className={`flex items-center gap-2 rounded-xl border border-[#e6e8e3] bg-white px-3 py-2.5 shadow-[0_2px_8px_rgba(23,34,53,0.03)] ${slot.classStatus === 'cancelled' ? 'opacity-55' : ''}`}
            >
              <div className="w-[68px] shrink-0 text-xs font-semibold text-[#16336d]">
                {formatStudentHubTime(slot.start_time)}
                <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">{formatStudentHubTime(slot.end_time)}</span>
              </div>
              <span aria-hidden="true" className={`h-9 w-1 shrink-0 rounded-md ${slotAccentBars[index % slotAccentBars.length]}`} />
              <div className="min-w-0 flex-1">
                <p className={`flex items-center text-xs font-semibold text-[#172235] ${slot.classStatus === 'cancelled' ? 'line-through' : ''}`}>
                  <span className="min-w-0 truncate">{slot.course_code} - {getCourseName(slot, schedule)}</span>
                  {slot.makeup && (
                    <span className="ml-1.5 shrink-0 rounded bg-violet-100 px-1.5 py-0.5 align-middle text-[9px] font-bold tracking-wide text-violet-800">MAKEUP</span>
                  )}
                  {slot.classStatus === 'cancelled' && (
                    <span className="ml-1.5 shrink-0 rounded bg-red-100 px-1.5 py-0.5 align-middle text-[9px] font-bold tracking-wide text-red-800">CANCELLED</span>
                  )}
                  {slot.classStatus === 'online' && (
                    <span className="ml-1.5 shrink-0 rounded bg-blue-100 px-1.5 py-0.5 align-middle text-[9px] font-bold tracking-wide text-blue-800">ONLINE</span>
                  )}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-[#667085]">
                  {slot.slot_type ? (
                    <span className="font-semibold text-[#16336d]">
                      {slot.slot_type.toLowerCase() === 'lecture' ? 'Class' : slot.slot_type}
                    </span>
                  ) : null}
                  {slot.slot_type && (slot.room || slot.teacher_name) ? ' · ' : ''}
                  {slot.room ? <span className="font-semibold text-[#16336d]">{slot.room}</span> : null}
                  {slot.room && slot.teacher_name ? ' · ' : ''}
                  {slot.teacher_name || ''}
                  {slot.makeup && slot.makeupDate ? (
                    <span className="font-semibold text-violet-700">
                      {(slot.room || slot.teacher_name) ? ' · ' : ''}
                      {new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${slot.makeupDate}T12:00:00`))} only
                    </span>
                  ) : null}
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
              </div>
            </div>
          ))}
        </div>
            ) : (
              <Card compact dense><EmptyState>No classes{selectedDate === todayKey ? ' today' : ` on ${selectedDay}`}.</EmptyState></Card>
            )}
          </section>

          <section>
            <h2 className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">Deadlines</h2>
            {selectedDeadlines.length ? (
              <div className="flex flex-col gap-[3px]">
                {selectedDeadlines.map((deadline, index) => (
                  <div key={deadline.id} className={selectedIsPast ? 'opacity-60' : undefined}>
                  <TaskEntry
                    task={deadline}
                    courses={courses}
                    onToggle={onToggleDeadline}
                    position={taskGroupPosition(index, selectedDeadlines.length)}
                    tagChip={deadlineTag(deadline)}
                  />
                  </div>
                ))}
              </div>
            ) : (
              <Card compact dense><EmptyState>No deadlines{selectedDate === todayKey ? ' today' : ' this day'}.</EmptyState></Card>
            )}
          </section>

          {taskSettings.showOnCalendar && (
          <section>
            <h2 className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">Tasks</h2>
            {selectedOwnTasks.length ? (
              <div className="flex flex-col gap-[3px]">
                {selectedOwnTasks.map((task, index) => (
                  <div key={task.id} className={selectedIsPast ? 'opacity-60' : undefined}>
                  <TaskEntry
                    task={task}
                    courses={courses}
                    onToggle={onToggleDeadline}
                    ownTask
                    position={taskGroupPosition(index, selectedOwnTasks.length)}
                  />
                  </div>
                ))}
              </div>
            ) : (
              <Card compact dense><EmptyState>No tasks{selectedDate === todayKey ? ' today' : ' this day'}.</EmptyState></Card>
            )}
          </section>
          )}

          {planSettings.showOnCalendar && (
          <section>
            <h2 className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">Study Plans</h2>
            {selectedPlanTopics.length ? (
              <Card compact dense>
                <div className="divide-y divide-[#eef0ec]">
                  {selectedPlanTopics.map(({ plan, item }) => (
                    <div key={`${plan.id}-${item.id}`} className={`flex items-center gap-3 py-2 ${selectedIsPast ? 'opacity-60' : ''}`}>
                      <button type="button" aria-label={item.done ? `Mark ${item.title} not done` : `Mark ${item.title} done`}
                        aria-pressed={item.done} onClick={() => togglePlanItem(plan, item.id)}
                        style={{ minWidth: 0, minHeight: 0 }}
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 transition active:scale-95 ${item.done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-[#94a3b8] bg-white text-transparent'}`}>
                        <Icon name="check" className="h-4 w-4" />
                      </button>
                      <span className="min-w-0 flex-1">
                        <span className={`block break-words text-sm font-semibold ${item.done ? 'text-[#667085] line-through' : 'text-[#172235]'}`}>{item.title}</span>
                        <span className="block break-words text-xs text-[#667085]">{plan.name}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </Card>
            ) : (
              <Card compact dense><EmptyState>No plan topics{selectedDate === todayKey ? ' today' : ' this day'}.</EmptyState></Card>
            )}
          </section>
          )}
        </>
      )}
    </>
  );
}
