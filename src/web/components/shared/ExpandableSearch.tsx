import { useEffect, useRef } from 'react';
import { Icon } from '../shared';

// Search icon that smoothly expands into a pill (Jim, 27 Dec
// 2026: the abrupt swap felt broken). Width + opacity animate
// both ways; the input stays mounted so shrink is not a cut.
// Anchored by the caller: `style` positions the wrapper, the
// pill grows leftwards from its right edge when absolute.
export default function ExpandableSearch({
  open, value, onOpenChange, onChange, placeholder, label,
  expandedWidth, className = '', style,
}: {
  open: boolean;
  value: string;
  onOpenChange: (open: boolean) => void;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  expandedWidth: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  const close = () => { onChange(''); onOpenChange(false); };
  return (
    <div
      className={`expandable-search ${open ? 'is-open' : ''} ${className}`}
      style={{ width: open ? expandedWidth : 36, ...style }}
    >
      <label className="notes-search flex h-9 items-center gap-1.5 overflow-hidden rounded-full px-2.5"
        style={open ? { backgroundColor: 'var(--expandable-search-bg, #ffffff)', boxShadow: '0 2px 10px rgba(22,51,109,0.10)' } : undefined}>
        <button
          type="button" aria-label={label} aria-expanded={open}
          onClick={() => { if (!open) onOpenChange(true); else inputRef.current?.focus(); }}
          className="flex h-8 w-6 shrink-0 items-center justify-center text-[#16336d]"
          style={{ minHeight: 32, minWidth: 24 }}
        >
          <Icon name="search" className="h-5 w-5" strokeWidth={2.2} />
        </button>
        <input
          ref={inputRef} type="search" value={value} tabIndex={open ? 0 : -1}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => { if (!value.trim()) onOpenChange(false); }}
          onKeyDown={(event) => { if (event.key === 'Escape') close(); }}
          placeholder={placeholder} aria-label={label}
          className="expandable-search-input min-w-0 flex-1 bg-transparent text-sm text-[#172235] outline-none placeholder:text-[#8a97ab]"
          style={{ minHeight: 36 }}
        />
        <button
          type="button" aria-label="Close search" tabIndex={open ? 0 : -1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={close}
          className="expandable-search-close flex h-8 w-7 shrink-0 items-center justify-center text-[#667085]"
          style={{ minHeight: 32, minWidth: 28 }}
        >
          <Icon name="x" className="h-4 w-4" />
        </button>
      </label>
    </div>
  );
}
