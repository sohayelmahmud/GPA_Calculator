import { useState } from 'react';
import { formatStudentHubTime, type StudentHubExam } from '@/lib/studentHubApi';
import { Card, Icon } from '../shared';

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

export default function ExamCard({ exams, nextExamPapers, onOpenPapers }: { exams: StudentHubExam[]; nextExamPapers?: { courseCode: string; days: number; papers: number } | null; onOpenPapers?: () => void }) {
  const [showAllExams, setShowAllExams] = useState(false);
  const todayIso = new Date().toLocaleDateString('en-CA');
  const nextExam = exams.find((exam) => exam.date >= todayIso);
  if (!nextExam) return null;
  return (
    <Card compact dense className="mt-2 border-[#ecd9b8] bg-[#fdf8ee]">
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#7f5d22]">
        <Icon name="calendar" className="h-4 w-4" />
        Next exam · {examDaysLabel(nextExam.date)}
      </h2>
      {exams.length > 1 && (
        <button
          type="button"
          onClick={() => setShowAllExams((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-full px-2 text-xs font-semibold text-[#16336d]"
        >
          {showAllExams ? 'Hide' : `All ${exams.length} exams`}
        </button>
      )}
    </div>
    <div className="mt-2 space-y-2">
      {(showAllExams ? exams : [nextExam]).map((exam) => {
        const past = exam.date < todayIso;
        return (
          <div key={exam.courseCode} className={`flex items-stretch gap-2 border-t border-[#f0e3c8] pt-2 first:border-0 first:pt-0 ${past ? 'opacity-50' : ''}`}>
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
                <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-[#dce4f2] bg-[#eef2fa] px-2 py-0.5 text-[11px] font-semibold text-[#16336d]">
                  <Icon name="pin" className="h-3 w-3 text-[#16336d]" />
                  {exam.rooms.join(' / ')}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
    {nextExamPapers && nextExamPapers.papers > 0 && onOpenPapers && (
      <button type="button" onClick={onOpenPapers} className="mt-2 flex w-full items-center gap-3 rounded-xl border border-[#d7e0f2] bg-[#f2f6fd] px-3 py-2.5 text-left">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-white text-[#16336d]"><Icon name="book" className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[#16336d]">Past papers</span>
          <span className="mt-0.5 block text-xs text-[#667085]">{nextExamPapers.courseCode} exam in {nextExamPapers.days} {nextExamPapers.days === 1 ? 'day' : 'days'} · {nextExamPapers.papers} {nextExamPapers.papers === 1 ? 'paper' : 'papers'}</span>
        </span>
        <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#98a2b3]" />
      </button>
    )}
  </Card>
  );
}
