export type AppTheme = 'primary' | 'glass';
export type AppMode = 'light' | 'dark';
const THEME_KEY = 'studenthub_theme_v1';
const MODE_KEY = 'studenthub_mode_v1';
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
export function saveTheme(theme: AppTheme) {
  try { localStorage.setItem(THEME_KEY, theme); } catch {}
  applyTheme(theme, loadMode());
}
export function saveMode(mode: AppMode) {
  try { localStorage.setItem(MODE_KEY, mode); } catch {}
  applyTheme(loadTheme(), mode);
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
