import { useEffect, useState } from 'react';
import type { StudyPlan } from '@shared/studyPlan';
import {
  fetchPlans, hasPendingPlanSync, loadCachedPlans, persistPlan,
} from '@/lib/studyPlans';
import { GUEST_MERGED_EVENT } from '@/lib/activeAccount';

/** Light plans reader for Home/Calendar cards: cached copy first
 *  (instant, offline), server copy refreshes it when signed in and
 *  nothing is queued. Toggling a topic persists like the Plans
 *  page does (local at once, queued sync). */
export function usePlans(userId: string | null) {
  const [plans, setPlans] = useState<StudyPlan[]>(() => loadCachedPlans(userId));
  useEffect(() => {
    setPlans(loadCachedPlans(userId));
    if (!userId) return;
    let cancelled = false;
    fetchPlans(userId).then((server) => {
      if (cancelled || hasPendingPlanSync(userId)) return;
      setPlans(server);
    }).catch(() => { /* cached plans stay */ });
    const onMerged = () => setPlans(loadCachedPlans(userId));
    window.addEventListener(GUEST_MERGED_EVENT, onMerged);
    return () => { cancelled = true; window.removeEventListener(GUEST_MERGED_EVENT, onMerged); };
  }, [userId]);

  const toggleItem = (plan: StudyPlan, itemId: string) => {
    const stamped: StudyPlan = {
      ...plan,
      updatedAt: new Date().toISOString(),
      items: plan.items.map((item) => item.id === itemId
        ? { ...item, done: !item.done, doneAt: !item.done ? new Date().toISOString() : null }
        : item),
    };
    const next = plans.map((item) => (item.id === plan.id ? stamped : item));
    setPlans(next);
    persistPlan(userId, next, { kind: 'upsert', plan: stamped });
  };

  return { plans, toggleItem };
}
