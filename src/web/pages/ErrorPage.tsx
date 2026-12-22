import { Link, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from '@/components/shared';

export type ErrorKind = '404' | '403' | '500' | 'offline' | 'maintenance';

const COPY: Record<ErrorKind, { code: string; icon: IconName; title: string; body: string; primary: string }> = {
  '404': { code: '404', icon: 'compass', title: 'Page not found', body: 'This page may have moved, or the link is wrong.', primary: 'Go home' },
  '403': { code: '403', icon: 'key', title: 'No access', body: 'You do not have permission to open this page.', primary: 'Go home' },
  '500': { code: '500', icon: 'settings', title: 'Something went wrong', body: 'StudentHub hit a server error. Your saved work is safe — try again in a moment.', primary: 'Try again' },
  offline: { code: 'Offline', icon: 'wifi-off', title: 'You are offline', body: 'Cached pages still work. New changes will sync when your connection returns.', primary: 'Try again' },
  maintenance: { code: 'Maintenance', icon: 'clock', title: 'Back soon', body: 'StudentHub is being updated. Please check again in a little while.', primary: 'Try again' },
};

export default function ErrorPage({ kind, embedded = false, onBack, backLabel }: { kind: ErrorKind; embedded?: boolean; onBack?: () => void; backLabel?: string }) {
  const navigate = useNavigate();
  const copy = COPY[kind];
  const retry = kind === '500' || kind === 'offline' || kind === 'maintenance';

  return (
    <main className={embedded ? "flex w-full flex-col pb-24 pt-3" : "studenthub-shell mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-10 pt-5"}>
      {!embedded && <div className="flex items-center gap-3">
        <img src="/icons/studenthub.svg" alt="" className="h-11 w-11 rounded-2xl" />
        <div>
          <p className="text-lg font-bold leading-tight text-[#172235]">StudentHub</p>
          <p className="text-sm text-[#667085]">{copy.code}</p>
        </div>
      </div>}

      <section className="my-auto rounded-[2rem] border border-[#e7e8e3] bg-white/60 p-7 text-center shadow-[0_18px_50px_rgba(22,51,109,0.12)] backdrop-blur-xl">
        <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-[1.75rem] bg-[#16336d] text-white shadow-lg shadow-[#16336d]/25">
          <Icon name={copy.icon} className="h-12 w-12" strokeWidth={1.6} />
        </div>
        <p className="mt-7 text-sm font-bold uppercase tracking-[0.18em] text-[#16336d]">{copy.code}</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#172235]">{copy.title}</h1>
        <p className="mx-auto mt-3 max-w-xs text-base leading-6 text-[#667085]">{copy.body}</p>

        {retry ? (
          <button type="button" onClick={() => window.location.reload()} className="mt-8 min-h-14 w-full rounded-full bg-[#16336d] px-6 text-base font-bold text-white active:scale-[0.99]">
            {copy.primary}
          </button>
        ) : (
          <Link to="/" className="mt-8 flex min-h-14 w-full items-center justify-center rounded-full bg-[#16336d] px-6 text-base font-bold text-white active:scale-[0.99]">
            {copy.primary}
          </Link>
        )}
        <button type="button" onClick={() => (onBack ? onBack() : navigate(-1))} className="mt-3 min-h-12 w-full rounded-full px-6 text-base font-semibold text-[#16336d]">
          {backLabel ?? 'Go back'}
        </button>
      </section>

      {!embedded && <p className="text-center text-sm text-[#667085]">Your classes, tasks and papers stay where you left them.</p>}
    </main>
  );
}
