import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { StudentHubTab } from '@/types/studentHub';
import { loadLastStudentHubTab } from '@/lib/studentHubApi';
import { tabSearch } from '@shared/backNavigation';
import { BackButton } from '@/components/shared';

export default function GpaPageLayout({ children, title = 'GPA & Marks Calculator', backTab, topLevel = false }: { children: ReactNode; title?: string; backTab?: StudentHubTab; topLevel?: boolean }) {
  const navigate = useNavigate();
  const selectTab = (tab: StudentHubTab) => {
    // GPA is a route, not a StudentHub tab page: its slot/back
    // target lands on /gpa itself, never a blank tab.
    if (tab === 'Gpa') { navigate('/gpa', { state: { activeTab: 'Gpa', pairLevel: 0 } }); return; }
    navigate(`/${tabSearch(tab)}`, { state: { activeTab: tab } });
  };

  return (
    <div className="min-h-screen bg-[#f3f4f1] text-[#1d2939]">
      <div className="mx-auto min-h-screen w-full max-w-md md:max-w-5xl">
        {topLevel ? (
          // GPA/Target are navbar pages (Jim, 22 Dec 2026): top-level
          // title like Tasks/Calendar, no second-layer back header.
          <header className="px-5 pt-6 sm:px-6">
            <h1 className="truncate text-2xl font-bold text-[#172235]">{title}</h1>
          </header>
        ) : (
          <header className="sticky top-0 z-10 border-b border-[#e7e8e3] bg-[#f3f4f1]/95 px-5 py-2 backdrop-blur sm:px-6">
            <div className="flex items-center gap-2">
              <BackButton onClick={() => selectTab(backTab ?? loadLastStudentHubTab() ?? 'Today')} aria-label="Back to Student Hub" />
              <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#172235]">
                {title}
              </h1>
            </div>
          </header>
        )}
        <main className="gpa-calculator px-4 pb-32 pt-5 sm:px-6">{children}</main>
      </div>
      {/* No navbar here: App mounts the one BottomNavBar across
          routes so its slider animates into/out of GPA (Jim,
          22 Dec 2026). selectTab above is only the back button. */}
    </div>
  );
}
