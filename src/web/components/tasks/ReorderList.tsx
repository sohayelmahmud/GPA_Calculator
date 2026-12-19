import { useEffect, useRef, useState } from 'react';
import type { StudentHubTask } from '@/lib/studentHubApi';

/** One reorderable list (a day group / Overdue / Done). Press
 *  the drag handle to lift a row, drag, release to persist. Transform-only
 *  during the drag: DOM order stays put, neighbours slide aside
 *  with a transition, the new order commits once on drop — no
 *  layout thrash, no jank. */
export function ReorderList({ items, render, onReorder }: {
  items: StudentHubTask[];
  render: (t: StudentHubTask, i: number, length: number, drag: {
    lifted: boolean; shift: number;
    onHoldStart: (y: number) => void; onDragMove: (y: number) => void; onDragEnd: () => void;
    rowRef: (el: HTMLDivElement | null) => void;
  }) => React.ReactNode;
  onReorder: (ids: number[]) => void;
}) {
  const [order, setOrder] = useState<number[]>(() => items.map((t) => t.id));
  const [dragId, setDragId] = useState<number | null>(null);
  const [dy, setDy] = useState(0);
  const drag = useRef<{ id: number; startY: number } | null>(null);
  const els = useRef(new Map<number, HTMLDivElement>());
  const boxRef = useRef<HTMLDivElement>(null);
  const raf = useRef(0);
  const itemKey = items.map((t) => t.id).join(',');
  useEffect(() => { if (!drag.current) setOrder(items.map((t) => t.id)); }, [itemKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // While lifted, stop the page scrolling under the finger.
  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const stop = (e: TouchEvent) => { if (drag.current) e.preventDefault(); };
    el.addEventListener('touchmove', stop, { passive: false });
    return () => el.removeEventListener('touchmove', stop);
  }, []);
  const byId = new Map(items.map((t) => [t.id, t]));
  const ordered = order.map((id) => byId.get(id)).filter((t): t is StudentHubTask => !!t);
  const height = (id: number) => els.current.get(id)?.offsetHeight ?? 64;
  const GAP = 3;
  // Where each row sits / slides while dragging, from transforms only.
  const dragIndex = dragId === null ? -1 : ordered.findIndex((t) => t.id === dragId);
  const tops: number[] = [];
  ordered.reduce((acc, t, i) => { tops[i] = acc; return acc + height(t.id) + GAP; }, 0);
  const dragH = dragIndex >= 0 ? height(ordered[dragIndex].id) : 0;
  const centre = dragIndex >= 0 ? tops[dragIndex] + dy + dragH / 2 : 0;
  let targetIndex = dragIndex;
  const shiftFor = (i: number): number => {
    if (dragIndex < 0 || i === dragIndex) return i === dragIndex ? dy : 0;
    const mid = tops[i] + height(ordered[i].id) / 2;
    if (i > dragIndex && centre > mid) { targetIndex = Math.max(targetIndex, i); return -(dragH + GAP); }
    if (i < dragIndex && centre < mid) { targetIndex = Math.min(targetIndex, i); return dragH + GAP; }
    return 0;
  };
  const shifts = ordered.map((_, i) => shiftFor(i));
  const move = (clientY: number) => {
    const d = drag.current; if (!d) return;
    const delta = clientY - d.startY;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => setDy(delta));
  };
  const finish = () => {
    const d = drag.current; if (!d) return;
    drag.current = null;
    cancelAnimationFrame(raf.current);
    if (targetIndex !== dragIndex && dragIndex >= 0) {
      const next = [...order];
      const [moved] = next.splice(dragIndex, 1);
      next.splice(targetIndex, 0, moved);
      setOrder(next);
      onReorder(next);
    }
    setDragId(null); setDy(0);
  };
  return (
    <div ref={boxRef} className="flex flex-col gap-[3px]">
      {ordered.map((t, i) => render(t, i, ordered.length, {
        lifted: dragId === t.id,
        shift: shifts[i],
        onHoldStart: (y) => { drag.current = { id: t.id, startY: y }; setDragId(t.id); setDy(0); },
        onDragMove: move,
        onDragEnd: finish,
        rowRef: (el) => { if (el) els.current.set(t.id, el); else els.current.delete(t.id); },
      }))}
    </div>
  );
}

/** Manage-lists rows: drag by the grip handle only
 *  (touch-action:none, so the browser never steals the
 *  gesture for scrolling — long-press anywhere does not
 *  work reliably in browsers). Transform-only while
 *  dragging, order commits on drop. */
export function ListReorder({ names, render, onReorder }: {
  names: string[];
  render: (name: string, drag: {
    lifted: boolean; shift: number;
    handleProps: React.HTMLAttributes<HTMLButtonElement>;
    rowRef: (el: HTMLDivElement | null) => void;
  }) => React.ReactNode;
  onReorder: (names: string[]) => void;
}) {
  const [order, setOrder] = useState<string[]>(names);
  const [dragName, setDragName] = useState<string | null>(null);
  const [dy, setDy] = useState(0);
  const drag = useRef<{ name: string; startY: number } | null>(null);
  const els = useRef(new Map<string, HTMLDivElement>());
  const key = names.join('\u0001');
  useEffect(() => { if (!drag.current) setOrder(names); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const dragIndex = dragName === null ? -1 : order.indexOf(dragName);
  const height = (n: string) => els.current.get(n)?.offsetHeight ?? 52;
  const tops: number[] = [];
  order.reduce((acc, n, i) => { tops[i] = acc; return acc + height(n); }, 0);
  const dragH = dragIndex >= 0 ? height(order[dragIndex]) : 0;
  const centre = dragIndex >= 0 ? tops[dragIndex] + dy + dragH / 2 : 0;
  let targetIndex = dragIndex;
  const shifts = order.map((n, i) => {
    if (dragIndex < 0) return 0;
    if (i === dragIndex) return dy;
    const mid = tops[i] + height(n) / 2;
    if (i > dragIndex && centre > mid) { targetIndex = Math.max(targetIndex, i); return -dragH; }
    if (i < dragIndex && centre < mid) { targetIndex = Math.min(targetIndex, i); return dragH; }
    return 0;
  });
  const finish = () => {
    const d = drag.current; if (!d) return;
    drag.current = null;
    if (targetIndex !== dragIndex && dragIndex >= 0) {
      const next = [...order];
      const [moved] = next.splice(dragIndex, 1);
      next.splice(targetIndex, 0, moved);
      setOrder(next);
      onReorder(next);
    }
    setDragName(null); setDy(0);
  };
  const finishRef = useRef(finish); finishRef.current = finish;
  useEffect(() => {
    const up = () => { if (drag.current) finishRef.current(); };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  }, []);
  return (
    <div>
      {order.map((name, i) => (
        <div key={name} ref={(el) => { if (el) els.current.set(name, el); else els.current.delete(name); }}
          style={{
            transform: shifts[i] ? `translate3d(0,${shifts[i]}px,0)` : undefined,
            zIndex: dragName === name ? 10 : undefined,
            position: 'relative',
            background: dragName === name ? 'rgba(128,128,128,0.12)' : undefined,
            borderRadius: dragName === name ? 12 : undefined,
            transition: dragName === name ? 'none' : 'transform 200ms cubic-bezier(0.2, 0, 0, 1)',
          }}>
          {render(name, {
            lifted: dragName === name,
            shift: shifts[i],
            rowRef: () => { },
            handleProps: {
              style: { touchAction: 'none', WebkitTouchCallout: 'none', userSelect: 'none', minHeight: 0, minWidth: 0 },
              onPointerDown: (e) => {
                e.preventDefault(); e.stopPropagation();
                try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* mouse */ }
                drag.current = { name, startY: e.clientY };
                setDragName(name); setDy(0);
                try { navigator.vibrate?.(10); } catch { /* unsupported */ }
              },
              onPointerMove: (e) => { if (drag.current?.name === name) setDy(e.clientY - drag.current.startY); },
              onPointerUp: (e) => { e.stopPropagation(); finish(); },
              onPointerCancel: () => finish(),
              onClick: (e) => { e.preventDefault(); e.stopPropagation(); },
              onContextMenu: (e) => e.preventDefault(),
            },
          })}
        </div>
      ))}
    </div>
  );
}
