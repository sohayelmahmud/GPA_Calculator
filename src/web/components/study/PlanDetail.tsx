import { planStats, rebalancePlan, type RebalanceMode, type StudyPlan } from '@shared/studyPlan';
import { Card, Icon } from '@/components/shared';
import { dateLabel, statusChip } from './planHelpers';

/** Inside one plan: today, missed + rebalance, upcoming
 *  and done expanding in their own cards (split
 *  20 Dec 2026). */
export default function PlanDetail({ plan, today, droppedCodes, showDoneSection,
  showUpcoming, setShowUpcoming, showDone, setShowDone,
  onClose, onEdit, onToggleArchive, onDelete, onToggleItem, onRebalance }: {
  plan: StudyPlan;
  today: string;
  droppedCodes: string[];
  showDoneSection: boolean;
  showUpcoming: boolean;
  setShowUpcoming: (fn: (v: boolean) => boolean) => void;
  showDone: boolean;
  setShowDone: (fn: (v: boolean) => boolean) => void;
  onClose: () => void;
  onEdit: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
  onToggleItem: (itemId: string) => void;
  onRebalance: (mode: RebalanceMode) => void;
}) {
  const stats = planStats(plan, today);
  const chip = statusChip(plan, today);
  const spreadPreview = rebalancePlan(plan, 'spread', today);
  const catchupPreview = rebalancePlan(plan, 'catchup', today);
const itemRow = (itemId: string, title: string, done: boolean) => (
  <div key={itemId} className="flex items-center gap-3 py-2">
    <button type="button" aria-label={done ? `Mark ${title} not done` : `Mark ${title} done`}
      aria-pressed={done} onClick={() => onToggleItem(itemId)}
      style={{ minWidth: 0, minHeight: 0 }}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 transition active:scale-95 ${done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-[#94a3b8] bg-white text-transparent'}`}>
      <Icon name="check" className="h-4 w-4" />
    </button>
    <span className={`min-w-0 break-words text-sm font-medium ${done ? 'text-[#667085] line-through' : 'text-[#172235]'}`}>{title}</span>
  </div>
);
  return (
<div className="space-y-3">
  <button type="button" onClick={onClose}
    className="flex items-center gap-1 text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
    <Icon name="chevron" className="h-4 w-4 rotate-180" /> All plans
  </button>
  <Card>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="break-words text-lg font-semibold text-[#172235]">{plan.name}</h2>
        <p className="mt-0.5 text-xs text-[#667085]">
          {plan.targetDate ? `Target ${dateLabel(plan.targetDate)}` : 'No target date'}
          {stats.daysLeft !== null && plan.targetDate
            ? ` · ${stats.daysLeft < 0 ? `${-stats.daysLeft} days ago` : stats.daysLeft === 0 ? 'today' : `${stats.daysLeft} days left`}` : ''}
          {plan.courseCode ? ` · ${plan.courseCode}` : ''}
          {` · ${plan.topicsPerDay}/day`}
        </p>
        {(plan.tags?.length ?? 0) > 0 && (
          <span className="mt-1.5 flex flex-wrap gap-1">
            {plan.tags.map((tag) => (
              <span key={tag.title} className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ backgroundColor: tag.color === 'none' ? '#64748b' : tag.color }}>{tag.title}</span>
            ))}
          </span>
        )}
        {plan.courseCode && droppedCodes.includes(plan.courseCode) && (
          <span className="mt-1 inline-block rounded bg-[#eef2f7] px-1.5 py-0.5 text-[11px] font-bold text-[#475467]">Course dropped — plan kept</span>
        )}
      </div>
      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-extrabold ${chip.className}`}>{chip.label}</span>
    </div>
    <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#e8edf7]">
      <div className="h-full rounded-full bg-emerald-600" style={{ width: `${stats.percent}%` }} />
    </div>
    <p className="mt-1.5 text-xs font-semibold text-[#667085]">
      {stats.percent}% done · {stats.doneCount}/{stats.total} topics
      {stats.finishDate ? ` · finishes ${dateLabel(stats.finishDate)}` : ''}
    </p>
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" onClick={onEdit}
        className="rounded-full bg-[#eef2fa] px-3.5 py-2 text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>Edit</button>
      <button type="button" onClick={onToggleArchive}
        className="rounded-full bg-[#eef2f7] px-3.5 py-2 text-sm font-bold text-[#475467]" style={{ minHeight: 0 }}>
        {plan.archived ? 'Unarchive' : 'Archive'}
      </button>
      <button type="button" onClick={onDelete}
        className="rounded-full bg-red-50 px-3.5 py-2 text-sm font-bold text-red-700" style={{ minHeight: 0 }}>Delete</button>
    </div>
  </Card>

  {stats.overdueItems.length > 0 && (
    <Card>
      <h3 className="text-sm font-extrabold text-red-700">Missed ({stats.overdueItems.length})</h3>
      <div className="divide-y divide-[#eef0ec]">
        {stats.overdueItems.map((item) => itemRow(item.id, item.title, item.done))}
      </div>
      <p className="mt-2 text-xs font-bold text-[#475467]">Get back on track:</p>
      <div className="mt-2 space-y-2">
        <button type="button" onClick={() => onRebalance('spread')}
          className="w-full rounded-xl bg-[#16336d] px-3.5 py-2.5 text-left text-sm font-bold text-white" style={{ minHeight: 0 }}>
          Spread remaining — {plan.topicsPerDay}/day from today
          {spreadPreview.finishDate ? `, finishes ${dateLabel(spreadPreview.finishDate)}` : ''}
        </button>
        <button type="button" onClick={() => onRebalance('catchup')}
          className="w-full rounded-xl bg-[#eef2fa] px-3.5 py-2.5 text-left text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
          Catch up — missed topics on top of next 3 study days
          {catchupPreview.finishDate ? `, finishes ${dateLabel(catchupPreview.finishDate)}` : ''}
        </button>
        <button type="button" onClick={() => onRebalance('keep')}
          className="w-full rounded-xl bg-[#eef2f7] px-3.5 py-2.5 text-left text-sm font-bold text-[#475467]" style={{ minHeight: 0 }}>
          Keep dates — missed stays missed
        </button>
      </div>
    </Card>
  )}

  <Card>
    <h3 className="text-sm font-extrabold text-[#172235]">Today · {dateLabel(today)}</h3>
    {stats.todayItems.length === 0
      ? <p className="mt-2 text-sm text-[#667085]">{stats.status === 'done' ? 'All topics done.' : 'Nothing scheduled today.'}</p>
      : <div className="divide-y divide-[#eef0ec]">
        {stats.todayItems.map((item) => itemRow(item.id, item.title, item.done))}
      </div>}
  </Card>

  {stats.upcomingByDate.length > 0 && (
    <section className="rounded-xl border border-[#e7e8e3] bg-white shadow-sm">
      <button type="button" aria-expanded={showUpcoming} onClick={() => setShowUpcoming((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left">
        <span className="text-sm font-extrabold text-[#475467]">
          Upcoming ({stats.upcomingByDate.reduce((sum, day) => sum + day.items.length, 0)})
        </span>
        <Icon name="chevron" className={`h-4 w-4 text-[#667085] transition-transform ${showUpcoming ? 'rotate-90' : ''}`} />
      </button>
      {showUpcoming && (
        <div className="px-4 pb-3">
          {stats.upcomingByDate.map((day) => (
            <div key={day.date} className="mb-2 last:mb-0">
              <p className="text-xs font-extrabold uppercase tracking-wide text-[#667085]">{dateLabel(day.date)}</p>
              <div className="divide-y divide-[#eef0ec]">
                {day.items.map((item) => itemRow(item.id, item.title, item.done))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )}

  {showDoneSection && stats.doneItems.length > 0 && (
    <section className="rounded-xl border border-[#e7e8e3] bg-white shadow-sm">
      <button type="button" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left">
        <span className="text-sm font-extrabold text-[#475467]">Done ({stats.doneItems.length})</span>
        <Icon name="chevron" className={`h-4 w-4 text-[#667085] transition-transform ${showDone ? 'rotate-90' : ''}`} />
      </button>
      {showDone && (
        <div className="px-4 pb-3">
          <div className="divide-y divide-[#eef0ec]">
            {stats.doneItems.map((item) => itemRow(item.id, item.title, item.done))}
          </div>
        </div>
      )}
    </section>
  )}
</div>
  );
}
