import { Icon } from '../shared';
import type { StudentHubTab } from '@/types/studentHub';

const tabs: { name: StudentHubTab; icon: string }[] = [
  { name: 'Today', icon: 'sun' },
  { name: 'Timetable', icon: 'calendar' },
  { name: 'Papers', icon: 'book' },
  { name: 'Explore', icon: 'compass' },
  { name: 'You', icon: 'user' },
];

export default function BottomNavBar({
  activeTab,
  visibleTabs,
  onTabSelect,
}: {
  activeTab: StudentHubTab | null;
  visibleTabs?: StudentHubTab[];
  onTabSelect: (tab: StudentHubTab) => void;
}) {
  const tabsToShow = visibleTabs ?? tabs.map(({ name }) => name);
  return (
    <nav aria-label="Main navigation" className="fixed bottom-[calc(env(safe-area-inset-bottom)+14px)] left-1/2 z-20 flex w-[min(calc(100%-40px),448px)] -translate-x-1/2 items-center justify-around rounded-xl border border-[#e7e8e3] bg-[#f7f8f6]/95 px-2 py-2 shadow-[0_8px_30px_rgba(31,41,55,0.16)] backdrop-blur-md">
      {tabs.filter(({ name }) => tabsToShow.includes(name)).map(({ name, icon }) => {
        const selected = activeTab === name;
        return (
          <button
            key={name}
            type="button"
            onClick={() => onTabSelect(name)}
            aria-current={selected ? 'page' : undefined}
            className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-md px-3 py-1.5 text-[10px] font-medium transition ${selected ? 'bg-[#e7ebf2] text-[#16336d]' : 'text-[#667085] hover:text-[#344054]'}`}
          >
            <Icon name={icon} className="h-[19px] w-[19px]" />
            {name}
          </button>
        );
      })}
    </nav>
  );
}
