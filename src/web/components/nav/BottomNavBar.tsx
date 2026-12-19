import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../shared';
import { circularSpread } from '@/lib/theme';
import type { StudentHubTab } from '@/types/studentHub';
import { normalizeNavTabs, type NavDefaults } from '@shared/navTabs';
import {
  destinationForPath,
  destinationForTab,
  destinationMeta,
  secondaryForDestination,
  slotDestination,
  toggleReplacesHistory,
  type NavDestination,
} from '@shared/secondaryNav';

// Floating pill + separate round toggle button (Jim, 20 Dec 2026).
// Five fixed slots; a pair slot shows the current page of its pair
// (the student's default when away from the pair) and the circle
// shows the opposite destination — tapping it swaps both.
export default function BottomNavBar({
  activeTab,
  visibleTabs,
  navDefaults,
  onTabSelect,
}: {
  activeTab: StudentHubTab | null;
  visibleTabs?: StudentHubTab[];
  navDefaults?: NavDefaults;
  userName?: string | null;
  onTabSelect: (tab: StudentHubTab, replace?: boolean) => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const showToast = (message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 1800);
  };

  const current: NavDestination =
    destinationForPath(location.pathname) ?? destinationForTab(activeTab);
  const secondary = secondaryForDestination(current, navDefaults);
  const order = normalizeNavTabs(visibleTabs ?? []);

  // Selected-tab slider (Jim, 20 Dec 2026): the capsule from the
  // first floating-pill commit, re-added on its own — it slides
  // between slots instead of jumping. Pages with no slot (GPA,
  // Target, Settings…) fade it out in place.
  const selectedIndex = order.findIndex(
    (tab) => slotDestination(tab, navDefaults, current) === current,
  );
  const [sliderIndex, setSliderIndex] = useState(selectedIndex < 0 ? 0 : selectedIndex);
  useEffect(() => {
    if (selectedIndex >= 0) setSliderIndex(selectedIndex);
  }, [selectedIndex]);

  // Pair toggles (GPA <-> Target, Tasks <-> Plans) replace the
  // current history entry; normal navbar taps push as before
  // (Jim, 20 Dec 2026).
  const go = (destination: NavDestination, viaToggle = false) => {
    const { action } = destinationMeta(destination);
    if (action.kind === 'coming-soon') { showToast(action.message); return; }
    const replace = viaToggle && toggleReplacesHistory(current, destination);
    if (action.kind === 'route') {
      if (location.pathname !== action.path) navigate(action.path, { replace, state: { activeTab: 'Explore' } });
      return;
    }
    onTabSelect(action.tab as StudentHubTab, replace);
  };

  // Toggle circle page change spreads circularly from the button,
  // same transition as the dark toggle (Jim, 20 Dec 2026).
  // Coming-soon toasts stay instant; flushSync makes the new page
  // render inside the view transition snapshot.
  const goSecondary = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (secondary.action.kind === 'coming-soon') { go(secondary.destination); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    circularSpread(
      () => flushSync(() => go(secondary.destination, true)),
      { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
    );
  };

  return (
    <>
      {toast && (
        <p role="status" className="fixed bottom-28 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">
          {toast}
        </p>
      )}
      <nav
        aria-label="Main navigation"
        className="fixed bottom-[calc(env(safe-area-inset-bottom)+12px)] left-1/2 z-20 flex w-[min(calc(100%-24px),448px)] -translate-x-1/2 items-center gap-2.5"
      >
        <div className="app-bottom-nav relative flex min-w-0 flex-1 items-center justify-around rounded-full border border-[#e7e8e3] bg-[#f7f8f6]/95 px-1.5 py-1.5 shadow-[0_8px_30px_rgba(31,41,55,0.16)] backdrop-blur-md">
          <span
            aria-hidden
            className="nav-slider pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 rounded-full"
            style={{
              width: 'calc((100% - 12px) / 5)',
              transform: `translateX(${sliderIndex * 100}%)`,
              opacity: selectedIndex >= 0 ? 1 : 0,
            }}
          />
          {order.map((tab) => {
            const destination = slotDestination(tab, navDefaults, current);
            const meta = destinationMeta(destination);
            const selected = current === destination;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => go(destination)}
                aria-current={selected ? 'page' : undefined}
                aria-label={meta.label}
                className={`relative z-10 flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-full px-0.5 py-1.5 text-[9px] min-[380px]:text-[10px] leading-none transition-colors duration-300 ${
                  selected ? 'font-extrabold text-[#16336d]' : 'font-medium text-[#667085] hover:text-[#344054]'
                }`}
              >
                <Icon name={meta.icon} className="h-[19px] w-[19px]" strokeWidth={selected ? 2.4 : 1.9} />
                <span className="whitespace-nowrap">{meta.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={goSecondary}
          aria-label={`Switch to ${secondary.label}`}
          title={secondary.label}
          className="app-bottom-nav relative flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-full border border-[#e7e8e3] bg-[#f7f8f6]/95 text-[#667085] shadow-[0_8px_30px_rgba(31,41,55,0.16)] backdrop-blur-md transition-transform active:scale-95"
        >
          {/* Curved round title removed (Jim, 20 Dec 2026: looks
              odd) — icon centred, destination kept in aria-label
              + title above. */}
          <Icon name={secondary.icon} className="h-[23px] w-[23px]" strokeWidth={2} />
        </button>
      </nav>
    </>
  );
}
