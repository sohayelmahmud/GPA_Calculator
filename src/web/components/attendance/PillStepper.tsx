import { useEffect, useState } from 'react';
import { Icon } from '../shared';

/** Pill stepper (Jim, 19 Dec 2026, design 2): grey pill, white round
 *  − / + buttons, centre number is an editable input (tap to type). */
export default function PillStepper({ label, value, onChange, min = 0, max = 999, suffix = '', compact = false }: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  suffix?: string;
  /** Full-width smaller pill for side-by-side card halves. */
  compact?: boolean;
}) {
  const [text, setText] = useState(String(value));
  const [error, setError] = useState('');
  useEffect(() => { setText(String(value)); }, [value]);

  const commit = (next: number) => {
    const clamped = Math.min(max, Math.max(min, Math.round(next)));
    setError('');
    setText(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  return (
    <span className={compact ? "flex w-full flex-col" : "inline-flex flex-col items-end"}>
      <span className={`attendance-pill inline-flex items-center gap-1 rounded-full bg-[#eef2f7] p-1 ${compact ? "w-full justify-between" : ""}`}>
        <button type="button" aria-label={`Decrease ${label}`} disabled={value <= min}
          onClick={() => commit(value - 1)} style={{ minWidth: 0, minHeight: 0 }}
          className={`flex shrink-0 items-center justify-center rounded-full bg-white text-[#16336d] shadow-sm transition active:scale-95 disabled:opacity-40 ${compact ? "h-8 w-8" : "h-9 w-9"}`}>
          <Icon name="minus" className="h-4 w-4" />
        </button>
        <span className="flex items-center">
          <input
            aria-label={label}
            inputMode="numeric"
            value={text}
            onChange={(event) => {
              const raw = event.target.value;
              setText(raw);
              if (raw.trim() === '') { setError(''); return; }
              const parsed = Number(raw);
              if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
                setError(`Enter ${min}–${max}.`);
                return;
              }
              setError('');
              if (parsed !== value) onChange(parsed);
            }}
            onBlur={() => { setError(''); setText(String(value)); }}
            className={`${compact ? "w-10 text-[15px]" : "w-12 text-[17px]"} min-w-0 bg-transparent text-center font-extrabold text-[#172235] outline-none`}
          />
          {suffix && <span className="-ml-2 text-sm font-extrabold text-[#667085]">{suffix}</span>}
        </span>
        <button type="button" aria-label={`Increase ${label}`} disabled={value >= max}
          onClick={() => commit(value + 1)} style={{ minWidth: 0, minHeight: 0 }}
          className={`flex shrink-0 items-center justify-center rounded-full bg-white text-[#16336d] shadow-sm transition active:scale-95 disabled:opacity-40 ${compact ? "h-8 w-8" : "h-9 w-9"}`}>
          <Icon name="plus" className="h-4 w-4" />
        </button>
      </span>
      {error && <span role="alert" className="mt-1 text-[11px] font-semibold text-red-600">{error}</span>}
    </span>
  );
}
