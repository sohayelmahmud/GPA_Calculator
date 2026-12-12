import { useEffect, useRef, useState } from 'react';

interface TurnstileWidgetProps {
    onVerify: (token: string) => void;
    onExpire?: () => void;
}

declare global {
    interface Window {
        turnstile?: {
            render: (
                container: HTMLElement,
                options: {
                    sitekey: string;
                    callback: (token: string) => void;
                    'expired-callback'?: () => void;
                    'error-callback'?: () => void;
                    theme?: 'light' | 'dark' | 'auto';
                },
            ) => string;
            remove: (widgetId: string) => void;
        };
    }
}

export default function TurnstileWidget({ onVerify, onExpire }: TurnstileWidgetProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const widgetIdRef = useRef<string | null>(null);
    const [loadError, setLoadError] = useState(false);
    const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;

    useEffect(() => {
        if (!siteKey || !containerRef.current) return;

        let cancelled = false;

        const renderWidget = () => {
            if (cancelled || !containerRef.current || !window.turnstile) return;
            if (widgetIdRef.current) {
                window.turnstile.remove(widgetIdRef.current);
            }
            try {
                widgetIdRef.current = window.turnstile.render(containerRef.current, {
                    sitekey: siteKey,
                    theme: 'light',
                    callback: (token: string) => onVerify(token),
                    'expired-callback': () => onExpire?.(),
                    'error-callback': () => {
                        setLoadError(true);
                        onExpire?.();
                    },
                });
                setLoadError(false);
            } catch {
                setLoadError(true);
            }
        };

        const cleanup = () => {
            cancelled = true;
            if (widgetIdRef.current && window.turnstile) {
                window.turnstile.remove(widgetIdRef.current);
                widgetIdRef.current = null;
            }
        };

        if (window.turnstile) {
            renderWidget();
            return cleanup;
        }

        // Script blocked or never loads: stop polling and say so,
        // instead of a silent dead form (register/reset/contact).
        const interval = setInterval(() => {
            if (window.turnstile) {
                clearInterval(interval);
                clearTimeout(timeout);
                renderWidget();
            }
        }, 150);
        const timeout = setTimeout(() => {
            clearInterval(interval);
            if (!cancelled && !window.turnstile) setLoadError(true);
        }, 10_000);
        return () => {
            clearInterval(interval);
            clearTimeout(timeout);
            cleanup();
        };
    }, [siteKey, onVerify, onExpire]);

    if (!siteKey) {
        return (
            <p className="my-2 text-sm text-red-600">
                Verification is unavailable right now. Please try again later.
            </p>
        );
    }

    return (
        <div className="my-2">
            <div ref={containerRef} className="min-h-[65px]" />
            {loadError && (
                <p className="text-sm text-red-600">
                    Verification could not load. Check your connection or ad blocker, then refresh the page.
                </p>
            )}
        </div>
    );
}
