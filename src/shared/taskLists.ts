// Tasks list tabs: Personal (built-in) + custom lists. The default
// list is pinned first and locked in reorder mode; every other tab
// (Personal included) is movable. Tab order is stored as slugs
// (taskListOrder preference) because custom-group storage
// (taskGroups names) cannot express Personal's position — and
// deriving saved names from the movable tabs alone dropped the
// pinned custom default from storage (Jim, 21 Dec 2026).
import { taskGroupSlug } from './deadlines.ts';

export interface TaskListTab {
  slug: string;
  name: string;
}

/** Display order: pinned default first, then the saved tab order;
 *  tabs missing from the saved order keep their natural order last. */
export function displayTaskListTabs(
  tabs: TaskListTab[],
  pinnedDefault: string,
  tabOrder: string[],
): TaskListTab[] {
  const pinned = tabs.find((t) => t.slug === pinnedDefault);
  const rest = tabs.filter((t) => t.slug !== pinnedDefault);
  const rank = new Map(tabOrder.map((slug, i) => [slug, i]));
  const orderedRest = [...rest].sort(
    (a, b) => (rank.get(a.slug) ?? Number.MAX_SAFE_INTEGER)
      - (rank.get(b.slug) ?? Number.MAX_SAFE_INTEGER),
  );
  return pinned ? [pinned, ...orderedRest] : orderedRest;
}

/** Swap a movable tab with its neighbour. The pinned tab at index 0
 *  never moves; returns null when the swap cannot happen. The full
 *  display order comes back, so persisting from it can never drop
 *  the pinned default. */
export function swapTaskListTab(
  displayTabs: TaskListTab[],
  slug: string,
  step: -1 | 1,
): TaskListTab[] | null {
  const from = displayTabs.findIndex((t) => t.slug === slug);
  const to = from + step;
  if (from <= 0 || to <= 0 || to >= displayTabs.length) return null;
  const next = [...displayTabs];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Custom list names to persist for a display order: every custom
 *  tab, pinned default included, Personal excluded (built-in). */
export function customNamesForTabs(displayTabs: TaskListTab[]): string[] {
  return displayTabs.filter((t) => t.slug !== 'personal').map((t) => t.name);
}

/** Manage-lists reorder (custom names only) -> full tab order.
 *  Personal keeps its movable slot; the pinned default stays first
 *  wherever it sits in the managed names. */
export function manageReorderTabOrder(
  displayTabs: TaskListTab[],
  pinnedDefault: string,
  reorderedCustomNames: string[],
): string[] {
  const movableCustom = reorderedCustomNames
    .map((name) => taskGroupSlug(name))
    .filter((slug) => slug && slug !== pinnedDefault && slug !== 'personal');
  const movable = displayTabs.slice(1).map((t) => t.slug);
  const personalAt = movable.indexOf('personal');
  const nextMovable = [...movableCustom];
  if (personalAt >= 0) nextMovable.splice(Math.min(personalAt, nextMovable.length), 0, 'personal');
  // Any tab the managed names did not mention keeps its place last,
  // so a partial list can never delete a list.
  for (const slug of movable) {
    if (!nextMovable.includes(slug)) nextMovable.push(slug);
  }
  return [pinnedDefault, ...nextMovable];
}
