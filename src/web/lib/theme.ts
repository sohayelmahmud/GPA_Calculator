export type AppTheme = 'primary' | 'glass';
export type AppMode = 'light' | 'dark';
const THEME_KEY = 'studenthub_theme_v1';
const MODE_KEY = 'studenthub_mode_v1';
export function loadTheme(): AppTheme {
  try { return localStorage.getItem(THEME_KEY) === 'glass' ? 'glass' : 'primary'; } catch { return 'primary'; }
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
