import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { AppData } from '@shared/types';
import type { AuthUser } from '@/pages/Auth';
import { confirmDialog, promptDialog } from '../shared/ConfirmDialog';
import TurnstileWidget from '../shared/TurnstileWidget';
import { firstErrorField, passwordError as validatePassword, type FieldErrors } from '@shared/fieldValidation';
import { FieldError, focusFirstInvalid, invalidFieldClass, invalidProps } from '../shared/FieldError';
import { clearDeletedAccountCaches } from '@/lib/activeAccount';

interface Props {
  data: AppData;
  resetData: () => void;
  user: AuthUser | null;
  onUserUpdate?: (user: AuthUser) => void;
  onLogout: () => void;
}

export default function Profile({
  data,
  resetData,
  user,
  onUserUpdate,
  onLogout,
}: Props) {
  const [displayName, setDisplayName] = useState(user?.name ?? '');
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(user?.name ?? '');
  const [nameSaving, setNameSaving] = useState(false);
  const [nameError, setNameError] = useState('');
  const [nameSaved, setNameSaved] = useState(false);

  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [passwordError, setPasswordError] = useState('');
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // Google-only delete re-authenticates with a 'delete-account'
  // code; requesting it needs Turnstile, same as AccountSecurity.
  const [turnstileToken, setTurnstileToken] = useState('');
  const [widgetKey, setWidgetKey] = useState(0);
  const hasSiteKey = Boolean(import.meta.env.VITE_TURNSTILE_SITE_KEY);
  const clearError = (field: string) => setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: '' } : prev));

  useEffect(() => {
    if (user) {
      setDisplayName(user.name);
      setNameInput(user.name);
    }
  }, [user]);

  const handleNameSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user) return;

    const trimmed = nameInput.trim();
    if (!trimmed) {
      setFieldErrors({ name: 'Please enter your name.' });
      requestAnimationFrame(() => focusFirstInvalid(event.currentTarget));
      return;
    }

    setNameSaving(true);
    setNameError('');
    setNameSaved(false);
    try {
      const response = await fetch('/api/auth/profile', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const result = (await response.json().catch(() => null)) as {
        user?: AuthUser;
        error?: string;
      } | null;
      if (!response.ok || !result?.user) {
        throw new Error(result?.error || 'Unable to update name');
      }

      setDisplayName(result.user.name);
      setEditingName(false);
      setNameSaved(true);
      onUserUpdate?.(result.user);
    } catch (err) {
      setNameError(err instanceof Error ? err.message : 'Unable to update name');
    } finally {
      setNameSaving(false);
    }
  };

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordSaved(false);
    setPasswordError('');

    const errors: FieldErrors = {
      currentPassword: passwordForm.currentPassword ? '' : 'Enter your current password.',
      newPassword: validatePassword(passwordForm.newPassword),
      confirmPassword: !passwordForm.confirmPassword ? 'Please confirm your new password.' : passwordForm.newPassword !== passwordForm.confirmPassword ? 'New password and confirmation do not match.' : '',
    };
    setFieldErrors(errors);
    if (firstErrorField(errors, ['currentPassword', 'newPassword', 'confirmPassword'])) {
      requestAnimationFrame(() => focusFirstInvalid(event.currentTarget));
      return;
    }

    setPasswordSubmitting(true);
    try {
      const response = await fetch('/api/auth/password', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: passwordForm.currentPassword,
          newPassword: passwordForm.newPassword,
        }),
      });
      const result = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error || 'Unable to update password');

      setPasswordSaved(true);
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (requestError) {
      setPasswordError(requestError instanceof Error ? requestError.message : 'Unable to update password');
    } finally {
      setPasswordSubmitting(false);
    }
  };

  const handleExport = async () => {
    try {
      let exportedData: unknown;
      if (user) {
        const response = await fetch('/api/export', { credentials: 'include' });
        if (!response.ok) throw new Error('Unable to export data');
        exportedData = await response.json();
      } else {
        exportedData = {
          exportedAt: new Date().toISOString(),
          mode: 'guest',
          ...data,
        };
      }
      const blob = new Blob([JSON.stringify(exportedData, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'gpa-data.json';
      link.click();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setPasswordError(requestError instanceof Error ? requestError.message : 'Unable to export data');
    }
  };

  const handleDeleteAccount = async () => {
    if (!(await confirmDialog('Delete your account and all saved data? This cannot be undone.', { title: 'Delete account', confirmLabel: 'Delete', danger: true }))) return;
    // Re-authentication: current password, or — Google-only — a
    // 'delete-account' code sent to the account email. A session
    // alone (or an empty password) is rejected by the backend.
    let proof: { currentPassword: string } | { otp: string };
    if (user?.hasPassword) {
      const currentPassword = (await promptDialog('Enter your current password to delete your account.', { title: 'Confirm password', confirmLabel: 'Delete', danger: true, password: true })) ?? '';
      if (!currentPassword) return;
      proof = { currentPassword };
    } else {
      if (!user?.email) {
        setPasswordError('No email address is associated with this account.');
        return;
      }
      if (hasSiteKey && !turnstileToken) {
        setPasswordError('Complete the security check below before deleting your account.');
        return;
      }
      try {
        const sendResponse = await fetch('/api/auth/send-otp', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: user.email, purpose: 'delete-account', turnstileToken }),
        });
        const sendResult = (await sendResponse.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (!sendResponse.ok || !sendResult?.ok) {
          throw new Error(sendResult?.error || 'Unable to send the verification code');
        }
      } catch (requestError) {
        setPasswordError(requestError instanceof Error ? requestError.message : 'Unable to send the verification code');
        return;
      } finally {
        if (hasSiteKey) {
          setTurnstileToken('');
          setWidgetKey((current) => current + 1);
        }
      }
      const otp = ((await promptDialog(`Enter the 6-digit code sent to ${user.email} to delete your account.`, { title: 'Confirm deletion', confirmLabel: 'Delete', danger: true })) ?? '').trim();
      if (!otp) return;
      if (!/^\d{6}$/.test(otp)) {
        setPasswordError('Enter the 6-digit verification code.');
        return;
      }
      proof = { otp };
    }
    try {
      const response = await fetch('/api/account', {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(proof),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || result?.ok === false) {
        throw new Error(result?.error || 'Unable to delete account. Please try again.');
      }
      if (user?.id) clearDeletedAccountCaches(user.id);
      resetData();
      onLogout();
    } catch (requestError) {
      setPasswordError(requestError instanceof Error ? requestError.message : 'Unable to delete account');
    }
  };

  const handleClearGuestData = async () => {
    if (!(await confirmDialog('Clear all local guest data on this browser? This cannot be undone.', { title: 'Clear guest data', confirmLabel: 'Clear', danger: true }))) return;
    resetData();
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{user ? 'Profile' : 'Settings'}</h1>
        {!user && (
          <Link
            to="/auth"
            className="inline-flex min-h-11 items-center rounded-md bg-indigo-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Login / Create Account
          </Link>
        )}
      </div>

      {user ? (
        <section className="rounded-xl border border-gray-200 bg-white p-3">
          <h2 className="font-semibold text-gray-900">Profile information</h2>
          <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg bg-gray-50 px-3 py-2.5">
              <div className="flex items-center justify-between">
                <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">Name</dt>
                {!editingName && (
                  <button
                    type="button"
                    onClick={() => {
                      setNameInput(displayName);
                      setNameError('');
                      setNameSaved(false);
                      setEditingName(true);
                    }}
                    className="rounded-md px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
                  >
                    Edit
                  </button>
                )}
              </div>

              {editingName ? (
                <form noValidate onSubmit={handleNameSave} className="mt-2 space-y-2">
                  <input
                    type="text"
                    value={nameInput}
                    maxLength={100}
                    {...invalidProps('name', fieldErrors.name)}
                    onChange={(e) => { setNameInput(e.target.value); clearError('name'); }}
                    className={`block w-full rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-medium text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${fieldErrors.name ? invalidFieldClass : ''}`}
                    autoFocus
                  />
                  <FieldError id="name-error" message={fieldErrors.name} />
                  {nameError && <p className="text-xs text-red-600">{nameError}</p>}
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={nameSaving}
                      className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                    >
                      {nameSaving ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      disabled={nameSaving}
                      onClick={() => {
                        setEditingName(false);
                        setNameError('');
                      }}
                      className="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <dd className="mt-1 font-medium text-gray-900">{displayName}</dd>
                  {nameSaved && (
                    <p className="mt-1 text-xs text-green-700">Name updated.</p>
                  )}
                </>
              )}
            </div>

            <div className="rounded-lg bg-gray-50 px-3 py-2.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">Roll Number</dt>
              <dd className="mt-1 font-medium text-gray-900">{user.roll ?? 'Not provided'}</dd>
            </div>
          </dl>

          <form className="mt-6 space-y-4" onSubmit={handlePasswordSubmit} noValidate>
            <h3 className="font-semibold text-gray-900">Change Password</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-sm text-gray-700">
                <span>Current Password</span>
                <input
                  type="password"
                  value={passwordForm.currentPassword}
                  {...invalidProps('currentPassword', fieldErrors.currentPassword)}
                  onChange={(event) => {
                    setPasswordForm((form) => ({ ...form, currentPassword: event.target.value }));
                    clearError('currentPassword');
                    setPasswordSaved(false);
                  }}
                  className={`block w-full rounded-md border border-gray-300 px-3 py-2 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${fieldErrors.currentPassword ? invalidFieldClass : ''}`}
                  autoComplete="current-password"
                />
                <FieldError id="currentPassword-error" message={fieldErrors.currentPassword} />
              </label>
              <label className="space-y-1 text-sm text-gray-700">
                <span>New Password</span>
                <input
                  type="password"
                  value={passwordForm.newPassword}
                  {...invalidProps('newPassword', fieldErrors.newPassword)}
                  onChange={(event) => {
                    setPasswordForm((form) => ({ ...form, newPassword: event.target.value }));
                    clearError('newPassword');
                    setPasswordSaved(false);
                  }}
                  maxLength={128}
                  className={`block w-full rounded-md border border-gray-300 px-3 py-2 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${fieldErrors.newPassword ? invalidFieldClass : ''}`}
                  autoComplete="new-password"
                />
                <FieldError id="newPassword-error" message={fieldErrors.newPassword} />
              </label>
              <label className="space-y-1 text-sm text-gray-700">
                <span>Confirm New Password</span>
                <input
                  type="password"
                  value={passwordForm.confirmPassword}
                  {...invalidProps('confirmPassword', fieldErrors.confirmPassword)}
                  onChange={(event) => {
                    setPasswordForm((form) => ({ ...form, confirmPassword: event.target.value }));
                    clearError('confirmPassword');
                    setPasswordSaved(false);
                  }}
                  maxLength={128}
                  className={`block w-full rounded-md border border-gray-300 px-3 py-2 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${fieldErrors.confirmPassword ? invalidFieldClass : ''}`}
                  autoComplete="new-password"
                />
                <FieldError id="confirmPassword-error" message={fieldErrors.confirmPassword} />
              </label>
            </div>
            {passwordError && (
              <p className="text-sm text-red-600" role="alert">
                {passwordError}
              </p>
            )}
            {passwordSaved && (
              <p className="text-sm text-green-700" role="status">
                Password updated successfully.
              </p>
            )}
            <button
              type="submit"
              disabled={passwordSubmitting}
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {passwordSubmitting ? 'Saving...' : 'Save'}
            </button>
          </form>
        </section>
      ) : (
        <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
          <h2 className="font-semibold text-amber-900">You are using Guest Mode</h2>
          <p className="mt-1 text-sm text-amber-800">
            Your semesters and marks are currently saved only in this browser. Create an account to
            back them up to the cloud and access them from any device.
          </p>
        </section>
      )}

      <section className="flex flex-wrap gap-4 pt-1">
        <button
          type="button"
          className="rounded-md px-3 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50"
          onClick={handleExport}
        >
          Export data
        </button>
        {user ? (
          <>
            <button
              type="button"
              className="rounded-md px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
              onClick={handleDeleteAccount}
            >
              Delete account
            </button>
            {!user.hasPassword && hasSiteKey && (
              <TurnstileWidget key={widgetKey} onVerify={setTurnstileToken} onExpire={() => setTurnstileToken('')} />
            )}
          </>
        ) : (
          <button
            type="button"
            className="rounded-md px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
            onClick={handleClearGuestData}
          >
            Clear local guest data
          </button>
        )}
      </section>
    </div>
  );
}