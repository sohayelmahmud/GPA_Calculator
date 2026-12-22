import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';
import { applyTheme } from './lib/theme';

applyTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((registration) => {
      void registration.update().catch(() => undefined);
      // Resumed PWA (no fresh navigation) must still pick up new deploys
      // instead of running the old bundle in memory indefinitely.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void registration.update().catch(() => undefined);
      });
    }).catch((error: unknown) => {
      console.error('Service worker registration failed:', error);
    });
    // A new service worker took over (new deploy): reload once so the
    // page runs the fresh shell instead of the cached one — but never
    // over a dirty form. Fields the student actually edited are
    // tracked; while any edited field is still on screen with
    // content, the reload waits and retries until the form is saved
    // or closed (the field unmounts) or submitted.
    const editedFields = new Set<Element>();
    const trackEdited = (event: Event) => {
      const target = event.target as Element | null;
      if (target?.matches?.('input, textarea, select, [contenteditable="true"]')) {
        editedFields.add(target);
      }
    };
    document.addEventListener('input', trackEdited, true);
    document.addEventListener('change', trackEdited, true);
    document.addEventListener('submit', () => editedFields.clear(), true);
    const hasDirtyForm = () => {
      for (const field of editedFields) {
        if (!field.isConnected) {
          editedFields.delete(field);
          continue;
        }
        const value = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
          ? field.value
          : field instanceof HTMLSelectElement
            ? field.value
            : field.textContent ?? '';
        if (value.trim() !== '') return true;
      }
      return false;
    };
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // First install claims the page too; only reload on updates.
      if (!hadController || reloading) return;
      reloading = true;
      const reloadWhenClean = () => {
        if (!hasDirtyForm()) {
          window.location.reload();
          return;
        }
        window.setTimeout(reloadWhenClean, 3000);
      };
      reloadWhenClean();
    });
  });
}
