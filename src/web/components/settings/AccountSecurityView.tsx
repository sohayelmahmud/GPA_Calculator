import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AuthUser } from '@shared/types';
import TurnstileWidget from '@/components/shared/TurnstileWidget';
import { BackButton, Card } from '../shared';
import { emailError as validateEmail, firstErrorField, otpError, passwordError as validatePassword, type FieldErrors } from '@shared/fieldValidation';
import { FieldError, focusFirstInvalid, invalidFieldClass, invalidProps } from '../shared/FieldError';

const PASSWORD_MIN_LENGTH = 8;

type Props = {
  user: AuthUser;
  onUserUpdated: (updated: AuthUser) => void;
  onAccountDeleted: () => void;
  onBack: () => void;
};

type ApiResult = {
  error?: string;
};

async function readApiResult<T extends ApiResult>(response: Response): Promise<T> {
  const result = await response.json().catch(() => null) as T | null;
  if (!response.ok || !result) {
    throw new Error(result?.error || 'The account request failed. Please try again.');
  }
  if (result.error) throw new Error(result.error);
  return result;
}

function SettingsGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h2 className="px-1 text-[10px] font-semibold tracking-[0.14em] text-[#667085]">{label}</h2>
      <Card primary>{children}</Card>
    </section>
  );
}

function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  field,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  field?: string;
  error?: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <label className="block text-xs font-medium text-[#475467]">
      {label}
      <span className="relative mt-1 block">
        <input
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          maxLength={128}
          value={value}
          {...(field ? invalidProps(field, error) : {})}
          onChange={(event) => onChange(event.target.value)}
          className={`block w-full rounded-md border border-[#e5e7eb] bg-white px-3 py-2 pr-10 text-sm text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${error ? invalidFieldClass : ''}`}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-md text-[#667085] hover:text-[#16336d]"
        >
          {visible ? (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.2A10.7 10.7 0 0112 5c4.5 0 8.3 2.9 9.5 7a10.5 10.5 0 01-3 4.5M6.2 6.2A10.5 10.5 0 002.5 12c.5 1.7 1.6 3.2 3.2 4.5A10 10 0 0012 19c.8 0 1.5-.1 2.2-.3" />
            </svg>
          ) : (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.5 12s3.2-7 9.5-7 9.5 7 9.5 7-3.2 7-9.5 7-9.5-7-9.5-7Z" />
              <circle cx="12" cy="12" r="2.5" />
            </svg>
          )}
        </button>
      </span>
      {field && <FieldError id={`${field}-error`} message={error} />}
    </label>
  );
}

export default function AccountSecurityView({ user, onUserUpdated, onAccountDeleted, onBack }: Props) {
  const [name, setName] = useState(user.name);
  const [savingName, setSavingName] = useState(false);
  const [nameMessage, setNameMessage] = useState('');
  const [nameError, setNameError] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMessage, setEmailMessage] = useState('');
  const [emailError, setEmailError] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [confirmingDeletion, setConfirmingDeletion] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [widgetKey, setWidgetKey] = useState(0);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const clearError = (field: string) => setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: '' } : prev));
  const showErrors = (errors: FieldErrors, order: string[], container?: HTMLElement | null) => {
    setFieldErrors((prev) => ({ ...prev, ...errors }));
    const first = firstErrorField(errors, order);
    if (first) requestAnimationFrame(() => focusFirstInvalid(container ?? document.body));
    return Boolean(first);
  };
  const hasSiteKey = Boolean(import.meta.env.VITE_TURNSTILE_SITE_KEY);

  useEffect(() => {
    setName(user.name);
  }, [user.name]);

  const handleVerify = useCallback((token: string) => setTurnstileToken(token), []);
  const handleExpire = useCallback(() => setTurnstileToken(''), []);
  const resetTurnstile = () => {
    setTurnstileToken('');
    setWidgetKey((current) => current + 1);
  };

  const saveName = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNameMessage('');
    setNameError('');
    const trimmedName = name.trim();
    if (showErrors({ name: trimmedName ? '' : 'Please enter your name.' }, ['name'], event.currentTarget)) return;

    setSavingName(true);
    try {
      const response = await fetch('/api/auth/profile', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmedName }),
      });
      const result = await readApiResult<{ user?: AuthUser } & ApiResult>(response);
      if (!result.user) throw new Error('The server did not return the updated account.');
      onUserUpdated(result.user);
      setNameMessage('Name updated.');
    } catch (error) {
      setNameError(error instanceof Error ? error.message : 'Unable to update name.');
    } finally {
      setSavingName(false);
    }
  };

  const sendEmailOtp = async () => {
    setEmailMessage('');
    setEmailError('');
    if (showErrors({ newEmail: validateEmail(newEmail) }, ['newEmail'], emailInputRef.current?.closest('form'))) return;
    if (hasSiteKey && !turnstileToken) {
      setEmailError('Complete the security check before requesting a code.');
      return;
    }

    setEmailBusy(true);
    try {
      const response = await fetch('/api/auth/send-otp', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: newEmail.trim().toLowerCase(),
          purpose: 'change-email',
          turnstileToken,
        }),
      });
      const result = await readApiResult<{ ok?: boolean } & ApiResult>(response);
      if (!result.ok) throw new Error('The verification code could not be sent.');
      setEmailCodeSent(true);
      setEmailMessage(`A verification code was sent to ${newEmail.trim()}.`);
    } catch (error) {
      setEmailError(error instanceof Error ? error.message : 'Unable to send the verification code.');
    } finally {
      setEmailBusy(false);
      if (hasSiteKey) resetTurnstile();
    }
  };

  const submitEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setEmailMessage('');
    setEmailError('');

    if (!emailCodeSent) {
      await sendEmailOtp();
      return;
    }
    if (showErrors({ newEmail: validateEmail(newEmail), emailOtp: otpError(emailOtp) }, ['newEmail', 'emailOtp'], event.currentTarget)) return;

    setEmailBusy(true);
    try {
      const response = await fetch('/api/auth/email', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newEmail.trim().toLowerCase(), otp: emailOtp }),
      });
      const result = await readApiResult<{ ok?: boolean; user?: AuthUser } & ApiResult>(response);
      if (!result.ok || !result.user) throw new Error('The server did not update your email address.');
      onUserUpdated(result.user);
      setNewEmail('');
      setEmailOtp('');
      setEmailCodeSent(false);
      setEmailMessage('Email address updated and verified.');
    } catch (error) {
      setEmailError(error instanceof Error ? error.message : 'Unable to update email.');
    } finally {
      setEmailBusy(false);
    }
  };

  const savePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordMessage('');
    setPasswordError('');

    if (showErrors({
      currentPassword: user.hasPassword && !currentPassword ? 'Enter your current password.' : '',
      newPassword: validatePassword(newPassword, PASSWORD_MIN_LENGTH),
      confirmPassword: !confirmPassword ? 'Please confirm your new password.' : newPassword !== confirmPassword ? 'New password and confirmation do not match.' : '',
    }, ['currentPassword', 'newPassword', 'confirmPassword'], event.currentTarget)) return;

    setPasswordBusy(true);
    try {
      const response = await fetch(user.hasPassword ? '/api/auth/password' : '/api/auth/set-password', {
        method: user.hasPassword ? 'PUT' : 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          user.hasPassword
            ? { currentPassword, newPassword }
            : { newPassword },
        ),
      });
      const result = await readApiResult<{ ok?: boolean } & ApiResult>(response);
      if (!result.ok) throw new Error('The password could not be updated.');

      if (!user.hasPassword) onUserUpdated({ ...user, hasPassword: true });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage(user.hasPassword ? 'Password changed.' : 'Password set successfully.');
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : 'Unable to update password.');
    } finally {
      setPasswordBusy(false);
    }
  };

  const deleteAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setDeleteError('');
    if (showErrors({
      deleteConfirmation: deleteConfirmation !== 'DELETE' ? 'Type DELETE to confirm account removal.' : '',
      deletePassword: user.hasPassword && !currentPassword ? 'Enter your current password.' : '',
    }, ['deleteConfirmation', 'deletePassword'], event.currentTarget)) return;

    setDeletingAccount(true);
    try {
      const response = await fetch('/api/account', {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword }),
      });
      const result = await readApiResult<{ ok?: boolean } & ApiResult>(response);
      if (!result.ok) throw new Error('The account could not be deleted.');
      onAccountDeleted();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Unable to delete your account.');
      setDeletingAccount(false);
    }
  };

  const nameChanged = name.trim() !== user.name.trim();

  return (
    <main className="space-y-4">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to settings" />
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">Account &amp; security</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Manage your profile and sign-in details.</p>
        </div>
      </header>

      <SettingsGroup label="PROFILE">
        <form noValidate onSubmit={saveName} className="space-y-3">
          <label className="block text-xs font-medium text-[#475467]">
            Full Name
            <input
              type="text"
              maxLength={100}
              value={name}
              {...invalidProps('name', fieldErrors.name)}
              onChange={(event) => { setName(event.target.value); clearError('name'); }}
              className={`mt-1 block w-full rounded-md border border-[#e5e7eb] px-3 py-2 text-sm text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.name ? invalidFieldClass : ''}`}
            />
            <FieldError id="name-error" message={fieldErrors.name} />
          </label>
          {nameError && <p role="alert" className="text-xs text-red-700">{nameError}</p>}
          {nameMessage && <p role="status" className="text-xs text-emerald-700">{nameMessage}</p>}
          <button
            type="submit"
            disabled={savingName || !nameChanged}
            className="rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {savingName ? 'Saving…' : 'Save Name'}
          </button>
        </form>
      </SettingsGroup>

      <SettingsGroup label="EMAIL ADDRESS">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 break-all text-sm font-medium text-[#172235]">
            {user.email || 'No email address associated'}
          </p>
          {user.email && (
            <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800">
              Verified
            </span>
          )}
        </div>
        <form noValidate onSubmit={(event) => void submitEmail(event)} className="mt-3 space-y-3">
          <label className="block text-xs font-medium text-[#475467]">
            New email address
            <input
              ref={emailInputRef}
              type="email"
              maxLength={254}
              value={newEmail}
              {...invalidProps('newEmail', fieldErrors.newEmail)}
              onChange={(event) => {
                setNewEmail(event.target.value);
                clearError('newEmail');
                setEmailCodeSent(false);
                setEmailOtp('');
              }}
              className={`mt-1 block w-full rounded-md border border-[#e5e7eb] px-3 py-2 text-sm text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.newEmail ? invalidFieldClass : ''}`}
            />
            <FieldError id="newEmail-error" message={fieldErrors.newEmail} />
          </label>
          {emailCodeSent && (
            <label className="block text-xs font-medium text-[#475467]">
              6-digit verification code
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={emailOtp}
                {...invalidProps('emailOtp', fieldErrors.emailOtp)}
                onChange={(event) => { setEmailOtp(event.target.value.replace(/\D/g, '').slice(0, 6)); clearError('emailOtp'); }}
                className={`mt-1 block w-full rounded-md border border-[#e5e7eb] px-3 py-2 text-sm tracking-widest text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.emailOtp ? invalidFieldClass : ''}`}
              />
              <FieldError id="emailOtp-error" message={fieldErrors.emailOtp} />
            </label>
          )}
          {hasSiteKey && <TurnstileWidget key={widgetKey} onVerify={handleVerify} onExpire={handleExpire} />}
          {emailError && <p role="alert" className="text-xs text-red-700">{emailError}</p>}
          {emailMessage && <p role="status" className="text-xs text-emerald-700">{emailMessage}</p>}
          {emailCodeSent ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEmailCodeSent(false);
                  setEmailOtp('');
                  setEmailMessage('');
                  setEmailError('');
                }}
                className="rounded-full border border-[#e5e7eb] bg-white px-3.5 py-2 text-xs font-semibold text-[#344054] hover:bg-[#f7f8f5]"
              >
                Edit email
              </button>
              <button
                type="button"
                onClick={() => void sendEmailOtp()}
                disabled={emailBusy || (hasSiteKey && !turnstileToken)}
                className="rounded-full border border-[#dce4f2] bg-[#eef2fa] px-3.5 py-2 text-xs font-semibold text-[#16336d] hover:bg-[#e6ecf7] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Resend OTP
              </button>
              <button
                type="submit"
                disabled={emailBusy}
                className="rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {emailBusy ? 'Please wait…' : 'Verify & Update Email'}
              </button>
            </div>
          ) : (
            <button
              type="submit"
              disabled={emailBusy || (hasSiteKey && !turnstileToken)}
              className="rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {emailBusy ? 'Sending…' : 'Send OTP'}
            </button>
          )}
        </form>
      </SettingsGroup>

      <SettingsGroup label="PASSWORD">
        {!user.hasPassword && (
          <p className="empty-state mb-3 rounded-lg bg-[#f7f8f5] px-3 py-2.5 text-xs leading-relaxed text-[#475467]">
            Your account uses Google Sign-In. Set a password below so you can also sign in with your email and password.
          </p>
        )}
        <form noValidate onSubmit={(event) => void savePassword(event)} className="space-y-3">
          {user.hasPassword && (
            <PasswordField
              label="Current Password"
              autoComplete="current-password"
              value={currentPassword}
              field="currentPassword"
              error={fieldErrors.currentPassword}
              onChange={(v) => { setCurrentPassword(v); clearError('currentPassword'); }}
            />
          )}
          <PasswordField
            label="New Password"
            autoComplete="new-password"
            value={newPassword}
            field="newPassword"
            error={fieldErrors.newPassword}
            onChange={(v) => { setNewPassword(v); clearError('newPassword'); }}
          />
          <PasswordField
            label="Confirm New Password"
            autoComplete="new-password"
            value={confirmPassword}
            field="confirmPassword"
            error={fieldErrors.confirmPassword}
            onChange={(v) => { setConfirmPassword(v); clearError('confirmPassword'); }}
          />
          {passwordError && <p role="alert" className="text-xs text-red-700">{passwordError}</p>}
          {passwordMessage && <p role="status" className="text-xs text-emerald-700">{passwordMessage}</p>}
          <button
            type="submit"
            disabled={passwordBusy}
            className="rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {passwordBusy ? 'Saving…' : user.hasPassword ? 'Change Password' : 'Set Password'}
          </button>
        </form>
      </SettingsGroup>

      <SettingsGroup label="DANGER ZONE">
        <h2 className="text-sm font-semibold text-[#9b1c1c]">Delete account</h2>
        <p className="mt-1 text-xs leading-relaxed text-[#667085]">
          Permanently delete your account, GPA data, timetable changes, and sign-in sessions.
        </p>
        {!confirmingDeletion ? (
          <button
            type="button"
            onClick={() => setConfirmingDeletion(true)}
            className="mt-3 rounded-full border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50"
          >
            Delete account
          </button>
        ) : (
          <form noValidate onSubmit={(event) => void deleteAccount(event)} className="mt-3 space-y-3">
            <p className="text-xs font-medium text-red-800">
              This action cannot be undone. Type DELETE to confirm.
            </p>
            <label className="block text-xs font-medium text-[#475467]">
              Confirmation
              <input
                type="text"
                autoComplete="off"
                value={deleteConfirmation}
                {...invalidProps('deleteConfirmation', fieldErrors.deleteConfirmation)}
                onChange={(event) => { setDeleteConfirmation(event.target.value); clearError('deleteConfirmation'); }}
                className={`mt-1 block w-full rounded-md border border-red-200 px-3 py-2 text-sm text-[#1d2939] focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500 ${fieldErrors.deleteConfirmation ? invalidFieldClass : ''}`}
              />
              <FieldError id="deleteConfirmation-error" message={fieldErrors.deleteConfirmation} />
            </label>
            {user.hasPassword && (
              <PasswordField
                label="Current Password"
                autoComplete="current-password"
                value={currentPassword}
                field="deletePassword"
                error={fieldErrors.deletePassword}
                onChange={(v) => { setCurrentPassword(v); clearError('deletePassword'); }}
              />
            )}
            {deleteError && <p role="alert" className="text-xs text-red-700">{deleteError}</p>}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmingDeletion(false);
                  setDeleteConfirmation('');
                  setDeleteError('');
                }}
                disabled={deletingAccount}
                className="rounded-full border border-[#e5e7eb] bg-white px-3.5 py-2 text-xs font-semibold text-[#344054] hover:bg-[#f7f8f5] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deletingAccount}
                className="rounded-full bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingAccount ? 'Deleting…' : 'Permanently delete account'}
              </button>
            </div>
          </form>
        )}
      </SettingsGroup>
    </main>
  );
}
