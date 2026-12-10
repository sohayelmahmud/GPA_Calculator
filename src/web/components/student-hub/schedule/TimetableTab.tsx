import { useEffect, useMemo, useState } from 'react';
import { formatStudentHubTime } from '@/lib/studentHubApi';
import type { RoutineSlot, StudentHubSchedule } from '@/types/studentHub';
import { studentHubWeekDays } from '@/types/studentHub';
import { Card, EmptyState, Icon } from '../shared';

const slotAccentBars = [
  'bg-[#7c90c9]',
  'bg-[#359a7a]',
  'bg-[#8c67b8]',
  'bg-[#c48b45]',
];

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
    return {
      day,
      dayNumber: date.getDate(),
      isToday: index === mondayIndex,
    };
  });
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
}: {
  today: string;
  todayDay: string;
  profileLine: string;
  program: string | undefined;
  semester: number | undefined;
  schedule: StudentHubSchedule;
  scheduleLoading: boolean;
  scheduleError: string;
}) {
  const [selectedDay, setSelectedDay] = useState<string>(() =>
    isValidWeekDay(todayDay) ? todayDay : studentHubWeekDays[0],
  );

  useEffect(() => {
    if (isValidWeekDay(todayDay)) {
      setSelectedDay(todayDay);
    }
  }, [todayDay]);

  const weekDays = useMemo(
    () => getCurrentWeekDates(new Date(), studentHubWeekDays),
    [],
  );

  const courseName = (slot: RoutineSlot) =>
    slot.course?.name ??
    schedule.courses.find((course) => course.code === slot.course_code)?.name ??
    'Class';

  const selectedSlots = schedule.slots
    .filter((slot) => slot.day_of_week === selectedDay)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));

  return (
    <>
      <header className="mb-4">
        <p className="text-xs font-medium text-[#667085]">{today}</p>
        <h1 className="mt-0.5 text-[24px] font-semibold tracking-[-0.03em] text-[#172235]">
          Timetable
        </h1>
        <p className="mt-0.5 text-xs font-medium text-[#667085]">{profileLine}</p>
      </header>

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
              <span
                className={`text-[10px] font-medium ${isSelected ? 'text-white/90' : 'text-[#667085]'
                  }`}
              >
                {item.day}
              </span>
              <span className="mt-0.5 text-sm font-bold leading-tight">
                {item.dayNumber}
              </span>
              {item.isToday && (
                <span
                  className={`mt-1 h-1 w-1 rounded-full ${isSelected ? 'bg-[#8db2ff]' : 'bg-[#16336d]'
                    }`}
                />
              )}
            </button>
          );
        })}
      </div>

      {scheduleLoading ? (
        <Card compact dense>
          <EmptyState>Loading timetable…</EmptyState>
        </Card>
      ) : scheduleError ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2.5 text-xs text-red-800">
          {scheduleError}
        </p>
      ) : !schedule.slots.length ? (
        <Card compact dense>
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#eef2fa] text-[#16336d]">
            <Icon name="calendar" className="h-5 w-5" />
          </div>
          <EmptyState>
            No timetable configured for {program ?? 'your program'} Semester {semester ?? ''}.
          </EmptyState>
        </Card>
      ) : selectedSlots.length ? (
        <div className="space-y-2">
          {selectedSlots.map((slot, index) => {
            const barColor = slotAccentBars[index % slotAccentBars.length];
            return (
              <div
                key={slot.id}
                className="flex items-center gap-2 rounded-xl border border-[#e6e8e3] bg-white px-3 py-2.5 shadow-[0_2px_8px_rgba(23,34,53,0.03)]"
              >
                <div className="w-[68px] shrink-0 text-xs font-semibold text-[#16336d]">
                  {formatStudentHubTime(slot.start_time)}
                  <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">
                    {formatStudentHubTime(slot.end_time)}
                  </span>
                </div>

                <span
                  aria-hidden="true"
                  className={`h-9 w-1 shrink-0 rounded-md ${barColor}`}
                />

                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-[#172235]">
                    {slot.course_code} - {courseName(slot)}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-[#667085]">
                    {slot.room ? (
                      <span className="font-semibold text-[#16336d]">{slot.room}</span>
                    ) : null}
                    {slot.room && slot.teacher_name ? ' · ' : ''}
                    {slot.teacher_name || ''}
                    {!slot.room && !slot.teacher_name ? slot.slot_type : ''}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card compact dense>
          <EmptyState>No classes on {selectedDay}.</EmptyState>
        </Card>
      )}
    </>
  );
}
