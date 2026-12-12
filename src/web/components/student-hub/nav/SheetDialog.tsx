import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../shared';

export default function SheetDialog({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Focus management: move focus in on open, Escape closes, Tab cycles
  // inside, focus returns to the opener on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const section = sectionRef.current;
    const focusables = () =>
      section
        ? [...section.querySelectorAll<HTMLElement>(
            'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
          )].filter((element) => !element.hasAttribute('disabled'))
        : [];
    focusables()[0]?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#172235]/45 p-4 pb-[max(16px,env(safe-area-inset-bottom))] sm:items-center"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={sectionRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="studenthub-sheet-title"
        aria-describedby="studenthub-sheet-description"
        className="sheet-dialog flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-white/70 bg-[#f3f4f1] shadow-[0_20px_60px_rgba(23,34,53,0.28)] sm:max-h-[680px]"
      >
        <header className="flex items-start justify-between gap-3 border-b border-[#e4e6e1] bg-white px-3 py-3">
          <div>
            <h2 id="studenthub-sheet-title" className="text-lg font-semibold text-[#172235]">{title}</h2>
            <p id="studenthub-sheet-description" className="mt-1 text-sm text-[#667085]">{description}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d] transition hover:bg-[#dbe4f5]" style={{ minHeight: 0, minWidth: 0 }}>
            <Icon name="close" className="h-[18px] w-[18px]" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {children}
        </div>
      </section>
    </div>
  );
}
