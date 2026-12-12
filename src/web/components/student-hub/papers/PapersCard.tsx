import { Card, Icon } from '../shared';

// Doorway card on Today. Shown only when a course has papers and the
// Papers tab is not enabled in the tab bar.
export default function PapersCard({
  count,
  onOpen,
}: {
  count: number;
  onOpen: () => void;
}) {
  if (count === 0) return null;
  return (
    <Card compact dense className="mt-2 border-[#d7e0f2] bg-[#f2f6fd]">
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 text-left">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#16336d]">
          <Icon name="book" className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[#16336d]">Past papers</span>
          <span className="mt-0.5 block text-xs text-[#667085]">
            {count} {count === 1 ? 'paper' : 'papers'} for your courses
          </span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-[#98a2b3]">›</span>
      </button>
    </Card>
  );
}
