import { isValidRoll, normalizeRoll } from '../../shared/rollValidation.ts';
import type { Env } from '../types';

export const STUDENT_EMAIL_DOMAIN = '@isbstudent.comsats.edu.pk';

function toHex(buf: ArrayBuffer | Uint8Array): string {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    return Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

function fromHex(hex: string): Uint8Array {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
        bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
    }
    return bytes;
}

export const PBKDF2_ITERATIONS = 100_000;

export async function hashPassword(
    password: string,
    saltHex?: string,
    iterations: number = PBKDF2_ITERATIONS,
): Promise<{ hash: string; salt: string }> {
    const saltBytes = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(password),
        'PBKDF2',
        false,
        ['deriveBits'],
    );
    const derived = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: saltBytes as BufferSource, iterations, hash: 'SHA-256' },
        keyMaterial,
        256,
    );
    // Versioned format so iteration count can rise without breaking logins.
    return { hash: `pbkdf2:${iterations}:${toHex(derived)}`, salt: toHex(saltBytes) };
}

// Purpose/user are part of the hashed material when supplied, so a
// code issued for one flow (or one signed-in account) can never
// verify at another endpoint even if the row is somehow reused.
// The two-argument form is kept for the legacy hash shape in tests.
export async function hashOtp(email: string, otp: string, purpose?: string, userId?: string | null): Promise<string> {
    const material = purpose
        ? `${email.toLowerCase()}:${purpose}:${userId ?? ''}:${otp}`
        : `${email.toLowerCase()}:${otp}`;
    const data = new TextEncoder().encode(material);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return toHex(digest);
}

export function generateOtp(): string {
    const array = new Uint32Array(1);
    crypto.getRandomValues(array);
    return String(100000 + (array[0] % 900000));
}

export function extractRollFromEmail(email: string): string | null {
    const lower = email.trim().toLowerCase();
    if (!lower.endsWith(STUDENT_EMAIL_DOMAIN)) return null;
    const prefix = lower.slice(0, -STUDENT_EMAIL_DOMAIN.length);
    const roll = normalizeRoll(prefix);
    return isValidRoll(roll) ? roll : null;
}

export async function sendBrevoOtpEmail(
    env: Env,
    toEmail: string,
    otp: string,
    purpose: 'register' | 'reset' | 'change-email' | 'email-change' | 'set-password' | 'confirm-email-change' | 'delete-account',
): Promise<boolean> {
    if (!env.BREVO_API_KEY) return false;

    const subject = purpose === 'register'
        ? `${otp} is your COMSATS GPA Calculator verification code`
        : purpose === 'reset' || purpose === 'set-password'
            ? `${otp} is your COMSATS GPA Calculator password verification code`
            : purpose === 'delete-account'
                ? `${otp} is your COMSATS GPA Calculator account deletion code`
                : `${otp} is your COMSATS GPA Calculator email verification code`;
    const title = purpose === 'register'
        ? 'Verify your Email'
        : purpose === 'reset' || purpose === 'set-password'
            ? 'Verify your Password Request'
            : purpose === 'delete-account'
                ? 'Confirm Account Deletion'
                : purpose === 'confirm-email-change'
                    ? 'Confirm Email Change'
                    : 'Verify your New Email';
    const desc = purpose === 'register'
        ? 'Use the verification code below to complete your COMSATS GPA Calculator registration.'
        : purpose === 'reset' || purpose === 'set-password'
            ? 'Use the verification code below to verify your password request.'
            : purpose === 'delete-account'
                ? 'Use the verification code below to confirm deleting your COMSATS GPA Calculator account. If you did not request this, ignore this email and your account stays as it is.'
                : purpose === 'confirm-email-change'
                    ? 'Use the verification code below to confirm changing the email address on your COMSATS GPA Calculator account.'
                    : 'Use the verification code below to verify your new email address.';

    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
            accept: 'application/json',
            'api-key': env.BREVO_API_KEY,
            'content-type': 'application/json',
        },
        body: JSON.stringify({
            sender: {
                name: 'COMSATS GPA Calculator',
                email: env.BREVO_SENDER_EMAIL,
            },
            to: [{ email: toEmail }],
            subject,
            htmlContent: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
          <h2 style="margin: 0 0 12px; color: #0f172a; font-size: 20px;">${title}</h2>
          <p style="margin: 0 0 20px; color: #475569; font-size: 14px; line-height: 1.5;">${desc}</p>
          <div style="background: #f1f5f9; padding: 16px; border-radius: 8px; text-align: center; letter-spacing: 6px; font-size: 28px; font-weight: 700; color: #0f172a;">
            ${otp}
          </div>
          <p style="margin: 20px 0 0; color: #64748b; font-size: 12px;">This code will expire in 15 minutes. If you did not request this, please ignore this email.</p>
        </div>
      `,
        }),
    });

    if (res.ok) {
        // Record the email account snapshot for owner tooling;
        // fire-and-forget so OTP latency never grows.
        void snapshotBrevoAccount(env).catch(() => undefined);
    }
    return res.ok;
}

/** GET Brevo account (plan + credits) and store a snapshot in
 *  the shared DB. The API key stays on this worker. */
export async function snapshotBrevoAccount(env: Env): Promise<void> {
    if (!env.BREVO_API_KEY) return;
    const res = await fetch('https://api.brevo.com/v3/account', {
        headers: { accept: 'application/json', 'api-key': env.BREVO_API_KEY },
    });
    if (!res.ok) return;
    const body = await res.json().catch(() => null) as any;
    if (!body) return;
    const plans = Array.isArray(body.plan) ? body.plan : [];
    const { writeUsageSnapshot } = await import('../storageSettings.ts');
    await writeUsageSnapshot(env.gpa_db, 'brevo', {
        plan: plans.map((plan: any) => ({
            type: plan?.type ?? null,
            creditsType: plan?.creditsType ?? null,
            credits: typeof plan?.credits === 'number' ? plan.credits : null,
        })),
    });
}

export async function verifyTurnstile(secret: string | undefined, token: string | undefined, ip?: string): Promise<boolean> {
    if (!secret) {
        console.error('TURNSTILE_SECRET_KEY is not set; failing closed.');
        return false;
    }
    if (!token) return false;

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            secret,
            response: token,
            remoteip: ip,
        }),
    }).catch(() => null);

    if (!res || !res.ok) return false;
    const data = (await res.json().catch(() => null)) as { success?: boolean } | null;
    return Boolean(data?.success);
}
export async function verifyPassword(password: string, salt: string, storedHash: string | null): Promise<boolean> {
    if (!storedHash) return false;
    const versioned = /^pbkdf2:(\d+):([0-9a-f]+)$/i.exec(storedHash);
    if (versioned) {
        const { hash } = await hashPassword(password, salt, Number(versioned[1]));
        return hash === storedHash;
    }
    // Legacy unversioned hash: 100k iterations, plain hex.
    const { hash } = await hashPassword(password, salt, 100_000);
    return hash === `pbkdf2:100000:${storedHash}`;
}
