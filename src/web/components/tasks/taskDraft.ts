// Task form draft types + defaults (split from TasksPage,
// 20 Dec 2026).
export type TaskTagSel = { title: string; color: string; group: string; id?: number; baseTitle?: string; program?: string | null; semester?: number | null; section?: string | null };
export type TaskTarget = { program: string; semester: number; section: string | null };
export type Draft = { scope: 'personal'; kind: string; title: string; tags: TaskTagSel[]; courseCode: string; date: string; time: string; place: string; target: TaskTarget | null };
export const PRIORITY: TaskTagSel[] = [
  { title: 'High', color: '#dc2626', group: 'Priority' },
  { title: 'Mid', color: '#d97706', group: 'Priority' },
  { title: 'Low', color: '#059669', group: 'Priority' },
];
export const pad = (n: number) => String(n).padStart(2, '0');
export const dateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const emptyDraft = (kind: Draft['kind']): Draft => ({ scope: 'personal', kind, title: '', tags: [], courseCode: '', date: dateStr(new Date()), time: '23:59', place: '', target: null });

