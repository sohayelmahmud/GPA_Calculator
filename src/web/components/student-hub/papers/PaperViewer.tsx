import type { StudentHubPaper } from '@/lib/studentHubApi';
import { Icon } from '../shared';

export default function PaperViewer({
  paper,
  onBack,
}: {
  paper: StudentHubPaper;
  onBack: () => void;
}) {
  const fileUrl = `/api/studenthub/papers/${paper.id}/file`;
  const title = `${paper.courseCode} ${paper.term} ${paper.type}`;
  const share = async () => {
    const url = `${window.location.origin}${fileUrl}`;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else await navigator.clipboard.writeText(url);
    } catch {
      // user cancelled share sheet
    }
  };
  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-[#f7f8f6]">
      <header className="flex items-center gap-2 border-b border-[#e7e8e3] bg-white px-3 py-2 pt-[calc(env(safe-area-inset-top)+8px)]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to past papers"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#e4e6e1] bg-white text-[#344054] shadow-sm transition hover:bg-[#f7f8f5]"
        >
          <Icon name="back" className="h-5 w-5" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{title}</h1>
        <button
          type="button"
          onClick={share}
          aria-label="Share paper"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#e4e6e1] bg-white text-[#344054] shadow-sm transition hover:bg-[#f7f8f5]"
        >
          <Icon name="mail" className="h-5 w-5" />
        </button>
        <a
          href={fileUrl}
          download={`${paper.courseCode}-${paper.term}-${paper.type}.pdf`}
          aria-label="Download paper"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#e4e6e1] bg-white text-[#344054] shadow-sm transition hover:bg-[#f7f8f5]"
        >
          <Icon name="download" className="h-5 w-5" />
        </a>
      </header>
      <iframe title={title} src={fileUrl} className="min-h-0 flex-1 w-full border-0 bg-white" />
    </div>
  );
}
