import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';
import { applyTheme } from './lib/theme';
import { fieldBlocksSwReload, isEditedFieldDirty } from '../shared/dirtyForm.ts';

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
    // over a dirty form. While an edited writing field is still on
    // screen, the reload waits and retries until the form is saved
    // or closed (the field unmounts) or submitted.
    // Only unsaved writing blocks: search/select/checkbox are
    // filter/navigation state. A cleared text field still blocks
    // (clearing is an edit); editing back to the initial value
    // unblocks. Initial values are captured on focus, before typing.
    const editedFields = new Map<Element, string | undefined>();
    const fieldValue = (field: Element) => field instanceof HTMLInputElement
      || field instanceof HTMLTextAreaElement
      ? field.value
      : field.textContent ?? '';
    const blockingField = (target: EventTarget | null): Element | null => {
      const field = target as Element | null;
      if (!field?.matches) return null;
      if (field.matches('[contenteditable="true"]')) return field;
      return fieldBlocksSwReload(
        field.tagName,
        field instanceof HTMLInputElement ? field.type : undefined,
      ) ? field : null;
    };
    document.addEventListener('focusin', (event) => {
      const field = blockingField(event.target);
      if (field && !editedFields.has(field)) editedFields.set(field, fieldValue(field));
    }, true);
    const trackEdited = (event: Event) => {
      const field = blockingField(event.target);
      if (field && !editedFields.has(field)) editedFields.set(field, undefined);
    };
    document.addEventListener('focusout', (event) => {
      const field = blockingField(event.target);
      // Unedited field: forget it, so a reused input showing a
      // different record later is not mistaken for dirty.
      if (field && editedFields.get(field) === fieldValue(field)) editedFields.delete(field);
    }, true);
    document.addEventListener('input', trackEdited, true);
    document.addEventListener('change', trackEdited, true);
    document.addEventListener('submit', () => editedFields.clear(), true);
    const hasDirtyForm = () => {
      for (const [field, initial] of editedFields) {
        if (!field.isConnected) {
          editedFields.delete(field);
          continue;
        }
        if (isEditedFieldDirty(initial, fieldValue(field))) return true;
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
