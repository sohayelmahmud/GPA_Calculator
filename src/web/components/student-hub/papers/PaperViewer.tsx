import { useEffect, useRef, useState } from 'react';
import type { StudentHubPaper } from '@/lib/studentHubApi';
import { Icon } from '../shared';
import { loadBookmarks, rememberPageCount, toggleBookmark, toggleSavedPaper } from './paperStore';

// Renders PDF pages directly (pdf.js) — an <iframe> on Android Chrome
// shows an extra "Open" tap instead of the document.
export default function PaperViewer({
  paper,
  set,
  canBookmark,
  onNavigate,
  onBack,
}: {
  paper: StudentHubPaper;
  set: StudentHubPaper[];
  canBookmark?: boolean;
  onNavigate: (p: StudentHubPaper) => void;
  onBack: () => void;
}) {
  const index = set.findIndex((p) => p.id === paper.id);
  const [bookmarked, setBookmarked] = useState(() => loadBookmarks().includes(paper.id));
  const [toast, setToast] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const showToast = (msg: string) => { setToast(msg); window.setTimeout(() => setToast(''), 1800); };
  const fileUrl = `/api/studenthub/papers/${paper.id}/file`;
  const title = `${paper.courseCode} ${paper.term} ${paper.type}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [zoom, setZoom] = useState(1); // 1 = 100%
  const zoomOut = () => setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)));
  const zoomIn = () => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)));

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setZoom(1);
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const data = await (await fetch(fileUrl)).arrayBuffer();
        const doc = await pdfjs.getDocument({ data }).promise;
        rememberPageCount(paper.id, doc.numPages);
        const container = containerRef.current;
        if (!container || cancelled) return;
        container.innerHTML = '';
        const width = container.clientWidth - 16;
        for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
          const page = await doc.getPage(pageNo);
          const base = page.getViewport({ scale: 1 });
          const scale = (width / base.width) * Math.min(window.devicePixelRatio || 1, 2);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.width = '100%';
          canvas.style.height = 'auto';
          canvas.className = 'mx-auto mb-2 block rounded bg-white shadow';
          container.appendChild(canvas);
          await page.render({ canvas, viewport }).promise;
          if (cancelled) return;
        }
        if (!cancelled) setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fileUrl, paper.id]);

  const share = async () => {
    const url = `${window.location.origin}${fileUrl}`;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else { await navigator.clipboard.writeText(url); showToast('Link copied'); }
    } catch {
      // user cancelled share sheet
    }
  };

  return (
    <div className="paper-viewer fixed inset-y-0 left-1/2 z-30 flex w-full max-w-md -translate-x-1/2 flex-col bg-[#eceee9]">
      <header className="flex items-center gap-2 border-b border-[#e7e8e3] bg-white px-3 py-2 pt-[calc(env(safe-area-inset-top)+8px)]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to past papers"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#e4e6e1] bg-white text-[#344054] shadow-sm transition hover:bg-[#f7f8f5]"
        >
          <Icon name="back" className="h-5 w-5" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{title}</h1>
        {canBookmark && (
          <button
            type="button"
            aria-label="Bookmark paper"
            onClick={() => {
              const on = toggleBookmark(paper.id);
              setBookmarked(on);
              if (canBookmark) void toggleSavedPaper(paper.id);
              showToast(on ? 'Saved to bookmarks' : 'Bookmark removed');
            }}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#e4e6e1] bg-white text-lg shadow-sm ${bookmarked ? 'text-amber-500' : 'text-[#98a2b3]'}`}
          >
            <Icon name="bookmark" className={`h-[18px] w-[18px] ${bookmarked ? 'fill-current' : ''}`} />
          </button>
        )}
        <button
          type="button"
          aria-label="Report a problem"
          onClick={() => setReportOpen(true)}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#e4e6e1] bg-white text-[#344054] shadow-sm"
        >
          <Icon name="flag" className="h-[18px] w-[18px]" />
        </button>
        <button
          type="button"
          onClick={share}
          aria-label="Share paper"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#e4e6e1] bg-white text-[#344054] shadow-sm transition hover:bg-[#f7f8f5]"
        >
          <Icon name="share" className="h-5 w-5" />
        </button>
        <a
          href={fileUrl}
          download={`${paper.courseCode}-${paper.term}-${paper.type}.pdf`}
          aria-label="Download paper"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#e4e6e1] bg-white text-[#344054] shadow-sm transition hover:bg-[#f7f8f5]"
        >
          <Icon name="download" className="h-5 w-5" />
        </a>
      </header>

      <div className="relative min-h-0 flex-1 overflow-auto px-2 py-2 pb-20">
        {status === 'ready' && (
          <div className="pointer-events-none sticky top-1 z-10 mb-2 flex justify-end pr-1">
            <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full border border-[#e4e6e1] bg-white/90 p-1 shadow-[0_4px_16px_rgba(15,23,42,0.1)] backdrop-blur-md">
              <button
                type="button"
                onClick={zoomOut}
                disabled={zoom <= 0.75}
                aria-label="Zoom out"
                className="flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold text-[#172235] transition hover:bg-black/5 active:scale-95 disabled:opacity-35"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                title="Reset zoom"
                className="min-w-[46px] px-1.5 text-center text-[11px] font-semibold tabular-nums text-[#172235]"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={zoomIn}
                disabled={zoom >= 2.5}
                aria-label="Zoom in"
                className="flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold text-[#172235] transition hover:bg-black/5 active:scale-95 disabled:opacity-35"
              >
                +
              </button>
            </div>
          </div>
        )}

        <div
          ref={containerRef}
          style={{
            width: `${zoom * 100}%`,
            minWidth: '100%',
          }}
          className="origin-top-left transition-[width] duration-150"
        />

        {status === 'loading' && (
          <div aria-label="Loading paper" className="mx-auto max-w-md animate-pulse space-y-2 px-1 py-2">
            <div className="h-[70vh] rounded bg-white p-5">
              <div className="mx-auto h-4 w-2/3 rounded bg-[#e7ebf2]" />
              <div className="mx-auto mt-3 h-3 w-1/2 rounded bg-[#eef0ec]" />
              <div className="mt-8 space-y-2.5">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-3 rounded bg-[#eef0ec]" style={{ width: `${92 - (i % 3) * 14}%` }} />
                ))}
              </div>
            </div>
          </div>
        )}

        {status === 'error' && (
          <p className="py-10 text-center text-sm text-[#667085]">
            Could not render this paper.{' '}
            <a href={fileUrl} target="_blank" rel="noreferrer" className="font-semibold text-[#16336d] underline">
              Open the PDF directly
            </a>
          </p>
        )}
      </div>

      {set.length > 1 && index >= 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+16px)] z-10 flex justify-center px-4">
          <div className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-[#e4e6e1] bg-white/90 p-1 shadow-[0_8px_24px_rgba(15,23,42,0.12)] backdrop-blur-md">
            <button
              type="button"
              disabled={index === 0}
              onClick={() => onNavigate(set[index - 1])}
              aria-label="Previous paper"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#172235] transition hover:bg-black/5 active:scale-95 disabled:opacity-35"
            >
              <Icon name="chevron" className="h-4 w-4 rotate-180" />
            </button>
            <span className="min-w-[64px] px-2 text-center text-xs font-semibold tabular-nums text-[#172235]">
              {index + 1} of {set.length}
            </span>
            <button
              type="button"
              disabled={index === set.length - 1}
              onClick={() => onNavigate(set[index + 1])}
              aria-label="Next paper"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#172235] transition hover:bg-black/5 active:scale-95 disabled:opacity-35"
            >
              <Icon name="chevron" className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {toast && (
        <p className="absolute bottom-20 left-1/2 -translate-x-1/2 rounded-full bg-[#172235] px-4 py-2 text-xs font-semibold text-white shadow">
          {toast}
        </p>
      )}

      {reportOpen && (
        <div className="absolute inset-0 z-10 flex items-end bg-black/40" onClick={() => setReportOpen(false)}>
          <div className="w-full rounded-t-2xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+16px)]" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-3 text-sm font-bold text-[#172235]">Report a problem</h2>
            <div className="space-y-2">
              {['Wrong term', 'Duplicate', 'Illegible', 'Wrong course', 'Other'].map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={async () => {
                    setReportOpen(false);
                    try {
                      await fetch(`/api/studenthub/papers/${paper.id}/report`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ reason }),
                      });
                      showToast('Report sent. Thanks!');
                    } catch {
                      showToast('Could not send report');
                    }
                  }}
                  className="block w-full rounded-lg border border-[#e4e6e1] px-3 py-2.5 text-left text-sm font-medium text-[#344054]"
                >
                  {reason}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
