import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, type IconName } from '../shared';
import { loadMode, spreadMode, THEME_CHANGE_EVENT, type AppMode } from '@/lib/theme';
import { gridMenuSections, toggleGridFavourite, type GridFeature } from '@shared/gridMenu';
import { historyStateWith, isBottomSheetTrapEntry } from '@shared/backNavigation';
import {
  fetchPreferences, hasPendingPreferenceSync, loadGridFavourites,
  saveGridFavourites, syncGridFavourites,
} from '@/lib/studentHubApi';

// Home grid menu (Jim, 21-22 Dec 2026): grid icon top-left of
// Home. GPA took Explore's navbar slot, so the extra features
// live here. Flat panel, sections divided by space, no cards
// (his reference). Order: top Dark mode + Notifications; middle
// starred features above a "New Features" row opening a nested
// grid (Attendance / Resources / Focus Timer — starring there
// pins the feature into the middle, above New Features);
// Settings last section. Favourites remember on the account
// (guest: this device only).
const FEATURE_META: Record<GridFeature, { label: string; icon: IconName }> = {
  attendance: { label: 'Attendance', icon: 'attendance' },
  resources: { label: 'Resources', icon: 'sparkles' },
  timer: { label: 'Focus Timer', icon: 'clock' },
};

export default function GridMenu({ userId }: { userId?: string | null }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [mode, setMode] = useState<AppMode>(loadMode);
  const [toast, setToast] = useState('');
  const [favourites, setFavourites] = useState<GridFeature[]>(() => loadGridFavourites(userId));
  const timer = useRef<number | undefined>(undefined);
  const trapId = useRef(`grid-menu-${Math.random().toString(36).slice(2)}`);
  const trapActive = useRef(false);
  const favouritesRef = useRef(favourites);
  favouritesRef.current = favourites;

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    const refresh = () => setMode(loadMode());
    window.addEventListener(THEME_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, refresh);
  }, []);
  // Account copy wins on sign-in, unless a local change is still
  // waiting to sync (offline star) — that one pushes instead.
  useEffect(() => {
    setFavourites(loadGridFavourites(userId));
    if (!userId) return;
    if (hasPendingPreferenceSync(userId, 'gridFavourites')) {
      void syncGridFavourites(userId, loadGridFavourites(userId)).catch(() => {});
      return;
    }
    let cancelled = false;
    void fetchPreferences().then((prefs) => {
      if (cancelled || !prefs?.gridFavourites) return;
      saveGridFavourites(userId, prefs.gridFavourites);
      setFavourites(prefs.gridFavourites);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [userId]);

  // Phone back closes the menu first, staying on Home; closing
  // any other way pops the trap so entries never stack.
  useEffect(() => {
    if (!open) return;
    window.history.pushState(
      historyStateWith(window.history.state, { bottomSheetTrap: trapId.current }), '',
    );
    trapActive.current = true;
    const onPop = () => {
      if (isBottomSheetTrapEntry(window.history.state, trapId.current)) return;
      trapActive.current = false;
      setOpen(false);
      setFeaturesOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (trapActive.current && isBottomSheetTrapEntry(window.history.state, trapId.current)) {
        trapActive.current = false;
        window.history.back();
      }
    };
  }, [open]);

  const showToast = (message: string) => {
    setToast(message);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(''), 1800);
  };
  const close = () => { setOpen(false); setFeaturesOpen(false); };
  const openFeature = (feature: GridFeature) => {
    if (feature === 'attendance') {
      close();
      navigate('/attendance', { state: { activeTab: 'Today' } });
      return;
    }
    showToast(feature === 'timer' ? 'Timer — coming soon' : 'Resources — coming soon');
  };
  const star = (feature: GridFeature) => {
    const next = toggleGridFavourite(favouritesRef.current, feature);
    setFavourites(next);
    saveGridFavourites(userId, next);
    if (userId) void syncGridFavourites(userId, next).catch(() => {});
  };

  const sections = gridMenuSections(favourites);
  const row = 'picker-option flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium';
  const featureRow = (feature: GridFeature) => {
    const meta = FEATURE_META[feature];
    const starred = favourites.includes(feature);
    return (
      <div key={feature} className="flex items-stretch">
        <button type="button" className={`${row} min-w-0 flex-1`} onClick={() => openFeature(feature)}>
          <Icon name={meta.icon} className="h-[22px] w-[22px] shrink-0" />
          <span className="truncate">{meta.label}</span>
        </button>
        <button
          type="button"
          aria-label={starred ? `Unstar ${meta.label}` : `Star ${meta.label}`}
          aria-pressed={starred}
          className={`picker-option flex w-12 shrink-0 items-center justify-center ${starred ? 'grid-star-on' : 'text-[#98a2b3]'}`}
          onClick={() => star(feature)}
        >
          <Icon name="star" className={`h-5 w-5 ${starred ? 'fill-current' : ''}`} />
        </button>
      </div>
    );
  };

  const featureTile = (feature: GridFeature) => {
    const meta = FEATURE_META[feature];
    const starred = favourites.includes(feature);
    return (
      <div key={feature} className="relative">
        <button
          type="button"
          className="picker-option flex w-full flex-col items-center gap-1.5 rounded-xl px-1 pb-2.5 pt-4 text-center text-[12px] font-medium leading-tight"
          onClick={() => openFeature(feature)}
        >
          <Icon name={meta.icon} className="h-[24px] w-[24px] shrink-0" />
          <span>{meta.label}</span>
        </button>
        <button
          type="button"
          aria-label={starred ? `Unstar ${meta.label}` : `Star ${meta.label}`}
          aria-pressed={starred}
          className={`picker-option absolute right-0 top-0 flex h-6 w-6 items-center justify-center rounded-full ${starred ? 'grid-star-on' : 'text-[#98a2b3]'}`}
          onClick={() => star(feature)}
        >
          <Icon name="star" className={`h-4 w-4 ${starred ? 'fill-current' : ''}`} />
        </button>
      </div>
    );
  };

  return (
    <div className="relative">
      <button
        type="button" aria-label="More features" aria-haspopup="menu" aria-expanded={open}
        title="More features" onClick={() => { if (open) close(); else setOpen(true); }}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d] transition-transform duration-300 active:scale-90"
      >
        <Icon name="grid" className="h-[20px] w-[20px]" />
      </button>
      {open && (
        <>
          <button
            type="button" aria-label="Close menu" onClick={close}
            className="fixed inset-0 z-40 cursor-default bg-transparent"
          />
          <div
            role="menu" aria-label="More features"
            className="picker-overlay absolute left-0 top-11 z-50 w-[248px] overflow-hidden rounded-2xl border border-[#e7e8e3] py-2 shadow-[0_16px_40px_rgba(31,41,55,0.22)]"
          >
            {/* Top section: Dark mode, Notifications */}
            <div>
              <button
                type="button" className={row}
                onClick={(e) => {
                  const next = mode === 'dark' ? 'light' : 'dark';
                  spreadMode(next, { x: e.clientX, y: e.clientY });
                  setMode(next);
                }}
              >
                <Icon name={mode === 'dark' ? 'sun' : 'moon'} className="h-[22px] w-[22px] shrink-0" />
                <span>{mode === 'dark' ? 'Light mode' : 'Dark mode'}</span>
              </button>
              <button type="button" className={row} onClick={() => showToast('Notifications — coming soon')}>
                <Icon name="bell" className="h-[22px] w-[22px] shrink-0" />
                <span>Notifications</span>
              </button>
            </div>
            {/* Middle section: starred features above New Features;
                New Features opens the nested grid of every feature. */}
            <div className="mt-3">
              {sections.favourites.map(featureRow)}
              <button
                type="button" className={row} aria-expanded={featuresOpen}
                onClick={() => setFeaturesOpen((v) => !v)}
              >
                <Icon name="grid" className="h-[22px] w-[22px] shrink-0" />
                <span className="flex-1">New Features</span>
                <Icon
                  name="chevron-down"
                  className={`h-5 w-5 shrink-0 transition-transform duration-200 ${featuresOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {featuresOpen && (
                <div className="grid grid-cols-3 gap-1 px-2 pb-1 pt-1">
                  {sections.features.map(featureTile)}
                </div>
              )}
            </div>
            {/* Last section: Settings */}
            <div className="mt-3">
              <button
                type="button" className={row}
                onClick={() => {
                  close();
                  navigate('/', { state: { activeTab: 'You', studentHubYouPage: 'settings', seeded: true } });
                }}
              >
                <Icon name="settings" className="h-[22px] w-[22px] shrink-0" />
                <span>Settings</span>
              </button>
            </div>
          </div>
        </>
      )}
      {toast && (
        <p role="status" className="fixed bottom-28 left-1/2 z-[60] -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-xs font-semibold text-white shadow-lg">
          {toast}
        </p>
      )}
    </div>
  );
}
