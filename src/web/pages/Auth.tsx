import { useEffect, useRef, useState, useCallback, type FormEvent } from 'react';
import { emailError, firstErrorField, otpError, passwordError, type FieldErrors } from '@shared/fieldValidation';
import { FieldError, focusFirstInvalid, invalidFieldClass, invalidProps } from '@/components/shared/FieldError';
import { Link } from 'react-router-dom';
import { clearGuestData, hasGuestData, loadGuestData } from '@/hooks/useData';
import TurnstileWidget from '@/components/shared/TurnstileWidget';
import type { AuthUser } from '@shared/types';

export type { AuthUser } from '@shared/types';

interface Props {
  onAuthenticated: (user: AuthUser) => void;
}

function getAuthResponseError(response: Response, apiError: string | undefined, action: string) {
  if (response.status >= 500) {
    return 'StudentHub account services are temporarily unavailable. This deployment may need its D1 database configured; please try again shortly.';
  }
  if (apiError) return apiError;
  if (response.ok) {
    return 'StudentHub returned an unexpected response. The account service may not be configured for this deployment.';
  }
  return `Unable to ${action}. Please check your details and try again.`;
}

function getAuthRequestError(error: unknown, fallback: string) {
  if (error instanceof TypeError) {
    return 'Unable to reach StudentHub account services. Check your connection and try again.';
  }
  return error instanceof Error ? error.message : fallback;
}

function EyeIcon({ open }: { open: boolean }) {
  return open ? (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
    </svg>
  ) : (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
    </svg>
  );
}

export default function Auth({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [identifier, setIdentifier] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [syncGuest, setSyncGuest] = useState(true);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [widgetKey, setWidgetKey] = useState(0);
  const [honeypot, setHoneypot] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const clearError = (field: string) => setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: '' } : prev));
  const showErrors = (errors: FieldErrors, order: string[]) => { setFieldErrors(errors); if (firstErrorField(errors, order)) requestAnimationFrame(() => focusFirstInvalid(formRef.current)); return Boolean(firstErrorField(errors, order)); };

  const guestHasData = hasGuestData();
  const hasSiteKey = Boolean(import.meta.env.VITE_TURNSTILE_SITE_KEY);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleVerify = useCallback((token: string) => {
    setTurnstileToken(token);
  }, []);

  const handleExpire = useCallback(() => {
    setTurnstileToken('');
  }, []);

  const resetTurnstile = () => {
    setTurnstileToken('');
    setWidgetKey((prev) => prev + 1);
  };

  const switchMode = (nextMode: 'login' | 'register' | 'reset') => {
    setMode(nextMode);
    setError('');
    setInfo('');
    setOtp('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setOtpSent(false);
    setFieldErrors({});
    resetTurnstile();
  };

  const handleIdentifierChange = (val: string) => {
    setIdentifier(val);
  };

  const handleSendOtp = async () => {
    setError('');
    setInfo('');

    const cleanEmail = email.trim().toLowerCase();
    if (showErrors({ email: emailError(email) }, ['email'])) return;
    if (hasSiteKey && !turnstileToken) {
      setError('Please wait for the security check to complete.');
      return;
    }

    setSendingOtp(true);
    try {
      const response = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          purpose: mode === 'reset' ? 'reset' : 'register',
          turnstileToken,
          company_url: honeypot,
        }),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error || 'Failed to send verification code');
      }

      setOtpSent(true);
      setCooldown(60);
      setInfo(`Verification code sent to ${cleanEmail}. Check Inbox and Junk/Spam. In local development without Brevo, check the Worker terminal for the code.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send verification code');
    } finally {
      setSendingOtp(false);
      if (hasSiteKey) resetTurnstile();
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setInfo('');

    if (mode === 'login') {
      const cleanId = identifier.trim();
      if (showErrors({
        identifier: cleanId ? '' : 'Please enter your email or roll number.',
        password: password ? '' : 'Please enter your password.',
      }, ['identifier', 'password'])) return;

      setSubmitting(true);
      try {
        const response = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: cleanId, password }),
        });
        const result = (await response.json().catch(() => null)) as {
          user?: AuthUser;
          error?: string;
        } | null;
        if (!response.ok || !result?.user) {
          throw new Error(getAuthResponseError(response, result?.error, 'sign in'));
        }
        onAuthenticated(result.user);
      } catch (err) {
        setError(getAuthRequestError(err, 'Unable to sign in. Please try again.'));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (showErrors({
      name: mode === 'register' && !name.trim() ? 'Please enter your full name.' : '',
      email: emailError(email),
      otp: otpError(otp),
      password: passwordError(password),
      confirmPassword: !confirmPassword ? 'Please confirm your password.' : password !== confirmPassword ? 'Passwords do not match.' : '',
    }, ['name', 'email', 'otp', 'password', 'confirmPassword'])) return;

    if (mode === 'register') {

      setSubmitting(true);
      try {
        const response = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            email: cleanEmail,
            otp: otp.trim(),
            password,
          }),
        });
        const result = (await response.json().catch(() => null)) as {
          user?: AuthUser;
          error?: string;
        } | null;
        if (!response.ok || !result?.user) {
          throw new Error(getAuthResponseError(response, result?.error, 'create your account'));
        }

        if (hasGuestData()) {
          let guestSynced = false;
          if (syncGuest) {
            const guest = loadGuestData();
            const syncResponse = await fetch('/api/sync-guest', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                semesters: guest.semesters,
                courses: guest.courses,
                marks: guest.marks,
                previousSemesters: guest.previousSemesters,
                gradeScale: guest.gradeScale.map(({ min_percent, grade_point, letter }) => ({
                  min_percent,
                  grade_point,
                  letter,
                })),
              }),
            }).catch(() => null);
            guestSynced = syncResponse?.ok ?? false;
          }
          // Only clear guest data when the user chose not to sync, or the
          // sync actually succeeded. A failed sync must not delete the
          // only copy of their guest courses/marks.
          if (!syncGuest || guestSynced) {
            clearGuestData();
          }
        }

        onAuthenticated(result.user);
      } catch (err) {
        setError(getAuthRequestError(err, 'Unable to create your account. Please try again.'));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Password reset mode
    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          otp: otp.trim(),
          newPassword: password,
        }),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error || 'Password reset failed');
      }

      setPassword('');
      setConfirmPassword('');
      setOtp('');
      setOtpSent(false);
      setMode('login');
      setIdentifier(cleanEmail);
      setInfo('Password updated successfully! Please sign in with your new password.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="studenthub-auth min-h-screen bg-[#f3f4f1] px-4 py-8 text-[#1d2939]">
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-md flex-col justify-center">
        <Link to="/" className="mb-4 inline-flex min-h-11 w-fit items-center gap-2 rounded-lg border border-[#e7e8e3] bg-white px-4 py-2 text-sm font-medium text-[#344054] transition hover:bg-[#f8f9f6]">
          <span aria-hidden="true">←</span> Back to StudentHub
        </Link>
        <div className="w-full rounded-xl border border-[#e7e8e3] bg-white p-3 shadow-[0_3px_14px_rgba(27,39,58,0.045)] sm:p-4">
        <h1 className="text-xl font-bold text-[#172235]">
          {mode === 'login'
            ? 'Welcome back'
            : mode === 'register'
              ? 'Save your progress'
              : 'Reset password'}
        </h1>
        <p className="mt-1 text-sm text-[#667085]">
          {mode === 'login'
            ? 'Sign in with your email or roll number'
            : mode === 'register'
              ? 'Verify your email to create an account'
              : 'Verify your email to set a new password'}
        </p>

        {mode !== 'reset' && (
          <>
            <a
              href="/api/auth/google"
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-full border border-[#d0d5dd] bg-white px-4 py-2.5 text-sm font-semibold text-[#344054] transition hover:bg-[#f9fafb]"
            >
              <svg aria-hidden="true" viewBox="0 0 48 48" className="h-5 w-5">
                <path fill="#4285F4" d="M48 24.5c0-1.6-.1-3.1-.4-4.5H24v9h13.5c-.6 3-2.3 5.5-4.8 7.2l7.7 6C44.9 37.8 48 31.7 48 24.5Z" />
                <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.1 1.4-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48Z" />
                <path fill="#FBBC05" d="M10.5 28.6A14.4 14.4 0 0 1 9.8 24c0-1.6.3-3.1.8-4.6l-8-6.2A23.9 23.9 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.2Z" />
                <path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2c1.9-5.7 7.2-9.9 13.4-9.9Z" />
              </svg>
              Continue with Google
            </a>
            <div className="my-4 flex items-center gap-3 text-xs text-[#667085]">
              <span className="h-px flex-1 bg-[#e7e8e3]" />
              <span>or continue with email</span>
              <span className="h-px flex-1 bg-[#e7e8e3]" />
            </div>
          </>
        )}

        {guestHasData && mode !== 'reset' && (
          <div className="mt-3 rounded-lg border border-[#dce4f2] bg-[#eef2fa] px-3 py-2 text-xs text-[#1c2f54]">
            {mode === 'register' ? (
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  checked={syncGuest}
                  onChange={(e) => setSyncGuest(e.target.checked)}
                  className="mt-0.5 rounded-md border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  Sync my current guest semesters & courses to this new account (uncheck to start fresh)
                </span>
              </label>
            ) : (
              'Logging in will load your cloud account data. Want to keep your current guest data? Switch to Create Account.'
            )}
          </div>
        )}

        {mode !== 'reset' && (
          <div className="mt-5 grid grid-cols-2 rounded-lg bg-[#f3f4f1] p-1 text-sm">
            <button
              type="button"
              aria-pressed={mode === 'login'}
              onClick={() => switchMode('login')}
              className={`rounded-md px-3 py-2 font-medium transition ${mode === 'login' ? 'bg-white text-[#16336d] shadow-sm' : 'text-[#667085]'
                }`}
            >
              Login
            </button>
            <button
              type="button"
              aria-pressed={mode === 'register'}
              onClick={() => switchMode('register')}
              className={`rounded-md px-3 py-2 font-medium transition ${mode === 'register' ? 'bg-white text-[#16336d] shadow-sm' : 'text-[#667085]'
                }`}
            >
              Create Account
            </button>
          </div>
        )}

        <form ref={formRef} noValidate className="mt-5 space-y-4" onSubmit={handleSubmit}>
          <input
            type="text"
            name="company_url"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
            tabIndex={-1}
            autoComplete="new-password"
            aria-hidden="true"
            className="pointer-events-none fixed -left-[9999px] h-0 w-0 opacity-0"
          />
          {mode === 'login' ? (
            <>
              <label className="block text-sm text-[#475467]">
                <span>Email or Roll Number</span>
                <input
                  type="text"
                  value={identifier}
                  placeholder="you@example.com or SP26-BCS-114"
                  {...invalidProps('identifier', fieldErrors.identifier)}
                  onChange={(event) => { handleIdentifierChange(event.target.value); clearError('identifier'); }}
                  className={`mt-1 block w-full rounded-md border border-[#e1e4df] px-3 py-2.5 focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.identifier ? invalidFieldClass : ''}`}
                  autoComplete="username"
                />
                <FieldError id="identifier-error" message={fieldErrors.identifier} />
              </label>
              <div>
                <div className="flex items-center justify-between text-sm text-[#475467]">
                  <label htmlFor="login-password">Password</label>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-xs font-medium text-[#16336d] hover:text-[#102958]"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative mt-1">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    {...invalidProps('password', fieldErrors.password)}
                    onChange={(event) => { setPassword(event.target.value); clearError('password'); }}
                    maxLength={128}
                    className={`block w-full rounded-md border border-[#e1e4df] px-3 py-2.5 pr-10 focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.password ? invalidFieldClass : ''}`}
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-500 hover:text-gray-700"
                  >
                    <EyeIcon open={showPassword} />
                  </button>
                </div>
                <FieldError id="password-error" message={fieldErrors.password} />
              </div>
            </>
          ) : (
            <>
              {mode === 'register' && (
                <label className="block text-sm text-[#475467]">
                  <span>Full Name</span>
                  <input
                    type="text"
                    value={name}
                    {...invalidProps('name', fieldErrors.name)}
                    onChange={(event) => { setName(event.target.value); clearError('name'); }}
                    className={`mt-1 block w-full rounded-md border border-[#e1e4df] px-3 py-2.5 focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.name ? invalidFieldClass : ''}`}
                    autoComplete="name"
                  />
                  <FieldError id="name-error" message={fieldErrors.name} />
                </label>
              )}

              <div>
                <label className="block text-sm text-[#475467]">
                  <span>Email Address</span>
                  <div className="mt-1 flex gap-2">
                    <input
                      type="email"
                      value={email}
                      placeholder="you@example.com"
                      {...invalidProps('email', fieldErrors.email)}
                      onChange={(event) => { setEmail(event.target.value); clearError('email'); }}
                      className={`block w-full rounded-md border border-[#e1e4df] px-3 py-2.5 text-sm focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.email ? invalidFieldClass : ''}`}
                      autoComplete="email"
                    />
                    <button
                      type="button"
                      onClick={handleSendOtp}
                      disabled={sendingOtp || cooldown > 0 || (hasSiteKey && !turnstileToken)}
                      className="shrink-0 rounded-full border border-[#dce4f2] bg-[#eef2fa] px-3 py-2 text-xs font-semibold text-[#16336d] hover:bg-[#e6ecf7] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {sendingOtp
                        ? 'Sending...'
                        : cooldown > 0
                          ? `${cooldown}s`
                          : otpSent
                            ? 'Resend'
                            : 'Send OTP'}
                    </button>
                  </div>
                  <FieldError id="email-error" message={fieldErrors.email} />
                </label>
              </div>

              <TurnstileWidget key={widgetKey} onVerify={handleVerify} onExpire={handleExpire} />

              <label className="block text-sm text-[#475467]">
                <span>6-Digit Verification Code</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otp}
                  placeholder="123456"
                  {...invalidProps('otp', fieldErrors.otp)}
                  onChange={(event) => { setOtp(event.target.value.replace(/\D/g, '').slice(0, 6)); clearError('otp'); }}
                  className={`mt-1 block w-full rounded-md border border-[#e1e4df] px-3 py-2.5 tracking-widest focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.otp ? invalidFieldClass : ''}`}
                  autoComplete="one-time-code"
                />
                <FieldError id="otp-error" message={fieldErrors.otp} />
              </label>

              <div>
                <label htmlFor="auth-password" className="block text-sm text-[#475467]">
                  {mode === 'reset' ? 'New Password' : 'Password'}
                </label>
                <div className="relative mt-1">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    {...invalidProps('password', fieldErrors.password)}
                    onChange={(event) => { setPassword(event.target.value); clearError('password'); }}
                    maxLength={128}
                    className={`block w-full rounded-md border border-[#e1e4df] px-3 py-2.5 pr-10 focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.password ? invalidFieldClass : ''}`}
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-500 hover:text-gray-700"
                  >
                    <EyeIcon open={showPassword} />
                  </button>
                </div>
                <FieldError id="password-error" message={fieldErrors.password} />
              </div>

              <div>
                <label htmlFor="auth-confirm-password" className="block text-sm text-[#475467]">
                  {mode === 'reset' ? 'Confirm New Password' : 'Confirm Password'}
                </label>
                <div className="relative mt-1">
                  <input
                    id="auth-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    {...invalidProps('confirmPassword', fieldErrors.confirmPassword)}
                    onChange={(event) => { setConfirmPassword(event.target.value); clearError('confirmPassword'); }}
                    maxLength={128}
                    className={`block w-full rounded-md border border-[#e1e4df] px-3 py-2.5 pr-10 focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.confirmPassword ? invalidFieldClass : ''}`}
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-500 hover:text-gray-700"
                  >
                    <EyeIcon open={showConfirmPassword} />
                  </button>
                </div>
                <FieldError id="confirmPassword-error" message={fieldErrors.confirmPassword} />
              </div>
            </>
          )}

          {info && (
            <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {info}
            </p>
          )}
          {error && (
            <p className="rounded-md border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-full bg-[#16336d] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? 'Please wait...'
              : mode === 'login'
                ? 'Login'
                : mode === 'reset'
                  ? 'Reset Password'
                  : guestHasData && syncGuest
                    ? 'Create Account & Sync'
                    : 'Create Account'}
          </button>

          {mode === 'reset' && (
            <button
              type="button"
              onClick={() => switchMode('login')}
              className="w-full rounded-md text-center text-xs font-medium text-[#667085] hover:text-[#344054]"
            >
              Back to Login
            </button>
          )}
        </form>
        </div>
      </div>
    </div>
  );
}