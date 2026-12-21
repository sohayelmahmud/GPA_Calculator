import { useRef, useState } from 'react';
import SheetDialog from './SheetDialog';
import { Icon, type IconName } from '../shared';
import type { StudentHubTab } from '@/types/studentHub';
import {
  normalizeNavTabs, resolveNavDefaults,
  type MainNavTab, type NavDefaults,
} from '@shared/navTabs';

// Navbar edit (Jim, 20 Dec 2026; reshaped 22 Dec 2026): five
// fixed slots, nothing to uncheck. Home first pinned; Calendar,
// Papers, Tasks and GPA drag to rearrange — GPA movable like the
// others now that it replaced pinned-last Explore. No subtitles.
// Each pair's default toggle sits on the title line, and the
// row title + icon follow the chosen default.
const rows: Array<{
  name: MainNavTab; label: string; icon: IconName;
  pair?: {
    key: keyof NavDefaults;
    options: Array<{ value: string; label: string; icon: IconName }>;
  };
}> = [
  { name: 'Today', label: 'Home', icon: 'home',
    pair: { key: 'home', options: [
      { value: 'home', label: 'Home', icon: 'home' },
      { value: 'timer', label: 'Timer', icon: 'clock' },
    ] } },
  { name: 'Timetable', label: 'Calendar', icon: 'calendar' },
  { name: 'Papers', label: 'Papers', icon: 'book',
    pair: { key: 'papers', options: [
      { value: 'papers', label: 'Papers', icon: 'book' },
      { value: 'notes', label: 'Notes', icon: 'note' },
    ] } },
  { name: 'Tasks', label: 'Tasks', icon: 'check',
    pair: { key: 'tasks', options: [
      { value: 'tasks', label: 'Tasks', icon: 'check' },
      { value: 'plans', label: 'Plans', icon: 'plan' },
    ] } },
  { name: 'Gpa', label: 'GPA', icon: 'exam',
    pair: { key: 'gpa', options: [
      { value: 'gpa', label: 'GPA', icon: 'exam' },
      { value: 'target', label: 'Target', icon: 'target' },
    ] } },
];

export default function TabBarCustomizerSheet({
  visibleTabs,
  navDefaults,
  onSave,
  onClose,
}: {
  visibleTabs: StudentHubTab[];
  navDefaults?: NavDefaults;
  onSave: (tabs: StudentHubTab[], defaults: NavDefaults) => void;
  onClose: () => void;
}) {
  const [order, setOrder] = useState<MainNavTab[]>(() => normalizeNavTabs(visibleTabs));
  const [defaults, setDefaults] = useState<NavDefaults>(() => resolveNavDefaults(navDefaults));
  const dragRef = useRef<{ name: MainNavTab; startY: number } | null>(null);
  const [dragging, setDragging] = useState<MainNavTab | null>(null);
  const [dragDy, setDragDy] = useState(0);
  const onDragMove = (clientY: number) => {
    const drag = dragRef.current; if (!drag) return;
    const dy = clientY - drag.startY;
    setDragDy(Math.max(-68, Math.min(68, dy)));
    if (Math.abs(dy) < 64) return;
    const dir = dy > 0 ? 1 : -1;
    setOrder((cur) => {
      const i = cur.indexOf(drag.name); const j = i + dir;
      if (j <= 0 || j >= cur.length) return cur;
      const next = [...cur]; [next[i], next[j]] = [next[j], next[i]]; return next;
    });
    drag.startY = clientY; setDragDy(0);
  };

  return (
    <SheetDialog title="Navbar" description="Rearrange the tabs and choose each pair's default page." onClose={onClose}>
      <div className="space-y-2">
        {order.map((name) => rows.find((row) => row.name === name)!).map(({ name, label, icon, pair }) => {
          const pinned = name === 'Today';
          const chosen = pair?.options.find((option) => defaults[pair.key] === option.value);
          const title = chosen?.label ?? label;
          const titleIcon = chosen?.icon ?? icon;
          return (
            <div
              key={name}
              style={(() => {
                if (!dragging) return undefined;
                if (dragging === name) return { transform: `translateY(${dragDy}px) scale(1.02)`, zIndex: 10, position: 'relative' as const };
                const di = order.indexOf(dragging); const ni = order.indexOf(name);
                if (dragDy > 28 && ni === di + 1) return { transform: 'translateY(-68px)' };
                if (dragDy < -28 && ni === di - 1) return { transform: 'translateY(68px)' };
                return undefined;
              })()}
              className={`rounded-lg border border-[#e5e7eb] bg-white p-3 ${dragging === name ? 'shadow-lg' : 'transition-transform duration-300 ease-out'}`}
            >
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#eef2fa] text-[#16336d]">
                  <Icon name={titleIcon} className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{title}</span>
                {pair && (
                  <span className="flex shrink-0 rounded-full bg-[#e8edf7] p-0.5">
                    {pair.options.map((option) => {
                      const on = defaults[pair.key] === option.value;
                      return (
                        <button
                          key={option.value} type="button" aria-pressed={on}
                          aria-label={`Default page: ${option.label}`}
                          onClick={() => setDefaults((cur) => ({ ...cur, [pair.key]: option.value }))}
                          className={`rounded-full px-3 py-1 text-xs font-bold transition ${on ? 'bg-white text-[#16336d] shadow-sm' : 'text-[#667085]'}`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </span>
                )}
                {!pinned && (
                  <span
                    role="button" aria-label={`Drag to rearrange ${title}`}
                    className={`flex h-10 w-8 shrink-0 touch-none items-center justify-center text-[#98a2b3] ${dragging === name ? 'text-[#16336d]' : ''}`}
                    onPointerDown={(e) => { e.preventDefault(); dragRef.current = { name, startY: e.clientY }; setDragging(name); (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
                    onPointerMove={(e) => onDragMove(e.clientY)}
                    onPointerUp={() => { dragRef.current = null; setDragging(null); setDragDy(0); }}
                    onPointerCancel={() => { dragRef.current = null; setDragging(null); setDragDy(0); }}
                  >
                    <Icon name="grip" className="h-5 w-5" />
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-[#667085]">The round button beside the navbar always shows the other page of the pair.</p>
      <button
        type="button"
        onClick={() => { onSave(order, defaults); onClose(); }}
        className="mt-4 w-full rounded-full bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#102958]"
      >
        Save navbar
      </button>
    </SheetDialog>
  );
}
