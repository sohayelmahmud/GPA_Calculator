import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export type IconName =
  | 'sun'
  | 'home'
  | 'calendar'
  | 'compass'
  | 'user'
  | 'share'
  | 'mail'
  | 'users'
  | 'exam'
  | 'timetable'
  | 'makeup'
  | 'book'
  | 'sliders'
  | 'settings'
  | 'bell'
  | 'pin'
  | 'arrow'
  | 'back'
  | 'chevron'
  | 'close'
  | 'download'
  | 'star'
  | 'moon'
  | 'bookmark'
  | 'clock'
  | 'grip'
  | 'pencil'
  | 'trash'
  | 'more'
  | 'check'
  | 'flag'
  | 'contact'
  | 'terms'
  | 'privacy'
  | 'info'
  | 'key'
  | 'target'
  | 'plus'
  | 'minus'
  | 'attendance'
  | 'note'
  | 'plan'
  | 'sparkles'
  | 'x'
  | 'chevron-down'
  | 'chevron-left'
  | 'caret-down'
  | 'calendar-day'
  | 'eye'
  | 'eye-off'
  | 'eye-alt'
  | 'eye-off-alt'
  | 'details'
  | 'tag'
  | 'keyboard'
  | 'clock-outline'
  | 'upload'
  | 'crown'
  | 'google'
  | 'progress-ring'
  | 'download-inbox'
  | 'trash-bin'
  | 'reorder'
  | 'rename'
  | 'grid'
  | 'wifi-off'
  | 'presentation'
  | 'pdf'
  | 'link'
  | 'search'
  | 'sort';

export function Icon({ name, className = 'h-5 w-5', strokeWidth, percent = 0 }: { name: IconName; className?: string; strokeWidth?: number; percent?: number }) {
  const common = {
    className,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: strokeWidth ?? 1.8,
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
    case 'wifi-off':
      return <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden={true}><path d="M4.22185,3.22185 C4.58233,2.86136077 5.14956503,2.83363083 5.5418535,3.13866018 L5.63606,3.22185 L8.03135,5.61714 C9.28249,5.21642 10.6161,5 11.9999,5 C15.5895,5 18.8409,6.45617 21.1923,8.80761 C21.5828,9.19814 21.5828,9.8313 21.1923,10.2218 C20.8018,10.6123 20.1686,10.6123 19.7781,10.2218 C17.7864,8.23012 15.0378,7 11.9999,7 C11.3583,7 10.729564,7.05488 10.1181157,7.16022656 L9.66284,7.24863 L11.4319,9.01766 C11.6197,9.00594 11.8091,9 11.9999,9 C14.4849,9 16.7363,10.0085 18.3639,11.636 C18.7544,12.0266 18.7544,12.6597 18.3639,13.0503 C17.9734,13.4408 17.3402,13.4408 16.9497,13.0503 C16.1120077,12.2126077 15.0645355,11.5869107 13.8926216,11.2587044 L13.5971,11.1829 L19.7782,17.364 C20.1687,17.7545 20.1687,18.3877 19.7782,18.7782 C19.4177385,19.1386615 18.8504793,19.1663893 18.4582027,18.8613834 L18.364,18.7782 L4.22185,4.63606 C3.83132,4.24554 3.83132,3.61237 4.22185,3.22185 Z M12,17 L12.1166239,17.0067275 C12.613973,17.0644908 13,17.48715 13,18 C13,18.5523 12.5523,19 12,19 C11.4477153,19 11,18.5522847 11,18 C11,17.4871642 11.3860402,17.0644928 11.8833789,17.0067277 L12,17 Z M10.7528,13.157 L12.671,15.0752 C12.4553,15.026 12.2307,15 11.9999,15 C11.1712,15 10.4226,15.3347 9.87861,15.8787 C9.48809,16.2692 8.85492,16.2692 8.4644,15.8787 C8.07387,15.4882 8.07387,14.855 8.4644,14.4645 C9.024119,13.90479 9.7171964,13.476624 10.491691,13.231761 L10.7528,13.157 Z M7.6921,10.0963 L9.18469,11.5889 C8.38365,11.9411 7.6611,12.4393 7.05018,13.0503 C6.65966,13.4408 6.02649,13.4408 5.63597,13.0503 C5.24544,12.6597 5.24544,12.0266 5.63597,11.636 C6.24166,11.0303 6.93374,10.5104 7.6921,10.0963 Z M4.78216,7.18633 L6.22911,8.63328 C5.4991,9.08407 4.82564,9.61794 4.22176,10.2218 C3.83123,10.6123 3.19807,10.6123 2.80754,10.2218 C2.41702,9.8313 2.41702,9.19814 2.80754,8.80761 C3.40985,8.2053 4.07121,7.66173 4.78216,7.18633 Z" /></svg>;
    case 'presentation':
      return <svg {...common}><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M12 17v4M8 21h8" /></svg>;
    case 'pdf':
      // Document with folded corner and PDF label, same stroke
      // style as the other icons (Jim asked for a proper PDF icon
      // on material rows, 25 Dec 2026).
      return (
        <svg {...common}>
          <path d="M7 3h6.5L18 7.5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
          <path d="M13.5 3v4.5H18" fill="currentColor" fillOpacity="0.16" />
          <text x="12" y="17.2" textAnchor="middle" fontSize="5.6" fontWeight="800" letterSpacing="0.4" fill="currentColor" stroke="none">PDF</text>
        </svg>
      );
    case 'link':
      return <svg {...common}><path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5" /><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7L12.5 18.5" /></svg>;
    case 'search':
      return <svg {...common}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
    case 'sort':
      // Lines shrinking top to bottom with a down arrow: the
      // Notes slider sort button (Jim, 25 Dec 2026).
      return <svg {...common}><path d="M4 6h9M4 11h6M4 16h3" /><path d="M17 5v13m0 0 3.5-3.5M17 18l-3.5-3.5" /></svg>;
    case 'grid':
      return <svg {...common}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>;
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
      return <svg {...common} strokeWidth={strokeWidth ?? 3} ><path d="M19 12H5m6-7-7 7 7 7" /></svg>;
    case 'chevron':
      return <svg {...common}><path d="m9 18 6-6-6-6" /></svg>;
    case 'close':
      return <svg {...common} strokeWidth={strokeWidth ?? 3} ><path d="m6 6 12 12M18 6 6 18" /></svg>;
    case 'download':
      return <svg {...common}><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M5 17v3h14v-3" /></svg>;
    case 'star':
      return <svg {...common} fill={className.includes('fill-current') ? 'currentColor' : 'none'}><path d="m12 3 2.7 5.5 6 .9-4.4 4.2 1.1 6L12 16.8l-5.4 2.8 1.1-6L3.3 9.4l6-.9L12 3Z" /></svg>;
    case 'moon':
      return <svg {...common}><path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5Z" /></svg>;
    case 'bookmark':
      return <svg {...common} strokeWidth={strokeWidth ?? 2.8} fill={className.includes('fill-current') ? 'currentColor' : 'none'}><path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z" /></svg>;
    case 'clock':
      return <svg {...common}><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>;
    case 'grip':
      return <svg {...common} strokeWidth={strokeWidth ?? 2.4}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
    case 'pencil':
      return <svg {...common}><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /><path d="m15 5 4 4" /></svg>;
    case 'trash':
      return <svg {...common}><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>;
    case 'more':
      return <svg {...common} strokeWidth={strokeWidth ?? 2.6}><path d="M12 5h.01M12 12h.01M12 19h.01" /></svg>;
    case 'check':
      return <svg {...common} strokeWidth={strokeWidth ?? 3}><path d="M20 6 9 17l-5-5" /></svg>;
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
        <svg className={className} viewBox="0 0 16 16" fill="currentColor" aria-hidden={true}>
          <path fillRule="evenodd" clipRule="evenodd" d="M13.293 0c.39 0 .707.317.707.707V2h1.293a.707.707 0 0 1 .5 1.207l-1.46 1.46A1.14 1.14 0 0 1 13.53 5h-1.47L8.53 8.53a.75.75 0 0 1-1.06-1.06L11 3.94V2.47c0-.301.12-.59.333-.804l1.46-1.46a.7.7 0 0 1 .5-.207M2.5 8a5.5 5.5 0 0 1 6.598-5.39a.75.75 0 0 0 .298-1.47A7 7 0 1 0 14.86 6.6a.75.75 0 0 0-1.47.299q.109.533.11 1.101a5.5 5.5 0 1 1-11 0m5.364-2.496a.75.75 0 0 0-.08-1.498A4 4 0 1 0 11.988 8.3a.75.75 0 0 0-1.496-.111a2.5 2.5 0 1 1-2.63-2.686" />
        </svg>
      );
    case 'plus':
      return <svg {...common} strokeWidth={strokeWidth ?? 2.6}><path d="M12 5v14M5 12h14" /></svg>;
    case 'minus':
      return <svg {...common} strokeWidth={strokeWidth ?? 2.6}><path d="M5 12h14" /></svg>;
    case 'attendance':
      return <svg {...common}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /><path d="m9 16 2 2 4-4" /></svg>;
    case 'note':
      return <svg {...common}><path d="M6 3h9l4 4v14H6Z" /><path d="M15 3v4h4M9 12h6M9 16h6" /></svg>;
    case 'plan':
      return (
        <svg {...common} strokeWidth={2}>
          <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5" />
          <path d="M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z" />
          <path d="M19 7v4" />
          <path d="m9 12 1.5 1.5L13 11" />
          <path d="m9 16 1.5 1.5L13 15" />
          <path d="m18.5 13.5 2.5 2.5-5.5 5.5H13v-2.5l5.5-5.5z" />
        </svg>
      );
    case 'sparkles':
      return <svg {...common}><path d="M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 15.6l-1.7-4.6L6 9.3l4.3-1.7Z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z" /></svg>;
    case 'x':
      return <svg {...common}><path d="m6 6 12 12M18 6 6 18" /></svg>;
    case 'chevron-down':
      return <svg {...common}><path d="m6 9 6 6 6-6" /></svg>;
    case 'chevron-left':
      return <svg {...common}><path d="M15 5l-7 7 7 7" /></svg>;
    case 'caret-down':
      return <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden={true}><path d="M12 16.5 4.5 8h15L12 16.5Z" /></svg>;
    case 'calendar-day':
      return <svg {...common}><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
    case 'eye':
      return <svg {...common}><path d="M2.5 12s3.2-7 9.5-7 9.5 7 9.5 7-3.2 7-9.5 7-9.5-7-9.5-7Z" /><circle cx="12" cy="12" r="2.5" /></svg>;
    case 'eye-off':
      return <svg {...common}><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10.7 10.7 0 0 1 12 5c4.5 0 8.3 2.9 9.5 7a10.5 10.5 0 0 1-3 4.5M6.2 6.2A10.5 10.5 0 0 0 2.5 12c.5 1.7 1.6 3.2 3.2 4.5A10 10 0 0 0 12 19c.8 0 1.5-.1 2.2-.3" /></svg>;
    case 'eye-alt':
      return <svg {...common}><path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z" /><path d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>;
    case 'eye-off-alt':
      return <svg {...common}><path d="M13.875 18.825A10.05 10.05 0 0 1 12 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 0 1 1.563-3.029m5.858.908a3 3 0 1 1 4.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0 1 12 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 0 1-4.132 5.411m0 0L21 21" /></svg>;
    case 'details':
      return <svg {...common}><path d="M4 6h16M4 12h16M4 18h10" /></svg>;
    case 'tag':
      return <svg {...common}><path d="M12 2H2v10l9.3 9.3a1 1 0 0 0 1.4 0l8.6-8.6a1 1 0 0 0 0-1.4Z" /><circle cx="7" cy="7" r="1.5" fill="currentColor" stroke="none" /></svg>;
    case 'keyboard':
      return <svg {...common}><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6" /></svg>;
    case 'clock-outline':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case 'upload':
      return <svg {...common}><path d="M12 16V4m0 0-4 4m4-4 4 4" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>;
    case 'crown':
      return <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden={true}><path d="M3 18h18l-1.2-9.2-4.8 3.6L12 5l-3 7.4-4.8-3.6L3 18zm0 2h18v1.5H3V20z" /></svg>;
    case 'google':
      return (
        <svg className={className} viewBox="0 0 48 48" aria-hidden={true}>
          <path fill="#4285F4" d="M48 24.5c0-1.6-.1-3.1-.4-4.5H24v9h13.5c-.6 3-2.3 5.5-4.8 7.2l7.7 6C44.9 37.8 48 31.7 48 24.5Z" />
          <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.1 1.4-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48Z" />
          <path fill="#FBBC05" d="M10.5 28.6A14.4 14.4 0 0 1 9.8 24c0-1.6.3-3.1.8-4.6l-8-6.2A23.9 23.9 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.2Z" />
          <path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2c1.9-5.7 7.2-9.9 13.4-9.9Z" />
        </svg>
      );
    case 'progress-ring': {
      const r = 26;
      const c = 2 * Math.PI * r;
      return (
        <svg viewBox="0 0 64 64" className={className} aria-hidden={true}>
          <circle cx="32" cy="32" r={r} fill="none" stroke="#e8edf7" strokeWidth="7" />
          <circle cx="32" cy="32" r={r} fill="none" stroke="#16336d" strokeWidth="7" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - percent / 100)} />
        </svg>
      );
    }
    case 'download-inbox':
      return <svg {...common}><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /><path d="M5 21v-4" /><path d="M19 21v-4" /></svg>;
    case 'trash-bin':
      return <svg {...common}><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /><path d="M10 11v6M14 11v6" /></svg>;
    case 'reorder':
      return (
        <svg className={className} viewBox="0 0 24 24" aria-hidden={true}>
          <g fill="currentColor" opacity=".5">
            <path d="M12 15C12.9346 15 13.4019 15.0002 13.75 15.2012C13.978 15.3328 14.1672 15.522 14.2988 15.75C14.4998 16.0981 14.5 16.5654 14.5 17.5C14.5 18.4346 14.4998 18.9019 14.2988 19.25C14.1672 19.478 13.978 19.6672 13.75 19.7988C13.4019 19.9998 12.9346 20 12 20C11.0654 20 10.5981 19.9998 10.25 19.7988C10.022 19.6672 9.8328 19.478 9.70117 19.25C9.50021 18.9019 9.5 18.4346 9.5 17.5C9.5 16.5654 9.50021 16.0981 9.70117 15.75C9.8328 15.522 10.022 15.3328 10.25 15.2012C10.5981 15.0002 11.0654 15 12 15Z" />
            <path d="M19.5 15C20.4346 15 20.9019 15.0002 21.25 15.2012C21.478 15.3328 21.6672 15.522 21.7988 15.75C21.9998 16.0981 22 16.5654 22 17.5C22 18.4346 21.9998 18.9019 21.7988 19.25C21.6672 19.478 21.478 19.6672 21.25 19.7988C20.9019 19.9998 20.4346 20 19.5 20C18.5654 20 18.0981 19.9998 17.75 19.7988C17.522 19.6672 17.3328 19.478 17.2012 19.25C17.0002 18.9019 17 18.4346 17 17.5C17 16.5654 17.0002 16.0981 17.2012 15.75C17.3328 15.522 17.522 15.3328 17.75 15.2012C18.0981 15.0002 18.5654 15 19.5 15Z" />
          </g>
          <path fill="currentColor" d="M9.44631 3.25C8.31349 3.24998 7.38774 3.24996 6.65688 3.34822C5.89293 3.45093 5.2306 3.67321 4.7019 4.20191C4.17321 4.7306 3.95093 5.39294 3.84822 6.15689C3.74996 6.88775 3.74997 7.81348 3.75 8.94631L3.75 15C3.75 15.002 3.75001 15.0041 3.75002 15.0061C3.28493 15.0196 2.98929 15.0628 2.75 15.201C2.52197 15.3326 2.33261 15.522 2.20096 15.75C2 16.0981 2 16.5654 2 17.5C2 18.4346 2 18.9019 2.20096 19.25C2.33261 19.478 2.52197 19.6674 2.75 19.799C3.09808 20 3.56538 20 4.5 20C5.43462 20 5.90192 20 6.25 19.799C6.47803 19.6674 6.66739 19.478 6.79904 19.25C7 18.9019 7 18.4346 7 17.5C7 16.5654 7 16.0981 6.79904 15.75C6.66739 15.522 6.47803 15.3326 6.25 15.201C6.01071 15.0628 5.71507 15.0196 5.24998 15.0061C5.24999 15.0041 5.25 15.002 5.25 15V9C5.25 7.80029 5.25159 6.97595 5.33484 6.35676C5.41519 5.75914 5.55902 5.46611 5.76256 5.26257C5.9661 5.05903 6.25914 4.91519 6.85676 4.83484C7.47595 4.7516 8.30029 4.75 9.5 4.75H14.5C15.6997 4.75 16.524 4.7516 17.1432 4.83484C17.7409 4.91519 18.0339 5.05903 18.2374 5.26257C18.441 5.46611 18.5848 5.75914 18.6652 6.35676C18.7484 6.97595 18.75 7.80029 18.75 9V10.1893L18.0303 9.46967C17.7374 9.17678 17.2626 9.17678 16.9697 9.46967C16.6768 9.76257 16.6768 10.2374 16.9697 10.5303L18.9697 12.5303C19.2626 12.8232 19.7374 12.8232 20.0303 12.5303L22.0303 10.5303C22.3232 10.2374 22.3232 9.76257 22.0303 9.46967C21.7374 9.17678 21.2626 9.17678 20.9697 9.46967L20.25 10.1893V8.94632C20.25 7.81349 20.25 6.88775 20.1518 6.15689C20.0491 5.39294 19.8268 4.7306 19.2981 4.20191C18.7694 3.67321 18.1071 3.45093 17.3431 3.34822C16.6123 3.24996 15.6865 3.24998 14.5537 3.25H9.44631Z" />
        </svg>
      );
    case 'rename':
      return (
        <svg className={className} viewBox="0 0 24 24" aria-hidden={true}>
          <path fill="currentColor" d="M20 6h-3v2h3v8h-3v2h3c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2" />
          <path fill="currentColor" d="M4 18h9v2h-3v2h8v-2h-3V4h3V2h-8v2h3v2H4c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2M4 8h9v8H4z" />
        </svg>
      );
    default:
      return null;
  }
}

type BackButtonProps = { 'aria-label': string } & (
  | { to: string; onClick?: never }
  | { to?: never; onClick: () => void }
);

export function BackButton(props: BackButtonProps) {
  const className = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-transparent text-[#16336d] transition hover:bg-[#eef2fa]';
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
