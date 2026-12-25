import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  MATERIAL_MAX_BYTES, canManageMaterials, materialCounts, materialMeta,
  searchMaterials, validateMaterialInput, type Material,
} from '../src/shared/materials.ts';
import {
  destinationForTab, destinationMeta, pairLevelFor, pairToggleMode,
  secondaryForDestination, slotDestination,
} from '../src/shared/secondaryNav.ts';
import { tabFromSearch, tabSearch } from '../src/shared/backNavigation.ts';
import { GITHUB_REPO_URL } from '../src/shared/appInfo.ts';

const material = (patch: Partial<Material>): Material => ({
  id: 1, courseId: 'CSC241', courseCode: 'CSC241',
  courseName: 'Object Oriented Programming', kind: 'notes',
  title: 'Unit 3 — Inheritance', label: 'Lectures 11–17', details: null,
  linkUrl: null, sizeBytes: 2_400_000, hasFile: true,
  createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z',
  ...patch,
});

test('notes is a real tab in the Papers pair, not coming-soon', () => {
  assert.deepEqual(destinationMeta('notes').action, { kind: 'tab', tab: 'Notes' });
  assert.equal(secondaryForDestination('papers').destination, 'notes');
  assert.equal(secondaryForDestination('notes').destination, 'papers');
  assert.equal(slotDestination('Papers', 'notes'), 'notes');
  assert.equal(slotDestination('Notes', 'papers'), 'papers');
  assert.equal(destinationForTab('Notes'), 'notes');
  assert.equal(tabSearch('Notes'), '?tab=notes');
  assert.equal(tabFromSearch('?tab=notes'), 'Notes');
  // Pair history like Tasks/Plans: Notes above Papers.
  assert.equal(pairToggleMode('papers', 'notes'), 'push');
  assert.equal(pairToggleMode('notes', 'papers', 1), 'pop');
  assert.equal(pairToggleMode('notes', 'papers', null), 'replace');
  assert.equal(pairLevelFor('notes'), 1);
  assert.equal(pairLevelFor('papers'), 0);
});

test('segmented counts cover slides, notes and resources', () => {
  const counts = materialCounts([
    material({ id: 1, kind: 'slides' }),
    material({ id: 2, kind: 'slides' }),
    material({ id: 3, kind: 'notes' }),
    material({ id: 4, kind: 'resources', hasFile: false, linkUrl: 'https://example.com' }),
  ]);
  assert.deepEqual(counts, { slides: 2, notes: 1, resources: 1 });
  assert.deepEqual(materialCounts([]), { slides: 0, notes: 0, resources: 0 });
});

test('token search: AND across title/details/label/course, partial, case-insensitive', () => {
  const list = [
    material({
      id: 1, title: 'Unit 3 — Inheritance', label: 'Lectures 11–17',
      details: 'Abstract classes and polymorphism practice',
    }),
    material({
      id: 2, title: 'Quiz 3 revision', label: 'Combined note',
      courseId: 'CSC102', courseCode: 'CSC102', courseName: 'Discrete Structures',
      details: 'Graphs and trees basics',
    }),
  ];
  const ids = (q: string) => searchMaterials(list, q).map((m) => m.id);
  assert.deepEqual(ids('inherit'), [1], 'partial title');
  assert.deepEqual(ids('INHERITANCE polymorphism'), [1], 'tokens across title + details, any case');
  assert.deepEqual(ids('abstract lectures'), [1], 'tokens across details + label');
  assert.deepEqual(ids('csc102 graphs'), [2], 'course code token + details token');
  assert.deepEqual(ids('discrete quiz'), [2], 'course name token + title token');
  assert.deepEqual(ids('inheritance graphs'), [], 'AND: one missing token fails the row');
  assert.deepEqual(ids('  '), [1, 2], 'empty query returns all');
  assert.deepEqual(ids(''), [1, 2]);
});

test('row meta: label, PDF and size, or Link', () => {
  assert.equal(materialMeta(material({})), 'Lectures 11–17 · PDF · 2.3 MB');
  assert.equal(
    materialMeta(material({ label: null, hasFile: false, linkUrl: 'https://example.com', sizeBytes: null })),
    'Link',
  );
});

test('owner-only add/edit UI logic', () => {
  assert.equal(canManageMaterials(true), true);
  assert.equal(canManageMaterials(false), false);
  const page = readFileSync(new URL('../src/web/components/notes/NotesPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /canManageMaterials\(isOwner\)/);
  assert.match(page, /canAdd=\{canManage && !isAll\}/);
});

test('material input validation: PDF only, 10 MB cap, resources link', () => {
  const pdf = { name: 'lec.pdf', type: 'application/pdf', size: 1024 };
  assert.deepEqual(validateMaterialInput({ kind: 'notes', title: 'Unit 3', file: pdf }), {});
  assert.match(
    validateMaterialInput({ kind: 'notes', title: 'Unit 3', file: { name: 'x.docx', type: 'text/plain', size: 10 } }).file ?? '',
    /Only PDF/,
  );
  assert.match(
    validateMaterialInput({ kind: 'slides', title: 'Lec', file: { ...pdf, size: MATERIAL_MAX_BYTES + 1 } }).file ?? '',
    /10 MB/,
  );
  assert.match(validateMaterialInput({ kind: 'notes', title: ' ', file: pdf }).title ?? '', /title/);
  assert.match(validateMaterialInput({ kind: 'notes', title: 'Unit 3' }).file ?? '', /Choose a PDF/);
  assert.deepEqual(
    validateMaterialInput({ kind: 'resources', title: 'Docs', linkUrl: 'https://example.com' }),
    {},
  );
  assert.match(
    validateMaterialInput({ kind: 'resources', title: 'Docs', linkUrl: 'not a link' }).linkUrl ?? '',
    /valid link/,
  );
  // Editing metadata keeps the existing file: no file required.
  assert.deepEqual(validateMaterialInput({ kind: 'notes', title: 'Unit 3', editing: true }), {});
});

test('attendance cards show current percent, never target text', () => {
  const page = readFileSync(new URL('../src/web/components/attendance/AttendancePage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /· target \{pref\.targetPercent\}%/);
  assert.match(page, /not counted yet/);
  assert.match(page, /result\.percent/);
});

test('about star link points at the renamed repo', () => {
  assert.equal(GITHUB_REPO_URL, 'https://github.com/sohayelmahmud/StudentHub_CUISB');
});

test('shell v83 and materials offline cache', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /studenthub-shell-v84/);
  assert.doesNotMatch(sw, /studenthub-shell-v82/);
  assert.match(sw, /studenthub-materials-v1/);
  assert.match(sw, /\/api\\\/materials\\\/\\d\+\\\/file/);
});
