// Phone back-button rules (Jim):
// - Subpage (not in the navbar): back goes to where he came from.
// - Navbar page other than Home: back goes Home.
// - Home: back exits the app (browser default, we do nothing).
export type BackAction = 'parent' | 'home' | 'exit';

export function backAction(view: { tab: string; subpage?: string | null }): BackAction {
  if (view.subpage) return 'parent';
  if (view.tab !== 'Today') return 'home';
  return 'exit';
}

// History stack shape that implements the rules with real history
// entries: [Today] at the bottom, at most one navbar page above it,
// subpages pushed on top of their parent. Switching between navbar
// pages replaces the top entry instead of stacking, so back from any
// navbar page lands on Today, and back from Today exits.
export function tabHistoryMode(currentTab: string, nextTab: string): 'push' | 'replace' | 'back' | 'none' {
  if (nextTab === currentTab) return 'none';
  if (nextTab === 'Today') return 'back';
  if (currentTab === 'Today') return 'push';
  return 'replace';
}
