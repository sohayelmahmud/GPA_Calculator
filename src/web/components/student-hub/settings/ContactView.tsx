import { useCallback, useEffect, useState, type FormEvent } from 'react';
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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStatus(null);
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
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) {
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
        <form onSubmit={handleSubmit} className="space-y-3">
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
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="mt-1 block w-full rounded-md border border-[#e1e4df] px-3 py-2 text-sm text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d]"
            />
          </label>
          <label className="block text-xs font-medium text-[#475467]">
            Email
            <input
              type="email"
              required
              maxLength={150}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1 block w-full rounded-md border border-[#e1e4df] px-3 py-2 text-sm text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d]"
            />
          </label>
          <label className="block text-xs font-medium text-[#475467]">
            Message
            <textarea
              required
              rows={5}
              minLength={5}
              maxLength={2000}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              className="mt-1 block w-full resize-y rounded-md border border-[#e1e4df] px-3 py-2 text-sm text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d]"
              placeholder="How can we help?"
            />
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
