import { useState } from 'react';
import {
  fetchStudentHubPapers,
  type StudentHubPaper,
  type StudentHubPaperCourse,
} from '@/lib/studentHubApi';
import { Card, Icon } from '../shared';

function formatSize(bytes: number | null): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function PaperRow({ paper }: { paper: StudentHubPaper }) {
  return (
    <a
      href={`/api/studenthub/papers/${paper.id}/file`}
      target="_blank"
      rel="noreferrer"
      className="flex items-center gap-2 rounded-lg px-1 py-1.5 transition hover:bg-white/70"
    >
      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[#172235]">
        {paper.term} {paper.type}
        {paper.title ? <span className="font-normal text-[#667085]"> · {paper.title}</span> : null}
      </span>
      <span className="shrink-0 text-[11px] text-[#98a2b3]">{formatSize(paper.sizeBytes)}</span>
      <Icon name="download" className="h-4 w-4 shrink-0 text-[#16336d]" />
    </a>
  );
}

// Hidden unless at least one of the student's courses has papers.
export default function PapersCard({
  papers,
  allCourses,
  myCodes,
}: {
  papers: StudentHubPaper[];
  allCourses: StudentHubPaperCourse[];
  myCodes: string[];
}) {
  const [showAll, setShowAll] = useState(false);
  const [otherPapers, setOtherPapers] = useState<Record<string, StudentHubPaper[]>>({});
  const [openCourse, setOpenCourse] = useState<string | null>(null);
  if (papers.length === 0) return null;

  const byCourse = new Map<string, StudentHubPaper[]>();
  for (const paper of papers) {
    const list = byCourse.get(paper.courseCode) ?? [];
    list.push(paper);
    byCourse.set(paper.courseCode, list);
  }
  const otherCourses = allCourses.filter((c) => !myCodes.includes(c.courseCode));

  const toggleCourse = (code: string) => {
    if (openCourse === code) {
      setOpenCourse(null);
      return;
    }
    setOpenCourse(code);
    if (!otherPapers[code]) {
      void fetchStudentHubPapers([code])
        .then((result) => setOtherPapers((prev) => ({ ...prev, [code]: result.papers })))
        .catch(() => setOtherPapers((prev) => ({ ...prev, [code]: [] })));
    }
  };

  return (
    <Card compact dense className="mt-2 border-[#d7e0f2] bg-[#f2f6fd]">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#16336d]">
          <Icon name="book" className="h-4 w-4" />
          Past papers · {papers.length} for your courses
        </h2>
        {otherCourses.length > 0 && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-md px-2 text-xs font-semibold text-[#16336d]"
          >
            {showAll ? 'Hide' : 'All courses'}
          </button>
        )}
      </div>
      <div className="mt-1.5 space-y-1">
        {[...byCourse.entries()].map(([code, list]) => (
          <div key={code}>
            <p className="px-1 pt-1 text-[11px] font-bold tracking-wide text-[#667085]">{code}</p>
            {list.map((paper) => (
              <PaperRow key={paper.id} paper={paper} />
            ))}
          </div>
        ))}
      </div>
      {showAll && (
        <div className="mt-2 border-t border-[#d7e0f2] pt-2">
          {otherCourses.map((course) => (
            <div key={course.courseCode}>
              <button
                type="button"
                onClick={() => toggleCourse(course.courseCode)}
                className="flex w-full items-center gap-2 rounded-lg px-1 py-1.5 text-left transition hover:bg-white/70"
              >
                <span className="min-w-0 flex-1 text-xs font-semibold text-[#172235]">
                  {course.courseCode}
                </span>
                <span className="shrink-0 text-[11px] text-[#667085]">
                  {course.count} {course.count === 1 ? 'paper' : 'papers'}
                </span>
                <span aria-hidden="true" className="shrink-0 text-[#98a2b3]">
                  {openCourse === course.courseCode ? '▾' : '›'}
                </span>
              </button>
              {openCourse === course.courseCode &&
                (otherPapers[course.courseCode] ?? []).map((paper) => (
                  <PaperRow key={paper.id} paper={paper} />
                ))}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
