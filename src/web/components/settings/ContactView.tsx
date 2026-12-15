import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { contactFieldErrors, firstErrorField, type FieldErrors } from '@shared/fieldValidation';
import { CharCounter, FieldError, focusFirstInvalid, invalidFieldClass, invalidProps } from '../shared/FieldError';
import type { AuthUser } from '@/pages/Auth';
import TurnstileWidget from '@/components/shared/TurnstileWidget';
import { BackButton, Card } from '../shared';

export default function ContactView({
  user,
  onBack,
}: {
  user: AuthUser | null;
  onBack: () => void;
}) {
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [message, setMessage] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [widgetKey, setWidgetKey] = useState(0);
  const [honeypot, setHoneypot] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const hasSiteKey = Boolean(import.meta.env.VITE_TURNSTILE_SITE_KEY);

  useEffect(() => {
    if (user) {
      setName((current) => current || user.name);
      setEmail((current) => current || user.email || '');
    }
  }, [user]);

  const handleVerify = useCallback((token: string) => setTurnstileToken(token), []);
  const handleExpire = useCallback(() => setTurnstileToken(''), []);

  const clearError = (field: string) =>
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: '' } : prev));

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStatus(null);
    const errors = contactFieldErrors({ name, email, message });
    setFieldErrors(errors);
    if (firstErrorField(errors, ['name', 'email', 'message'])) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    if (hasSiteKey && !turnstileToken) {
      setStatus({ type: 'error', text: 'Please wait for the security check to complete.' });
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, message, turnstileToken, company_url: honeypot }),
      });
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: string; field?: string } | null;
      if (!response.ok || !result?.ok) {
        if (result?.field && result.error) {
          setFieldErrors({ [result.field]: result.error });
          requestAnimationFrame(() => focusFirstInvalid(formRef.current));
          return;
        }
        throw new Error(result?.error || 'Failed to send message.');
      }

      setMessage('');
      setStatus({ type: 'success', text: 'Message sent. Thanks for getting in touch.' });
    } catch (error) {
      setStatus({
        type: 'error',
        text: error instanceof Error ? error.message : 'Something went wrong. Please try again.',
      });
    } finally {
      setSubmitting(false);
      if (hasSiteKey) {
        setTurnstileToken('');
        setWidgetKey((current) => current + 1);
      }
    }
  };

  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to settings" />
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">Contact</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Questions, suggestions, or bug reports.</p>
        </div>
      </header>

      <Card primary dense>
        <form ref={formRef} noValidate onSubmit={handleSubmit} className="space-y-3">
          <input
            type="text"
            name="company_url"
            value={honeypot}
            onChange={(event) => setHoneypot(event.target.value)}
            tabIndex={-1}
            autoComplete="new-password"
            aria-hidden="true"
            className="pointer-events-none fixed -left-[9999px] h-0 w-0 opacity-0"
          />
          <label className="block text-xs font-medium text-[#475467]">
            Name
            <input
              type="text"
              maxLength={100}
              value={name}
              {...invalidProps('name', fieldErrors.name)}
              onChange={(event) => { setName(event.target.value); clearError('name'); }}
              className={`mt-1 block w-full rounded-md border border-[#e1e4df] px-3 py-2 text-sm text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.name ? invalidFieldClass : ''}`}
            />
            <FieldError id="name-error" message={fieldErrors.name} />
          </label>
          <label className="block text-xs font-medium text-[#475467]">
            Email
            <input
              type="email"
              maxLength={150}
              value={email}
              {...invalidProps('email', fieldErrors.email)}
              onChange={(event) => { setEmail(event.target.value); clearError('email'); }}
              className={`mt-1 block w-full rounded-md border border-[#e1e4df] px-3 py-2 text-sm text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.email ? invalidFieldClass : ''}`}
            />
            <FieldError id="email-error" message={fieldErrors.email} />
          </label>
          <label className="block text-xs font-medium text-[#475467]">
            Message
            <textarea
              rows={5}
              maxLength={2000}
              value={message}
              {...invalidProps('message', fieldErrors.message)}
              onChange={(event) => { setMessage(event.target.value); clearError('message'); }}
              className={`mt-1 block w-full resize-y rounded-md border border-[#e1e4df] px-3 py-2 text-sm text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] ${fieldErrors.message ? invalidFieldClass : ''}`}
              placeholder="How can we help?"
            />
            <span className="flex items-start justify-between gap-2">
              <FieldError id="message-error" message={fieldErrors.message} />
              <span className="ml-auto pt-1"><CharCounter length={message.length} showAt={1800} amberAt={1950} max={2000} /></span>
            </span>
          </label>

          <TurnstileWidget key={widgetKey} onVerify={handleVerify} onExpire={handleExpire} />
          {status && (
            <p
              role={status.type === 'error' ? 'alert' : 'status'}
              className={`rounded-md px-3 py-2 text-xs ${
                status.type === 'success'
                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border border-red-200 bg-red-50 text-red-700'
              }`}
            >
              {status.text}
            </p>
          )}
          <button
            type="submit"
            disabled={submitting || (hasSiteKey && !turnstileToken)}
            className="rounded-full bg-[#16336d] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#102958] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? 'Sending…' : 'Send message'}
          </button>
        </form>
      </Card>
    </main>
  );
}
