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
let circularSpreadSeq = 0;
// The clip animation must not outlive its transition: fill
// 'forwards' (needed against the shrink end blast) is retained
// by the browser and re-applies to the NEXT transition's
// snapshot pseudo-element — after a shrink, the next spread-out
// kept the old snapshot clipped to circle(0), so the page went
// blank around the growing circle (Jim, 22 Dec 2026). Cancel it
// once the transition finishes, and defensively before a new
// spread starts.
let circularClipAnimation: Animation | null = null;
export function circularSpread(
  // May return a promise: the new snapshot is captured only
  // after it settles (history-pop toggle renders on popstate,
  // after the callback returns — waiting keeps that render
  // before the animation instead of janking it mid-spread).
  update: () => void | Promise<void>,
  origin?: { x: number; y: number },
  direction: CircularDirection = 'out',
  // Mode of the TOP snapshot (new page spreading out, old page
  // shrinking in). Its pseudo-element gets an opaque page
  // background in that mode (CSS .vt-top-*), so the glass
  // cards' translucency cannot let the page underneath ghost
  // through inside the circle (Jim, 22 Dec 2026).
  topMode: AppMode = loadMode(),
) {
  const doc = document as Document & { startViewTransition?: (cb: () => void | Promise<void>) => { ready: Promise<void>; finished: Promise<void> } };
  const reducedMotion = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!doc.startViewTransition || !origin || reducedMotion) { void update(); return; }
  circularClipAnimation?.cancel();
  circularClipAnimation = null;
  // Shrink puts the OLD snapshot on top (CSS .vt-shrink swaps the
  // z-indexes) and clips it down to the button.
  // vt-running drops glass backdrop blur for the transition
  // only (CSS): every card blurring 24px made snapshot capture
  // and the clip frames jank on phone (Jim, 22 Dec 2026:
  // Plans/Tasks toggle laggy; profiled 83ms frame gaps with
  // blur, 17ms without). Cards sit on the flat page gradient,
  // so unblurred they look the same; navbar keeps its blur.
  document.documentElement.classList.add('vt-running');
  document.documentElement.classList.toggle('vt-shrink', direction === 'in');
  document.documentElement.classList.toggle('vt-top-dark', topMode === 'dark');
  document.documentElement.classList.toggle('vt-top-light', topMode === 'light');
  const transition = doc.startViewTransition(update);
  // Only the latest transition may remove the classes: a stale
  // cleanup landing during a newer shrink would swap the
  // z-indexes back mid-animation.
  const mine = ++circularSpreadSeq;
  const cleanup = () => {
    if (mine !== circularSpreadSeq) return;
    document.documentElement.classList.remove('vt-running', 'vt-shrink', 'vt-top-dark', 'vt-top-light');
    // Transition finished = snapshot pseudo-elements are gone, so
    // cancelling the held final clip cannot blast; it only stops
    // the retained fill leaking into the next transition.
    circularClipAnimation?.cancel();
    circularClipAnimation = null;
  };
  void transition.finished.then(cleanup).catch(cleanup);
  void transition.ready.then(() => {
    const radius = Math.hypot(Math.max(origin.x, innerWidth - origin.x), Math.max(origin.y, innerHeight - origin.y));
    const at = `at ${origin.x}px ${origin.y}px`;
    circularClipAnimation = document.documentElement.animate(
      direction === 'in'
        ? { clipPath: [`circle(${radius}px ${at})`, `circle(0px ${at})`] }
        : { clipPath: [`circle(0px ${at})`, `circle(${radius}px ${at})`] },
      {
        duration: 550, easing: 'ease-in-out',
        // Hold the final clip until the snapshot is torn down.
        // Without fill, the shrink's clip vanishes the moment the
        // animation ends while the old snapshot still exists, so
        // the full dark page blasts back for a frame before the
        // transition finishes (Jim, 22 Dec 2026). The held clip is
        // cancelled in cleanup once finished, so it cannot leak
        // into the next transition either.
        fill: 'forwards',
        pseudoElement: direction === 'in' ? '::view-transition-old(root)' : '::view-transition-new(root)',
      },
    );
  }).catch(cleanup);
}
export function spreadMode(mode: AppMode, origin?: { x: number; y: number }) {
  // Dark spreads out over the light; light is the dark shrinking
  // back into the button (Jim, 22 Dec 2026). Either way the top
  // snapshot is the dark page, so its opaque background is dark.
  circularSpread(() => saveMode(mode), origin, mode === 'dark' ? 'out' : 'in', 'dark');
}
export function spreadTheme(theme: AppTheme, origin?: { x: number; y: number }) {
  circularSpread(() => saveTheme(theme), origin);
}
