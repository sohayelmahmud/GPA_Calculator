import { useEffect, useRef, useState } from 'react';
import { historyStateWith, isBottomSheetTrapEntry } from '@shared/backNavigation';

/** Bottom sheet form: slides up from the bottom of the screen,
 *  autofocuses its title field so the keyboard opens, and rides
 *  above the keyboard — visualViewport reports how much of the
 *  layout viewport the keyboard covers, and the sheet is padded
 *  up by exactly that, so the keyboard pushes it instead of
 *  hiding it. Backdrop tap slides it back down before closing.
 *  Back layers (Jim): 1st back closes the keyboard (OS, never
 *  reaches history), 2nd back closes only this form and stays on
 *  the page, 3rd back leaves the page. One trap history entry
 *  above the page implements the 2nd layer for every sheet form. */
export default function BottomSheet({ label, onClose, children }: {
  label: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [shown, setShown] = useState(false);
  // After sliding in, drop the transform entirely: a transformed
  // ancestor would trap fixed picker overlays inside the sheet box.
  const [settled, setSettled] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const trapIdRef = useRef(`sheet-${Math.random().toString(36).slice(2)}`);
  const trapPoppedRef = useRef(false);

  // Slide up on mount; lock page scroll behind the sheet.
  useEffect(() => {
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setShown(true)); });
    const settle = window.setTimeout(() => setSettled(true), 400);
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { cancelAnimationFrame(raf); window.clearTimeout(settle); document.documentElement.style.overflow = prev; };
  }, []);

  // Autofocus the title field right away (still inside the tap's
  // transient activation, so mobile browsers open the keyboard),
  // cursor at the end for edits.
  useEffect(() => {
    const input = sheetRef.current?.querySelector<HTMLInputElement>('input[data-autofocus]');
    if (!input) return;
    input.focus({ preventScroll: true });
    try { input.setSelectionRange(input.value.length, input.value.length); } catch { /* not text */ }
  }, []);

  // Track the on-screen keyboard via visualViewport: the covered
  // strip at the bottom is innerHeight - height - offsetTop.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const inset = Math.round(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
        setKeyboardInset((prev) => {
          const next = inset > 40 ? inset : 0;
          return Math.abs(next - prev) < 2 ? prev : next;
        });
      });
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(raf);
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const requestClose = () => {
    if (closing.current) return;
    closing.current = true;
    setSettled(false);
    setShown(false);
    window.setTimeout(() => onCloseRef.current(), 320);
  };

  // Trap entry: push above the page (keeping router usr/idx/key,
  // so the page underneath is unchanged). Phone back pops it ->
  // close the form only. Closing any other way (backdrop, Cancel,
  // Save) unmounts the sheet, and cleanup pops the trap so no dead
  // entry is left for the next back to waste itself on.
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
      window.setTimeout(() => onCloseRef.current(), 320);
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
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden"
      style={{ paddingBottom: keyboardInset }}
    >
      {/* Backdrop is its own layer: fading/blurring the parent
          faded the sheet too and re-blurred the full screen on
          every slide frame. Blur is off while sliding
          (data-animating), exact settled blur returns after. */}
      <div
        aria-hidden
        data-animating={!settled}
        className="app-popup-backdrop absolute inset-0"
        style={{ opacity: shown ? 1 : 0, transition: 'opacity 240ms ease' }}
        onClick={requestClose}
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="task-popup bottom-sheet relative w-full max-w-md overflow-y-auto rounded-t-[24px] px-4 pt-2 shadow-xl"
        style={{
          maxHeight: keyboardInset ? `calc(100dvh - ${keyboardInset + 12}px)` : '92dvh',
          paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
          transform: settled ? 'none' : shown ? 'translateY(0)' : 'translateY(100%)',
          transition: 'transform 320ms cubic-bezier(0.2, 0, 0, 1)',
          // will-change: transform would trap fixed popup
          // dialogs inside the sheet box (Jim, 20 Dec 2026:
          // calendar stuck at the bottom, truncated).
          willChange: settled ? 'auto' : 'transform',
          boxShadow: settled ? undefined : 'none',
        }}
        onTransitionEnd={(event) => { if (event.target === event.currentTarget && event.propertyName === 'transform' && shown) setSettled(true); }}
        onClick={(event) => event.stopPropagation()}
      >
        <div aria-hidden className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#98a2b3]/50" />
        {children}
      </div>
    </div>
  );
}
