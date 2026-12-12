import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { AppData, AuthUser, GradeScaleEntry } from '@shared/types';
import { BackButton, Card, Icon } from '../shared';
import AccountSecurityView from './AccountSecurityView';
import ContactView from './ContactView';
import GradeScaleView from './GradeScaleView';
import PrivacyView from './PrivacyView';
import TermsView from './TermsView';

export type SettingsPage = 'menu' | 'gradeScale' | 'accountSecurity' | 'contact' | 'terms' | 'privacy';

type SettingsRowProps = {
  icon: string;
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
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#eef2fa] text-[#16336d]">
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
}: Props) {
  const [page, setPage] = useState(initialPage);
  const [loggingOut, setLoggingOut] = useState(false);
  const navigate = useNavigate();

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
    const message = queuedEdits > 0
      ? `You have ${queuedEdits} unsaved change${queuedEdits === 1 ? '' : 's'} waiting to sync. Sign out and discard ${queuedEdits === 1 ? 'it' : 'them'}?`
      : 'Sign out of StudentHub?';
    if (!confirm(message)) return;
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
      alert('Sign out failed. You are still signed in — check your connection and try again.');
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
        onBack={() => setPage('menu')}
      />
    );
  }
  if (page === 'accountSecurity' && user) {
    return (
      <AccountSecurityView
        user={user}
        onUserUpdated={onUserUpdated}
        onAccountDeleted={onLogout}
        onBack={() => setPage('menu')}
      />
    );
  }
  if (page === 'contact') {
    return <ContactView user={user} onBack={() => setPage('menu')} />;
  }
  if (page === 'terms') {
    return <TermsView onBack={() => setPage('menu')} onContact={() => setPage('contact')} />;
  }
  if (page === 'privacy') {
    return (
      <PrivacyView
        onBack={() => setPage('menu')}
        onContact={() => setPage('contact')}
        onProfile={() => navigate('/profile')}
      />
    );
  }

  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to You" />
        <div>
          <h1 className="text-xl font-semibold tracking-[-0.03em] text-[#172235]">Settings</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Preferences, support, and account access.</p>
        </div>
      </header>

      <SettingsSection title="APP">
        <SettingsRow
          icon="sliders"
          title="Grade Scale"
          detail="Marks grading and letter-grade thresholds"
          onClick={() => setPage('gradeScale')}
        />
      </SettingsSection>

      <SettingsSection title="ACCOUNT">
        {user ? (
          <>
            <SettingsRow
              icon="user"
              title="Account & security"
              detail={`${user.email || 'Email not provided'} · Name, email & password`}
              onClick={() => setPage('accountSecurity')}
            />
            <div className="flex items-center gap-3 px-3 py-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#f3f4f1] text-[#5e6876]">
                <Icon name="mail" className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-[#172235]">Signed in</span>
                <span className="mt-0.5 block truncate text-xs text-[#667085]">
                  {user.email || 'Email not provided'}
                </span>
              </span>
              <span className="rounded-md bg-emerald-50 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                Active
              </span>
            </div>
          </>
        ) : (
          <Link
            to="/auth"
            className="flex items-center gap-3 px-3 py-2.5 transition hover:bg-[#f7f8f5]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#eef2fa] text-[#16336d]">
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

      <SettingsSection title="SUPPORT & LEGAL">
        <SettingsRow
          icon="arrow"
          title="Contact"
          detail="Questions, feedback, or report a problem"
          onClick={() => setPage('contact')}
        />
        <SettingsRow
          icon="book"
          title="Terms & Conditions"
          detail="Service terms and educational use"
          onClick={() => setPage('terms')}
        />
        <SettingsRow
          icon="book"
          title="Privacy Policy"
          detail="Data, accounts, and privacy choices"
          onClick={() => setPage('privacy')}
        />
      </SettingsSection>

      {user && (
        <button
          type="button"
          onClick={() => void handleLogout()}
          disabled={loggingOut}
          className="w-full rounded-lg border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loggingOut ? 'Signing out…' : 'Sign out'}
        </button>
      )}
    </main>
  );
}
