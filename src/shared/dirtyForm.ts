// Service-worker update reload guard (pure logic, unit-tested).
//
// Only fields holding unsaved student writing block the reload.
// Search boxes, selects and checkboxes/radios are navigation/filter
// state, not writing: they never block. A text field the student
// edited blocks even when they cleared it back to empty — clearing
// is an edit too, and reloading would resurrect the old value.
// Editing a field back to exactly its initial value unblocks.

const NON_BLOCKING_INPUT_TYPES = new Set([
  'search', 'checkbox', 'radio', 'button', 'submit', 'reset',
  'hidden', 'file', 'range', 'color', 'image',
]);

export function fieldBlocksSwReload(tagName: string, inputType?: string): boolean {
  const tag = tagName.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false; // SELECT and contenteditable handled by caller tag
  return !NON_BLOCKING_INPUT_TYPES.has((inputType ?? 'text').toLowerCase());
}

export function isEditedFieldDirty(
  initialValue: string | undefined,
  currentValue: string,
): boolean {
  // No captured initial (autofill/programmatic): an edit happened,
  // so treat it as dirty, cleared or not.
  if (initialValue === undefined) return true;
  return currentValue !== initialValue;
}
