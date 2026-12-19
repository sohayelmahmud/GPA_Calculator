import { useMemo, useState } from 'react';

const pad = (n: number) => String(n).padStart(2, '0');
export const dateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Our own month calendar (Jim, 20 Dec 2026): one component for
 *  the Task form and the Plan form — never the phone's native
 *  date picker. Pointer-down is prevented so picking a day
 *  never steals focus from the form's input / closes the
 *  keyboard. */
export default function MiniCalendar({ value, onPick }: {
  value: string;
  onPick: (date: string) => void;
}) {
  const [month, setMonth] = useState(() => {
    const base = value ? new Date(`${value}T12:00`) : new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const days = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [month]);
  const today = dateStr(new Date());
  return (
    <div onPointerDown={(e) => e.preventDefault()}>
      <div className="flex items-center justify-between">
        <button type="button" aria-label="Previous month"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
          className="rounded-full px-3 py-1 font-bold text-[#16336d]" style={{ minHeight: 0 }}>‹</button>
        <p className="text-sm font-bold text-[#172235]">
          {month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
        </p>
        <button type="button" aria-label="Next month"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
          className="rounded-full px-3 py-1 font-bold text-[#16336d]" style={{ minHeight: 0 }}>›</button>
      </div>
      <div className="mt-2 grid grid-cols-7 text-center text-[10px] font-extrabold uppercase text-[#98a2b3]">
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => <span key={d}>{d}</span>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {days.map((d) => {
          const s = dateStr(d);
          const inMonth = d.getMonth() === month.getMonth();
          return (
            <button key={s} type="button" onClick={() => onPick(s)}
              className={`rounded-full py-2 text-sm font-semibold ${s === value ? 'bg-[#16336d] text-white' : inMonth ? 'text-[#172235]' : 'text-[#c4cbd6]'} ${s === today && s !== value ? 'ring-1 ring-[#16336d]' : ''}`}
              style={{ minHeight: 0 }}>{d.getDate()}</button>
          );
        })}
      </div>
    </div>
  );
}
