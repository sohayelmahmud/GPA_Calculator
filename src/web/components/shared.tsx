import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export function Icon({ name, className = 'h-5 w-5', strokeWidth = 1.8 }: { name: string; className?: string; strokeWidth?: number }) {
  const common = {
    className,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };

  switch (name) {
    case 'sun':
      return <svg {...common}><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></svg>;
    case 'home':
      return <svg {...common}><path d="m3 10 9-7 9 7" /><path d="M5 9v11h14V9M9 20v-6h6v6" /></svg>;
    case 'calendar':
      return <svg {...common}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></svg>;
    case 'compass':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8 4.8-2.2Z" /></svg>;
    case 'user':
      return <svg {...common}><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></svg>;
    case 'share':
      return (
        <svg {...common}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" /></svg>
      );
    case 'mail':
      return <svg {...common}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>;
    case 'users':
      return <svg {...common}><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="10" cy="7" r="4" /><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>;
    case 'exam':
      return <svg {...common}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4.5V3h6v1.5M9 9h6M9 12.5h4" /><path d="m9 17 2 2 4-4" /></svg>;
    case 'timetable':
      return <svg {...common}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /><path d="M7 14h.01M12 14h.01M17 14h.01M7 17.5h.01M12 17.5h.01M17 17.5h.01" strokeWidth={2.6} /></svg>;
    case 'makeup':
      return <svg {...common}><rect x="3" y="5" width="15" height="16" rx="2" /><path d="M7 3v4M14 3v4M3 10h15" /><circle cx="18" cy="18" r="4.5" fill="white" /><path d="M18 15.8v4.4M15.8 18h4.4" /></svg>;
    case 'book':
      return <svg {...common}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z" /><path d="M4 5.5v16M8 7h8m-8 4h8" /></svg>;
    case 'sliders':
      return <svg {...common}><path d="M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M2 14h4m4-6h4m4 8h4" /></svg>;
    case 'settings':
      return <svg {...common}><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></svg>;
    case 'bell':
      return <svg {...common}><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></svg>;
    case 'pin':
      return <svg {...common}><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></svg>;
    case 'arrow':
      return <svg {...common}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
    case 'back':
      return <svg {...common} strokeWidth={3} className={`${className} text-green-600`}><path d="M19 12H5m6-7-7 7 7 7" /></svg>;
    case 'chevron':
      return <svg {...common}><path d="m9 18 6-6-6-6" /></svg>;
    case 'close':
      return <svg {...common} strokeWidth={3} className={`${className} text-red-600`}><path d="m6 6 12 12M18 6 6 18" /></svg>;
    case 'download':
      return <svg {...common}><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M5 17v3h14v-3" /></svg>;
    case 'star':
      return <svg {...common} fill={className.includes('fill-current') ? 'currentColor' : 'none'}><path d="m12 3 2.7 5.5 6 .9-4.4 4.2 1.1 6L12 16.8l-5.4 2.8 1.1-6L3.3 9.4l6-.9L12 3Z" /></svg>;
    case 'moon':
      return <svg {...common}><path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5Z" /></svg>;
    case 'bookmark':
      return <svg {...common} strokeWidth={2.8} fill={className.includes('fill-current') ? 'currentColor' : 'none'}><path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z" /></svg>;
    case 'clock':
      return <svg {...common}><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>;
    case 'grip':
      return <svg {...common} strokeWidth={2.4}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
    case 'pencil':
      return <svg {...common}><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /><path d="m15 5 4 4" /></svg>;
    case 'trash':
      return <svg {...common}><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>;
    case 'more':
      return <svg {...common} strokeWidth={2.6}><path d="M12 5h.01M12 12h.01M12 19h.01" /></svg>;
    case 'check':
      return <svg {...common} strokeWidth={Math.max(3, strokeWidth + 0.8)}><path d="M20 6 9 17l-5-5" /></svg>;
    case 'flag':
      return <svg {...common}><path d="M5 21V4" /><path d="M5 4h12l-2.5 4L17 12H5" /></svg>;
    case 'contact':
      return <svg {...common}><path d="M7 4h10a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-6l-5 4v-4H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z" /><path d="M8.5 9.5h7M8.5 13h4" /></svg>;
    case 'terms':
      return <svg {...common}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>;
    case 'privacy':
      return <svg {...common}><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6Z" /><path d="m9.5 12 2 2 3.5-4" /></svg>;
    case 'info':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><circle cx="12" cy="8" r="0.5" fill="currentColor" /></svg>;
    case 'key':
      return <svg {...common}><circle cx="8" cy="15" r="4.5" /><path d="m11.2 11.8 8.3-8.3M17 6l2.5 2.5M14 9l2 2" /></svg>;
    case 'target':
      return (
        <svg {...common} strokeWidth={2.3}>
          <path d="M14.2 5.2A8.5 8.5 0 1 0 19 13.8" />
          <path d="M13.2 9.3A5 5 0 1 0 15.2 12" />
          <circle cx="10.5" cy="13.5" r="2.2" strokeWidth={2.2} />
          <path d="M12 12l4.8-4.8" strokeWidth={2.6} />
          <path
            d="M15 4l5-3.2.7 3.8 2.8.8-3.7 3.8h-4V4Z M17.2 4.8l1.4-1.4.5 2.6 1.9.4-2 2h-1.8V4.8Z"
            fill="currentColor"
            fillRule="evenodd"
            stroke="none"
          />
        </svg>
      );
    case 'plus':
      return <svg {...common} strokeWidth={2.6}><path d="M12 5v14M5 12h14" /></svg>;
    case 'minus':
      return <svg {...common} strokeWidth={2.6}><path d="M5 12h14" /></svg>;
    case 'attendance':
      return <svg {...common}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /><path d="m9 16 2 2 4-4" /></svg>;
    case 'note':
      return <svg {...common}><path d="M6 3h9l4 4v14H6Z" /><path d="M15 3v4h4M9 12h6M9 16h6" /></svg>;
    case 'plan':
      return (
        <svg {...common} strokeWidth={1.95}>
          <path d="M16.2 4.6h1.6a2 2 0 0 1 2 2v.6M19.8 9.4v10.1a2 2 0 0 1-2 2h-5M7.8 21.5H5.8a2 2 0 0 1-2-2V6.6a2 2 0 0 1 2-2h2.4" />
          <path d="M8.4 7V4.9a1.5 1.5 0 0 1 1.5-1.5h4.2a1.5 1.5 0 0 1 1.5 1.5V7Z" />
          <path d="m6.2 10.4 1.3 1.3 2.2-2.6M6.2 15.3l1.3 1.3 2.2-2.6" />
          <path d="M11.2 9.8h2.8" />
          <path d="m9 20.6.9-3 9.4-12.8 1.8 1.6-9.4 12.8Z" />
          <path d="m9.9 17.6 1.8 1.6M17.7 6.8l1.8 1.6" />
        </svg>
      );
    case 'sparkles':
      return <svg {...common}><path d="M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 15.6l-1.7-4.6L6 9.3l4.3-1.7Z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z" /></svg>;
    default:
      return null;
  }
}

type BackButtonProps = { 'aria-label': string } & (
  | { to: string; onClick?: never }
  | { to?: never; onClick: () => void }
);

export function BackButton(props: BackButtonProps) {
  const className = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-transparent text-green-600 transition hover:bg-green-50';
  const icon = <Icon name="back" className="h-[22px] w-[22px]" />;

  if (props.to !== undefined) {
    return (
      <Link to={props.to} aria-label={props['aria-label']} className={className}>
        {icon}
      </Link>
    );
  }

  return (
    <button type="button" onClick={props.onClick} aria-label={props['aria-label']} className={className}>
      {icon}
    </button>
  );
}

export function Card({
  children,
  className = '',
  compact = false,
  primary = false,
  dense = false,
  flush = false,
}: {
  children: ReactNode;
  className?: string;
  compact?: boolean;
  primary?: boolean;
  dense?: boolean;
  flush?: boolean;
}) {
  const radius = compact && !primary ? 'rounded-lg' : 'rounded-xl';
  const padding = flush ? 'p-0' : dense ? 'p-2.5' : compact ? 'p-4' : 'p-3';
  return <section className={`${radius} border border-[#e7e8e3] bg-white ${padding} shadow-[0_3px_14px_rgba(27,39,58,0.035)] ${className}`}>{children}</section>;
}

export function titleCaseName(name: string): string {
  return name
    .split(/\s+/)
    .map((word) =>
      word === word.toLowerCase() || word === word.toUpperCase()
        ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
        : word,
    )
    .join(' ');
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty-state mt-3 rounded-lg bg-[#f7f8f5] px-3 py-2.5 text-center text-sm text-[#667085]">{children}</p>;
}

export function Skeleton({ rows = 3, card = false }: { rows?: number; card?: boolean }) {
  return (
    <div aria-label="Loading" className="animate-pulse space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className={`rounded-xl border border-[#e7e8e3] bg-white ${card ? 'h-24' : 'p-3'}`}>
          {!card && <>
            <div className="h-3.5 w-2/3 rounded bg-[#e7ebf2]" />
            <div className="mt-2 h-3 w-1/3 rounded bg-[#eef0ec]" />
          </>}
        </div>
      ))}
    </div>
  );
}
