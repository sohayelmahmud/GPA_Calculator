import { useEffect, useRef, useState } from 'react';
import { historyStateWith, isBottomSheetTrapEntry } from '@shared/backNavigation';

/** Tag/course popup for Task + Plan forms (Jim, 22 Dec 2026):
 *  sits just above the on-screen keyboard, over the form, and
 *  never takes focus — every tap inside preventDefaults its
 *  mousedown, so the input keeps focus and the keyboard stays
 *  open. Done, outside tap, Escape and phone back all do the
 *  same thing: close and keep the picks (Done behaviour).
 *  Back is one trap history entry above the sheet's own, so it
 *  closes only this popup; closing any other way pops the trap
 *  so no dead entry is left behind. */
export default function TagPopup({ onDone, children }: {
  onDone: () => void;
  children: React.ReactNode;
}) {
  const [keyboardInset, setKeyboardInset] = useState(0);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const trapIdRef = useRef(`tag-popup-${Math.random().toString(36).slice(2)}`);
  const trapPoppedRef = useRef(false);

  // Keyboard top via visualViewport, same measure as BottomSheet.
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

  useEffect(() => {
    const trapId = trapIdRef.current;
    window.history.pushState(
      historyStateWith(window.history.state, { bottomSheetTrap: trapId }),
      '',
    );
    const onPop = () => {
      if (isBottomSheetTrapEntry(window.history.state, trapId)) return;
      trapPoppedRef.current = true;
      onDoneRef.current();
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
    <>
      <div
        className="app-popup-backdrop fixed inset-0 z-[65]"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onDone}
      />
      <div
        role="dialog"
        aria-label="Tags and course"
        className="picker-overlay fixed left-4 right-4 z-[70] mx-auto max-w-md overflow-y-auto rounded-[18px] border border-[#e7e8e3] p-3.5 pb-2 shadow-xl"
        style={{
          bottom: keyboardInset + 8,
          maxHeight: `calc(100dvh - ${keyboardInset + 24}px)`,
        }}
        onMouseDown={(e) => e.preventDefault()}
      >
        {children}
        <div className="mt-1 flex justify-end">
          <button
            type="button"
            onClick={onDone}
            className="px-2 py-2 text-[15px] font-bold text-[#16336d]"
            style={{ minHeight: 0 }}
          >
            Done
          </button>
        </div>
      </div>
    </>
  );
}
