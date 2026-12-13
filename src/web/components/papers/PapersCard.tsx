import { Card, Icon } from '../shared';

// Doorway card on Today. Shown only when a course has papers and the
// Papers tab is not enabled in the tab bar.
export default function PapersCard({
  count,
  onOpen,
  nextExam,
}: {
  count: number;
  onOpen: () => void;
  nextExam?: { courseCode: string; days: number; papers: number } | null;
}) {
  if (count === 0) return null;
  return (
    <Card compact dense className="mt-2 border-[#d7e0f2] bg-[#f2f6fd]">
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 text-left">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-white text-[#16336d]">
          <Icon name="book" className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[#16336d]">Past papers</span>
          <span className="mt-0.5 block text-xs text-[#667085]">
            {nextExam && nextExam.papers > 0
              ? `${nextExam.courseCode} exam in ${nextExam.days} ${nextExam.days === 1 ? 'day' : 'days'} · ${nextExam.papers} ${nextExam.papers === 1 ? 'paper' : 'papers'}`
              : `${count} ${count === 1 ? 'paper' : 'papers'} for your courses`}
          </span>
        </span>
        <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#98a2b3]" />
      </button>
    </Card>
  );
}
