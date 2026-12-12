import { useState } from 'react';
import type { RoutineSlot, StudentHubSchedule } from '@/types/studentHub';
import { studentHubWeekDays } from '@/types/studentHub';
import { Card, EmptyState, Icon } from '../shared';
import { formatStudentHubTime } from '@/lib/studentHubApi';

const badgeStyles = [
  'bg-[#e8edf7] text-[#16336d]',
  'bg-[#f5f1e7] text-[#795916]',
  'bg-[#e8f2ed] text-[#34725c]',
  'bg-[#f3eaf0] text-[#87516d]',
];

function getCourseTitle(slot: RoutineSlot, schedule: StudentHubSchedule): string {
  return slot.course?.name ?? schedule.courses.find((course) => course.code === slot.course_code)?.name ?? slot.course_code;
}

export default function TeacherInfoPage({
  schedule,
  loading,
  error,
  onBack,
}: {
  schedule: StudentHubSchedule;
  loading: boolean;
  error: string;
  onBack: () => void;
}) {
  const [expandedTeacher, setExpandedTeacher] = useState<string | null>(null);
  const slotsByTeacher = new Map<string, RoutineSlot[]>();
  for (const slot of schedule.slots) {
    const teacher = slot.teacher_name;
    // Hybrid courses carry teacher_name "HYBRID" — a mode, not a person.
    if (!teacher || teacher.trim().toUpperCase() === 'HYBRID') continue;
    slotsByTeacher.set(teacher, [...(slotsByTeacher.get(teacher) ?? []), slot]);
  }
  const teacherNames = [...slotsByTeacher.keys()];
  const hybridCourses = [...new Set(
    schedule.slots
      .filter((slot) => slot.teacher_name?.trim().toUpperCase() === 'HYBRID')
      .map((slot) => getCourseTitle(slot, schedule)),
  )];

  return (
    <main className="min-h-[calc(100vh-48px)]">
      <header className="mb-3 flex items-center gap-3">
        <button type="button" onClick={onBack} aria-label="Back to You" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#e4e6e1] bg-white text-[#344054] shadow-sm transition hover:bg-[#f7f8f5]">
          <Icon name="back" className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">Teacher info</h1>
          <p className="mt-0.5 text-sm text-[#667085]">{teacherNames.length} {teacherNames.length === 1 ? 'teacher' : 'teachers'}{hybridCourses.length ? ` · ${hybridCourses.join(', ')} (hybrid)` : ''}</p>
        </div>
      </header>

      {loading ? <EmptyState>Loading teacher information…</EmptyState> : error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2.5 text-sm text-red-800">{error}</p>
      ) : teacherNames.length ? (
        <div className="space-y-2">
          {teacherNames.map((teacher, index) => {
            const teacherSlots = slotsByTeacher.get(teacher) ?? [];
            const courseTitles = [...new Set(teacherSlots.map((slot) => getCourseTitle(slot, schedule)))];
            const rooms = [...new Set(teacherSlots.map((slot) => slot.room).filter(Boolean))];
            const expanded = expandedTeacher === teacher;
            const classesByDay = new Map<string, RoutineSlot[]>();
            for (const slot of teacherSlots) {
              classesByDay.set(slot.day_of_week, [...(classesByDay.get(slot.day_of_week) ?? []), slot]);
            }

            return (
              <Card key={teacher} flush className="overflow-hidden">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpandedTeacher(expanded ? null : teacher)}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition hover:bg-[#fafbf9]"
                >
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${badgeStyles[index % badgeStyles.length]}`}>
                    {teacher.replace(/^(dr|mr|mrs|ms|miss|prof)\.?\s+/i, '').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-[#172235]">{teacher}</span>
                    <span className="mt-1 block text-xs text-[#667085]">
                      {courseTitles.length ? courseTitles.map((title) => (
                        <span key={title} className="block truncate">{title}</span>
                      )) : 'No course listed'}
                    </span>
                  </span>
                  <Icon name="arrow" className={`h-4 w-4 shrink-0 text-[#667085] transition-transform duration-150 ease-out ${expanded ? 'rotate-90' : ''}`} />
                </button>
                {expanded && (
                  <div className="space-y-3 border-t border-[#eef0ec] px-3 py-3">
                    <section>
                      <h2 className="text-[10px] font-semibold tracking-[0.14em] text-[#667085]">CLASS ROOM</h2>
                      <p className="mt-1.5 text-sm text-[#344054]">{rooms.length ? rooms.join(', ') : 'Not assigned'}</p>
                    </section>
                    <section>
                      <h2 className="text-[10px] font-semibold tracking-[0.14em] text-[#667085]">OFFICE</h2>
                      <p className="mt-1.5 text-sm text-[#344054]">Not listed</p>
                    </section>
                    <section>
                      <h2 className="text-[10px] font-semibold tracking-[0.14em] text-[#667085]">CLASSES</h2>
                      {studentHubWeekDays.some((day) => classesByDay.has(day)) ? (
                        <ul className="mt-2 space-y-2">
                          {studentHubWeekDays.filter((day) => classesByDay.has(day)).map((day) => (
                            <li key={day} className="flex items-start justify-between gap-3 text-sm">
                              <span className="font-medium text-[#344054]">{day}</span>
                              <span className="text-right text-[#667085]">
                                {(classesByDay.get(day) ?? [])
                                  .sort((a, b) => {
                                    const [ah, am] = a.start_time.split(':').map(Number);
                                    const [bh, bm] = b.start_time.split(':').map(Number);
                                    return ah * 60 + am - (bh * 60 + bm);
                                  })
                                  .map((slot) => `${formatStudentHubTime(slot.start_time)}–${formatStudentHubTime(slot.end_time)}`)
                                  .join(', ')}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : <p className="mt-1.5 text-sm text-[#667085]">No class times listed.</p>}
                    </section>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      ) : <EmptyState>No teacher information linked yet.</EmptyState>}
    </main>
  );
}
