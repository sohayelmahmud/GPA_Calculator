export type AppTheme = 'primary' | 'glass';
export type AppMode = 'light' | 'dark';
const THEME_KEY = 'studenthub_theme_v1';
const MODE_KEY = 'studenthub_mode_v1';
const OWNER_KEY = 'studenthub_theme_owner_v1';
const PENDING_KEY = 'studenthub_theme_pending_sync_v1';
export const THEME_CHANGE_EVENT = 'studenthub:theme-change';
export function loadTheme(): AppTheme {
  try { return localStorage.getItem(THEME_KEY) === 'primary' ? 'primary' : 'glass'; } catch { return 'glass'; }
}
export function loadMode(): AppMode {
  try { return localStorage.getItem(MODE_KEY) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
}
export function applyTheme(theme: AppTheme = loadTheme(), mode: AppMode = loadMode()) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.mode = mode;
}
function notifyThemeChange() {
  try { window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT)); } catch {}
}
export function saveTheme(theme: AppTheme, opts?: { silent?: boolean }) {
  try { localStorage.setItem(THEME_KEY, theme); } catch {}
  applyTheme(theme, loadMode());
  if (!opts?.silent) notifyThemeChange();
}
export function saveMode(mode: AppMode, opts?: { silent?: boolean }) {
  try { localStorage.setItem(MODE_KEY, mode); } catch {}
  applyTheme(loadTheme(), mode);
  if (!opts?.silent) notifyThemeChange();
}
/** Whose customization the local theme cache holds (null = guest/none). */
export function loadThemeOwner(): string | null {
  try { return localStorage.getItem(OWNER_KEY); } catch { return null; }
}
export function saveThemeOwner(ownerId: string | null) {
  try {
    if (ownerId) localStorage.setItem(OWNER_KEY, ownerId);
    else localStorage.removeItem(OWNER_KEY);
  } catch {}
}
export function hasPendingThemeSync(userId: string): boolean {
  try { return localStorage.getItem(`${PENDING_KEY}:${userId}`) === 'true'; } catch { return false; }
}
export function setPendingThemeSync(userId: string, pending: boolean) {
  try {
    if (pending) localStorage.setItem(`${PENDING_KEY}:${userId}`, 'true');
    else localStorage.removeItem(`${PENDING_KEY}:${userId}`);
  } catch {}
}

// Telegram-style circular reveal from the tapped button. Shared by
// the dark toggle and the navbar toggle circle page change (Jim,
// 20 Dec 2026). Direction (Jim, 22 Dec 2026): 'out' spreads the
// new page/mode roundly from the button to the whole screen
// (dark on, default page -> toggle page); 'in' is the reverse —
// the old page/mode shrinks back into the button, revealing the
// new one underneath (light on: the dark shrinks in; toggle page
// -> default page). No View Transition support, no origin, or
// prefers-reduced-motion: apply instantly, no animation.
export type CircularDirection = 'out' | 'in';
export function circularSpread(update: () => void, origin?: { x: number; y: number }, direction: CircularDirection = 'out') {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> } };
  const reducedMotion = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!doc.startViewTransition || !origin || reducedMotion) { update(); return; }
  // Shrink puts the OLD snapshot on top (CSS .vt-shrink swaps the
  // z-indexes) and clips it down to the button.
  if (direction === 'in') document.documentElement.classList.add('vt-shrink');
  const transition = doc.startViewTransition(update);
  const cleanup = () => document.documentElement.classList.remove('vt-shrink');
  void transition.finished.then(cleanup).catch(cleanup);
  void transition.ready.then(() => {
    const radius = Math.hypot(Math.max(origin.x, innerWidth - origin.x), Math.max(origin.y, innerHeight - origin.y));
    const at = `at ${origin.x}px ${origin.y}px`;
    document.documentElement.animate(
      direction === 'in'
        ? { clipPath: [`circle(${radius}px ${at})`, `circle(0px ${at})`] }
        : { clipPath: [`circle(0px ${at})`, `circle(${radius}px ${at})`] },
      {
        duration: 550, easing: 'ease-in-out',
        pseudoElement: direction === 'in' ? '::view-transition-old(root)' : '::view-transition-new(root)',
      },
    );
  }).catch(() => {});
}
export function spreadMode(mode: AppMode, origin?: { x: number; y: number }) {
  // Dark spreads out over the light; light is the dark shrinking
  // back into the button (Jim, 22 Dec 2026).
  circularSpread(() => saveMode(mode), origin, mode === 'dark' ? 'out' : 'in');
}
export function spreadTheme(theme: AppTheme, origin?: { x: number; y: number }) {
  circularSpread(() => saveTheme(theme), origin);
}
