import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

// Themed replacement for native confirm/alert/prompt. Promise-based:
//   if (!(await confirmDialog('Delete this?', { danger: true, confirmLabel: 'Delete' }))) return;
//   await alertDialog('Something failed.');
//   const pw = await promptDialog('Enter password', { password: true });
// Renders into its own root, so no host component needs mounting.
// Solid theme background (.app-popup), blurred backdrop, backdrop tap
// or Escape cancels. Calls queue so dialogs never stack.

interface DialogOptions {
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  password?: boolean;
  initialValue?: string;
}

interface DialogRequest {
  kind: 'confirm' | 'alert' | 'prompt';
  message: string;
  options: DialogOptions;
  resolve: (value: boolean | string | null) => void;
}

const queue: DialogRequest[] = [];
let showing = false;

function showNext() {
  if (showing) return;
  const request = queue.shift();
  if (!request) return;
  showing = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const finish = (value: boolean | string | null) => {
    root.unmount();
    host.remove();
    showing = false;
    request.resolve(value);
    showNext();
  };
  root.render(<DialogView request={request} onFinish={finish} />);
}

function enqueue<T extends boolean | string | null>(request: Omit<DialogRequest, 'resolve'>): Promise<T> {
  return new Promise<T>((resolve) => {
    queue.push({ ...request, resolve: resolve as DialogRequest['resolve'] });
    showNext();
  });
}

export function confirmDialog(message: string, options: DialogOptions = {}): Promise<boolean> {
  return enqueue<boolean>({ kind: 'confirm', message, options });
}

export async function alertDialog(message: string, options: DialogOptions = {}): Promise<void> {
  await enqueue<boolean>({ kind: 'alert', message, options });
}

export function promptDialog(message: string, options: DialogOptions = {}): Promise<string | null> {
  return enqueue<string | null>({ kind: 'prompt', message, options });
}

function DialogView({ request, onFinish }: { request: DialogRequest; onFinish: (value: boolean | string | null) => void }) {
  const { kind, message, options } = request;
  const [value, setValue] = useState(options.initialValue ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const cancel = () => onFinish(kind === 'prompt' ? null : false);
  const confirm = () => onFinish(kind === 'prompt' ? value : true);

  useEffect(() => {
    // Safe default focus: Cancel for danger, the field for prompt, else confirm.
    if (kind === 'prompt') inputRef.current?.focus();
    else if (options.danger) cancelRef.current?.focus();
    else confirmRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirmLabel = options.confirmLabel ?? (kind === 'alert' ? 'OK' : 'Confirm');
  return (
    <div
      className="app-popup-backdrop fixed inset-0 z-[100] flex items-center justify-center p-4"
      onClick={cancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={options.title ?? message}
        className="confirm-pop app-popup w-full max-w-sm rounded-[24px] p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        {options.title && <p className="text-base font-bold text-[#172235]">{options.title}</p>}
        <p className={`whitespace-pre-line text-sm leading-relaxed text-[#172235] ${options.title ? 'mt-2' : ''}`}>{message}</p>
        {kind === 'prompt' && (
          <input
            ref={inputRef}
            type={options.password ? 'password' : 'text'}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') confirm(); }}
            autoComplete={options.password ? 'current-password' : undefined}
            className="mt-4 w-full rounded-xl border border-[#dce4f2] bg-white px-3.5 py-2.5 text-sm text-[#172235] outline-none focus:border-[#16336d]"
          />
        )}
        <div className="mt-5 flex justify-end gap-2">
          {kind !== 'alert' && (
            <button
              ref={cancelRef}
              type="button"
              onClick={cancel}
              className="rounded-full border border-[#dce4f2] px-5 py-2.5 text-sm font-semibold text-[#172235]"
            >
              {options.cancelLabel ?? 'Cancel'}
            </button>
          )}
          <button
            ref={confirmRef}
            type="button"
            onClick={confirm}
            className={`rounded-full px-5 py-2.5 text-sm font-semibold text-white ${options.danger ? 'bg-[#d92d20]' : 'bg-[#16336d]'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
