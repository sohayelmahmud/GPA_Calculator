import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from '../shared';
import { circularSpread } from '@/lib/theme';
import type { StudentHubTab } from '@/types/studentHub';
import { normalizeNavTabs, type NavDefaults } from '@shared/navTabs';
import {
  destinationForPath,
  destinationForTab,
  destinationMeta,
  secondaryForDestination,
  slotDestination,
  pairDefaultFor,
  pairLevelFor,
  pairToggleMode,
  toggleSpreadDirection,
  type PairToggleMode,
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
  onTabSelect: (tab: StudentHubTab, pairMode?: PairToggleMode) => void;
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
  const clearToast = () => {
    window.clearTimeout(toastTimer.current);
    setToast('');
  };
  // A coming-soon toast belongs to the page it was tapped on:
  // any navigation (navbar tap, toggle, phone back) clears it
  // instead of carrying it onto the next page (Jim, 22 Dec
  // 2026: "Timer — coming soon" followed him Home -> Tasks).
  useEffect(() => { clearToast(); }, [location.key, activeTab]);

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

  // Pair pages hold two fixed history levels, flipped by the
  // chosen default (Jim, 20 + 22 Dec 2026): the default page
  // is the base, the other page sits above it. Toggle to the
  // upper page pushes it, toggle back pops to the default
  // entry below, so back upper -> default -> the page before
  // the pair however many times he toggled.
  const routeState = location.state && typeof location.state === 'object'
    ? location.state as Record<string, unknown>
    : {};
  // Upper route page reached without the default below it
  // (deep link, Attendance -> GPA when Target is default):
  // seed the default under it before paint, so back and the
  // toggle land on the default, never the page before.
  useLayoutEffect(() => {
    const dest = destinationForPath(location.pathname);
    if (dest !== 'gpa' && dest !== 'target') return;
    const def = pairDefaultFor(dest, navDefaults);
    if (!def || dest === def) return;
    if (routeState.pairLevel === 1 && routeState.pairBase === def) return;
    const defPath = destinationMeta(def).action;
    const destPath = destinationMeta(dest).action;
    if (defPath.kind !== 'route' || destPath.kind !== 'route') return;
    navigate(defPath.path, { replace: true, state: { activeTab: 'Gpa', pairLevel: 0, pairBase: null } });
    navigate(destPath.path, { state: { activeTab: 'Gpa', pairLevel: 1, pairBase: def } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  const go = (destination: NavDestination, viaToggle = false, knownPairMode?: PairToggleMode | 'normal') => {
    const { action } = destinationMeta(destination);
    if (action.kind === 'coming-soon') { showToast(action.message); return; }
    // Clear before navigating so the toast is in neither
    // snapshot of the circular transition.
    clearToast();
    const pairMode = knownPairMode ?? (viaToggle
      ? pairToggleMode(current, destination, routeState.pairLevel, navDefaults, routeState.pairBase)
      : 'normal');
    if (pairMode === 'pop') {
      // From inside a plan, the pair base is two entries down
      // (plan detail -> All plans -> base).
      navigate(typeof routeState.planDetail === 'string' ? -2 : -1);
      return;
    }
    if (action.kind === 'route') {
      if (location.pathname !== action.path) {
        navigate(action.path, {
          replace: pairMode === 'replace',
          state: {
            activeTab: 'Gpa',
            pairLevel: pairLevelFor(destination, navDefaults),
            // Only a toggle push proves the default sits below.
            pairBase: pairMode === 'push' ? current : null,
          },
        });
      }
      return;
    }
    onTabSelect(action.tab as StudentHubTab, pairMode === 'normal' ? undefined : pairMode);
  };

  // Toggle circle page change spreads circularly from the button,
  // same transition as the dark toggle (Jim, 20 Dec 2026):
  // default -> toggle page spreads out, toggle -> default page
  // shrinks in reverse to the button (Jim, 22 Dec 2026).
  // Coming-soon toasts stay instant; flushSync makes the new page
  // render inside the view transition snapshot.
  const goSecondary = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (secondary.action.kind === 'coming-soon') { go(secondary.destination); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    const pairMode = pairToggleMode(current, secondary.destination, routeState.pairLevel, navDefaults, routeState.pairBase);
    circularSpread(
      // A history pop renders on popstate, after this callback
      // returns: wait two frames so the pair page is rendered
      // before the new snapshot is captured, instead of the
      // render janking the shrink mid-animation (Jim, 22 Dec
      // 2026: Plans/Tasks toggle laggy). Push/replace render
      // synchronously inside flushSync as before.
      pairMode === 'pop'
        ? async () => {
          go(secondary.destination, true, pairMode);
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }
        : () => flushSync(() => go(secondary.destination, true, pairMode)),
      { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      toggleSpreadDirection(current, secondary.destination, navDefaults),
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
                <Icon name={meta.icon as IconName} className="h-[19px] w-[19px]" strokeWidth={meta.icon === 'check' ? (selected ? 3.2 : 3) : selected ? 2.4 : 1.9} />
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
          <Icon name={secondary.icon as IconName} className="h-[23px] w-[23px]" strokeWidth={secondary.icon === 'check' ? 3 : 2} />
        </button>
      </nav>
    </>
  );
}
