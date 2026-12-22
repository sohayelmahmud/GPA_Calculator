import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { AppData, AuthUser, GradeScaleEntry } from '@shared/types';
import { BackButton, Card, Icon, type IconName } from '../shared';
import { alertDialog } from '../shared/ConfirmDialog';
import AccountSecurityView from './AccountSecurityView';
import ContactView from './ContactView';
import GradeScaleView from './GradeScaleView';
import PrivacyView from './PrivacyView';
import TermsView from './TermsView';
import AboutView, { WhatsNewView } from './AboutView';
import AiAccessView from './AiAccessView';
import { historyStateWith, settingsFromSearch, settingsSearch } from '@shared/backNavigation';
import { loadMode, loadTheme, spreadMode, spreadTheme, THEME_CHANGE_EVENT, type AppMode, type AppTheme } from '@/lib/theme';

export type SettingsPage = 'menu' | 'gradeScale' | 'accountSecurity' | 'contact' | 'terms' | 'privacy' | 'about' | 'whatsNew' | 'aiAccess';

type SettingsRowProps = {
  icon: IconName;
  title: string;
  detail: string;
  onClick: () => void;
};

function SettingsRow({ icon, title, detail, onClick }: SettingsRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-[#f7f8f5]"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#eef2fa] text-[#16336d]">
        <Icon name={icon} className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-[#172235]">{title}</span>
        <span className="mt-0.5 block truncate text-xs text-[#667085]">{detail}</span>
      </span>
      <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#667085]" />
    </button>
  );
}

function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h2 className="px-1 text-[10px] font-semibold tracking-[0.14em] text-[#667085]">{title}</h2>
      <Card primary flush className="divide-y divide-[#eef0ec] overflow-hidden">
        {children}
      </Card>
    </section>
  );
}

type Props = {
  user: AuthUser | null;
  onUserUpdated: (user: AuthUser) => void;
  data: AppData;
  updateGradeScale: (scale: Omit<GradeScaleEntry, 'id' | 'user_id'>[]) => void;
  resetGradeScale: () => void;
  initialPage: SettingsPage;
  onLogout: () => void;
  onBack: () => void;
  showCr?: boolean;
};

export default function SettingsMenu({
  user,
  onUserUpdated,
  data,
  updateGradeScale,
  resetGradeScale,
  initialPage,
  onLogout,
  onBack,
  showCr,
}: Props) {
  const [page, setPage] = useState<SettingsPage>(() => settingsFromSearch(window.location.search).page ?? initialPage);
  const [theme, setTheme] = useState<AppTheme>(loadTheme);
  const [mode, setMode] = useState<AppMode>(loadMode);
  // Account theme may land after mount (sign-in sync): re-read it.
  useEffect(() => {
    const refresh = () => { setTheme(loadTheme()); setMode(loadMode()); };
    window.addEventListener(THEME_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, refresh);
  }, []);
  const [loggingOut, setLoggingOut] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [logoutWarning, setLogoutWarning] = useState('');
  const navigate = useNavigate();
  const pushedPagesRef = useRef(0);
  // What's new can be opened from About or the settings menu; its
  // back button goes to whichever opened it, so the label follows.
  const [whatsNewFrom, setWhatsNewFrom] = useState<SettingsPage | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;

  // Sub-pages get history entries so the phone/browser back button
  // returns to the settings menu instead of leaving Settings entirely.
  // Keep the router state in the entry, or the pop reads as Home.
  const openPage = (nextPage: SettingsPage) => {
    setConfirmingLogout(false);
    if (nextPage === 'whatsNew') setWhatsNewFrom(pageRef.current);
    window.history.pushState(historyStateWith(window.history.state, { settingsPage: nextPage, settingsFrom: pageRef.current }), '', settingsSearch(nextPage) || window.location.pathname);
    pushedPagesRef.current += 1;
    setPage(nextPage);
  };
  const goBackToMenu = () => {
    if (pushedPagesRef.current > 0) {
      window.history.back();
    } else {
      // Deep-linked subpage: back to the menu, and the URL must say
      // so too or a refresh reopens the subpage.
      window.history.replaceState(historyStateWith(window.history.state, { settingsPage: 'menu' }), '', settingsSearch('menu'));
      setPage('menu');
    }
  };
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as { settingsPage?: SettingsPage; settingsFrom?: SettingsPage } | null;
      if (state?.settingsPage === 'whatsNew') setWhatsNewFrom(state.settingsFrom ?? null);
      // A pop landing back on the same settings page is an inner
      // subview closing (MCP token detail -> token list), not a
      // settings page closing: the pushed page is still on the stack.
      if (state?.settingsPage !== pageRef.current) {
        pushedPagesRef.current = Math.max(0, pushedPagesRef.current - 1);
      }
      setConfirmingLogout(false);
      setPage(state?.settingsPage ?? settingsFromSearch(window.location.search).page ?? 'menu');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleLogout = async () => {
    // Warn if offline edits are still queued: signing out discards them.
    let queuedEdits = 0;
    try {
      const rawQueue = user ? localStorage.getItem(`gpa_calc_queue_${user.id}`) : null;
      const parsedQueue: unknown = rawQueue ? JSON.parse(rawQueue) : [];
      queuedEdits = Array.isArray(parsedQueue) ? parsedQueue.length : 0;
    } catch {
      queuedEdits = 0;
    }
    // Task/plan offline queues are quarantined per account and
    // resume on this account's next sign-in; only GPA edits are
    // discarded on sign-out (existing behaviour, warned below).
    let retainedQueued = 0;
    try {
      for (const key of user ? [
        `studenthub_task_queue_v1:${encodeURIComponent(user.id)}`,
        `studenthub_study_plan_queue_v1:${encodeURIComponent(user.id)}`,
      ] : []) {
        const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
        if (Array.isArray(parsed)) retainedQueued += parsed.length;
      }
    } catch { retainedQueued = 0; }
    if (!confirmingLogout) {
      setLogoutWarning(queuedEdits > 0
        ? `You have ${queuedEdits} unsaved GPA change${queuedEdits === 1 ? '' : 's'} waiting to sync. Sign out and discard ${queuedEdits === 1 ? 'it' : 'them'}?`
        : retainedQueued > 0
          ? `Sign out of StudentHub? ${retainedQueued} offline task/plan change${retainedQueued === 1 ? '' : 's'} will stay saved for this account on this device and sync when you sign in again.`
          : 'Sign out of StudentHub?');
      setConfirmingLogout(true);
      return;
    }
    setLoggingOut(true);
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) throw new Error('Unable to close the server session.');
    } catch (error) {
      // Stay signed in: pretending to sign out while the session cookie
      // is still valid resurrects the account on a shared device.
      console.error('Unable to close the server session:', error);
      await alertDialog('Sign out failed. You are still signed in — check your connection and try again.');
      setLoggingOut(false);
      return;
    }
    onLogout();
  };

  if (page === 'gradeScale') {
    return (
      <GradeScaleView
        data={data}
        updateGradeScale={updateGradeScale}
        resetGradeScale={resetGradeScale}
        onBack={goBackToMenu}
        userId={user?.id ?? null}
      />
    );
  }
  if (page === 'accountSecurity' && user) {
    return (
      <AccountSecurityView
        user={user}
        onUserUpdated={onUserUpdated}
        onAccountDeleted={onLogout}
        onBack={goBackToMenu}
      />
    );
  }
  if (page === 'aiAccess' && user) {
    return <AiAccessView onBack={goBackToMenu} showCr={showCr} />;
  }
  if (page === 'contact') {
    return <ContactView user={user} onBack={goBackToMenu} />;
  }
  if (page === 'terms') {
    return <TermsView onBack={goBackToMenu} onContact={() => openPage('contact')} />;
  }
  if (page === 'about') {
    return (
      <AboutView
        onBack={goBackToMenu}
        onContact={() => openPage('contact')}
        onTerms={() => openPage('terms')}
        onPrivacy={() => openPage('privacy')}
        onWhatsNew={() => openPage('whatsNew')}
      />
    );
  }
  if (page === 'whatsNew') {
    return <WhatsNewView onBack={goBackToMenu} backLabel={whatsNewFrom === 'about' ? 'Back to About' : 'Back to settings'} />;
  }
  if (page === 'privacy') {
    return (
      <PrivacyView
        onBack={goBackToMenu}
        onContact={() => openPage('contact')}
        onProfile={() => (user ? openPage('accountSecurity') : navigate('/auth'))}
      />
    );
  }

  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to You" />
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">Settings</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Preferences, support, and account access.</p>
        </div>
      </header>

      <SettingsSection title="APP">
        <div className="px-3 py-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-[#172235]">Theme</span>
            <span className="flex items-center gap-2">
              <span className="text-xs text-[#667085]">Dark</span>
              <button type="button" aria-label="Toggle dark mode"
                onClick={(e) => { const next = mode === 'dark' ? 'light' : 'dark'; spreadMode(next, { x: e.clientX, y: e.clientY }); setMode(next); }}
                className={`dark-toggle relative h-7 w-12 shrink-0 rounded-full transition-[transform,background-color] duration-300 active:scale-95 ${mode === 'dark' ? 'bg-[#16336d]' : 'bg-[#d7dce3]'}`}
                style={{ minHeight: 0, minWidth: 0 }}>
                <span className={`dark-toggle-knob absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform duration-300 ease-out ${mode === 'dark' ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </span>
          </div>
          <div className="mt-3 flex gap-3">
            {([
              { value: 'glass' as AppTheme, title: 'Glass', bg: 'linear-gradient(135deg,#dbe7fb 50%,#f3c48b 50%)' },
              { value: 'primary' as AppTheme, title: 'Classic', bg: 'linear-gradient(135deg,#f7f8f6 50%,#16336d 50%)' },
            ]).map((opt) => (
              <button key={opt.value} type="button" aria-label={`${opt.title} theme`}
                onClick={(e) => { spreadTheme(opt.value, { x: e.clientX, y: e.clientY }); setTheme(opt.value); }}
                className="text-center transition-transform duration-300 active:scale-90" style={{ minHeight: 0, minWidth: 0 }}>
                <span className={`block h-11 w-11 rounded-[13px] border-2 transition-transform duration-300 ${theme === opt.value ? 'scale-110 border-[#b45309] ring-2 ring-[#b45309]/30' : 'scale-100 border-[#d7dce3]'}`}
                  style={{ background: opt.bg }} />
                <span className={`mt-1.5 block text-xs font-semibold ${theme === opt.value ? 'text-[#172235]' : 'text-[#667085]'}`}>{opt.title}</span>
              </button>
            ))}
          </div>
        </div>
        <SettingsRow
          icon="sliders"
          title="Grading & Attendance"
          detail="Grade scale · attendance required"
          onClick={() => openPage('gradeScale')}
        />
      </SettingsSection>

      <SettingsSection title="ACCOUNT">
        {user ? (
          <>
            <SettingsRow
              icon="user"
              title="Account & security"
              detail={`${user.email || 'Email not provided'} · Name, email & password`}
              onClick={() => openPage('accountSecurity')}
            />
            <SettingsRow
              icon="key"
              title="MCP Server"
              detail="Give an AI assistant access, with your permissions"
              onClick={() => openPage('aiAccess')}
            />
            <div className="flex items-center gap-3 px-3 py-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#eef2fa] text-[#16336d]">
                <Icon name="mail" className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-[#172235]">Signed in</span>
                <span className="mt-0.5 block truncate text-xs text-[#667085]">
                  {user.email || 'Email not provided'}
                </span>
              </span>
              <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                Active
              </span>
            </div>
          </>
        ) : (
          <Link
            to="/auth"
            className="flex items-center gap-3 px-3 py-2.5 transition hover:bg-[#f7f8f5]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#eef2fa] text-[#16336d]">
              <Icon name="user" className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-[#172235]">Sign in to your account</span>
              <span className="mt-0.5 block text-xs text-[#667085]">Sync your data and manage account settings</span>
            </span>
            <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#667085]" />
          </Link>
        )}
      </SettingsSection>

      <SettingsSection title="ABOUT">
        <SettingsRow
          icon="info"
          title="About StudentHub"
          detail="Version, features, beta and open source"
          onClick={() => openPage('about')}
        />
        <SettingsRow
          icon="sparkles"
          title="What's new"
          detail="Latest changes in this version"
          onClick={() => openPage('whatsNew')}
        />
      </SettingsSection>

      <SettingsSection title="SUPPORT & LEGAL">
        <SettingsRow
          icon="contact"
          title="Contact"
          detail="Questions, feedback, or report a problem"
          onClick={() => openPage('contact')}
        />
        <SettingsRow
          icon="terms"
          title="Terms & Conditions"
          detail="Service terms and educational use"
          onClick={() => openPage('terms')}
        />
        <SettingsRow
          icon="privacy"
          title="Privacy Policy"
          detail="Data, accounts, and privacy choices"
          onClick={() => openPage('privacy')}
        />
      </SettingsSection>

      {user && confirmingLogout && !loggingOut && (
        <p className="text-center text-sm text-[#667085]">{logoutWarning}</p>
      )}
      {user && (
        <button
          type="button"
          onClick={() => void handleLogout()}
          disabled={loggingOut}
          className="w-full rounded-full border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loggingOut ? 'Signing out…' : confirmingLogout ? 'Confirm sign out' : 'Sign out'}
        </button>
      )}
      {user && confirmingLogout && !loggingOut && (
        <button
          type="button"
          onClick={() => setConfirmingLogout(false)}
          className="w-full rounded-full border border-[#d8dde3] bg-white px-4 py-2.5 text-sm font-semibold text-[#172235]"
        >
          Cancel
        </button>
      )}
    </main>
  );
}
