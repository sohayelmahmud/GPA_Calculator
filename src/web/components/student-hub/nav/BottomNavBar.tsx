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
  userName,
  onTabSelect,
}: {
  activeTab: StudentHubTab | null;
  visibleTabs?: StudentHubTab[];
  userName?: string | null;
  onTabSelect: (tab: StudentHubTab) => void;
}) {
  const renderedTabs = (visibleTabs ?? tabs.map(({ name }) => name))
    .map((name) => tabs.find((tab) => tab.name === name))
    .filter((tab): tab is { name: StudentHubTab; icon: string } => Boolean(tab));

  const activeIndex = activeTab
    ? renderedTabs.findIndex((tab) => tab.name === activeTab)
    : -1;

  return (
    <nav
      aria-label="Main navigation"
      className="app-bottom-nav fixed bottom-[calc(env(safe-area-inset-bottom)+10px)] left-1/2 z-20 flex w-[min(calc(100%-40px),448px)] -translate-x-1/2 items-stretch justify-around rounded-xl border border-[#e7e8e3] bg-[#f7f8f6]/95 px-1.5 py-1.5 shadow-[0_8px_30px_rgba(31,41,55,0.16)] backdrop-blur-md"
    >
      {activeIndex >= 0 && renderedTabs.length > 0 && (
        <span
          aria-hidden
          className="nav-slider pointer-events-none absolute top-1.5 bottom-1.5 rounded-[10px] bg-[#e7ebf2] will-change-transform"
          style={{
            left: '6px',
            width: `calc((100% - 12px) / ${renderedTabs.length})`,
            transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
            transition: 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
      )}
      {renderedTabs.map(({ name, icon }) => {
        const selected = activeTab === name;
        return (
          <button
            key={name}
            type="button"
            onClick={() => onTabSelect(name)}
            aria-current={selected ? 'page' : undefined}
            className={`relative z-10 flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-2 py-1 text-[10px] font-medium transition-colors duration-150 ${selected ? 'text-[#16336d]' : 'text-[#667085] hover:text-[#344054]'
              }`}
          >
            {name === 'You' && userName?.trim() ? (
              <span className="flex h-[24px] w-[24px] items-center justify-center rounded-full bg-[#16336d] text-[12px] font-extrabold text-white">
                {userName.trim().slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <Icon name={icon} className="h-[17px] w-[17px]" />
            )}
            {name}
          </button>
        );
      })}
    </nav>
  );
}
