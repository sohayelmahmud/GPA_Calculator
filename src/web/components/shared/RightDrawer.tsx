import { useEffect, useRef, useState } from 'react';
import { historyStateWith, isBottomSheetTrapEntry } from '@shared/backNavigation';

/** Right-side settings drawer (Jim, 16 Dec 2026): slides in
 *  from the right like the Muse app's drawer, normal corner
 *  radius (not the big rounded sheet radius), backdrop tap
 *  slides it back. Phone back closes only the drawer and
 *  stays on the page — same trap-entry layer as BottomSheet. */
export default function RightDrawer({ label, onClose, children }: {
  label: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [shown, setShown] = useState(false);
  const [settled, setSettled] = useState(false);
  const closing = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const trapIdRef = useRef(`drawer-${Math.random().toString(36).slice(2)}`);
  const trapPoppedRef = useRef(false);

  useEffect(() => {
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setShown(true)); });
    const settle = window.setTimeout(() => setSettled(true), 360);
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { cancelAnimationFrame(raf); window.clearTimeout(settle); document.documentElement.style.overflow = prev; };
  }, []);

  const requestClose = () => {
    if (closing.current) return;
    closing.current = true;
    setSettled(false);
    setShown(false);
    window.setTimeout(() => onCloseRef.current(), 300);
  };

  useEffect(() => {
    const trapId = trapIdRef.current;
    window.history.pushState(
      historyStateWith(window.history.state, { bottomSheetTrap: trapId }),
      '',
    );
    const onPop = () => {
      if (isBottomSheetTrapEntry(window.history.state, trapId)) return;
      trapPoppedRef.current = true;
      if (closing.current) return;
      closing.current = true;
      setSettled(false);
      setShown(false);
      window.setTimeout(() => onCloseRef.current(), 300);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (!trapPoppedRef.current && isBottomSheetTrapEntry(window.history.state, trapId)) {
        window.history.back();
      }
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex justify-end overflow-hidden">
      {/* Backdrop is its own layer: fading/blurring the parent
          faded the panel too and re-blurred the full screen on
          every slide frame. Blur is off while sliding
          (data-animating), exact settled blur returns after. */}
      <div
        aria-hidden
        data-animating={!settled}
        className="app-popup-backdrop absolute inset-0"
        style={{ opacity: shown ? 1 : 0, transition: 'opacity 220ms ease' }}
        onClick={requestClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="task-popup right-drawer relative h-full w-[84vw] max-w-[340px] overflow-y-auto rounded-l-[18px] px-4 pt-4 shadow-xl"
        style={{
          paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
          transform: settled ? 'none' : shown ? 'translateX(0)' : 'translateX(100%)',
          transition: 'transform 300ms cubic-bezier(0.2, 0, 0, 1)',
          willChange: settled ? 'auto' : 'transform',
          boxShadow: settled ? undefined : 'none',
        }}
        onTransitionEnd={(event) => { if (event.target === event.currentTarget && event.propertyName === 'transform' && shown) setSettled(true); }}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
