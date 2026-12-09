import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AuthUser } from '@/pages/Auth';

type Tab = 'Today' | 'Timetable' | 'Explore' | 'You';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const tabs: { name: Tab; icon: string }[] = [
  { name: 'Today', icon: 'home' },
  { name: 'Timetable', icon: 'calendar' },
  { name: 'Explore', icon: 'compass' },
  { name: 'You', icon: 'user' },
];

function Icon({ name, className = 'h-5 w-5' }: { name: string; className?: string }) {
  const common = {
    className,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };

  switch (name) {
    case 'home':
      return <svg {...common}><path d="m3 10 9-7 9 7" /><path d="M5 9v11h14V9M9 20v-6h6v6" /></svg>;
    case 'calendar':
      return <svg {...common}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></svg>;
    case 'compass':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8 4.8-2.2Z" /></svg>;
    case 'user':
      return <svg {...common}><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></svg>;
    case 'bell':
      return <svg {...common}><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></svg>;
    case 'pin':
      return <svg {...common}><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></svg>;
    case 'arrow':
      return <svg {...common}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
    case 'close':
      return <svg {...common}><path d="m6 6 12 12M18 6 6 18" /></svg>;
    case 'download':
      return <svg {...common}><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M5 17v3h14v-3" /></svg>;
    default:
      return null;
  }
}

function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-3xl border border-[#e7e8e3] bg-white p-5 shadow-[0_3px_14px_rgba(27,39,58,0.035)] ${className}`}>{children}</section>;
}

function EmptyState({ children }: { children: ReactNode }) {
  return <p className="mt-4 rounded-2xl bg-[#f7f8f5] px-4 py-5 text-center text-sm text-[#7b817f]">{children}</p>;
}

export default function StudentHub({ user }: { user: AuthUser | null }) {
  const [activeTab, setActiveTab] = useState<Tab>('Today');
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installDismissed, setInstallDismissed] = useState(false);

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => setInstallPrompt(null);

    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const today = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date());

  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  return (
    <div className="studenthub-shell mx-auto min-h-screen w-full max-w-md px-5 pb-32 pt-8 text-[#1d2939] sm:px-6">
      {installPrompt && !installDismissed && (
        <aside className="mb-5 flex items-center gap-3 rounded-2xl border border-[#dce4f2] bg-white p-3.5 shadow-sm" aria-label="Install StudentHub">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eef2fa] text-[#16336d]">
            <Icon name="download" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Take StudentHub with you</p>
            <p className="mt-0.5 text-xs text-[#737b86]">Install the app for easy access.</p>
          </div>
          <button type="button" onClick={installApp} className="rounded-full bg-[#16336d] px-3 py-2 text-xs font-semibold text-white">Install</button>
          <button type="button" onClick={() => setInstallDismissed(true)} aria-label="Dismiss install prompt" className="rounded-full p-1.5 text-[#7b817f] hover:bg-[#f3f4f1]">
            <Icon name="close" className="h-4 w-4" />
          </button>
        </aside>
      )}

      {activeTab === 'Today' && (
        <>
          <header className="mb-7 flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-[#788079]">{today}</p>
              <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.04em] text-[#172235]">{greeting}, Sohayel</h1>
            </div>
            <button type="button" aria-label="Notifications" title="No new notifications" className="relative flex h-11 w-11 items-center justify-center rounded-full border border-[#e4e6e1] bg-white text-[#344054] shadow-sm">
              <Icon name="bell" />
              <span className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-[#d6a64b]" />
            </button>
          </header>

          <section className="relative overflow-hidden rounded-3xl bg-[#16336d] p-5 text-white shadow-[0_12px_30px_rgba(22,51,109,0.16)]">
            <div className="absolute -right-10 -top-14 h-44 w-44 rounded-full border border-white/10" />
            <div className="absolute -right-3 -top-7 h-32 w-32 rounded-full border border-white/10" />
            <div className="relative">
              <div className="flex items-center justify-between">
                <span className="rounded-full bg-white/12 px-3 py-1.5 text-[10px] font-semibold tracking-[0.16em] text-[#dce6ff]">NEXT CLASS</span>
                <span className="text-xs font-medium text-white/70">Today</span>
              </div>
              <h2 className="mt-6 max-w-[270px] text-[23px] font-semibold leading-tight tracking-[-0.035em]">CSC241 - Object Oriented Programming</h2>
              <p className="mt-2 text-sm text-white/70">Course instructor</p>
              <div className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-2 text-xs font-medium text-white/90">
                <Icon name="pin" className="h-4 w-4" />
                AB-2 · 3rd Floor
              </div>
            </div>
          </section>

          <div className="mt-6 flex items-center justify-between">
            <h2 className="text-lg font-semibold tracking-[-0.025em]">Your day</h2>
            <span className="text-xs font-medium text-[#929991]">OVERVIEW</span>
          </div>

          <Card className="mt-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold">Rest of today</h3>
                <p className="mt-1 text-xs text-[#8a918c]">Your schedule at a glance</p>
              </div>
              <button type="button" onClick={() => setActiveTab('Timetable')} className="inline-flex items-center gap-1 pt-0.5 text-xs font-semibold text-[#16336d]">
                Full week <Icon name="arrow" className="h-3.5 w-3.5" />
              </button>
            </div>
            <EmptyState>Nothing else scheduled</EmptyState>
          </Card>

          <Card className="mt-3 flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#f5f1e7] text-[#9b7634]">
              <span className="text-lg">◷</span>
            </div>
            <div>
              <h3 className="text-sm font-semibold">Deadlines &amp; quizzes</h3>
              <p className="mt-1 text-xs text-[#8a918c]">No active deadlines</p>
            </div>
          </Card>

          <Link to="/gpa" className="mt-3 flex items-center justify-between rounded-3xl border border-[#dce4f2] bg-[#eef2fa] p-4 transition hover:bg-[#e6ecf7]">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-[#16336d]">
                <span className="text-sm font-bold">GPA</span>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#1c2f54]">GPA &amp; Marks Calculator</h3>
                <p className="mt-1 text-xs text-[#77849a]">Track marks and plan your grades</p>
              </div>
            </div>
            <Icon name="arrow" className="h-4 w-4 text-[#16336d]" />
          </Link>

          <div className="mt-3 grid grid-cols-2 gap-3">
            <Card className="min-h-[128px] p-4">
              <span className="text-xs font-medium text-[#8a918c]">EXAMS</span>
              <p className="mt-3 text-sm font-semibold">No dates posted yet</p>
            </Card>
            <Card className="min-h-[128px] p-4">
              <span className="text-xs font-medium text-[#8a918c]">TASKS</span>
              <p className="mt-3 text-sm font-semibold">All caught up</p>
            </Card>
          </div>
        </>
      )}

      {activeTab === 'Timetable' && (
        <>
          <header className="mb-7">
            <p className="text-sm font-medium text-[#788079]">{today}</p>
            <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.04em]">Timetable</h1>
          </header>
          <Card>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#eef2fa] text-[#16336d]"><Icon name="calendar" className="h-6 w-6" /></div>
            <h2 className="mt-5 text-lg font-semibold">Your week, at a glance</h2>
            <p className="mt-2 text-sm leading-6 text-[#788079]">Your class schedule will show up here once it’s available.</p>
            <EmptyState>No timetable added yet</EmptyState>
          </Card>
        </>
      )}

      {activeTab === 'Explore' && (
        <>
          <header className="mb-7">
            <p className="text-sm font-medium text-[#788079]">Made for your campus life</p>
            <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.04em]">Explore</h1>
          </header>
          <Link to="/gpa" className="mb-3 flex items-center justify-between rounded-3xl bg-[#16336d] p-5 text-white shadow-[0_10px_24px_rgba(22,51,109,0.14)]">
            <div>
              <p className="text-[10px] font-semibold tracking-[0.16em] text-white/65">ACADEMIC TOOL</p>
              <h2 className="mt-2 text-lg font-semibold">GPA &amp; Marks Calculator</h2>
              <p className="mt-1 text-xs text-white/70">Calculate grades and keep track of marks</p>
            </div>
            <Icon name="arrow" />
          </Link>
          {[
            ['Tasks', 'Keep track of what’s next', '✓'],
            ['Focus Timer', 'Make space for focused study', '◷'],
            ['Resources', 'Helpful links for your studies', '↗'],
          ].map(([title, description, symbol]) => (
            <Card key={title} className="mb-3 flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f3f4f1] text-lg text-[#16336d]">{symbol}</div>
              <div>
                <h2 className="text-sm font-semibold">{title}</h2>
                <p className="mt-1 text-xs text-[#8a918c]">{description}</p>
              </div>
            </Card>
          ))}
        </>
      )}

      {activeTab === 'You' && (
        <>
          <header className="mb-7">
            <p className="text-sm font-medium text-[#788079]">Your StudentHub</p>
            <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.04em]">You</h1>
          </header>
          <Card>
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#e8edf7] text-lg font-semibold text-[#16336d]">
              {(user?.name ?? 'Sohayel').slice(0, 1).toUpperCase()}
            </div>
            <h2 className="mt-4 text-lg font-semibold">{user?.name ?? 'Sohayel Mahmud'}</h2>
            <p className="mt-1 text-sm text-[#8a918c]">{user?.email ?? (user ? user.roll : 'Student account')}</p>
            {user ? (
              <Link to="/profile" className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-[#16336d]">Profile &amp; settings <Icon name="arrow" className="h-4 w-4" /></Link>
            ) : (
              <Link to="/auth" className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-[#16336d]">Sign in or create account <Icon name="arrow" className="h-4 w-4" /></Link>
            )}
          </Card>
          <Card className="mt-3">
            <h2 className="text-sm font-semibold">Your settings</h2>
            <Link to="/profile" className="mt-4 flex items-center justify-between text-sm text-[#5e6876]">
              Grade scale &amp; preferences <Icon name="arrow" className="h-4 w-4 text-[#16336d]" />
            </Link>
          </Card>
        </>
      )}

      <nav aria-label="Main navigation" className="fixed bottom-[max(14px,env(safe-area-inset-bottom))] left-1/2 z-20 flex w-[min(calc(100%-32px),390px)] -translate-x-1/2 items-center justify-around rounded-full border border-white/80 bg-white/95 px-2 py-2 shadow-[0_8px_30px_rgba(31,41,55,0.16)] backdrop-blur-md">
        {tabs.map(({ name, icon }) => {
          const selected = activeTab === name;
          return (
            <button
              key={name}
              type="button"
              onClick={() => setActiveTab(name)}
              aria-current={selected ? 'page' : undefined}
              className={`flex min-w-[70px] flex-col items-center gap-1 rounded-full px-3 py-1.5 text-[10px] font-medium transition ${selected ? 'bg-[#eef2fa] text-[#16336d]' : 'text-[#929991] hover:text-[#344054]'}`}
            >
              <Icon name={icon} className="h-[19px] w-[19px]" />
              {name}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
