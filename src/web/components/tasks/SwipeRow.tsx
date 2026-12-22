import { useEffect, useRef, useState } from 'react';
import type { TaskSwipeAction } from '@shared/preferences';
import { Icon } from '../shared';

export const ROW_RADIUS = {
  single: 'var(--task-radius-outer)',
  first: 'var(--task-radius-outer) var(--task-radius-outer) var(--task-radius-inner) var(--task-radius-inner)',
  middle: 'var(--task-radius-inner)',
  last: 'var(--task-radius-inner) var(--task-radius-inner) var(--task-radius-outer) var(--task-radius-outer)',
} as const;


/** Swipe actions are configurable in Task settings (Jim,
 *  16 Dec 2026): each side can be Move / Tomorrow / Delete /
 *  None, both None by default. Done tasks only ever get
 *  Delete, whichever side it is on. Reorder is by the
 *  drag handle below the tag only: hold-anywhere fought the
 *  browser's own scroll/callout, so the handle carries
 *  touch-action:none and lifts the row after a ~250ms hold;
 *  releasing or moving (scroll intent) before that cancels
 *  the lift. The rest of the row keeps native scrolling.
 *  The grip icon stays small; its invisible hit area is one
 *  standard thumb zone, about 56x56, anchored bottom-right
 *  below the tag — no wider, so a short title does not leave
 *  most of the card triggering reorder instead of edit. */
export const SWIPE_META: Record<Exclude<TaskSwipeAction, 'none'>, { label: string; color: string }> = {
  move: { label: 'Move', color: '#f97316' },
  tomorrow: { label: 'Tomorrow', color: '#059669' },
  delete: { label: 'Delete', color: '#dc2626' },
};
export default function SwipeRow({ children, position, lifted, shift, showHandle, swipeLeft, swipeRight, onSwipeLeft, onSwipeRight, onHoldStart, onDragMove, onDragEnd, rowRef }: {
  children: (dragHandle: React.ReactNode) => React.ReactNode; position: keyof typeof ROW_RADIUS;
  lifted: boolean; shift: number; showHandle: boolean;
  // 'none' (the default) disables that side entirely — the row
  // does not move that way and no label shows.
  swipeLeft: TaskSwipeAction; swipeRight: TaskSwipeAction;
  onSwipeLeft?: () => void; onSwipeRight?: () => void;
  onHoldStart: (clientY: number) => void; onDragMove: (clientY: number) => void; onDragEnd: () => void;
  rowRef: (el: HTMLDivElement | null) => void;
}) {
  const [dx, setDx] = useState(0);
  const state = useRef<{ x: number; y: number; dx: number; held: boolean; pending?: boolean } | null>(null);
  const holdTimer = useRef<number | undefined>(undefined);
  const suppress = useRef(false);
  const end = (fire: boolean) => {
    window.clearTimeout(holdTimer.current);
    const st = state.current; state.current = null;
    if (st?.held) onDragEnd();
    else if (fire && st && !st.pending) {
      if (st.dx > 70) onSwipeRight?.();
      else if (st.dx < -70) onSwipeLeft?.();
    }
    setDx(0);
  };
  // Reordering moves the row in the DOM, which drops pointer
  // capture — listen on window so the drop still lands.
  const endRef = useRef(end); endRef.current = end;
  useEffect(() => {
    const up = () => { if (state.current) endRef.current(true); };
    const cancel = () => { if (state.current) endRef.current(false); };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => { window.clearTimeout(holdTimer.current); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); };
  }, []);
  const dragHandle = showHandle ? (
    <button type="button" aria-label="Drag to reorder"
      className={`-mb-2.5 -mr-3 mt-auto flex max-h-14 w-14 flex-1 shrink-0 items-center justify-end rounded-lg pr-3 text-[#98a2b3] ${lifted ? 'cursor-grabbing text-[#16336d]' : 'cursor-grab'}`}
      style={{ minHeight: 28, minWidth: 0, touchAction: 'none', WebkitTouchCallout: 'none', userSelect: 'none' }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        suppress.current = true;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* mouse */ }
        state.current = { x: e.clientX, y: e.clientY, dx: 0, held: false, pending: true };
        setDx(0);
        window.clearTimeout(holdTimer.current);
        holdTimer.current = window.setTimeout(() => {
          const st = state.current;
          if (!st?.pending) return;
          st.pending = false; st.held = true;
          try { navigator.vibrate?.(10); } catch { /* unsupported */ }
          onHoldStart(st.y);
        }, 250);
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        const st = state.current; if (!st) return;
        if (st.held) { onDragMove(e.clientY); return; }
        if (st.pending) {
          // Moved before the hold fired: scroll intent, cancel lift.
          if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > 10) end(false);
          else st.y = e.clientY;
        }
      }}
      onPointerUp={(e) => { e.stopPropagation(); end(true); }}
      onPointerCancel={() => end(false)}
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); }}
      onContextMenu={(e) => e.preventDefault()}>
      <Icon name="grip" className="h-5 w-5" />
    </button>
  ) : undefined;
  return (
    <div ref={rowRef} className="relative overflow-hidden"
      style={{
        borderRadius: ROW_RADIUS[position],
        transform: lifted ? `translate3d(0,${shift}px,0) scale(1.02)` : shift ? `translate3d(0,${shift}px,0)` : undefined,
        willChange: lifted || shift ? 'transform' : undefined,
        zIndex: lifted ? 10 : undefined,
        boxShadow: lifted ? '0 12px 28px rgba(0,0,0,0.22)' : undefined,
        transition: lifted ? 'box-shadow 150ms ease' : 'transform 220ms cubic-bezier(0.2, 0, 0, 1)',
      }}>
      <div aria-hidden className="absolute inset-0 flex items-center justify-between text-xs font-extrabold text-white"
        style={{
          background: dx < 0
            ? (swipeLeft !== 'none' ? SWIPE_META[swipeLeft].color : undefined)
            : (swipeRight !== 'none' ? SWIPE_META[swipeRight].color : undefined),
          opacity: dx === 0 ? 0 : 1,
        }}>
        <span className="pl-4">{swipeRight !== 'none' ? SWIPE_META[swipeRight].label : ''}</span>
        <span className="pr-4">{swipeLeft !== 'none' ? SWIPE_META[swipeLeft].label : ''}</span>
      </div>
      <div style={{ transform: `translateX(${dx}px)`, transition: state.current ? 'none' : 'transform 180ms ease', touchAction: 'pan-y' }}
        onPointerDown={(e) => {
          suppress.current = false;
          // No pointer capture yet: capturing here retargets the
          // click to this wrapper, so a plain mouse click never
          // reaches the row's edit handler (Enter still worked).
          state.current = { x: e.clientX, y: e.clientY, dx: 0, held: false };
        }}
        onPointerMove={(e) => {
          const st = state.current; if (!st || st.held || st.pending) return;
          const moveX = e.clientX - st.x; const moveY = e.clientY - st.y;
          if (Math.abs(moveY) > Math.abs(moveX) && Math.abs(moveY) > 12) { end(false); return; }
          st.dx = Math.max(swipeLeft !== 'none' ? -96 : 0, Math.min(swipeRight !== 'none' ? 96 : 0, moveX));
          if (Math.abs(st.dx) > 8 && !suppress.current) {
            // Real swipe: capture now so the drag keeps tracking
            // outside the row; the click after it is suppressed.
            suppress.current = true;
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* mouse */ }
          }
          setDx(st.dx);
        }}
        onPointerUp={() => end(true)}
        onPointerCancel={() => end(false)}
        onClickCapture={(e) => { if (suppress.current) { e.preventDefault(); e.stopPropagation(); suppress.current = false; } }}
        onContextMenu={(e) => e.preventDefault()}>
        {children(dragHandle)}
      </div>
    </div>
  );
}
