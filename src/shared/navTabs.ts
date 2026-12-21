// Fixed navbar (Jim, 22 Dec 2026): Home / Calendar / Tasks /
// Papers / GPA, always in this order. No edit, no rearrange, no
// chosen defaults — pair defaults are fixed (Home, Tasks, Papers,
// GPA) and the round toggle shows the opposite page. Old saved
// order/default preferences are ignored wherever they still sit.
export const FIXED_NAV_TABS = ['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa'] as const;
export type MainNavTab = (typeof FIXED_NAV_TABS)[number];
