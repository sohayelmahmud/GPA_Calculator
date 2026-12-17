import { useEffect, useMemo, useRef, useState } from 'react';
import type { StudentHubTask, StudentHubTaskTag } from '@/lib/studentHubApi';
import { movedDueAt, ownTaskGroups, ownTaskKind, taskGroupName, taskGroupSlug } from '@shared/deadlines';
import { Card, Icon } from '../shared';
import { COLORLESS_TAG, TaskEntry, isColorlessTag, taskGroupPosition } from './TasksCard';
import { confirmDialog } from '../shared/ConfirmDialog';
import BottomSheet from '../shared/BottomSheet';
import RightDrawer from '../shared/RightDrawer';
import { loadCachedTaskSettings, useTaskSettings } from './taskSettings';
import type { TaskSwipeAction } from '@shared/preferences';
import { fetchPreferences, updatePreferences } from '@/lib/studentHubApi';

export type TaskTagSel = { title: string; color: string; group: string; id?: number; baseTitle?: string; program?: string | null; semester?: number | null; section?: string | null };
export type TaskTarget = { program: string; semester: number; section: string | null };
type Draft = { scope: 'personal'; kind: string; title: string; tags: TaskTagSel[]; courseCode: string; date: string; time: string; place: string; target: TaskTarget | null };
const PRIORITY: TaskTagSel[] = [
  { title: 'High', color: '#dc2626', group: 'Priority' },
  { title: 'Mid', color: '#d97706', group: 'Priority' },
  { title: 'Low', color: '#059669', group: 'Priority' },
];
const PALETTE = [COLORLESS_TAG, '#2563eb', '#dc2626', '#d97706', '#059669', '#7c3aed', '#db2777', '#0891b2', '#16336d'];
const pad = (n: number) => String(n).padStart(2, '0');
const dateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const emptyDraft = (kind: Draft['kind']): Draft => ({ scope: 'personal', kind, title: '', tags: [], courseCode: '', date: dateStr(new Date()), time: '23:59', place: '', target: null });

const ROW_RADIUS = {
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
const SWIPE_META: Record<Exclude<TaskSwipeAction, 'none'>, { label: string; color: string }> = {
  move: { label: 'Move', color: '#f97316' },
  tomorrow: { label: 'Tomorrow', color: '#059669' },
  delete: { label: 'Delete', color: '#dc2626' },
};
function SwipeRow({ children, position, lifted, shift, showHandle, swipeLeft, swipeRight, onSwipeLeft, onSwipeRight, onHoldStart, onDragMove, onDragEnd, rowRef }: {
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
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* mouse */ }
          state.current = { x: e.clientX, y: e.clientY, dx: 0, held: false };
        }}
        onPointerMove={(e) => {
          const st = state.current; if (!st || st.held || st.pending) return;
          const moveX = e.clientX - st.x; const moveY = e.clientY - st.y;
          if (Math.abs(moveY) > Math.abs(moveX) && Math.abs(moveY) > 12) { end(false); return; }
          st.dx = Math.max(swipeLeft !== 'none' ? -96 : 0, Math.min(swipeRight !== 'none' ? 96 : 0, moveX));
          if (Math.abs(st.dx) > 8) suppress.current = true;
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

/** One reorderable list (a day group / Overdue / Done). Press
 *  the drag handle to lift a row, drag, release to persist. Transform-only
 *  during the drag: DOM order stays put, neighbours slide aside
 *  with a transition, the new order commits once on drop — no
 *  layout thrash, no jank. */
function ReorderList({ items, render, onReorder }: {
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
function ListReorder({ names, render, onReorder }: {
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

export default function TasksPage({ tasks, tags, courses, canUse, onToggle, onSave, onDelete, onCreateTag, onUpdateTag, onDeleteTag }: {
  tasks: StudentHubTask[]; tags: StudentHubTaskTag[]; courses: Array<{ code: string; title: string }>;
  canUse: boolean;
  onToggle: (t: StudentHubTask) => Promise<void>;
  onSave: (draft: Draft & { dueAt: string }, editing: StudentHubTask | null) => Promise<void>;
  onDelete: (t: StudentHubTask) => Promise<void>;
  onCreateTag: (scope: 'personal', title: string, color: string, target: TaskTarget | null) => Promise<void>;
  onUpdateTag: (tag: { id?: number; scope: 'personal'; title: string; color: string; baseTitle?: string; target?: TaskTarget | null }) => Promise<void>;
  onDeleteTag: (tag: { id?: number; scope: 'personal'; title: string; color: string; baseTitle?: string; target?: TaskTarget | null }) => Promise<void>;
}) {
  const [view, setView] = useState<string>(() => loadCachedTaskSettings().defaultList);
  const viewTouched = useRef(false);
  const { settings, updateTaskSettings } = useTaskSettings(canUse, (loaded) => {
    // Account default list applies on load, unless the user has
    // already tapped a list tab this visit.
    if (!viewTouched.current) setView(loaded.defaultList);
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [homePickerOpen, setHomePickerOpen] = useState(false);
  // Default list sits leftmost in the tab row. Set instantly when
  // settings close (Jim, 16 Dec 2026); starts from the cached
  // default so the row opens that way too.
  const [pinnedDefault, setPinnedDefault] = useState<string>(() => loadCachedTaskSettings().defaultList);
  const [settingsPanel, setSettingsPanel] = useState<'lists' | 'tags' | 'default' | 'home' | 'swipeLeft' | 'swipeRight' | null>(null);
  // Add/rename list opens inline inside settings, same constant
  // design as Add Tag (Jim, 16 Dec 2026) — no centre popup.
  // One form at a time: New and Edit never stay open together.
  const [listForm, setListForm] = useState<'new' | 'edit' | null>(null);
  const [listName, setListName] = useState('');
  const [editListName, setEditListName] = useState<string | null>(null);
  const [customGroups, setCustomGroups] = useState<string[]>(() => {
    try { const v = JSON.parse(localStorage.getItem('studenthub_task_groups_v1') ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
    catch { return []; }
  });
  useEffect(() => {
    if (!canUse) return;
    let cancelled = false;
    fetchPreferences().then((prefs) => {
      if (cancelled || !prefs) return;
      if (prefs.taskGroups) {
        setCustomGroups(prefs.taskGroups);
        try { localStorage.setItem('studenthub_task_groups_v1', JSON.stringify(prefs.taskGroups)); } catch { /* cache only */ }
      }
      if (prefs.taskOrder) {
        setTaskOrder(prefs.taskOrder);
        try { localStorage.setItem('studenthub_task_order_v1', JSON.stringify(prefs.taskOrder)); } catch { /* cache only */ }
      }
    }).catch(() => { /* local groups/order stay */ });
    return () => { cancelled = true; };
  }, [canUse]);
  // Personal is the only built-in group. Custom groups come from
  // preferences; any group already holding tasks (e.g. existing
  // Study tasks) shows too, so nothing becomes unreachable.
  const groupTabs = useMemo(() => {
    const tabs = [{ slug: 'personal', name: 'Personal' }];
    const seen = new Set(['personal']);
    for (const name of customGroups) {
      const slug = taskGroupSlug(name);
      if (slug && !seen.has(slug)) { seen.add(slug); tabs.push({ slug, name }); }
    }
    for (const t of tasks) {
      if (t.scope !== 'personal') continue;
      const slug = ownTaskKind(t);
      if (!seen.has(slug)) { seen.add(slug); tabs.push({ slug, name: taskGroupName(slug) }); }
    }
    return tabs;
  }, [customGroups, tasks]);
  const openNewList = () => {
    setEditListName(null); setListName(''); setListForm('new');
    setSettingsPanel('lists'); setSettingsOpen(true);
  };
  const createGroup = () => {
    const clean = listName.trim().replace(/\s+/g, ' ').slice(0, 24);
    const slug = taskGroupSlug(clean);
    if (!clean || !slug || slug === 'personal' || slug === 'deadline') return;
    setListForm(null); setListName('');
    if (!groupTabs.some((g) => g.slug === slug)) {
      const next = [...customGroups, clean].slice(0, 10);
      setCustomGroups(next);
      try { localStorage.setItem('studenthub_task_groups_v1', JSON.stringify(next)); } catch { /* cache only */ }
      if (canUse) void updatePreferences({ taskGroups: next }).catch(() => { /* local copy kept */ });
    }
    viewTouched.current = true; setView(slug); setDraft(null);
  };
  const persistGroups = (next: string[]) => {
    const clean = next.slice(0, 10);
    setCustomGroups(clean);
    try { localStorage.setItem('studenthub_task_groups_v1', JSON.stringify(clean)); } catch { /* cache only */ }
    if (canUse) void updatePreferences({ taskGroups: clean }).catch(() => { /* local copy kept */ });
  };
  // Custom lists as shown (preferences + any list already holding
  // tasks, e.g. legacy Study). Managing one materializes the
  // whole set into preferences so order/names stick.
  const customNames = groupTabs.slice(1).map((g) => g.name);
  const displayTabs = useMemo(() => {
    const i = groupTabs.findIndex((g) => g.slug === pinnedDefault);
    return i > 0 ? [groupTabs[i], ...groupTabs.filter((_, j) => j !== i)] : groupTabs;
  }, [groupTabs, pinnedDefault]);
  const retagTask = (task: StudentHubTask, kind: string) => {
    const due = new Date(task.dueAt);
    const draft: Draft = {
      scope: 'personal', kind, title: task.title,
      tags: (task.tags?.length ? task.tags : task.tag ? [{ title: task.tag, color: task.tagColor, group: 'Personal' }] : []).map((t) => ({ title: t.title, color: t.color, group: t.group ?? 'Personal' })),
      courseCode: task.courseCode ?? '', date: dateStr(due), time: `${pad(due.getHours())}:${pad(due.getMinutes())}`,
      place: task.place ?? '', target: null
    };
    void onSave({ ...draft, dueAt: task.dueAt }, task);
  };
  const renameGroup = () => {
    if (!editListName) return;
    const name = editListName;
    const oldSlug = taskGroupSlug(name);
    const clean = listName.trim().replace(/\s+/g, ' ').slice(0, 24);
    const slug = taskGroupSlug(clean);
    if (!clean || !slug || slug === 'personal' || slug === 'deadline') return;
    if (slug !== oldSlug && groupTabs.some((g) => g.slug === slug)) return;
    setListForm(null); setEditListName(null); setListName('');
    persistGroups(customNames.map((n) => (n === name ? clean : n)));
    if (slug !== oldSlug) {
      for (const t of tasks) if (t.scope === 'personal' && ownTaskKind(t) === oldSlug) retagTask(t, slug);
      if (view === oldSlug) setView(slug);
    }
  };
  const deleteGroup = async (name: string) => {
    const slug = taskGroupSlug(name);
    const held = tasks.filter((t) => t.scope === 'personal' && ownTaskKind(t) === slug);
    const ok = await confirmDialog(
      held.length ? `Delete list "${name}"? Its ${held.length} task${held.length === 1 ? '' : 's'} move to Personal.` : `Delete list "${name}"?`,
      { danger: true, confirmLabel: 'Delete' });
    if (!ok) return;
    for (const t of held) retagTask(t, 'personal');
    persistGroups(customNames.filter((n) => n !== name));
    if (view === slug) setView('personal');
  };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<StudentHubTask | null>(null);
  const [openPanel, setOpenPanel] = useState<'tag' | 'course' | 'date' | 'time' | null>(null);
  const [newTag, setNewTag] = useState('');
  const [newColor, setNewColor] = useState(PALETTE[0]);
  const [editTag, setEditTag] = useState<TaskTagSel | null>(null);
  const [calMonth, setCalMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [error, setError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [timeMode, setTimeMode] = useState<'dial' | 'keys'>('dial');
  const [timeBefore, setTimeBefore] = useState<string | null>(null);
  const [dialPart, setDialPart] = useState<'hour' | 'minute'>('hour');
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (openPanel) panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [openPanel]);
  const [saving, setSaving] = useState(false);
  const [taskOrder, setTaskOrder] = useState<number[]>(() => {
    try { const v = JSON.parse(localStorage.getItem('studenthub_task_order_v1') ?? '[]'); return Array.isArray(v) ? v.filter((x) => Number.isInteger(x)) : []; }
    catch { return []; }
  });
  const [tagForm, setTagForm] = useState<'new' | 'edit' | null>(null);
  const [colorPopup, setColorPopup] = useState<'new' | 'edit' | null>(null);
  const tabRowRef = useRef<HTMLDivElement>(null);
  // Keep the active list tab visible in the scrolling row (e.g.
  // a list just created from the manage sheet sits at the end).
  useEffect(() => {
    tabRowRef.current?.querySelector('[data-active]')?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
  }, [view, groupTabs.length]);
  const closeSettings = () => {
    setSettingsOpen(false); setSettingsPanel(null); setTagForm(null); setColorPopup(null); setHomePickerOpen(false); setListForm(null); setEditListName(null); setListName('');
    // Default list moves to the leftmost tab instantly on closing
    // settings, and becomes the current view (Jim, 16 Dec 2026).
    const slug = settings.defaultList;
    setPinnedDefault(slug);
    viewTouched.current = true; setView(slug); setDraft(null);
    if (slug !== 'personal') {
      const name = customNames.find((n) => taskGroupSlug(n) === slug);
      if (name && customNames[0] !== name) {
        persistGroups([name, ...customNames.filter((n) => n !== name)]);
      }
    }
    requestAnimationFrame(() => {
      if (tabRowRef.current) tabRowRef.current.scrollLeft = 0;
    });
  };
  const [move, setMove] = useState<{ task: StudentHubTask; date: string; month: Date } | null>(null);
  const [overdueOpen, setOverdueOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  // Own tasks only. Section deadlines live on Calendar/Home and are
  // managed from the CR profile card, never here.
  const visible = tasks.filter((t) => t.scope === 'personal' && ownTaskKind(t) === view);
  const groups = ownTaskGroups(visible, new Date(), taskOrder);
  const canAdd = canUse;
  const custom: TaskTagSel[] = tags.filter((t) => t.scope === 'personal' && !t.deleted && !t.baseTitle)
    .filter((t) => !PRIORITY.some((d) => d.title.toLowerCase() === t.title.toLowerCase()))
    .map((t) => ({ id: t.id, title: t.title, color: t.color, group: 'Personal', program: t.program, semester: t.semester, section: t.section }));
  const tagGroups = [
    { name: 'Priority', options: PRIORITY },
    { name: 'Personal', options: custom },
  ];
  const editableTags: TaskTagSel[] = custom;
  const saveTagEdit = async () => {
    if (!editTag || !editTag.title.trim()) return;
    try { await onUpdateTag({ id: editTag.id, scope: 'personal', title: editTag.title.trim(), color: editTag.color, baseTitle: editTag.baseTitle, target: null }); setEditTag(null); setTagForm(null); setColorPopup(null); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to edit tag'); }
  };
  const removeTag = async (tag: TaskTagSel) => {
    if (!(await confirmDialog(`Delete tag "${tag.title}"? Tasks keep staying, only the tag is removed from them.`, { danger: true, confirmLabel: 'Delete' }))) return;
    try { await onDeleteTag({ id: tag.id, scope: 'personal', title: tag.title, color: tag.color, baseTitle: tag.baseTitle, target: null }); if (editTag?.title === tag.title) { setEditTag(null); setTagForm(null); } }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to delete tag'); }
  };
  const startAdd = () => {
    // + always opens a completely blank new form, never the last
    // edited/closed draft.
    setEditing(null); setDraft(emptyDraft(view));
    setOpenPanel(null); setEditTag(null); setNewTag('');
    const now = new Date(); setCalMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    setTimeMode('dial'); setTimeBefore(null); setDialPart('hour');
    setFormKey((k) => k + 1);
    setFormOpen(true); setError('');
  };
  const closeForm = () => { setFormOpen(false); setDraft(null); setEditing(null); setOpenPanel(null); };
  const startEdit = (task: StudentHubTask) => {
    const due = new Date(task.dueAt);
    setEditing(task); setOpenPanel(null);
    setDraft({
      scope: 'personal', kind: ownTaskKind(task), title: task.title,
      tags: (task.tags?.length ? task.tags : task.tag ? [{ title: task.tag, color: task.tagColor, group: 'Personal' }] : []).map((t) => ({ title: t.title, color: t.color, group: t.group ?? 'Personal' })),
      courseCode: task.courseCode ?? '', date: dateStr(due), time: `${pad(due.getHours())}:${pad(due.getMinutes())}`, place: task.place ?? '',
      target: null
    });
    setCalMonth(new Date(due.getFullYear(), due.getMonth(), 1)); setError(''); setFormKey((k) => k + 1); setFormOpen(true);
  };
  const toggleTag = (tag: TaskTagSel) => {
    if (!draft) return;
    const has = draft.tags.some((t) => t.title.toLowerCase() === tag.title.toLowerCase());
    let next = has ? draft.tags.filter((t) => t.title.toLowerCase() !== tag.title.toLowerCase()) : [...draft.tags, tag];
    if (tag.group === 'Priority' && !has) next = [...draft.tags.filter((t) => t.group !== 'Priority'), tag];
    setDraft({ ...draft, tags: next });
  };
  const submit = async () => {
    if (!draft) return;
    if (!draft.title.trim() || !draft.date) { setError('Title and date required.'); return; }
    setSaving(true); setError('');
    try {
      await onSave({ ...draft, dueAt: new Date(`${draft.date}T${draft.time || '23:59'}`).toISOString() }, editing);
      setDraft(null); setEditing(null); setFormOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save task'); }
    finally { setSaving(false); }
  };
  const createTag = async () => {
    if (!newTag.trim()) return;
    try { await onCreateTag('personal', newTag.trim(), newColor, null); setNewTag(''); setTagForm(null); setColorPopup(null); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to create tag'); }
  };
  const calDays = useMemo(() => {
    const first = new Date(calMonth.getFullYear(), calMonth.getMonth(), 1);
    const start = new Date(first); start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [calMonth]);
  const moveTask = (task: StudentHubTask, dateKey: string) => {
    const dueAt = movedDueAt(task.dueAt, dateKey);
    if (!dueAt) return;
    const due = new Date(dueAt);
    const draft: Draft = {
      scope: 'personal', kind: ownTaskKind(task), title: task.title,
      tags: (task.tags?.length ? task.tags : task.tag ? [{ title: task.tag, color: task.tagColor, group: 'Personal' }] : []).map((t) => ({ title: t.title, color: t.color, group: t.group ?? 'Personal' })),
      courseCode: task.courseCode ?? '', date: dateStr(due), time: `${pad(due.getHours())}:${pad(due.getMinutes())}`,
      place: task.place ?? '', target: null
    };
    void onSave({ ...draft, dueAt }, task);
  };
  // Tomorrow was commented out when Move replaced it, then
  // brought back as a configurable swipe action (Jim, 16 Dec
  // 2026) — commenting instead of deleting paid off.
  const rescheduleTomorrow = (task: StudentHubTask) => {
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    moveTask(task, dateStr(tomorrow));
  };
  const swipeHandler = (action: TaskSwipeAction, task: StudentHubTask) => {
    if (action === 'delete') return () => void deleteWithConfirm(task);
    if (task.done) return undefined; // done: delete only
    if (action === 'move') return () => openMove(task);
    if (action === 'tomorrow') return () => rescheduleTomorrow(task);
    return undefined;
  };
  const openMove = (task: StudentHubTask) => {
    const due = new Date(task.dueAt);
    setMove({ task, date: dateStr(due), month: new Date(due.getFullYear(), due.getMonth(), 1) });
  };
  const deleteWithConfirm = async (task: StudentHubTask) => {
    if (!(await confirmDialog(`Delete "${task.title}"?`, { danger: true, confirmLabel: 'Delete' }))) return false;
    void onDelete(task);
    return true;
  };
  const persistOrder = (ids: number[]) => {
    // Merge this list's new order into the saved order, keeping
    // other lists' positions; unknown ids append in list order.
    const idSet = new Set(ids);
    const next: number[] = [];
    let k = 0;
    for (const id of taskOrder) next.push(idSet.has(id) ? ids[k++] : id);
    while (k < ids.length) next.push(ids[k++]);
    const clean = [...new Set(next)].slice(0, 500);
    setTaskOrder(clean);
    try { localStorage.setItem('studenthub_task_order_v1', JSON.stringify(clean)); } catch { /* cache only */ }
    if (canUse) void updatePreferences({ taskOrder: clean }).catch(() => { /* local copy kept */ });
  };
  const list = (items: StudentHubTask[]) => (
    <ReorderList items={items} onReorder={persistOrder}
      render={(t, i, length, drag) => (
        <SwipeRow key={t.id} position={taskGroupPosition(i, length)}
          lifted={drag.lifted} shift={drag.shift} showHandle={length > 1}
          swipeLeft={t.done && settings.swipeLeft !== 'delete' ? 'none' : settings.swipeLeft}
          swipeRight={t.done && settings.swipeRight !== 'delete' ? 'none' : settings.swipeRight}
          onSwipeRight={swipeHandler(settings.swipeRight, t)}
          onSwipeLeft={swipeHandler(settings.swipeLeft, t)}
          onHoldStart={drag.onHoldStart} onDragMove={drag.onDragMove} onDragEnd={drag.onDragEnd}
          rowRef={drag.rowRef}>
          {(dragHandle) => (
            <TaskEntry task={t} courses={courses} ownTask position={taskGroupPosition(i, length)}
              dragHandle={dragHandle}
              onToggle={(task) => void onToggle(task)} onEdit={startEdit} />
          )}
        </SwipeRow>
      )} />
  );
  const heading = (label: string, tone = 'text-[#667085]') => (
    <p className={`text-[11px] font-extrabold uppercase tracking-wide ${tone}`}>{label}</p>
  );
  // Overdue / Done: each its own thin collapsed card, expanding in place.
  const collapsed = (label: string, items: StudentHubTask[], open: boolean, setOpen: (v: boolean) => void) => items.length > 0 && (
    <Card compact dense className="mt-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between py-0.5 text-left" style={{ minHeight: 0 }}>
        <span className="text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">{label} ({items.length})</span>
        <Icon name="chevron" className={`h-4 w-4 text-[#667085] transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      {open && <div className="mt-2">{list(items)}</div>}
    </Card>
  );
  const todayList = [...groups.today, ...groups.todayDone];
  const dateLabel = (items: StudentHubTask[]) => {
    const byDay = new Map<string, StudentHubTask[]>();
    for (const t of items) { const k = dateStr(new Date(t.dueAt)); byDay.set(k, [...(byDay.get(k) ?? []), t]); }
    return [...byDay.entries()].map(([day, dayItems]) => (
      <div key={day} className="mt-3 first:mt-2">
        <p className="mb-1.5 flex items-center gap-2 text-xs font-bold text-[#667085]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[#98a2b3]" />
          {day === dateStr(new Date()) ? 'Today' : new Date(`${day}T12:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
        </p>
        {list(dayItems)}
      </div>
    ));
  };
  return (
    <div className="pb-24">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#172235]">Tasks</h1>
        </div>
        {/* Task settings: three horizontal lines, top-right, same
            design/colour as the old tag button (Jim, 16 Dec 2026).
            Manage lists + tags live inside the drawer now, so the
            tag icon and the lists three-dot button are gone. */}
        <button type="button" aria-label="Task settings" onClick={() => { setSettingsPanel(null); setSettingsOpen(true); }}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d]" style={{ minHeight: 0, minWidth: 0 }}>
          <Icon name="grip" className="h-5 w-5" />
        </button>
      </div>
      <div className="mt-4 flex items-center gap-2">
        {/* One scrolling row: list tabs, then + List always last. */}
        <div ref={tabRowRef} className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {displayTabs.map((group) => (
            <button key={group.slug} type="button" data-active={view === group.slug || undefined} onClick={() => { viewTouched.current = true; setView(group.slug); setDraft(null); }}
              className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm font-bold ${view === group.slug ? 'bg-[#16336d] text-white' : 'bg-white text-[#344054]'}`} style={{ minHeight: 0 }}>
              {group.name}
            </button>
          ))}
          <button type="button" onClick={openNewList}
            className="shrink-0 whitespace-nowrap rounded-full border border-dashed border-[#98a2b3] px-4 py-2 text-sm font-bold text-[#475467]" style={{ minHeight: 0 }}>
            + List
          </button>
        </div>
      </div>
      {settingsOpen && (
        <RightDrawer label="Task settings" onClose={closeSettings}>
          <h2 className="text-base font-bold text-[#172235]">Task settings</h2>
          <div className="mt-2">
            <button type="button" aria-expanded={settingsPanel === 'lists'}
              onClick={() => setSettingsPanel(settingsPanel === 'lists' ? null : 'lists')}
              className="flex w-full items-center justify-between border-b border-[#e7e8e3] py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
              Manage lists <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === 'lists' ? '-rotate-90' : 'rotate-90'}`} />
            </button>
            {settingsPanel === 'lists' && (
              <div className="border-b border-[#e7e8e3] pb-3">
                {/* Same constant style as Tags (Jim, 16 Dec 2026):
                    entries start straight under the headline, no
                    entry separators, add button full-width at the
                    bottom like + New. */}
                <div className="flex items-center gap-2.5 py-2.5">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">Personal</span>
                  <span className="text-xs font-semibold text-[#98a2b3]">Default</span>
                </div>
                {customNames.length === 0
                  ? <p className="py-2 text-xs text-[#98a2b3]">No custom lists yet.</p>
                  : <ListReorder names={customNames} onReorder={persistGroups}
                    render={(name, drag) => (
                      <div className="flex items-center gap-1 py-1">
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{name}</span>
                        <button type="button" aria-label={`Rename ${name}`} title="Rename"
                          onClick={() => { setEditListName(name); setListName(name); setListForm('edit'); }}
                          className="flex h-9 w-9 items-center justify-center rounded-full text-[#16336d]" style={{ minHeight: 0, minWidth: 0 }}>
                          <Icon name="pencil" className="h-5 w-5" />
                        </button>
                        <button type="button" aria-label={`Delete ${name}`} title="Delete"
                          onClick={() => void deleteGroup(name)}
                          className="flex h-9 w-9 items-center justify-center rounded-full text-red-600" style={{ minHeight: 0, minWidth: 0 }}>
                          <Icon name="trash" className="h-5 w-5" />
                        </button>
                        <button type="button" aria-label={`Drag ${name} to reorder`} {...drag.handleProps}
                          className={`flex h-9 w-9 cursor-grab items-center justify-center rounded-full text-[#98a2b3] ${drag.lifted ? 'cursor-grabbing text-[#16336d]' : ''}`}>
                          <Icon name="grip" className="h-5 w-5" />
                        </button>
                      </div>
                    )} />}
                {listForm ? (
                  <div className="mt-3">
                    <p className="text-sm font-bold text-[#172235]">{listForm === 'edit' ? 'Edit' : 'New'}</p>
                    <input autoFocus value={listName} onChange={(e) => setListName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (listForm === 'edit') renameGroup(); else createGroup(); } }}
                      placeholder="List name, e.g. Study" maxLength={24}
                      className="mt-2 w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
                    <div className="mt-2.5 flex items-center justify-end gap-2">
                      <button type="button" onClick={() => { setListForm(null); setEditListName(null); setListName(''); }}
                        className="rounded-xl px-4 py-2 text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
                      <button type="button" onClick={() => { if (listForm === 'edit') renameGroup(); else createGroup(); }}
                        className="rounded-xl bg-[#16336d] px-4 py-2 text-sm font-bold text-white" style={{ minHeight: 0 }}>{listForm === 'edit' ? 'Save' : 'Add'}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={openNewList}
                    className="mt-3 w-full rounded-xl bg-[#16336d] px-4 py-2.5 text-sm font-bold text-white" style={{ minHeight: 0 }}>
                    + List
                  </button>
                )}
              </div>
            )}
            <button type="button" aria-expanded={settingsPanel === 'tags'}
              onClick={() => setSettingsPanel(settingsPanel === 'tags' ? null : 'tags')}
              className="flex w-full items-center justify-between border-b border-[#e7e8e3] py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
              Manage tags <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === 'tags' ? '-rotate-90' : 'rotate-90'}`} />
            </button>
            {settingsPanel === 'tags' && canAdd && (
              <div className="border-b border-[#e7e8e3] pb-3">
                {/* Vertical tag list (Jim, 16 Dec 2026): tap a
                    personal tag to Edit it, trash top-right of
                    each entry deletes with confirmation (tasks
                    stay, only the tag comes off them). Priority
                    tags are fixed. One form at a time: New and
                    Edit never stay open together. */}
                <div>
                  {PRIORITY.map((t) => (
                    <div key={t.title} className="flex items-center gap-2.5 py-2.5">
                      <span className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: t.color }} />
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{t.title}</span>
                      <span className="text-xs font-semibold text-[#98a2b3]">Fixed</span>
                    </div>
                  ))}
                  {editableTags.map((t) => (
                    <div key={`${t.baseTitle ?? ''}-${t.id ?? t.title}`} className="flex items-center gap-2.5 py-1">
                      <button type="button" onClick={() => { setEditTag({ ...t }); setTagForm('edit'); setColorPopup(null); }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left" style={{ minHeight: 0 }}>
                        <span className={`h-3.5 w-3.5 shrink-0 rounded-full ${isColorlessTag(t.color) ? 'tag-dot-colorless' : ''}`} style={isColorlessTag(t.color) ? undefined : { backgroundColor: t.color }} />
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{t.title}</span>
                      </button>
                      <button type="button" aria-label={`Delete tag ${t.title}`} title="Delete"
                        onClick={() => void removeTag(t)}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-red-600" style={{ minHeight: 0, minWidth: 0 }}>
                        <Icon name="trash" className="h-5 w-5" />
                      </button>
                    </div>
                  ))}
                  {editableTags.length === 0 && <p className="py-2 text-xs text-[#98a2b3]">No personal tags yet.</p>}
                </div>
                {tagForm === 'edit' && editTag && (
                  <div className="mt-3">
                    <p className="text-sm font-bold text-[#172235]">Edit</p>
                    <div className="relative mt-2 flex items-center gap-2.5">
                      <input autoFocus value={editTag.title} onChange={(e) => setEditTag({ ...editTag, title: e.target.value })} placeholder="Tag name"
                        className="min-w-0 flex-1 rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
                      <button type="button" aria-label="Tag colour" aria-expanded={colorPopup === 'edit'}
                        onClick={() => setColorPopup(colorPopup === 'edit' ? null : 'edit')}
                        className={`h-9 w-9 shrink-0 rounded-full ring-2 ring-[#e1e4df] ring-offset-2 ${isColorlessTag(editTag.color) ? 'tag-dot-colorless' : ''}`}
                        style={{ ...(isColorlessTag(editTag.color) ? {} : { backgroundColor: editTag.color }), minHeight: 0, minWidth: 0 }} />
                      {colorPopup === 'edit' && (
                        <div className="picker-overlay absolute bottom-full right-0 z-20 mb-2 flex max-h-[min(36dvh,272px)] flex-col items-center gap-1.5 overflow-y-auto overscroll-contain rounded-full border border-[#e1e4df] bg-white p-2 shadow-xl [scrollbar-width:none] [touch-action:pan-y] [&::-webkit-scrollbar]:hidden">
                          {PALETTE.map((c) => (
                            <button key={c} type="button"
                              onClick={() => { setEditTag({ ...editTag, color: c }); setColorPopup(null); }}
                              aria-label={isColorlessTag(c) ? 'Colorless' : `Color ${c}`} title={isColorlessTag(c) ? 'Colorless' : undefined}
                              className={`h-8 w-8 shrink-0 rounded-full ${isColorlessTag(c) ? 'tag-dot-colorless' : ''} ${editTag.color === c ? 'ring-2 ring-[#16336d] ring-offset-2' : ''}`}
                              style={{ ...(isColorlessTag(c) ? {} : { backgroundColor: c }), minHeight: 0, minWidth: 0 }} />
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center justify-end gap-2">
                      <button type="button" onClick={() => { setEditTag(null); setTagForm(null); setColorPopup(null); }}
                        className="rounded-xl px-4 py-2 text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
                      <button type="button" onClick={() => void saveTagEdit()}
                        className="rounded-xl bg-[#16336d] px-4 py-2 text-sm font-bold text-white" style={{ minHeight: 0 }}>Save</button>
                    </div>
                  </div>
                )}
                {tagForm === 'new' ? (
                  <div className="mt-3">
                    <p className="text-sm font-bold text-[#172235]">New</p>
                    <div className="relative mt-2 flex items-center gap-2.5">
                      <input autoFocus value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="Tag name"
                        className="min-w-0 flex-1 rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
                      <button type="button" aria-label="Tag colour" aria-expanded={colorPopup === 'new'}
                        onClick={() => setColorPopup(colorPopup === 'new' ? null : 'new')}
                        className={`h-9 w-9 shrink-0 rounded-full ring-2 ring-[#e1e4df] ring-offset-2 ${isColorlessTag(newColor) ? 'tag-dot-colorless' : ''}`}
                        style={{ ...(isColorlessTag(newColor) ? {} : { backgroundColor: newColor }), minHeight: 0, minWidth: 0 }} />
                      {colorPopup === 'new' && (
                        <div className="picker-overlay absolute bottom-full right-0 z-20 mb-2 flex max-h-[min(36dvh,272px)] flex-col items-center gap-1.5 overflow-y-auto overscroll-contain rounded-full border border-[#e1e4df] bg-white p-2 shadow-xl [scrollbar-width:none] [touch-action:pan-y] [&::-webkit-scrollbar]:hidden">
                          {PALETTE.map((c) => (
                            <button key={c} type="button"
                              onClick={() => { setNewColor(c); setColorPopup(null); }}
                              aria-label={isColorlessTag(c) ? 'Colorless' : `Color ${c}`} title={isColorlessTag(c) ? 'Colorless' : undefined}
                              className={`h-8 w-8 shrink-0 rounded-full ${isColorlessTag(c) ? 'tag-dot-colorless' : ''} ${newColor === c ? 'ring-2 ring-[#16336d] ring-offset-2' : ''}`}
                              style={{ ...(isColorlessTag(c) ? {} : { backgroundColor: c }), minHeight: 0, minWidth: 0 }} />
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center justify-end gap-2">
                      <button type="button" onClick={() => { setTagForm(null); setColorPopup(null); setNewTag(''); }}
                        className="rounded-xl px-4 py-2 text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
                      <button type="button" onClick={() => void createTag()}
                        className="rounded-xl bg-[#16336d] px-4 py-2 text-sm font-bold text-white" style={{ minHeight: 0 }}>Add</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => { setTagForm('new'); setEditTag(null); setColorPopup(null); }}
                    className="mt-3 w-full rounded-xl bg-[#16336d] px-4 py-2.5 text-sm font-bold text-white" style={{ minHeight: 0 }}>
                    + New
                  </button>
                )}
              </div>
            )}
            <button type="button" aria-expanded={settingsPanel === 'default'}
              onClick={() => setSettingsPanel(settingsPanel === 'default' ? null : 'default')}
              className="flex w-full items-center justify-between py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
              Default list
              <span className="flex items-center gap-1 text-sm font-semibold text-[#667085]">
                {groupTabs.find((g) => g.slug === settings.defaultList)?.name ?? taskGroupName(settings.defaultList)}
                <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === 'default' ? '-rotate-90' : 'rotate-90'}`} />
              </span>
            </button>
            {settingsPanel === 'default' && groupTabs.map((g) => (
              <button key={g.slug} type="button" aria-pressed={settings.defaultList === g.slug}
                onClick={() => { updateTaskSettings({ defaultList: g.slug }); setSettingsPanel(null); }}
                className="flex w-full items-center justify-between py-2.5 pl-3 text-left text-sm font-semibold text-[#344054]" style={{ minHeight: 0 }}>
                {g.name}
                {settings.defaultList === g.slug && <Icon name="check" className="h-4 w-4 text-[#16336d]" />}
              </button>
            ))}
            <div aria-hidden className="h-5" />
            {([
              ['showOverdue', 'Show overdue'],
              ['showDone', 'Show done'],
            ] as const).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between border-b border-[#e7e8e3] py-3.5">
                <span className="text-sm font-semibold text-[#172235]">{label}</span>
                <button type="button" role="switch" aria-checked={settings[key]} aria-label={label}
                  onClick={() => updateTaskSettings({ [key]: !settings[key] })}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${settings[key] ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                  style={{ minHeight: 0, minWidth: 0 }}>
                  <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${settings[key] ? 'left-[22px]' : 'left-0.5'}`} />
                </button>
              </div>
            ))}
            {/* Show on Home: expandable, On/Off visible collapsed.
                Expanded: Home toggle + Upcoming simple picker
                (up/down chevron, dropdown under it). Today tasks
                always show when Home is on — note only, no row. */}
            <button type="button" aria-expanded={settingsPanel === 'home'}
              onClick={() => { setSettingsPanel(settingsPanel === 'home' ? null : 'home'); setHomePickerOpen(false); }}
              className="flex w-full items-center justify-between border-b border-[#e7e8e3] py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
              Show on Home
              <span className="flex items-center gap-1.5 text-sm font-bold">
                <span className={settings.showOnHome ? 'text-emerald-600' : 'text-[#98a2b3]'}>{settings.showOnHome ? 'On' : 'Off'}</span>
                <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === 'home' ? '-rotate-90' : 'rotate-90'}`} />
              </span>
            </button>
            {settingsPanel === 'home' && (
              <div className="border-b border-[#e7e8e3] pb-3 pl-3">
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-sm font-semibold text-[#344054]">Home</span>
                  <button type="button" role="switch" aria-checked={settings.showOnHome} aria-label="Show on Home"
                    onClick={() => updateTaskSettings({ showOnHome: !settings.showOnHome })}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${settings.showOnHome ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                    style={{ minHeight: 0, minWidth: 0 }}>
                    <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${settings.showOnHome ? 'left-[22px]' : 'left-0.5'}`} />
                  </button>
                </div>
                <div className="relative flex items-center justify-between py-2.5">
                  <span className="text-sm font-semibold text-[#344054]">Upcoming</span>
                  <button type="button" aria-expanded={homePickerOpen} aria-label="Upcoming tasks on Home"
                    onClick={() => setHomePickerOpen(!homePickerOpen)}
                    className="flex items-center gap-2 rounded-[10px] border border-[#d0d5dd] px-3 py-1.5 text-sm font-bold text-[#172235]" style={{ minHeight: 0 }}>
                    {settings.homeUpcomingCount === 0 ? 'Off' : settings.homeUpcomingCount}
                    <span className="flex flex-col items-center leading-none text-[#98a2b3]">
                      <Icon name="chevron" className="h-3 w-3 -rotate-90" />
                      <Icon name="chevron" className="h-3 w-3 rotate-90" />
                    </span>
                  </button>
                  {homePickerOpen && (
                    <div className="picker-overlay absolute right-0 top-full z-20 mt-1 w-24 overflow-hidden rounded-xl border border-[#e1e4df] bg-white shadow-xl">
                      {[0, 3, 4, 5, 6, 10].map((n) => (
                        <button key={n} type="button" aria-pressed={settings.homeUpcomingCount === n}
                          onClick={() => { updateTaskSettings({ homeUpcomingCount: n }); setHomePickerOpen(false); }}
                          className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm ${settings.homeUpcomingCount === n ? 'bg-[#e8eefc] font-extrabold text-[#16336d]' : 'font-semibold text-[#344054]'}`} style={{ minHeight: 0 }}>
                          {n === 0 ? 'Off' : n}
                          {settings.homeUpcomingCount === n && <Icon name="check" className="h-4 w-4" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <p className="pt-1 text-xs text-[#667085]">Today tasks always show when Home is on.</p>
              </div>
            )}
            <div className="flex items-center justify-between border-b border-[#e7e8e3] py-3.5">
              <span className="text-sm font-semibold text-[#172235]">Show on Calendar</span>
              <button type="button" role="switch" aria-checked={settings.showOnCalendar} aria-label="Show on Calendar"
                onClick={() => updateTaskSettings({ showOnCalendar: !settings.showOnCalendar })}
                className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${settings.showOnCalendar ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                style={{ minHeight: 0, minWidth: 0 }}>
                <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${settings.showOnCalendar ? 'left-[22px]' : 'left-0.5'}`} />
              </button>
            </div>
            <div aria-hidden className="h-5" />
            {([
              ['swipeLeft', 'Swipe left'],
              ['swipeRight', 'Swipe right'],
            ] as const).map(([key, label]) => (
              <div key={key}>
                <button type="button" aria-expanded={settingsPanel === key}
                  onClick={() => setSettingsPanel(settingsPanel === key ? null : key)}
                  className="flex w-full items-center justify-between border-b border-[#e7e8e3] py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
                  {label}
                  <span className="flex items-center gap-1 text-sm font-semibold text-[#667085]">
                    {settings[key] === 'none' ? 'None' : SWIPE_META[settings[key]].label}
                    <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === key ? '-rotate-90' : 'rotate-90'}`} />
                  </span>
                </button>
                {settingsPanel === key && (['none', 'move', 'tomorrow', 'delete'] as TaskSwipeAction[]).map((action) => (
                  <button key={action} type="button" aria-pressed={settings[key] === action}
                    onClick={() => { updateTaskSettings({ [key]: action }); setSettingsPanel(null); }}
                    className="flex w-full items-center justify-between py-2.5 pl-3 text-left text-sm font-semibold text-[#344054]" style={{ minHeight: 0 }}>
                    {action === 'none' ? 'None' : SWIPE_META[action].label}
                    {settings[key] === action && <Icon name="check" className="h-4 w-4 text-[#16336d]" />}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </RightDrawer>
      )}
      {!canUse && <Card compact dense className="mt-3"><p className="text-sm text-[#667085]">Sign in to add your study and personal tasks.</p></Card>}
      {draft && formOpen && (
        <BottomSheet key={formKey} label={editing ? 'Edit task' : `Add ${taskGroupName(draft.kind)} task`} onClose={closeForm}>
          <h2 className="text-sm font-bold text-[#172235]">{editing ? 'Edit task' : `Add ${taskGroupName(draft.kind)} task`}</h2>
          <div className="mt-3 space-y-3">
            <input data-autofocus value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Title, e.g. Revise DS Unit 4"
              className="w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
            <div className="flex flex-wrap items-center gap-1.5">
              {draft.tags.map((t) => (
                <button key={t.title} type="button" onClick={() => toggleTag(t)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${isColorlessTag(t.color) ? 'tag-chip-colorless' : 'text-white'}`} style={{ ...(isColorlessTag(t.color) ? {} : { backgroundColor: t.color }), minHeight: 0 }}>{t.title} ×</button>
              ))}
              {draft.courseCode && (
                <button type="button" onClick={() => setDraft({ ...draft, courseCode: '' })}
                  className="rounded-full bg-[#16336d] px-2.5 py-1 text-[11px] font-bold text-white" style={{ minHeight: 0 }}>{draft.courseCode} ×</button>
              )}
              <button type="button" onClick={() => setOpenPanel(openPanel === 'tag' ? null : 'tag')}
                className="rounded-full border border-dashed border-[#98a2b3] px-2.5 py-1 text-[11px] font-bold text-[#475467]" style={{ minHeight: 0 }}>+ tag</button>
              <button type="button" onClick={() => setOpenPanel(openPanel === 'course' ? null : 'course')}
                className="rounded-full border border-dashed border-[#98a2b3] px-2.5 py-1 text-[11px] font-bold text-[#475467]" style={{ minHeight: 0 }}>+ course</button>
            </div>
            {openPanel === 'tag' && (
              <div className="app-popup-backdrop fixed inset-0 z-[60] flex items-center justify-center p-4" onClick={() => setOpenPanel(null)}>
                <div ref={panelRef} className="task-popup max-h-[80vh] w-full max-w-md overflow-y-auto rounded-[24px] bg-[#f7f8f5] p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
                  {tagGroups.map((g) => (
                    <div key={g.name} className="mb-2 last:mb-0">
                      <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">{g.name}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {g.options.length === 0 && <span className="text-xs text-[#98a2b3]">No tags yet — create one in Task settings.</span>}
                        {g.options.map((tag) => {
                          const selected = draft.tags.some((t) => t.title.toLowerCase() === tag.title.toLowerCase());
                          return (
                            <button key={tag.title} type="button" onClick={() => toggleTag(tag)}
                              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${isColorlessTag(tag.color) ? 'tag-chip-colorless' : 'text-white'} ${selected ? 'ring-2 ring-[#16336d] ring-offset-1' : 'opacity-75'}`}
                              style={{ ...(isColorlessTag(tag.color) ? {} : { backgroundColor: tag.color }), minHeight: 0 }}>{selected ? '✓ ' : ''}{tag.title}</button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {openPanel === 'course' && (
              <div className="app-popup-backdrop fixed inset-0 z-[60] flex items-center justify-center p-4" onClick={() => setOpenPanel(null)}>
                <div ref={panelRef} className="task-popup max-h-[80vh] w-full max-w-md overflow-y-auto rounded-[24px] bg-[#f7f8f5] p-3 shadow-xl" onClick={(e) => e.stopPropagation()}>
                  {courses.length === 0 && <p className="px-2 py-2 text-xs text-[#667085]">No current courses.</p>}
                  {courses.map((c) => (
                    <button key={c.code} type="button" onClick={() => { setDraft({ ...draft, courseCode: draft.courseCode === c.code ? '' : c.code }); setOpenPanel(null); }}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-semibold ${draft.courseCode === c.code ? 'bg-[#16336d] text-white' : 'text-[#172235]'}`} style={{ minHeight: 0 }}>
                      <span>{c.code} · {c.title}</span>{draft.courseCode === c.code && <Icon name="check" className="h-4 w-4" />}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="flex gap-2">
              <button type="button" onClick={() => setOpenPanel(openPanel === 'date' ? null : 'date')}
                className={`flex-1 rounded-full px-4 py-2.5 text-sm font-bold transition ${openPanel === 'date' ? 'bg-[#16336d] text-white ring-2 ring-[#16336d]/30' : 'bg-white text-[#16336d]'}`} style={{ minHeight: 0 }}>
                Date · {new Date(`${draft.date}T12:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
              </button>
              <button type="button" onClick={() => { if (openPanel === 'time') setOpenPanel(null); else { setTimeBefore(draft.time); setOpenPanel('time'); } }}
                className={`flex-1 rounded-full px-4 py-2.5 text-sm font-bold transition ${openPanel === 'time' ? 'bg-[#16336d] text-white ring-2 ring-[#16336d]/30' : 'bg-white text-[#16336d]'}`} style={{ minHeight: 0 }}>
                Time · {new Date(`2000-01-01T${draft.time}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
              </button>
            </div>
            {openPanel === 'date' && (
              <div ref={panelRef} className="rounded-2xl border border-[#e7e8e3] bg-white p-3">
                <div className="flex items-center justify-between">
                  <button type="button" aria-label="Previous month" onClick={() => setCalMonth(new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1))} className="rounded-full px-3 py-1 font-bold text-[#16336d]" style={{ minHeight: 0 }}>‹</button>
                  <p className="text-sm font-bold text-[#172235]">{calMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
                  <button type="button" aria-label="Next month" onClick={() => setCalMonth(new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1))} className="rounded-full px-3 py-1 font-bold text-[#16336d]" style={{ minHeight: 0 }}>›</button>
                </div>
                <div className="mt-2 grid grid-cols-7 text-center text-[10px] font-extrabold uppercase text-[#98a2b3]">
                  {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => <span key={d}>{d}</span>)}
                </div>
                <div className="mt-1 grid grid-cols-7 gap-1">
                  {calDays.map((d) => {
                    const s = dateStr(d); const inMonth = d.getMonth() === calMonth.getMonth();
                    return (
                      <button key={s} type="button" onClick={() => { setDraft({ ...draft, date: s }); setOpenPanel(null); }}
                        className={`rounded-full py-2 text-sm font-semibold ${s === draft.date ? 'bg-[#16336d] text-white' : inMonth ? 'text-[#172235]' : 'text-[#c4cbd6]'} ${s === dateStr(new Date()) && s !== draft.date ? 'ring-1 ring-[#16336d]' : ''}`}
                        style={{ minHeight: 0 }}>{d.getDate()}</button>
                    );
                  })}
                </div>
              </div>
            )}
            {openPanel === 'time' && (() => {
              const h24 = Number(draft.time.slice(0, 2)), minute = Number(draft.time.slice(3));
              const ampm = h24 >= 12 ? 'PM' : 'AM'; const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
              const setTime = (hh: number, mm: number, ap: string) => { const H = ap === 'PM' ? (hh % 12) + 12 : hh % 12; setDraft({ ...draft, time: `${pad(H)}:${pad(mm)}` }); };
              const vals = dialPart === 'hour' ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
              const sel = dialPart === 'hour' ? h12 : minute;
              const dialAngle = (dialPart === 'hour' ? (h12 % 12) / 12 : minute / 60) * Math.PI * 2 - Math.PI / 2;
              const knobX = 50 + 38 * Math.cos(dialAngle), knobY = 50 + 38 * Math.sin(dialAngle);
              const pickFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
                const r = e.currentTarget.getBoundingClientRect();
                const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
                let deg = Math.atan2(dy, dx) * 180 / Math.PI + 90; if (deg < 0) deg += 360;
                if (dialPart === 'hour') { const v = Math.round(deg / 30) % 12; setTime(v === 0 ? 12 : v, minute, ampm); }
                else setTime(h12, Math.round(deg / 6) % 60, ampm);
              };
              return (
                <div ref={panelRef} className="rounded-2xl border border-[#e7e8e3] bg-white p-4 transition-all duration-300">
                  <p className="text-sm text-[#667085]">Select time</p>
                  <div className="mt-2 flex items-stretch gap-2">
                    {timeMode === 'keys' ? <input autoFocus type="number" min={1} max={12} value={h12} onFocus={() => setDialPart('hour')} onChange={e => setTime(Math.min(12, Math.max(1, Number(e.target.value) || 1)), minute, ampm)} className="w-full flex-1 rounded-2xl bg-red-100 py-3 text-center text-4xl font-bold text-red-600 outline-none" /> : <button type="button" onClick={() => setDialPart('hour')} className={`flex-1 rounded-2xl py-3 text-4xl font-bold ${dialPart === 'hour' ? 'bg-red-100 text-red-600' : 'bg-[#eef0ec] text-[#172235]'}`} style={{ minHeight: 0 }}>{pad(h12)}</button>}
                    <span className="self-center text-3xl font-bold">:</span>
                    {timeMode === 'keys' ? <input type="number" min={0} max={59} value={minute} onFocus={() => setDialPart('minute')} onChange={e => setTime(h12, Math.min(59, Math.max(0, Number(e.target.value) || 0)), ampm)} className="w-full flex-1 rounded-2xl bg-[#eef0ec] py-3 text-center text-4xl font-bold text-[#172235] outline-none focus:bg-red-100 focus:text-red-600" /> : <button type="button" onClick={() => setDialPart('minute')} className={`flex-1 rounded-2xl py-3 text-4xl font-bold ${dialPart === 'minute' ? 'bg-red-100 text-red-600' : 'bg-[#eef0ec] text-[#172235]'}`} style={{ minHeight: 0 }}>{pad(minute)}</button>}
                    <div className="flex flex-col overflow-hidden rounded-2xl bg-[#eef0ec]">
                      {(['AM', 'PM'] as const).map(ap => <button key={ap} type="button" onClick={() => setTime(h12, minute, ap)} className={`flex-1 px-3 text-sm font-bold ${ampm === ap ? 'bg-[#e44332] text-white' : 'text-[#475467]'}`} style={{ minHeight: 0 }}>{ap}</button>)}
                    </div>
                  </div>
                  <div className={`relative mx-auto w-64 touch-none select-none overflow-hidden transition-all duration-300 ${timeMode === 'dial' ? 'mt-4 h-64 opacity-100' : 'mt-0 h-0 opacity-0'}`} key={timeMode}
                    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pickFromPointer(e); }}
                    onPointerMove={(e) => { if (e.buttons > 0) pickFromPointer(e); }}
                    onPointerUp={() => { if (dialPart === 'hour') setDialPart('minute'); }}>
                    {timeMode === 'dial' && (<>
                      <div className="absolute inset-0 rounded-full bg-[#eef0ec]" />
                      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[38%] w-0.5 origin-top bg-[#e44332] transition-transform duration-75 ease-linear" style={{ transform: `translateX(-50%) rotate(${dialAngle * 180 / Math.PI - 90}deg)` }} />
                      {vals.map((v, i) => {
                        const a = (i / 12) * Math.PI * 2 - Math.PI / 2; const x = 50 + 38 * Math.cos(a), y = 50 + 38 * Math.sin(a); const active = v === sel; return (
                          <span key={v} className={`pointer-events-none absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-base font-semibold ${active ? 'text-white' : 'text-[#172235]'}`}
                            style={{ left: `${x}%`, top: `${y}%`, zIndex: 2 }}>{v}</span>);
                      })}
                      <div className="pointer-events-none absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#e44332] text-base font-bold text-white transition-all duration-75 ease-linear" style={{ left: `${knobX}%`, top: `${knobY}%`, zIndex: 1 }}></div>
                      <div className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#e44332]" />
                    </>)}
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <button type="button" aria-label={timeMode === 'dial' ? 'Type time' : 'Clock dial'} onClick={() => setTimeMode(timeMode === 'dial' ? 'keys' : 'dial')} className="flex h-10 w-10 items-center justify-center rounded-full text-[#475467]" style={{ minHeight: 0 }}>
                      {timeMode === 'dial'
                        ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6"><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6" /></svg>
                        : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>}
                    </button>
                    <div className="flex items-center gap-5">
                      <button type="button" onClick={() => { if (timeBefore) setDraft({ ...draft, time: timeBefore }); setOpenPanel(null); }} className="text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
                      <button type="button" onClick={() => setOpenPanel(null)} className="text-sm font-bold text-green-600" style={{ minHeight: 0 }}>Ok</button>
                    </div>
                  </div>
                </div>);
            })()}
            <input value={draft.place} onChange={(e) => setDraft({ ...draft, place: e.target.value })} placeholder="Portal / Class / MS Teams / Print"
              className="w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
            {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
            <div className="flex items-center gap-4">
              {editing && (
                <button type="button" onClick={() => void deleteWithConfirm(editing).then((done) => { if (done) closeForm(); })}
                  className="text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Delete</button>
              )}
              <button type="button" onClick={() => { setDraft(null); setEditing(null); setFormOpen(false); }} className="ml-auto text-sm font-semibold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
              <button type="button" disabled={saving} onClick={() => void submit()} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </BottomSheet>
      )}
      {move && (
        <BottomSheet label="Move task" onClose={() => setMove(null)}>
          <div className="flex items-center justify-between">
            <button type="button" aria-label="Cancel move" onClick={() => setMove(null)}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#e8edf7] text-[#344054]" style={{ minHeight: 0, minWidth: 0 }}>
              <Icon name="close" className="h-5 w-5" />
            </button>
            <h2 className="text-base font-bold text-[#172235]">Move to which day?</h2>
            <button type="button" aria-label="Confirm move"
              onClick={() => { moveTask(move.task, move.date); setMove(null); }}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#f97316] text-white shadow-[0_8px_20px_rgba(249,115,22,0.4)]" style={{ minHeight: 0, minWidth: 0 }}>
              <Icon name="check" className="h-6 w-6" />
            </button>
          </div>
          <div className="mt-3 flex items-center justify-between px-1">
            <button type="button" aria-label="Previous month"
              onClick={() => setMove({ ...move, month: new Date(move.month.getFullYear(), move.month.getMonth() - 1, 1) })}
              className="rounded-full px-3 py-1 text-lg font-bold text-[#344054]" style={{ minHeight: 0, minWidth: 0 }}>‹</button>
            <p className="text-base font-bold text-[#172235]">{move.month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
            <button type="button" aria-label="Next month"
              onClick={() => setMove({ ...move, month: new Date(move.month.getFullYear(), move.month.getMonth() + 1, 1) })}
              className="rounded-full px-3 py-1 text-lg font-bold text-[#344054]" style={{ minHeight: 0, minWidth: 0 }}>›</button>
          </div>
          <div className="mt-2 grid grid-cols-7 text-center text-xs font-semibold text-[#98a2b3]">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="py-1">{d}</span>)}
          </div>
          <div className="grid grid-cols-7">
            {Array.from({ length: move.month.getDay() }, (_, i) => <span key={`blank-${i}`} />)}
            {Array.from({ length: new Date(move.month.getFullYear(), move.month.getMonth() + 1, 0).getDate() }, (_, i) => {
              const day = new Date(move.month.getFullYear(), move.month.getMonth(), i + 1);
              const key = dateStr(day);
              const selected = key === move.date;
              const isToday = key === dateStr(new Date());
              return (
                <button key={key} type="button" aria-label={day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
                  aria-pressed={selected} onClick={() => setMove({ ...move, date: key })}
                  className="flex items-center justify-center py-1" style={{ minHeight: 0, minWidth: 0 }}>
                  <span className={`flex h-10 w-10 items-center justify-center rounded-full text-[15px] ${selected ? 'bg-[#f97316] font-extrabold text-white' : `font-medium text-[#172235] ${isToday ? 'ring-1 ring-[#f97316]' : ''}`}`}>
                    {i + 1}
                  </span>
                </button>
              );
            })}
          </div>
        </BottomSheet>
      )}
      <div className="-mx-3">
        {visible.length === 0
          || (todayList.length === 0 && groups.upcoming.length === 0
            && (!settings.showOverdue || groups.overdue.length === 0)
            && (!settings.showDone || groups.done.length === 0))
          ? <Card compact dense className="mt-3"><p className="py-4 text-center text-sm text-[#667085]">No {taskGroupName(view)} tasks yet.</p></Card>
          : <>
            {settings.showOverdue && collapsed('Overdue', groups.overdue, overdueOpen, setOverdueOpen)}
            {todayList.length > 0 && (
              <Card compact dense className="mt-3">
                {heading('Today', 'text-red-700')}
                {dateLabel(todayList)}
              </Card>
            )}
            {groups.upcoming.length > 0 && (
              <Card compact dense className="mt-3">
                {heading('Upcoming')}
                {dateLabel(groups.upcoming)}
              </Card>
            )}
            {settings.showDone && collapsed('Done', groups.done, doneOpen, setDoneOpen)}
          </>}
      </div>
      {canAdd && !formOpen && !move && (
        <button type="button" aria-label="Add task" onClick={startAdd}
          className="fixed bottom-24 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-[18px] bg-[#e44332] text-white shadow-[0_10px_24px_rgba(228,67,50,0.4)] active:scale-95"
          style={{ minHeight: 0, minWidth: 0 }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="h-7 w-7"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      )}
    </div>
  );
}
