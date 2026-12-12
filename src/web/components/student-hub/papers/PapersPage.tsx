import { useRef, useState } from 'react';
import {
  fetchStudentHubPapers,
  type StudentHubPaper,
  type StudentHubPaperCourse,
} from '@/lib/studentHubApi';
import { Card, Icon } from '../shared';

const RECENT_KEY = 'studenthub_recent_papers_v1';

export function loadRecentPapers(): StudentHubPaper[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 10) : [];
  } catch {
    return [];
  }
}

export function rememberRecentPaper(paper: StudentHubPaper): StudentHubPaper[] {
  const next = [paper, ...loadRecentPapers().filter((p) => p.id !== paper.id)].slice(0, 10);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // storage full/blocked: recent list just won't persist
  }
  return next;
}

function formatSize(bytes: number | null): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const TYPE_ORDER = ['Quiz', 'Mid', 'Final'] as const;
const TYPE_LABEL: Record<string, string> = { Quiz: 'Quizzes', Mid: 'Mids', Final: 'Final', Terminal: 'Final' };

function termRank(term: string): number {
  const m = term.match(/^([A-Z]{2})(\d{2})$/);
  if (!m) return 0;
  return Number(m[2]) * 2 + (m[1] === 'FA' ? 1 : 0);
}

function normalizeType(type: string): string {
  if (type === 'Terminal') return 'Final';
  return type;
}

function PaperSquare({ paper, onOpen, showCourse }: { paper: StudentHubPaper; onOpen: (p: StudentHubPaper) => void; showCourse?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(paper)}
      className="flex h-24 w-24 shrink-0 snap-start flex-col items-center justify-center gap-0.5 rounded-xl border border-[#d7e0f2] bg-[#f2f6fd] px-1 text-center transition hover:border-[#b9c9e8] hover:bg-[#e8effc]"
    >
      <Icon name="book" className="h-5 w-5 text-[#16336d]" />
      <span className="text-sm font-bold text-[#172235]">{showCourse ? paper.courseCode : paper.term}</span>
      <span className="whitespace-nowrap text-[10px] text-[#667085]">
        {showCourse ? `${paper.term} ${normalizeType(paper.type)}` : (paper.title ?? normalizeType(paper.type))}
        {paper.sizeBytes ? ` · ${formatSize(paper.sizeBytes)}` : ''}
      </span>
    </button>
  );
}

function PaperRow({ papers, onOpen, showCourse }: { papers: StudentHubPaper[]; onOpen: (p: StudentHubPaper) => void; showCourse?: boolean }) {
  return (
    <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {papers.map((paper) => (
        <PaperSquare key={paper.id} paper={paper} onOpen={onOpen} showCourse={showCourse} />
      ))}
    </div>
  );
}

function CourseCard({
  code,
  name,
  papers,
  expanded,
  onToggle,
  onOpen,
}: {
  code: string;
  name?: string;
  papers: StudentHubPaper[] | null;
  expanded: boolean;
  onToggle: () => void;
  onOpen: (p: StudentHubPaper) => void;
}) {
  const count = papers?.length;
  return (
    <Card flush className="overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full items-center gap-3 px-3 py-3 text-left transition hover:bg-[#fafbf9]"
      >
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#e8edf7] text-[#16336d]">
          <Icon name="book" className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-[#172235]">
            {code}
            {name ? <span className="font-normal text-[#667085]"> · {name}</span> : null}
          </span>
          <span className="mt-0.5 block text-xs text-[#667085]">
            {count === undefined || count === null ? 'Tap to view papers' : `${count} ${count === 1 ? 'paper' : 'papers'}`}
          </span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-[#98a2b3]">{expanded ? '▾' : '›'}</span>
      </button>
      {expanded && (
        <div className="border-t border-[#eef0ec] px-3 py-2">
          {papers === null ? (
            <p className="py-2 text-xs text-[#667085]">Loading papers…</p>
          ) : papers.length === 0 ? (
            <p className="py-2 text-xs text-[#667085]">No papers yet for {code}.</p>
          ) : (
            TYPE_ORDER.map((type) => {
              const list = papers
                .filter((p) => normalizeType(p.type) === type)
                .sort((a, b) => termRank(b.term) - termRank(a.term));
              if (list.length === 0) return null;
              return (
                <div key={type} className="py-1.5">
                  <h3 className="mb-1.5 text-xs font-semibold text-[#344054]">
                    {TYPE_LABEL[type]} - {list.length} {list.length === 1 ? 'paper' : 'papers'}
                  </h3>
                  <PaperRow papers={list} onOpen={onOpen} />
                </div>
              );
            })
          )}
        </div>
      )}
    </Card>
  );
}

export default function PapersPage({
  papers,
  allCourses,
  myCourses,
  recent,
  onOpenPaper,
  isAdmin,
  onUploaded,
}: {
  papers: StudentHubPaper[];
  allCourses: StudentHubPaperCourse[];
  myCourses: { code: string; name: string }[];
  recent: StudentHubPaper[];
  onOpenPaper: (p: StudentHubPaper) => void;
  isAdmin?: boolean;
  onUploaded?: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadMsg, setUploadMsg] = useState('');
  const [uploading, setUploading] = useState(false);
  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setUploadMsg('');
    try {
      const form = new FormData();
      for (const file of files) form.append('files', file);
      const res = await fetch('/api/admin/papers/upload', { method: 'POST', body: form });
      const data = await res.json() as { results?: { file: string; ok: boolean; message: string }[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Upload failed');
      const ok = data.results?.filter((r) => r.ok).length ?? 0;
      const bad = data.results?.filter((r) => !r.ok) ?? [];
      setUploadMsg(`${ok} uploaded${bad.length ? ` · skipped: ${bad.map((b) => b.file).join(', ')}` : ''}`);
      if (ok > 0) onUploaded?.();
    } catch (e) {
      setUploadMsg(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [fetched, setFetched] = useState<Record<string, StudentHubPaper[]>>({});

  const myCodes = myCourses.map((c) => c.code.toUpperCase());
  const myWithPapers = myCourses.filter((c) =>
    papers.some((p) => p.courseCode === c.code.toUpperCase()),
  );
  const otherCourses = allCourses.filter((c) => !myCodes.includes(c.courseCode));

  const toggle = (code: string) => {
    if (expanded === code) {
      setExpanded(null);
      return;
    }
    setExpanded(code);
    if (!myCodes.includes(code) && !fetched[code]) {
      void fetchStudentHubPapers([code])
        .then((r) => setFetched((prev) => ({ ...prev, [code]: r.papers })))
        .catch(() => setFetched((prev) => ({ ...prev, [code]: [] })));
    }
  };

  return (
    <main>
      <header className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#172235]">Past papers</h1>
          <p className="mt-0.5 text-sm text-[#667085]">Previous quizzes, mids and finals</p>
        </div>
        {isAdmin && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf"
              multiple
              className="hidden"
              onChange={(e) => void handleFiles(e.target.files)}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="shrink-0 rounded-lg bg-[#16336d] px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#102958] disabled:opacity-60"
            >
              {uploading ? 'Uploading…' : 'Upload'}
            </button>
          </>
        )}
      </header>
      {uploadMsg && (
        <p className="mb-3 rounded-md bg-[#f2f6fd] px-3 py-2 text-xs text-[#344054]">{uploadMsg}</p>
      )}

      {recent.length > 0 && (
        <section className="mb-4">
          <h2 className="mb-1.5 text-xs font-semibold tracking-wide text-[#667085]">RECENTLY OPENED</h2>
          <PaperRow papers={recent} onOpen={onOpenPaper} showCourse />
        </section>
      )}

      {myWithPapers.length > 0 && (
        <section className="mb-4">
          <h2 className="mb-1.5 text-xs font-semibold tracking-wide text-[#667085]">YOUR COURSES</h2>
          <div className="space-y-2">
            {myWithPapers.map((course) => {
              const code = course.code.toUpperCase();
              return (
                <CourseCard
                  key={code}
                  code={code}
                  name={course.name}
                  papers={papers.filter((p) => p.courseCode === code)}
                  expanded={expanded === code}
                  onToggle={() => toggle(code)}
                  onOpen={onOpenPaper}
                />
              );
            })}
          </div>
        </section>
      )}

      {otherCourses.length > 0 && (
        <section>
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            aria-expanded={showAll}
            className="mb-2 flex w-full items-center justify-center gap-1 rounded-xl border border-[#d7e0f2] bg-white px-3 py-2.5 text-sm font-semibold text-[#16336d] transition hover:bg-[#f2f6fd]"
          >
            {showAll ? 'Hide all courses' : `Show all courses (${otherCourses.length})`}
            <span aria-hidden="true">{showAll ? '▾' : '›'}</span>
          </button>
          {showAll && (<>
          <div className="space-y-2">
            {otherCourses.map((course) => (
              <CourseCard
                key={course.courseCode}
                code={course.courseCode}
                papers={fetched[course.courseCode] ?? null}
                expanded={expanded === course.courseCode}
                onToggle={() => toggle(course.courseCode)}
                onOpen={onOpenPaper}
              />
            ))}
          </div>
          </>)}
        </section>
      )}

      {myWithPapers.length === 0 && otherCourses.length === 0 && (
        <p className="rounded-md bg-[#f2f6fd] px-3 py-2.5 text-sm text-[#344054]">
          No past papers yet.
        </p>
      )}
    </main>
  );
}
