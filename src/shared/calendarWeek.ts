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
