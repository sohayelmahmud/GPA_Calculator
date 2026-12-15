import { useEffect, useRef, useState } from 'react';
import { Icon } from '../shared';

// Custom picker: the option list overlays the page content anchored
// just under the field (never pushes content down, never the native
// OS select popup). Solid background in every theme (see
// .picker-overlay in index.css). Tap outside or Escape closes.
export default function OverlayPicker({ label, value, placeholder, options, onChange, openSignal = 0, disabled = false, hideLabel = false }: {
  label: string;
  value: string;
  placeholder: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  openSignal?: number;
  disabled?: boolean;
  hideLabel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [flipUp, setFlipUp] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (openSignal > 0 && !disabled) setOpen(true); }, [openSignal, disabled]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const selected = options.find((option) => option.value === value);
  const toggle = () => {
    if (!open && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setFlipUp(spaceBelow < 280 && rect.top > spaceBelow);
    }
    setOpen(!open);
  };
  return (
    <div className={`relative block text-xs font-medium text-[#5e6876] ${disabled ? 'opacity-50' : ''}`}>
      {!hideLabel && label}
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
        className={`${hideLabel ? '' : 'mt-1.5 '}flex w-full items-center justify-between rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939] disabled:cursor-not-allowed disabled:bg-[#f2f4f1]`}
      >
        <span className="truncate">{selected?.label ?? placeholder}</span>
        <Icon name="chevron" className={`h-4 w-4 shrink-0 text-[#98a2b3] transition ${open ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close picker"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[59] cursor-default"
            style={{ minHeight: 0, minWidth: 0 }}
          />
          <div
            role="listbox"
            className={`picker-overlay absolute left-0 right-0 z-[60] max-h-[50vh] space-y-1 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-2 shadow-[0_16px_40px_rgba(16,24,40,0.22)] ${flipUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`}
          >
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={option.value === value}
                onClick={() => { onChange(option.value); setOpen(false); }}
                className="picker-option flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-sm font-semibold"
              >
                {option.label}
                {option.value === value && (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0">
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                )}
              </button>
            ))}
            {options.length === 0 && <p className="px-3 py-2 text-xs text-[#98a2b3]">Loading…</p>}
          </div>
        </>
      )}
    </div>
  );
}
