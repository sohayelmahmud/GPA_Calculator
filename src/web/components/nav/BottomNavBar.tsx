import { Icon } from '../shared';
import type { StudentHubTab } from '@/types/studentHub';

const tabs: { name: StudentHubTab; label: string; icon: string }[] = [
  { name: 'Today', label: 'Home', icon: 'home' },
  { name: 'Timetable', label: 'Timetable', icon: 'calendar' },
  { name: 'Tasks', label: 'Tasks', icon: 'check' },
  { name: 'Papers', label: 'Papers', icon: 'book' },
  { name: 'Explore', label: 'Explore', icon: 'compass' },
  { name: 'You', label: 'You', icon: 'user' },
];

export default function BottomNavBar({
  activeTab,
  visibleTabs,
  userName,
  onTabSelect,
}: {
  activeTab: StudentHubTab | null;
  visibleTabs?: StudentHubTab[];
  userName?: string | null;
  onTabSelect: (tab: StudentHubTab) => void;
}) {
  const tabsToShow = visibleTabs ?? tabs.map(({ name }) => name);
  const activeIndex = activeTab ? tabsToShow.indexOf(activeTab) : -1;
  return (
    <nav aria-label="Main navigation" className="app-bottom-nav fixed bottom-[calc(env(safe-area-inset-bottom)+10px)] left-1/2 z-20 flex w-[min(calc(100%-40px),448px)] -translate-x-1/2 items-center justify-around rounded-xl border border-[#e7e8e3] bg-[#f7f8f6]/95 px-1.5 py-1.5 shadow-[0_8px_30px_rgba(31,41,55,0.16)] backdrop-blur-md">
      {activeIndex >= 0 && (
        <span aria-hidden className="nav-slider pointer-events-none absolute top-1.5 bottom-1.5 rounded-[10px] bg-[#e7ebf2]"
          style={{ left: '6px', width: `calc((100% - 12px) / ${tabsToShow.length})`, transform: `translateX(${activeIndex * 100}%)`, transition: 'transform 300ms ease-out' }} />
      )}
      {tabsToShow.map((name) => tabs.find((tab) => tab.name === name)!).filter(Boolean).map(({ name, label, icon }) => {
        const selected = activeTab === name;
        return (
          <button
            key={name}
            type="button"
            onClick={() => onTabSelect(name)}
            aria-current={selected ? 'page' : undefined}
            className={`relative z-10 flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-md px-2 py-1 text-[10px] font-medium transition-colors duration-300 ${selected ? 'text-[#16336d]' : 'text-[#667085] hover:text-[#344054]'}`}
          >
            {name === 'You' && userName?.trim() ? (
              <span className="flex h-[24px] w-[24px] items-center justify-center rounded-full bg-[#16336d] text-[12px] font-extrabold text-white">
                {userName.trim().slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <Icon name={icon} className="h-[17px] w-[17px]" />
            )}
            {label}
          </button>
        );
      })}
    </nav>
  );
}
