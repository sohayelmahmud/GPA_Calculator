import { useState } from 'react';
import type { StudentHubSchedule } from '@/types/studentHub';
import { BackButton, Card, EmptyState, Skeleton } from '../shared';

export default function VisibleCoursesPage({
  schedule,
  removedCourses,
  loading,
  error,
  preferenceError,
  onRemoveCourse,
  onRestoreCourse,
  hiddenCourseCodes = [],
  onHideCourse,
  onUnhideCourse,
  onAddCourse,
  onBack,
}: {
  schedule: StudentHubSchedule;
  removedCourses: StudentHubSchedule['courses'];
  loading: boolean;
  error: string;
  preferenceError: string;
  onRemoveCourse: (courseCode: string) => void;
  onRestoreCourse: (courseCode: string) => void;
  hiddenCourseCodes?: string[];
  onHideCourse?: (courseCode: string) => void;
  onUnhideCourse?: (courseCode: string) => void;
  onAddCourse?: () => void;
  onBack: () => void;
}) {
  const [recentlyRemovedCode, setRecentlyRemovedCode] = useState<string | null>(null);
  const summary = `${schedule.courses.length} ${schedule.courses.length === 1 ? 'course' : 'courses'}`;

  return (
    <main className="min-h-[calc(100vh-48px)]">
      <header className="mb-3 flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to You" />
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">Visible courses</h1>
          <p className="mt-0.5 text-sm text-[#667085]">{summary}</p>
        </div>
        {onAddCourse && (
          <button type="button" onClick={onAddCourse}
            className="ml-auto shrink-0 rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#102958]">
            + Add course
          </button>
        )}
      </header>

      {preferenceError && <p role="alert" className="mb-3 rounded-md bg-amber-50 px-3 py-2.5 text-sm text-amber-900">{preferenceError}</p>}
      {recentlyRemovedCode && (
        <p role="status" className="mb-3 rounded-md bg-[#eef2fa] px-3 py-2.5 text-sm text-[#344054]">
          <span>{recentlyRemovedCode} removed from your schedule.</span>
        </p>
      )}

      {loading ? <Skeleton rows={4} /> : error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2.5 text-sm text-red-800">{error}</p>
      ) : schedule.courses.length ? (
        <div className="space-y-2">
          {schedule.courses.map((course) => {
            const courseSlots = schedule.slots.filter((slot) => slot.course_code === course.code);
            const days = [...new Set(courseSlots.map((slot) => slot.day_of_week))];
            const sections = [...new Set(courseSlots.map((slot) => slot.section_short || (slot.section ? `Section ${slot.section}` : 'Shared')))];
            const isHidden = hiddenCourseCodes.includes(course.code.toUpperCase());
            return (
              <Card key={course.code} compact dense className="flex gap-1">
                <span aria-hidden="true" className="w-1 shrink-0 self-stretch rounded-md bg-[#16336d]" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#172235]">{course.code} - {course.name}</p>
                      <p className="mt-1 text-xs text-[#667085]">{course.credits} credit{course.credits === 1 ? '' : 's'} · {course.has_lab ? 'Lecture + Lab' : 'Lecture'}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-stretch gap-1.5">
                      <button
                        type="button"
                        aria-label={`Remove ${course.code} from schedule`}
                        onClick={() => {
                          onRemoveCourse(course.code);
                          setRecentlyRemovedCode(course.code);
                        }}
                        className="rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-800 transition hover:bg-red-100"
                      >
                        Drop
                      </button>
                      <button
                        type="button"
                        aria-pressed={isHidden}
                        aria-label={isHidden ? `Show ${course.code} in timetable again` : `Hide ${course.code} from timetable`}
                        onClick={() => (isHidden ? onUnhideCourse?.(course.code) : onHideCourse?.(course.code))}
                        className={isHidden
                          ? 'rounded-full bg-[#16336d] px-3 py-1 text-xs font-semibold text-white shadow-inner transition hover:bg-[#102958]'
                          : 'rounded-full bg-[#f2f4f7] px-3 py-1 text-xs font-semibold text-[#475467] transition hover:bg-[#eaecf0]'}
                      >
                        {isHidden ? "Unhide" : "Hide"}
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 text-xs leading-4 text-[#5e6876]">
                    {days.length ? days.join(' · ') : 'Hybrid'}
                    {sections.length ? ` · ${sections.join(', ')}` : ''}
                    {isHidden ? ' · Hidden from timetable' : ''}
                  </p>
                </div>
              </Card>
            );
          })}
        </div>
      ) : removedCourses.length ? <EmptyState>All configured courses are removed from your schedule.</EmptyState> : <EmptyState>No courses configured for this program and semester.</EmptyState>}

      {onAddCourse && !loading && !error && (
        <button type="button" onClick={onAddCourse}
          className="mt-3 w-full rounded-full bg-[#16336d] px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#102958]">
          + Add course
        </button>
      )}

      {!loading && !error && removedCourses.length > 0 && (
        <details className="mt-3 rounded-lg border border-[#e7e8e3] bg-white px-3 py-2.5">
          <summary className="cursor-pointer text-sm font-medium text-[#5e6876]">Dropped courses ({removedCourses.length})</summary>
          <ul className="mt-2 space-y-2">
            {removedCourses.map((course) => (
              <li key={course.code} className="flex items-center justify-between gap-2 empty-state rounded-md bg-[#f7f8f5] px-3 py-2.5 text-sm">
                <span className="min-w-0 truncate text-[#667085]">{course.code} - {course.name}</span>
                <button type="button" onClick={() => {
                  onRestoreCourse(course.code);
                  if (recentlyRemovedCode === course.code) setRecentlyRemovedCode(null);
                }} aria-label={`Restore ${course.code} to schedule`} className="shrink-0 rounded-full px-2.5 py-1 font-semibold text-[#16336d]">Restore</button>
              </li>
            ))}
          </ul>
        </details>
      )}

    </main>
  );
}
