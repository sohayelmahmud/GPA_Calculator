import { useState } from 'react';
import type { StudentHubTask } from '@/lib/studentHubApi';
import { Icon } from '../shared';
import BottomSheet from '../shared/BottomSheet';
import { dateStr } from './taskDraft';

/** Move-task day picker sheet (split from TasksPage,
 *  20 Dec 2026). */
export default function MoveTaskSheet({ task, initialDate, onClose, onMove }: {
  task: StudentHubTask;
  initialDate: string;
  onClose: () => void;
  onMove: (task: StudentHubTask, date: string) => void;
}) {
  const [date, setDate] = useState(initialDate);
  const [month, setMonth] = useState(() => {
    const d = new Date(`${initialDate}T12:00`);
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  return (
    <BottomSheet label="Move task" onClose={onClose}>
<div className="flex items-center justify-between">
  <button type="button" aria-label="Cancel move" onClick={onClose}
    className="flex h-10 w-10 items-center justify-center rounded-full bg-[#e8edf7] text-[#344054]" style={{ minHeight: 0, minWidth: 0 }}>
    <Icon name="close" className="h-5 w-5" />
  </button>
  <h2 className="text-base font-bold text-[#172235]">Move to which day?</h2>
  <button type="button" aria-label="Confirm move"
    onClick={() => onMove(task, date)}
    className="flex h-11 w-11 items-center justify-center rounded-full bg-[#f97316] text-white shadow-[0_8px_20px_rgba(249,115,22,0.4)]" style={{ minHeight: 0, minWidth: 0 }}>
    <Icon name="check" className="h-6 w-6" />
  </button>
</div>
<div className="mt-3 flex items-center justify-between px-1">
  <button type="button" aria-label="Previous month"
    onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
    className="rounded-full px-3 py-1 text-lg font-bold text-[#344054]" style={{ minHeight: 0, minWidth: 0 }}>‹</button>
  <p className="text-base font-bold text-[#172235]">{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
  <button type="button" aria-label="Next month"
    onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
    className="rounded-full px-3 py-1 text-lg font-bold text-[#344054]" style={{ minHeight: 0, minWidth: 0 }}>›</button>
</div>
<div className="mt-2 grid grid-cols-7 text-center text-xs font-semibold text-[#98a2b3]">
  {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="py-1">{d}</span>)}
</div>
<div className="grid grid-cols-7">
  {Array.from({ length: month.getDay() }, (_, i) => <span key={`blank-${i}`} />)}
  {Array.from({ length: new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() }, (_, i) => {
    const day = new Date(month.getFullYear(), month.getMonth(), i + 1);
    const key = dateStr(day);
    const selected = key === date;
    const isToday = key === dateStr(new Date());
    return (
      <button key={key} type="button" aria-label={day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        aria-pressed={selected} onClick={() => setDate(key)}
        className="flex items-center justify-center py-1" style={{ minHeight: 0, minWidth: 0 }}>
        <span className={`flex h-10 w-10 items-center justify-center rounded-full text-[15px] ${selected ? 'bg-[#f97316] font-extrabold text-white' : `font-medium text-[#172235] ${isToday ? 'ring-1 ring-[#f97316]' : ''}`}`}>
          {i + 1}
        </span>
      </button>
    );
  })}
</div>
    </BottomSheet>
  );
}
