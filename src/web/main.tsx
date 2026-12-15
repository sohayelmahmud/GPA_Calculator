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
    // page runs the fresh shell instead of the cached one.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // First install claims the page too; only reload on updates.
      if (!hadController || reloading) return;
      reloading = true;
      window.location.reload();
    });
  });
}
