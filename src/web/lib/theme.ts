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

// Telegram-style circular reveal from the tapped button
export function spreadMode(mode: AppMode, origin?: { x: number; y: number }) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (!doc.startViewTransition || !origin) { saveMode(mode); return; }
  const transition = doc.startViewTransition(() => saveMode(mode));
  void transition.ready.then(() => {
    const radius = Math.hypot(Math.max(origin.x, innerWidth - origin.x), Math.max(origin.y, innerHeight - origin.y));
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${origin.x}px ${origin.y}px)`, `circle(${radius}px at ${origin.x}px ${origin.y}px)`] },
      { duration: 550, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => {});
}
export function spreadTheme(theme: AppTheme, origin?: { x: number; y: number }) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (!doc.startViewTransition || !origin) { saveTheme(theme); return; }
  const transition = doc.startViewTransition(() => saveTheme(theme));
  void transition.ready.then(() => {
    const radius = Math.hypot(Math.max(origin.x, innerWidth - origin.x), Math.max(origin.y, innerHeight - origin.y));
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${origin.x}px ${origin.y}px)`, `circle(${radius}px at ${origin.x}px ${origin.y}px)`] },
      { duration: 550, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => {});
}
