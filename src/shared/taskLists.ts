// Tasks list tabs: Personal is constant (Jim, 21 Dec 2026) —
// always first, always the default, never renamed, deleted or
// reordered. Custom lists follow in their saved order and can be
// reordered, renamed and deleted. The earlier custom-default
// concept (any list pinned first) kept bugging: Personal would not
// become default again cleanly, so it is removed, not patched.
// Existing saved order/default data is read safely: Personal is
// forced first wherever the old order put it, and every custom
// list in the old order keeps its relative place — no list lost.
import { taskGroupSlug } from './deadlines.ts';

export interface TaskListTab {
  slug: string;
  name: string;
}

export const PERSONAL_TAB: TaskListTab = { slug: 'personal', name: 'Personal' };

/** Display order: Personal first (constant), then custom lists in
 *  the saved tab order; lists missing from the saved order keep
 *  their natural order last. A stale order from the custom-default
 *  era (another list first, Personal anywhere) cannot move
 *  Personal or drop a custom list. */
export function displayTaskListTabs(
  tabs: TaskListTab[],
  tabOrder: string[],
): TaskListTab[] {
  const custom = tabs.filter((t) => t.slug !== 'personal');
  const rank = new Map(tabOrder.map((slug, i) => [slug, i]));
  const ordered = [...custom].sort(
    (a, b) => (rank.get(a.slug) ?? Number.MAX_SAFE_INTEGER)
      - (rank.get(b.slug) ?? Number.MAX_SAFE_INTEGER),
  );
  return [PERSONAL_TAB, ...ordered];
}

/** Swap a custom tab with its neighbour. Personal (index 0) never
 *  moves and nothing swaps into its place; returns null when the
 *  swap cannot happen. The full display order comes back, so
 *  persisting from it can never drop a list. */
export function swapTaskListTab(
  displayTabs: TaskListTab[],
  slug: string,
  step: -1 | 1,
): TaskListTab[] | null {
  if (slug === 'personal') return null;
  const from = displayTabs.findIndex((t) => t.slug === slug);
  const to = from + step;
  if (from <= 0 || to <= 0 || to >= displayTabs.length) return null;
  const next = [...displayTabs];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Custom list names to persist for a display order: every custom
 *  tab, Personal excluded (built-in constant). */
export function customNamesForTabs(displayTabs: TaskListTab[]): string[] {
  return displayTabs.filter((t) => t.slug !== 'personal').map((t) => t.name);
}

/** Manage-lists reorder (custom names only) -> full tab order.
 *  Personal stays first; any tab the managed names did not mention
 *  keeps its place last, so a partial list can never delete one. */
export function manageReorderTabOrder(
  displayTabs: TaskListTab[],
  reorderedCustomNames: string[],
): string[] {
  const next = reorderedCustomNames
    .map((name) => taskGroupSlug(name))
    .filter((slug) => slug && slug !== 'personal');
  for (const tab of displayTabs) {
    if (tab.slug !== 'personal' && !next.includes(tab.slug)) next.push(tab.slug);
  }
  return ['personal', ...next];
}
