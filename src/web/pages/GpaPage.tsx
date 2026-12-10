import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { StudentHubNavigation, type StudentHubTab } from '@/pages/StudentHub';

export default function GpaPage({ children }: { children: ReactNode }) {
  const navigate = useNavigate();

  const selectTab = (tab: StudentHubTab) => {
    navigate('/', { state: { activeTab: tab } });
  };

  return (
    <div className="min-h-screen bg-[#f3f4f1] text-[#1d2939]">
      <div className="mx-auto min-h-screen w-full max-w-md md:max-w-5xl">
        <header className="sticky top-0 z-10 border-b border-[#e7e8e3] bg-[#f3f4f1]/95 px-5 py-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-4">
            <Link
              to="/"
              className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-[#e3e5e0] bg-white px-3.5 py-2 text-sm font-medium text-[#344054] transition hover:bg-[#f8f9f6]"
            >
              <span aria-hidden="true">←</span> Back
            </Link>
            <h1 className="truncate text-base font-semibold tracking-[-0.02em] text-[#172235]">
              GPA &amp; Marks Calculator
            </h1>
          </div>
        </header>
        <main className="gpa-calculator px-4 pb-32 pt-5 sm:px-6">
          {children}
        </main>
      </div>
      <StudentHubNavigation activeTab="Explore" onTabSelect={selectTab} />
    </div>
  );
}
