const pad2 = (n: number) => String(n).padStart(2, '0');
export const dateKeyOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const addDaysTo = (d: Date, days: number) => { const n = new Date(d); n.setDate(n.getDate() + days); return n; };
export const mondayOfDate = (d: Date) => addDaysTo(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -((d.getDay() + 6) % 7));
export const weekDaysOf = (monday: Date) => Array.from({ length: 7 }, (_, i) => addDaysTo(monday, i));
export const shiftWeek = (monday: Date, weeks: number) => addDaysTo(monday, weeks * 7);
/** Header month follows the visible week's Monday (Todoist behaviour). */
export const headerMonthOf = (monday: Date) => new Date(monday.getFullYear(), monday.getMonth(), 1);
/** Small label above the 1st when a new month starts mid-week; null otherwise. */
export function inlineMonthLabel(date: Date, monday: Date): string | null {
  if (date.getDate() !== 1) return null;
  if (date.getMonth() === monday.getMonth() && date.getFullYear() === monday.getFullYear()) return null;
  return date.toLocaleDateString('en-US', { month: 'short' });
}
export const isCurrentWeek = (monday: Date, today: Date) => dateKeyOf(monday) === dateKeyOf(mondayOfDate(today));
export const swipeDirection = (dx: number, threshold = 48): -1 | 0 | 1 => (dx <= -threshold ? 1 : dx >= threshold ? -1 : 0);
/** Drag offset clamped to one page: only the neighbouring weeks are rendered. */
export const clampDragOffset = (dx: number, pageWidth: number) =>
  pageWidth > 0 ? Math.max(-pageWidth, Math.min(pageWidth, dx)) : dx;
/**
 * Week to snap to on release, Todoist-style: project the drag by its
 * release velocity (momentum), then snap to the nearest week.
 * 1 = next week (dragged left), -1 = previous week, 0 = stay.
 */
export function snapWeekDirection(dx: number, velocityPxPerMs: number, pageWidth: number): -1 | 0 | 1 {
  if (pageWidth <= 0) return swipeDirection(dx);
  const projected = dx + velocityPxPerMs * 220;
  if (projected <= -pageWidth / 2) return 1;
  if (projected >= pageWidth / 2) return -1;
  return 0;
}
/** Snap animation length: faster flick / shorter distance settles quicker. */
export function snapDurationMs(distancePx: number, velocityPxPerMs: number): number {
  const speed = Math.max(0.9, Math.abs(velocityPxPerMs)); // px per ms floor
  return Math.round(Math.max(140, Math.min(320, Math.abs(distancePx) / speed)));
}
/** Track offset a snap settles at: 0 = back to the Monday-aligned centre week. */
export const snapTargetOffset = (dir: -1 | 0 | 1, pageWidth: number) => (dir ? -dir * pageWidth : 0);

/** Fixed weekday header letters, Monday first; these never scroll. */
export const WEEKDAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
/**
 * Total rows when the calendar is expanded: the strip week plus the
 * weeks unfolding below it. Change this one number (e.g. to 4) to
 * make the expanded calendar shorter or taller.
 */
export const EXPANDED_CALENDAR_ROWS = 5;
/**
 * Expanded calendar rows anchored on the strip's visible week: row 0 is
 * exactly the strip week (stays in place), following rows unfold below.
 */
export const expandedWeeksOf = (monday: Date, rows = EXPANDED_CALENDAR_ROWS) =>
  Array.from({ length: rows }, (_, i) => weekDaysOf(shiftWeek(monday, i)));
/** Folded-card height: one row collapsed, all rows + footer expanded. */
export function calendarFoldHeight(rowHeight: number, expanded: boolean, rows = EXPANDED_CALENDAR_ROWS, gap = 6, footer = 34): number {
  if (rowHeight <= 0) return 0;
  return expanded ? rows * rowHeight + (rows - 1) * gap + footer : rowHeight;
}
