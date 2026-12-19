import { useEffect, useRef, useState } from 'react';
import { Icon } from '../shared';
import { loadMode, spreadMode, THEME_CHANGE_EVENT, type AppMode } from '@/lib/theme';

// Top-right actions (Jim, 20 Dec 2026), from the right: Profile
// avatar, Bell, Dark toggle.
export default function HeaderActions({
  userName,
  onOpenProfile,
}: {
  userName?: string | null;
  onOpenProfile: () => void;
}) {
  const [mode, setMode] = useState<AppMode>(loadMode);
  const [toast, setToast] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const refresh = () => setMode(loadMode());
    window.addEventListener(THEME_CHANGE_EVENT, refresh);
    return () => { window.removeEventListener(THEME_CHANGE_EVENT, refresh); window.clearTimeout(timer.current); };
  }, []);
  const bell = () => {
    setToast('Notifications — coming soon');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(''), 1800);
  };
  const circle = 'flex h-9 w-9 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d] transition-transform duration-300 active:scale-90';
  return (
    <div className="relative flex items-center gap-2">
      <button
        type="button" aria-label="Toggle dark mode" title="Dark mode" className={circle}
        onClick={(e) => {
          const next = mode === 'dark' ? 'light' : 'dark';
          spreadMode(next, { x: e.clientX, y: e.clientY });
          setMode(next);
        }}
      >
        <span key={mode} className="dark-icon-anim flex">
          <Icon name={mode === 'dark' ? 'sun' : 'moon'} className="h-[22px] w-[22px]" />
        </span>
      </button>
      <button type="button" aria-label="Notifications" title="Notifications" className={circle} onClick={bell}>
        <Icon name="bell" className="h-[22px] w-[22px]" />
      </button>
      <button
        type="button" aria-label="Profile" title="Profile" onClick={onOpenProfile}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-[#16336d] text-[13px] font-extrabold text-white transition-transform duration-300 active:scale-90"
      >
        {userName?.trim() ? userName.trim().slice(0, 1).toUpperCase() : <Icon name="user" className="h-[20px] w-[20px]" />}
      </button>
      {toast && (
        <p role="status" className="absolute right-0 top-11 z-40 whitespace-nowrap rounded-full bg-[#172235] px-3.5 py-2 text-xs font-semibold text-white shadow-lg">
          {toast}
        </p>
      )}
    </div>
  );
}
