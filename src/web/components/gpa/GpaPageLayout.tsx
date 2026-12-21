import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { StudentHubNavigation, type StudentHubTab } from '@/pages/StudentHub';
import { loadLastStudentHubTab, loadNavDefaults, loadStudentHubTabs } from '@/lib/studentHubApi';
import { pairLevelFor } from '@shared/secondaryNav';
import { BackButton } from '@/components/shared';

export default function GpaPageLayout({ children, title = 'GPA & Marks Calculator', backTab }: { children: ReactNode; title?: string; backTab?: StudentHubTab }) {
  const navigate = useNavigate();
  const selectTab = (tab: StudentHubTab) => {
    // GPA is a route, not a StudentHub tab page: its slot/back
    // target lands on /gpa itself, never a blank tab.
    if (tab === 'Gpa') {
      navigate('/gpa', {
        state: { activeTab: 'Gpa', pairLevel: pairLevelFor('gpa', loadNavDefaults()), pairBase: null },
      });
      return;
    }
    navigate('/', { state: { activeTab: tab } });
  };

  return (
    <div className="min-h-screen bg-[#f3f4f1] text-[#1d2939]">
      <div className="mx-auto min-h-screen w-full max-w-md md:max-w-5xl">
        <header className="sticky top-0 z-10 border-b border-[#e7e8e3] bg-[#f3f4f1]/95 px-5 py-2 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2">
            <BackButton onClick={() => selectTab(backTab ?? loadLastStudentHubTab() ?? 'Today')} aria-label="Back to Student Hub" />
            <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#172235]">
              {title}
            </h1>
          </div>
        </header>
        <main className="gpa-calculator px-4 pb-32 pt-5 sm:px-6">{children}</main>
      </div>
      <StudentHubNavigation activeTab={null} visibleTabs={loadStudentHubTabs()} navDefaults={loadNavDefaults()} onTabSelect={selectTab} />
    </div>
  );
}
