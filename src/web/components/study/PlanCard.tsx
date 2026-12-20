import { planStats, type StudyPlan } from '@shared/studyPlan';
import { dateLabel, statusChip } from './planHelpers';

/** All-plans card: ring beside title/status/date, all of
 *  today's topics full width (split 20 Dec 2026). */
export default function PlanCard({ plan, today, droppedCodes, onOpen }: {
  plan: StudyPlan;
  today: string;
  droppedCodes: string[];
  onOpen: () => void;
}) {
  const stats = planStats(plan, today);
  const chip = statusChip(plan, today);
  const todayTopics = stats.todayItems.length ? stats.todayItems : stats.overdueItems;
  const ringR = 26;
  const ringC = 2 * Math.PI * ringR;
  return (

<button key={plan.id} type="button" onClick={onOpen}
  className="flex min-h-[150px] flex-col rounded-2xl bg-white p-3.5 text-left shadow-sm">
  <span className="flex items-start gap-3">
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="line-clamp-2 text-[15px] font-semibold leading-snug text-[#172235]">{plan.name}</span>
      {/* Status chip and tags on the same line (Jim,
          20 Dec 2026). */}
      <span className="mt-1.5 flex flex-wrap items-center gap-1">
        <span className={`w-fit rounded-full px-2 py-0.5 text-[11px] font-extrabold ${chip.className}`}>{chip.label}</span>
        {(plan.tags ?? []).map((tag) => (
          <span key={tag.title} className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ backgroundColor: tag.color === 'none' ? '#64748b' : tag.color }}>{tag.title}</span>
        ))}
      </span>
      <span className="mt-1 text-xs text-[#667085]">
        {plan.targetDate
          ? `${dateLabel(plan.targetDate)}${stats.daysLeft !== null ? ` · ${stats.daysLeft < 0 ? `${-stats.daysLeft}d ago` : stats.daysLeft === 0 ? 'today' : `${stats.daysLeft}d left`}` : ''}`
          : 'No target date'}
        {plan.courseCode ? ` · ${plan.courseCode}` : ''}
      </span>
      {plan.courseCode && droppedCodes.includes(plan.courseCode) && (
        <span className="mt-1 w-fit rounded bg-[#eef2f7] px-1.5 py-0.5 text-[11px] font-bold text-[#475467]">Course dropped</span>
      )}
    </span>
    <span className="relative h-16 w-16 shrink-0" aria-label={`${stats.percent}% done`}>
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle cx="32" cy="32" r={ringR} fill="none" stroke="#e8edf7" strokeWidth="7" />
        <circle cx="32" cy="32" r={ringR} fill="none" stroke="#059669" strokeWidth="7"
          strokeLinecap="round" strokeDasharray={ringC}
          strokeDashoffset={ringC * (1 - stats.percent / 100)} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[15px] font-extrabold text-[#16336d]">
        {stats.percent}%
      </span>
    </span>
  </span>
  {/* All of today's topics, full width (Jim, 20 Dec 2026). */}
  <span className="mt-2 w-full text-[13px] font-semibold text-[#344054]">
    {todayTopics.length
      ? todayTopics.map((item, i) => (
        <span key={item.id} className="block">{i === 0 ? 'Today: ' : ''}{item.title}</span>
      ))
      : stats.status === 'done' ? 'All topics done' : 'Nothing due today'}
  </span>
  <span className="mt-auto w-full pt-2 text-xs text-[#667085]">{stats.doneCount}/{stats.total} topics</span>
</button>
    
  );
}
