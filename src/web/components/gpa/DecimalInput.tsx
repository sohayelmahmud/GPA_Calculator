import { useEffect, useState } from 'react';

// Numeric input with local text state while typing. Binding the input
// directly to the parsed number loses the decimal point mid-typing:
// "0.5" becomes 0, then 5. Commit on blur/Enter; revert if rejected.
export default function DecimalInput({
  value,
  onCommit,
  allowEmpty = false,
  placeholder,
  className,
  ariaLabel,
}: {
  value: number | null;
  onCommit: (value: number | null) => boolean;
  allowEmpty?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(value === null ? '' : String(value));
  }, [value, focused]);

  const commit = () => {
    setFocused(false);
    const trimmed = text.trim();
    if (trimmed === '') {
      if (allowEmpty && onCommit(null)) return;
      setText(value === null ? '' : String(value));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || !onCommit(parsed)) {
      setText(value === null ? '' : String(value));
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={className}
      onFocus={() => setFocused(true)}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}
