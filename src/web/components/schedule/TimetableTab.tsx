import { useEffect, useMemo, useState } from 'react';
import { formatStudentHubTime } from '@/lib/studentHubApi';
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
import { confirmDialog } from '../shared/ConfirmDialog';

const slotAccentBars = ['bg-[#7c90c9]', 'bg-[#359a7a]', 'bg-[#8c67b8]', 'bg-[#c48b45]'];

function isValidWeekDay(day: string): boolean {
  return studentHubWeekDays.some((item) => item === day);
}

function getCurrentWeekDates(referenceDate: Date, weekDays: readonly string[]) {
  const mondayIndex = (referenceDate.getDay() + 6) % 7;
  const monday = new Date(referenceDate);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(referenceDate.getDate() - mondayIndex);

  return weekDays.map((day, index) => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + index);
    return { day, dayNumber: date.getDate(), isToday: index === mondayIndex, date: localDateString(date) };
  });
}

function timeInMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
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
  today,
  todayDay,
  profileLine,
  program,
  semester,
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
  needsSectionGuide = false,
  onSetSection,
}: {
  today: string;
  todayDay: string;
  profileLine: string;
  program: string | undefined;
  semester: number | undefined;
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
  needsSectionGuide?: boolean;
  onSetSection?: () => void;
}) {
  const [selectedDay, setSelectedDay] = useState<string>(() =>
    isValidWeekDay(todayDay) ? todayDay : studentHubWeekDays[0],
  );
  const [editorMode, setEditorMode] = useState<'add' | 'edit' | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCourse, setSelectedCourse] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    if (isValidWeekDay(todayDay)) setSelectedDay(todayDay);
  }, [todayDay]);

  useEffect(() => {
    if (openAddSignal) setEditorMode('add');
  }, [openAddSignal]);

  const [weekReference, setWeekReference] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setWeekReference(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const weekDays = useMemo(
    () => getCurrentWeekDates(weekReference, studentHubWeekDays),
    [weekReference],
  );
  // Makeup sits inside its weekday, sorted by time, but only in the
  // week its exact date falls in — this page shows the current week,
  // so a makeup three weeks away must not look like this Saturday.
  const selectedDate = weekDays.find((item) => item.day === selectedDay)?.date;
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
  const selectedSlots = [
    ...schedule.slots.filter((slot) => slot.day_of_week === selectedDay),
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

  return (
    <>
      <header className="mb-4">
        <p className="text-xs font-medium text-[#667085]">{today}</p>
        <div className="mt-0.5 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#172235]">Timetable</h1>
            <p className="mt-0.5 truncate text-xs font-medium text-[#667085]">
              {profileLine}
              {!canEdit && (
                <span className="ml-1.5 rounded bg-[#eef2fa] px-1.5 py-0.5 text-[10px] font-semibold text-[#16336d]">Guest view</span>
              )}
            </p>
          </div>
          <div className="flex shrink-0 gap-1.5 pt-1">
            <button
              type="button"
              disabled={!canEdit || schedule.needsSection === true}
              onClick={() => {
                setEditorMode('add');
                setSelectedCourse('');
                setSearch('');
                setActionError('');
              }}
              className="rounded-full border border-[#dce4f2] bg-white px-4 py-1.5 text-xs font-semibold text-[#16336d] transition hover:bg-[#eef2fa] disabled:opacity-50"
            >
              Add
            </button>
            <button
              type="button"
              disabled={!canEdit || schedule.needsSection === true}
              onClick={() => {
                setEditorMode('edit');
                setSelectedCourse('');
                setSearch('');
                setActionError('');
              }}
              className="rounded-full border border-[#e4e6e1] bg-white px-4 py-1.5 text-xs font-semibold text-[#344054] transition hover:bg-[#f7f8f5] disabled:opacity-50"
            >
              Edit
            </button>
          </div>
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

      <div className="mb-4 grid grid-cols-6 gap-1.5">
        {weekDays.map((item) => {
          const isSelected = item.day === selectedDay;
          return (
            <button
              key={item.day}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setSelectedDay(item.day)}
              className={`flex flex-col items-center justify-center rounded-lg border py-1.5 transition ${isSelected
                ? 'border-[#16336d] bg-[#16336d] text-white shadow-[0_4px_12px_rgba(22,51,109,0.16)]'
                : 'border-[#e4e6e1] bg-white text-[#172235] hover:border-[#cfd5cc]'
                }`}
            >
              <span className={`text-[10px] font-medium ${isSelected ? 'text-white/90' : 'text-[#667085]'}`}>
                {item.day}
              </span>
              <span className="mt-0.5 text-sm font-bold leading-tight">{item.dayNumber}</span>
              {item.isToday && (
                <span className={`mt-1 h-1 w-1 rounded-full ${isSelected ? 'bg-[#8db2ff]' : 'bg-[#16336d]'}`} />
              )}
            </button>
          );
        })}
      </div>

      {scheduleLoading ? (
        <Skeleton rows={4} />
      ) : scheduleError ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2.5 text-xs text-red-800">{scheduleError}</p>
      ) : !schedule.slots.length && !selectedSlots.length ? (
        <Card compact dense>
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#eef2fa] text-[#16336d]">
            <Icon name="calendar" className="h-5 w-5" />
          </div>
          <EmptyState>
            {needsSectionGuide
              ? 'Set a section first from your profile to see your timetable, exams and deadlines.'
              : program && semester
                ? `No timetable configured for ${program} Semester ${semester}.`
                : 'No timetable configured yet. Set your programme and semester to see your classes.'}
          </EmptyState>
          {needsSectionGuide && (
            <button
              type="button"
              onClick={() => onSetSection?.()}
              className="mt-3 w-full rounded-full bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white"
            >
              Set my section
            </button>
          )}
        </Card>
      ) : selectedSlots.length ? (
        <div className="space-y-2">
          {selectedSlots.map((slot, index) => (
            <div
              key={slot.id}
              className="flex items-center gap-2 rounded-xl border border-[#e6e8e3] bg-white px-3 py-2.5 shadow-[0_2px_8px_rgba(23,34,53,0.03)]"
            >
              <div className="w-[68px] shrink-0 text-xs font-semibold text-[#16336d]">
                {formatStudentHubTime(slot.start_time)}
                <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">{formatStudentHubTime(slot.end_time)}</span>
              </div>
              <span aria-hidden="true" className={`h-9 w-1 shrink-0 rounded-md ${slotAccentBars[index % slotAccentBars.length]}`} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-[#172235]">
                  {slot.course_code} - {getCourseName(slot, schedule)}
                  {slot.makeup && (
                    <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 align-middle text-[9px] font-bold tracking-wide text-amber-800">MAKEUP</span>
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
                    <span className="font-semibold text-amber-700">
                      {(slot.room || slot.teacher_name) ? ' · ' : ''}
                      {new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${slot.makeupDate}T12:00:00`))} only
                    </span>
                  ) : null}
                </p>
                {slot.makeup && slot.makeupNote && (
                  <p className="mt-0.5 text-[11px] text-[#667085]">{slot.makeupNote}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Card compact dense><EmptyState>No classes on {selectedDay}.</EmptyState></Card>
      )}
    </>
  );
}
