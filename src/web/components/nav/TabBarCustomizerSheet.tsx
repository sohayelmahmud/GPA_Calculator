import { useRef, useState } from 'react';
import SheetDialog from './SheetDialog';
import { Icon } from '../shared';
import type { StudentHubTab } from '@/types/studentHub';

const tabChoices: Array<{ name: StudentHubTab; label: string; icon: string; detail: string; required?: boolean }> = [
  { name: 'Today', label: 'Home', icon: 'home', detail: 'Your daily overview', required: true },
  { name: 'Timetable', label: 'Calendar', icon: 'calendar', detail: 'Classes, exams and deadlines' },
  { name: 'Tasks', label: 'Tasks', icon: 'check', detail: 'Deadlines and personal tasks' },
  { name: 'Papers', label: 'Papers', icon: 'book', detail: 'Past quizzes, mids and finals' },
  { name: 'Explore', label: 'Explore', icon: 'compass', detail: 'Discover courses and tools' },
  { name: 'You', label: 'You', icon: 'user', detail: 'Profile and settings', required: true },
];

export default function TabBarCustomizerSheet({
  visibleTabs,
  onSave,
  onClose,
}: {
  visibleTabs: StudentHubTab[];
  onSave: (tabs: StudentHubTab[]) => void;
  onClose: () => void;
}) {
  const [selectedTabs, setSelectedTabs] = useState(() => new Set(visibleTabs));
  const [order, setOrder] = useState<StudentHubTab[]>(() => {
    const middle = visibleTabs.filter((tab) => tab !== 'Today' && tab !== 'You');
    const rest = (['Timetable', 'Tasks', 'Papers', 'Explore'] as StudentHubTab[]).filter((tab) => !(middle as StudentHubTab[]).includes(tab));
    return ['Today', ...middle, ...rest, 'You'];
  });
  const dragRef = useRef<{ name: StudentHubTab; startY: number } | null>(null);
  const [dragging, setDragging] = useState<StudentHubTab | null>(null);
  const [dragDy, setDragDy] = useState(0);
  const onDragMove = (clientY: number) => {
    const drag = dragRef.current; if (!drag) return;
    const dy = clientY - drag.startY;
    setDragDy(Math.max(-64, Math.min(64, dy)));
    if (Math.abs(dy) < 56) return;
    const dir = dy > 0 ? 1 : -1;
    setOrder((cur) => {
      const i = cur.indexOf(drag.name); const j = i + dir;
      if (j <= 0 || j >= cur.length - 1) return cur;
      const next = [...cur]; [next[i], next[j]] = [next[j], next[i]]; return next;
    });
    drag.startY = clientY; setDragDy(0);
  };

  return (
    <SheetDialog title="Tab bar" description="Customize the tabs at the bottom of your screen." onClose={onClose}>
      <div className="space-y-2">
        {order.map((name) => tabChoices.find((tab) => tab.name === name)!).map(({ name, label, icon, detail, required }) => (
          <label
            key={name}
            style={(() => {
              if (!dragging) return undefined;
              if (dragging === name) return { transform: `translateY(${dragDy}px) scale(1.02)`, zIndex: 10, position: 'relative' as const };
              const di = order.indexOf(dragging); const ni = order.indexOf(name);
              if (dragDy > 24 && ni === di + 1) return { transform: 'translateY(-64px)' };
              if (dragDy < -24 && ni === di - 1) return { transform: 'translateY(64px)' };
              return undefined;
            })()}
            className={`flex items-center gap-3 rounded-lg border border-[#e5e7eb] bg-white p-3 ${dragging === name ? 'shadow-lg' : 'transition-transform duration-300 ease-out'}`}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#eef2fa] text-[#16336d]">
              <Icon name={icon} className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-[#172235]">{label}</span>
              <span className="mt-0.5 block text-xs text-[#667085]">{detail}</span>
            </span>
            {!required && (
              <span
                role="button" aria-label={`Drag to rearrange ${label}`}
                className={`flex h-10 w-8 shrink-0 touch-none items-center justify-center text-[#98a2b3] ${dragging === name ? 'text-[#16336d]' : ''}`}
                onPointerDown={(e) => { e.preventDefault(); dragRef.current = { name, startY: e.clientY }; setDragging(name); (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
                onPointerMove={(e) => onDragMove(e.clientY)}
                onPointerUp={() => { dragRef.current = null; setDragging(null); setDragDy(0); }}
                onPointerCancel={() => { dragRef.current = null; setDragging(null); setDragDy(0); }}
              >
                <Icon name="grip" className="h-5 w-5" />
              </span>
            )}
            <input
              type="checkbox"
              checked={selectedTabs.has(name)}
              disabled={required}
              onChange={(event) => {
                setSelectedTabs((current) => {
                  const next = new Set(current);
                  if (event.target.checked) next.add(name);
                  else next.delete(name);
                  return next;
                });
              }}
              aria-label={`${required ? 'Required tab' : 'Show'} ${label}`}
              className="h-4 w-4 rounded-md border-[#cfd5cc] accent-[#16336d] disabled:opacity-70"
            />
          </label>
        ))}
      </div>
      <p className="mt-3 text-xs text-[#667085]">Home and You stay visible so your home and settings are always one tap away.</p>
      <button
        type="button"
        onClick={() => {
          onSave(order.filter((tab) => selectedTabs.has(tab)));
          onClose();
        }}
        className="mt-4 w-full rounded-full bg-[#16336d] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#102958]"
      >
        Save tabs
      </button>
    </SheetDialog>
  );
}
