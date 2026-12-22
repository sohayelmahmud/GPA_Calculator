import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AuthUser } from '@shared/types';
import TurnstileWidget from '@/components/shared/TurnstileWidget';
import { BackButton, Card, Icon } from '../shared';
import { emailError as validateEmail, firstErrorField, otpError, passwordError as validatePassword, type FieldErrors } from '@shared/fieldValidation';
import { FieldError, focusFirstInvalid, invalidFieldClass, invalidProps } from '../shared/FieldError';
import { clearDeletedAccountCaches } from '@/lib/activeAccount';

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
            <Icon name="eye-off" className="h-4 w-4" />
          ) : (
            <Icon name="eye" className="h-4 w-4" />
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
  const [emailPassword, setEmailPassword] = useState('');
  const [currentEmailOtp, setCurrentEmailOtp] = useState('');
  const [currentEmailCodeSent, setCurrentEmailCodeSent] = useState(false);
  const [setPasswordOtp, setSetPasswordOtp] = useState('');
  const [setPasswordCodeSent, setSetPasswordCodeSent] = useState(false);
  const [deleteOtp, setDeleteOtp] = useState('');
  const [deleteCodeSent, setDeleteCodeSent] = useState(false);
  const [confirmingDeletion, setConfirmingDeletion] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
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

  // Re-authentication OTP for sensitive actions on accounts without
  // a password (Google-only). Backend contract:
  // POST /api/auth/send-otp { email, purpose, turnstileToken } with
  // purpose 'set-password' | 'delete-account' |
  // 'confirm-email-change', code sent to the current account email;
  // the action endpoint then takes that code ({ otp }, or
  // { currentEmailOtp } for an email change, whose { otp } proves
  // the NEW address instead).
  const sendPurposeOtp = async (purpose: 'set-password' | 'delete-account' | 'confirm-email-change'): Promise<boolean> => {
    if (!user.email) throw new Error('No email address is associated with this account.');
    if (hasSiteKey && !turnstileToken) {
      throw new Error('Complete the security check before requesting a code.');
    }
    try {
      const response = await fetch('/api/auth/send-otp', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, purpose, turnstileToken }),
      });
      const result = await readApiResult<{ ok?: boolean } & ApiResult>(response);
      if (!result.ok) throw new Error('The verification code could not be sent.');
      return true;
    } finally {
      if (hasSiteKey) resetTurnstile();
    }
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
    if (showErrors({
      newEmail: validateEmail(newEmail),
      emailOtp: otpError(emailOtp),
      emailPassword: user.hasPassword && !emailPassword ? 'Enter your current password to change your email.' : '',
      currentEmailOtp: !user.hasPassword ? otpError(currentEmailOtp) : '',
    }, ['newEmail', 'emailOtp', 'emailPassword', 'currentEmailOtp'], event.currentTarget)) return;

    setEmailBusy(true);
    try {
      const response = await fetch('/api/auth/email', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        // Re-authentication: current password, or — Google-only —
        // a 'confirm-email-change' code sent to the CURRENT
        // address, plus the OTP to the new address either way.
        body: JSON.stringify({
          email: newEmail.trim().toLowerCase(),
          otp: emailOtp,
          ...(user.hasPassword ? { currentPassword: emailPassword } : { currentEmailOtp }),
        }),
      });
      const result = await readApiResult<{ ok?: boolean; user?: AuthUser } & ApiResult>(response);
      if (!result.ok || !result.user) throw new Error('The server did not update your email address.');
      onUserUpdated(result.user);
      setNewEmail('');
      setEmailOtp('');
      setEmailPassword('');
      setCurrentEmailOtp('');
      setCurrentEmailCodeSent(false);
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
      setPasswordOtp: !user.hasPassword ? otpError(setPasswordOtp) : '',
      newPassword: validatePassword(newPassword, PASSWORD_MIN_LENGTH),
      confirmPassword: !confirmPassword ? 'Please confirm your new password.' : newPassword !== confirmPassword ? 'New password and confirmation do not match.' : '',
    }, ['currentPassword', 'setPasswordOtp', 'newPassword', 'confirmPassword'], event.currentTarget)) return;

    setPasswordBusy(true);
    try {
      const response = await fetch(user.hasPassword ? '/api/auth/password' : '/api/auth/set-password', {
        method: user.hasPassword ? 'PUT' : 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          user.hasPassword
            ? { currentPassword, newPassword }
            // Google-only set-password re-authenticates with an OTP
            // to the account email, never session alone.
            : { newPassword, otp: setPasswordOtp },
        ),
      });
      const result = await readApiResult<{ ok?: boolean } & ApiResult>(response);
      if (!result.ok) throw new Error('The password could not be updated.');

      if (!user.hasPassword) onUserUpdated({ ...user, hasPassword: true });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSetPasswordOtp('');
      setSetPasswordCodeSent(false);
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
      deleteOtp: !user.hasPassword ? otpError(deleteOtp) : '',
    }, ['deleteConfirmation', 'deletePassword', 'deleteOtp'], event.currentTarget)) return;

    setDeletingAccount(true);
    try {
      const response = await fetch('/api/account', {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        // Re-authentication: current password, or an OTP to the
        // account email for Google-only accounts.
        body: JSON.stringify(user.hasPassword
          ? { currentPassword }
          : { otp: deleteOtp }),
      });
      const result = await readApiResult<{ ok?: boolean } & ApiResult>(response);
      if (!result.ok) throw new Error('The account could not be deleted.');
      // Deleted, not logged out: purge this account's scoped
      // caches/queues too, then the logout flow leaves clean guest.
      clearDeletedAccountCaches(user.id);
      onAccountDeleted();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Unable to delete your account.');
      setDeletingAccount(false);
    }
  };

  // Moved from the legacy /profile page (now redirected here).
  const handleExport = async () => {
    setExporting(true);
    setExportError('');
    try {
      const response = await fetch('/api/export', { credentials: 'include' });
      if (!response.ok) throw new Error('Unable to export data');
      const exportedData: unknown = await response.json();
      const blob = new Blob([JSON.stringify(exportedData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'gpa-data.json';
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Unable to export data');
    } finally {
      setExporting(false);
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
                setCurrentEmailCodeSent(false);
                setCurrentEmailOtp('');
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
          {emailCodeSent && user.hasPassword && (
            <PasswordField
              label="Current Password"
              autoComplete="current-password"
              value={emailPassword}
              field="emailPassword"
              error={fieldErrors.emailPassword}
              onChange={(v) => { setEmailPassword(v); clearError('emailPassword'); }}
            />
          )}
          {emailCodeSent && !user.hasPassword && (
            <div className="space-y-2">
              <p className="text-xs leading-relaxed text-[#475467]">
                For your security, changing your email also needs a verification code sent to your current address, {user.email || 'your account email'}.
              </p>
              {currentEmailCodeSent && (
                <label className="block text-xs font-medium text-[#475467]">
                  6-digit code sent to your current email
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={currentEmailOtp}
                    {...invalidProps('currentEmailOtp', fieldErrors.currentEmailOtp)}
                    onChange={(event) => { setCurrentEmailOtp(event.target.value.replace(/\D/g, '').slice(0, 6)); clearError('currentEmailOtp'); }}
                    className={`mt-1 block w-full rounded-md border border-[#e5e7eb] bg-white px-3 py-2 text-sm tracking-widest text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.currentEmailOtp ? invalidFieldClass : ''}`}
                  />
                  <FieldError id="currentEmailOtp-error" message={fieldErrors.currentEmailOtp} />
                </label>
              )}
              <button
                type="button"
                disabled={emailBusy || (hasSiteKey && !turnstileToken)}
                onClick={() => {
                  setEmailError('');
                  setEmailBusy(true);
                  void sendPurposeOtp('confirm-email-change')
                    .then(() => { setCurrentEmailCodeSent(true); setEmailMessage('A verification code was sent to your current email address.'); })
                    .catch((error: unknown) => setEmailError(error instanceof Error ? error.message : 'Unable to send the verification code.'))
                    .finally(() => setEmailBusy(false));
                }}
                className="rounded-full border border-[#dce4f2] bg-[#eef2fa] px-3.5 py-2 text-xs font-semibold text-[#16336d] hover:bg-[#e6ecf7] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {currentEmailCodeSent ? 'Resend current-email code' : 'Send code to current email'}
              </button>
            </div>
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
                  setCurrentEmailCodeSent(false);
                  setCurrentEmailOtp('');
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
          {!user.hasPassword && (
            <div className="space-y-2">
              <p className="text-xs leading-relaxed text-[#475467]">
                For your security, setting a password needs a verification code sent to {user.email || 'your account email'}.
              </p>
              {setPasswordCodeSent ? (
                <label className="block text-xs font-medium text-[#475467]">
                  6-digit verification code
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={setPasswordOtp}
                    {...invalidProps('setPasswordOtp', fieldErrors.setPasswordOtp)}
                    onChange={(event) => { setSetPasswordOtp(event.target.value.replace(/\D/g, '').slice(0, 6)); clearError('setPasswordOtp'); }}
                    className={`mt-1 block w-full rounded-md border border-[#e5e7eb] bg-white px-3 py-2 text-sm tracking-widest text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.setPasswordOtp ? invalidFieldClass : ''}`}
                  />
                  <FieldError id="setPasswordOtp-error" message={fieldErrors.setPasswordOtp} />
                </label>
              ) : null}
              <button
                type="button"
                disabled={passwordBusy || (hasSiteKey && !turnstileToken)}
                onClick={() => {
                  setPasswordError('');
                  setPasswordBusy(true);
                  void sendPurposeOtp('set-password')
                    .then(() => { setSetPasswordCodeSent(true); setPasswordMessage('A verification code was sent to your account email.'); })
                    .catch((error: unknown) => setPasswordError(error instanceof Error ? error.message : 'Unable to send the verification code.'))
                    .finally(() => setPasswordBusy(false));
                }}
                className="rounded-full border border-[#dce4f2] bg-[#eef2fa] px-3.5 py-2 text-xs font-semibold text-[#16336d] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {setPasswordCodeSent ? 'Resend code' : 'Send verification code'}
              </button>
              {hasSiteKey && <TurnstileWidget key={`setpw-${widgetKey}`} onVerify={handleVerify} onExpire={handleExpire} />}
            </div>
          )}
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

      <SettingsGroup label="YOUR DATA">
        <h2 className="text-sm font-semibold text-[#172235]">Export data</h2>
        <p className="mt-1 text-xs leading-relaxed text-[#667085]">
          Download a JSON copy of your account data.
        </p>
        {exportError && <p role="alert" className="mt-2 text-xs text-red-700">{exportError}</p>}
        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleExport()}
          className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#dce4f2] bg-[#eef2fa] px-3.5 py-2 text-xs font-semibold text-[#16336d] hover:bg-[#e6ecf7] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Icon name="download" className="h-4 w-4" />
          {exporting ? 'Exporting…' : 'Export data'}
        </button>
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
            {!user.hasPassword && (
              <div className="space-y-2">
                <p className="text-xs leading-relaxed text-[#475467]">
                  For your security, deleting needs a verification code sent to {user.email || 'your account email'}.
                </p>
                {deleteCodeSent && (
                  <label className="block text-xs font-medium text-[#475467]">
                    6-digit verification code
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={deleteOtp}
                      {...invalidProps('deleteOtp', fieldErrors.deleteOtp)}
                      onChange={(event) => { setDeleteOtp(event.target.value.replace(/\D/g, '').slice(0, 6)); clearError('deleteOtp'); }}
                      className={`mt-1 block w-full rounded-md border border-red-200 bg-white px-3 py-2 text-sm tracking-widest text-[#1d2939] focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500 ${fieldErrors.deleteOtp ? invalidFieldClass : ''}`}
                    />
                    <FieldError id="deleteOtp-error" message={fieldErrors.deleteOtp} />
                  </label>
                )}
                <button
                  type="button"
                  disabled={deletingAccount || (hasSiteKey && !turnstileToken)}
                  onClick={() => {
                    setDeleteError('');
                    void sendPurposeOtp('delete-account')
                      .then(() => setDeleteCodeSent(true))
                      .catch((error: unknown) => setDeleteError(error instanceof Error ? error.message : 'Unable to send the verification code.'));
                  }}
                  className="rounded-full border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {deleteCodeSent ? 'Resend code' : 'Send verification code'}
                </button>
                {hasSiteKey && <TurnstileWidget key={`delete-${widgetKey}`} onVerify={handleVerify} onExpire={handleExpire} />}
              </div>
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
