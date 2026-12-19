import { pktToday, planStats } from '@shared/studyPlan';
import { Card, Icon } from '../shared';
import { usePlanSettings } from './planSettings';
import { usePlans } from './usePlans';

/** Home card for Study Plans (Show on Home in Plan settings):
 *  today's topics across active plans, tickable in place, missed
 *  topics flagged. Own card under Deadlines/Tasks, never mixed in. */
export default function PlansCard({ userId, onOpenPlans }: {
  userId: string | null;
  onOpenPlans?: () => void;
}) {
  const { settings } = usePlanSettings(Boolean(userId));
  const { plans, toggleItem } = usePlans(userId);
  if (!settings.showOnHome) return null;

  const today = pktToday();
  const rows = plans
    .filter((plan) => !plan.archived)
    .flatMap((plan) => {
      const stats = planStats(plan, today);
      return [
        ...stats.overdueItems.map((item) => ({ plan, item, missed: true })),
        ...stats.todayItems.map((item) => ({ plan, item, missed: false })),
      ];
    });

  // Nothing today or missed: no card at all (Jim, 20 Dec 2026).
  if (rows.length === 0) return null;

  return (
    <Card compact dense className="mt-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-[#172235]">Study Plans</h2>
        {onOpenPlans && (
          <button type="button" onClick={onOpenPlans} className="inline-flex items-center gap-1 rounded-full px-2 text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>
            All plans <Icon name="chevron" className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {rows.length ? (
        <div className="mt-1.5 divide-y divide-[#eef0ec]">
          {rows.map(({ plan, item, missed }) => (
            <div key={`${plan.id}-${item.id}`} className="flex items-center gap-3 py-2">
              <button type="button" aria-label={item.done ? `Mark ${item.title} not done` : `Mark ${item.title} done`}
                aria-pressed={item.done} onClick={() => toggleItem(plan, item.id)}
                style={{ minWidth: 0, minHeight: 0 }}
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 transition active:scale-95 ${item.done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-[#94a3b8] bg-white text-transparent'}`}>
                <Icon name="check" className="h-4 w-4" />
              </button>
              <span className="min-w-0 flex-1">
                <span className={`block break-words text-sm font-semibold ${item.done ? 'text-[#667085] line-through' : 'text-[#172235]'}`}>{item.title}</span>
                <span className="block break-words text-xs text-[#667085]">
                  {plan.name}{missed && !item.done ? <span className="font-bold text-red-700"> · Missed</span> : null}
                </span>
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  );
}
