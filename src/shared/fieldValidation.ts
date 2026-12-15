// Pure inline-validation helpers shared by Contact / Auth / Account
// Security / Profile. Forms render these messages under the field
// (themed) instead of relying on native browser bubbles, which some
// browsers/extensions suppress — leaving a silent failed submit.

export type FieldErrors = Record<string, string>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

export function requiredError(value: string, message: string): string {
  return value.trim() ? '' : message;
}

export function emailError(value: string): string {
  if (!value.trim()) return 'Please enter your email address.';
  if (!isValidEmail(value)) return 'Enter a valid email, like name@example.com.';
  return '';
}

export function passwordError(value: string, minLength = 8): string {
  if (!value) return 'Please enter your password.';
  if (value.length < minLength) return `Password must be at least ${minLength} characters.`;
  if (value.length > 128) return 'Password must be at most 128 characters.';
  return '';
}

export function otpError(value: string): string {
  return /^\d{6}$/.test(value.trim()) ? '' : 'Enter the 6-digit verification code.';
}

export function contactFieldErrors(input: { name: string; email: string; message: string }): FieldErrors {
  const errors: FieldErrors = {};
  if (!input.name.trim()) errors.name = 'Please enter your name.';
  else if (input.name.trim().length > 100) errors.name = 'Name must be at most 100 characters.';
  const email = emailError(input.email);
  if (email) errors.email = email;
  else if (input.email.trim().length > 150) errors.email = 'Email must be at most 150 characters.';
  if (input.message.trim().length < 5) errors.message = 'Write at least 5 characters.';
  else if (input.message.length > 2000) errors.message = 'Message must be at most 2000 characters.';
  return errors;
}

/** First field (in the given visual order) that has an error, for focus. */
export function firstErrorField(errors: FieldErrors, order: string[]): string | null {
  return order.find((field) => errors[field]) ?? null;
}

export type CounterTone = 'grey' | 'amber' | 'red';

/**
 * Character-counter visibility/tone. Hidden until `showAt`, amber from
 * `amberAt`, red at the cap. Long free-text fields only.
 */
export function counterTone(length: number, showAt: number, amberAt: number, max: number): CounterTone | null {
  if (length < showAt) return null;
  if (length >= max) return 'red';
  if (length >= amberAt) return 'amber';
  return 'grey';
}
