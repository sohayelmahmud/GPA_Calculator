import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_MATERIAL_SORT, MATERIAL_MAX_BYTES, MATERIAL_SORTS,
  canManageMaterials, isMaterialSort, materialCounts, materialIconName,
  materialMeta, searchMaterials, searchNotesCourses, sortMaterials,
  validateMaterialInput, type Material,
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

test('shell v93 and materials offline cache', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /studenthub-shell-v103/);
  assert.doesNotMatch(sw, /studenthub-shell-v82/);
  assert.match(sw, /studenthub-materials-v1/);
  assert.match(sw, /\/api\\\/materials\\\/\\d\+\\\/file/);
});

test('all-courses search includes my own courses, deduped and marked', () => {
  const mine = [
    { code: 'CSC241', name: 'Object Oriented Programming' },
    { code: 'CSC102', name: 'Discrete Structures' },
  ];
  const catalogue = [
    { code: 'CSC241', name: 'Object Oriented Programming', aliases: ['oop'] },
    { code: 'BIO310', name: 'Introduction to Bioinformatics', aliases: ['bio'] },
    { code: 'CSC102', name: 'Discrete Structures', aliases: ['ds'] },
  ];
  const materialCourses = [
    { code: 'CSC241', name: 'Object Oriented Programming' },
    { code: 'XYZ100', name: 'Extra Course' },
  ];
  // Jim's screenshot: "Oop" with All on must find his CSC241.
  const oop = searchNotesCourses(mine, catalogue, materialCourses, 'Oop');
  assert.deepEqual(oop.map((c) => c.code), ['CSC241']);
  assert.equal(oop[0].mine, true);
  // Other courses still found, not marked mine.
  const bio = searchNotesCourses(mine, catalogue, materialCourses, 'bio');
  assert.deepEqual(bio.map((c) => [c.code, c.mine]), [['BIO310', false]]);
  // Material-only course found; alias of my course works.
  assert.deepEqual(
    searchNotesCourses(mine, catalogue, materialCourses, 'extra').map((c) => c.code),
    ['XYZ100'],
  );
  assert.deepEqual(
    searchNotesCourses(mine, catalogue, materialCourses, 'ds').map((c) => [c.code, c.mine]),
    [['CSC102', true]],
  );
  // No duplicates anywhere in a broad search.
  const broad = searchNotesCourses(mine, catalogue, materialCourses, 'c');
  assert.equal(new Set(broad.map((c) => c.code)).size, broad.length);
  const page = readFileSync(new URL('../src/web/components/notes/NotesPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /searchNotesCourses\(myCourses, CUI_BCS_COURSES, otherCourses, courseQuery\)/);
  assert.match(page, /Your course/);
});

test('material row icon: PDF for files, link only for link resources', () => {
  assert.equal(materialIconName(material({ kind: 'slides', hasFile: true })), 'pdf');
  assert.equal(materialIconName(material({ kind: 'notes', hasFile: true })), 'pdf');
  assert.equal(materialIconName(material({ kind: 'resources', hasFile: true })), 'pdf');
  assert.equal(
    materialIconName(material({ kind: 'resources', hasFile: false, linkUrl: 'https://example.com' })),
    'link',
  );
  // One MaterialRow renders course, saved and recent rows.
  const page = readFileSync(new URL('../src/web/components/notes/NotesPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /materialIconName\(material\)/);
  assert.doesNotMatch(page, /KIND_ICON/);
  const shared = readFileSync(new URL('../src/web/components/shared.tsx', import.meta.url), 'utf8');
  assert.match(shared, /case 'pdf':/);
});

test('material sort: recent first default, oldest, title both ways', () => {
  const list = [
    material({ id: 1, title: 'Unit 10 — Files', createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-25T00:00:00Z' }),
    material({ id: 2, title: 'Unit 2 — Classes', createdAt: '2026-12-22T00:00:00Z' }),
    material({ id: 3, title: 'abstract classes', createdAt: '2026-12-24T00:00:00Z' }),
  ];
  // Default is recent first by upload time: the edited-old file
  // (id 1, updated last) does not jump to the top.
  assert.equal(DEFAULT_MATERIAL_SORT, 'recent');
  assert.deepEqual(sortMaterials(list, 'recent').map((m) => m.id), [3, 2, 1]);
  assert.deepEqual(sortMaterials(list, 'oldest').map((m) => m.id), [1, 2, 3]);
  // Title sort is case-insensitive and numeric (Unit 2 < Unit 10).
  assert.deepEqual(sortMaterials(list, 'title-asc').map((m) => m.id), [3, 2, 1]);
  assert.deepEqual(sortMaterials(list, 'title-desc').map((m) => m.id), [1, 2, 3]);
  // Input never mutated; unknown stored values fall back.
  assert.deepEqual(list.map((m) => m.id), [1, 2, 3]);
  assert.equal(isMaterialSort('recent'), true);
  assert.equal(isMaterialSort('bogus'), false);
  assert.deepEqual(
    MATERIAL_SORTS.map((entry) => entry.label),
    ['Recent first', 'Oldest first', 'Title A-Z', 'Title Z-A'],
  );
  // Search keeps the chosen order.
  assert.deepEqual(
    searchMaterials(sortMaterials(list, 'oldest'), 'unit').map((m) => m.id),
    [1, 2],
  );
  // Slider sort button + menu + remembered choice are wired.
  const page = readFileSync(new URL('../src/web/components/notes/NotesPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /aria-label="Sort materials"/);
  assert.match(page, /sortMaterials\(/);
  assert.match(page, /loadMaterialSort\(userId\)/);
  const shared = readFileSync(new URL('../src/web/components/shared.tsx', import.meta.url), 'utf8');
  assert.match(shared, /case 'sort':/);
});

test('phase 3: sort colour, subtitles, menu flip, recents key, deps', () => {
  const page = readFileSync(new URL('../src/web/components/notes/NotesPage.tsx', import.meta.url), 'utf8');
  const papers = readFileSync(new URL('../src/web/components/papers/PapersPage.tsx', import.meta.url), 'utf8');
  const store = readFileSync(new URL('../src/web/components/notes/materialStore.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/web/index.css', import.meta.url), 'utf8');

  // D: sort button always the default colour, never navy/white,
  // and the dark override no longer needs the default class.
  assert.match(page, /notes-sort-btn notes-sort-default[^"]*bg-\[#e2eaf6\]\/85 text-\[#16336d\]/);
  assert.doesNotMatch(page, /sort === 'recent'\s*\?/);
  assert.match(css, /html\[data-mode="dark"\] \.notes-sort-btn \{/);

  // F: subtitle first part line 1, rest line 2, both pages.
  assert.match(page, /<span className="block whitespace-nowrap">Slides, notes and resources by course<\/span>/);
  assert.match(papers, /<span className="block whitespace-nowrap">Previous quizzes, mids and finals<\/span>/);
  assert.match(papers, /for your courses<\/span>/);

  // G: row menu is fixed and flips above near the viewport
  // bottom, so the last row is not clipped by the card.
  assert.match(page, /picker-overlay fixed z-40/);
  assert.match(page, /rect\.bottom \+ 112 > window\.innerHeight/);
  assert.doesNotMatch(page, /picker-overlay absolute right-2 top-12/);

  // Gemini: recents mirror goes through the store helper (one
  // key definition), otherCourses deps are honest, no disable.
  assert.doesNotMatch(page, /studenthub_recent_materials_v1/);
  assert.match(page, /saveRecentMaterials\(userId, serverRecents\)/);
  assert.match(store, /export function saveRecentMaterials[\s\S]*?ownerScopedKey\(RECENT_KEY, ownerId\)/);
  assert.doesNotMatch(page, /eslint-disable/);
  assert.match(page, /\}, \[materials, myCourses\]\);/);

  // Resource edit validation: clearing the only link is caught
  // in-form; a PDF resource may switch, a chosen PDF may replace.
  assert.match(validateMaterialInput({
    kind: 'resources', title: 'R', linkUrl: '', editing: true, hasFile: false,
  }).file ?? '', /Choose a PDF or paste a link/);
  assert.deepEqual(validateMaterialInput({
    kind: 'resources', title: 'R', linkUrl: 'https://example.com', editing: true, hasFile: true,
  }), {});
  assert.deepEqual(validateMaterialInput({
    kind: 'resources', title: 'R', linkUrl: '', editing: true, hasFile: false,
    file: { name: 'r.pdf', type: 'application/pdf', size: 10 },
  }), {});
});

test('material edit sheet Save keeps focus so the tap cannot miss', () => {
  // Jim, 25 Dec 2026: editing a title and tapping Save did not
  // add it. The sheet rides above the keyboard; blurring the
  // title first closes the keyboard, the sheet drops mid-tap,
  // and the click misses Save (or lands on the backdrop and
  // closes unsaved). TaskForm/PlanForm guard this with
  // onMouseDown preventDefault; the material sheet must too,
  // and a failed save's error must sit at the top, visible
  // above the keyboard, not below the last field.
  const page = readFileSync(new URL('../src/web/components/notes/NotesPage.tsx', import.meta.url), 'utf8');
  const sheet = page.slice(page.indexOf('function MaterialSheet'));
  assert.match(sheet, /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}\s*\n\s*onClick=\{onClose\}/);
  assert.match(sheet, /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}\s*\n\s*onClick=\{\(\) => void save\(\)\}/);
  assert.ok(sheet.indexOf('role="alert"') < sheet.indexOf('id="material-title"'),
    'form error renders above the title field');
});
