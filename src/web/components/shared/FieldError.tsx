import { counterTone } from '@shared/fieldValidation';

/** Themed inline error under a field. Pair with `field-invalid` on the input. */
export function FieldError({ id, message }: { id?: string; message?: string }) {
  if (!message) return null;
  return (
    <span id={id} role="alert" className="field-error mt-1 block text-[11px] font-medium">
      {message}
    </span>
  );
}

/** Class to add to an input/textarea that currently has an error. */
export const invalidFieldClass = 'field-invalid';

/** Props to spread on an invalid field for a11y + focus targeting. */
export function invalidProps(field: string, message?: string) {
  return message
    ? { 'aria-invalid': true as const, 'aria-describedby': `${field}-error`, 'data-field': field }
    : { 'data-field': field };
}

/** Focus + scroll to the first invalid field inside a form/container. */
export function focusFirstInvalid(container: HTMLElement | null) {
  const el = container?.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (el) {
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.focus({ preventScroll: true });
  }
}

/**
 * Character counter for long free-text fields. Hidden until `showAt`,
 * grey, then amber from `amberAt`, red at `max`.
 */
export function CharCounter({
  length,
  showAt,
  amberAt,
  max,
}: {
  length: number;
  showAt: number;
  amberAt: number;
  max: number;
}) {
  const tone = counterTone(length, showAt, amberAt, max);
  if (!tone) return null;
  return (
    <span aria-live="polite" className={`char-counter char-counter-${tone} text-[11px] font-semibold tabular-nums`}>
      {length} / {max}
    </span>
  );
}
