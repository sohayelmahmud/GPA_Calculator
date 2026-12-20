import { planStats, type StudyPlan, type StudyPlanTag } from '@shared/studyPlan';

// Plan draft types + labels (split from StudyPlansPage,
// 20 Dec 2026).
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Personal tags are the Tasks tags (same DB table); id rides
// along so Plan settings can edit/delete them too.
export type PlanTag = StudyPlanTag & { id?: number };

export function makeId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `plan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function dateLabel(dateOnly: string): string {
  const [y, m, d] = dateOnly.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
  });
}

export function statusChip(plan: StudyPlan, today: string): { label: string; className: string } {
  const stats = planStats(plan, today);
  if (plan.archived) return { label: 'Archived', className: 'bg-[#eef2f7] text-[#475467]' };
  switch (stats.status) {
    case 'done': return { label: 'Done', className: 'bg-emerald-100 text-emerald-700' };
    case 'behind': return { label: 'Behind', className: 'bg-red-100 text-red-700' };
    case 'empty': return { label: 'No topics', className: 'bg-[#eef2f7] text-[#475467]' };
    case 'no-target': return { label: 'Open-ended', className: 'bg-[#eef2fa] text-[#16336d]' };
    default: return { label: 'On track', className: 'bg-emerald-100 text-emerald-700' };
  }
}

export interface PlanDraft {
  id: string | null;
  name: string;
  tags: StudyPlanTag[];
  targetDate: string;
  courseCode: string;
  topicsPerDay: number;
  restDays: number[];
  revisionBufferDays: number;
  topicsText: string;
}

export const EMPTY_DRAFT: PlanDraft = {
  id: null, name: '', tags: [], targetDate: '', courseCode: '',
  topicsPerDay: 2, restDays: [], revisionBufferDays: 0, topicsText: '',
};
