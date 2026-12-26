import type { ReactNode } from 'react';
import { BackButton } from '@/components/shared';

// Header shell for the GPA / Target / Attendance tabs inside
// StudentHub (Jim, 22 Dec 2026: no separate routes, same page as
// the other tabs). GPA/Target are navbar pages: top-level title
// like Tasks/Calendar, no second-layer back header. Attendance
// (More features) keeps its sticky back header; onBack is the
// tab select, so back lands Home like the phone back button.
export default function GpaPageLayout({ children, title = 'GPA & Marks Calculator', topLevel = false, onBack }: { children: ReactNode; title?: string; topLevel?: boolean; onBack?: () => void }) {
  return (
    <>
      {topLevel ? (
        <header className={title === 'Target GPA' ? 'target-page-head' : undefined}>
          <h1 className="truncate text-2xl font-bold text-[#172235]">{title}</h1>
        </header>
      ) : (
        <header className="sticky top-0 z-10 -mx-5 border-b border-[#e7e8e3] bg-[#f3f4f1]/95 px-5 py-2 backdrop-blur sm:-mx-6 sm:px-6">
          <div className="flex items-center gap-2">
            <BackButton onClick={onBack ?? (() => undefined)} aria-label="Back to Student Hub" />
            <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#172235]">
              {title}
            </h1>
          </div>
        </header>
      )}
      <main className="gpa-calculator pt-5">{children}</main>
    </>
  );
}
