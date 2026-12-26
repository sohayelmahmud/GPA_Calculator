import { searchCourses, type SearchableCourse } from './courseSearch.ts';

// Course materials (Notes tab, Jim 25 Dec 2026): Slides / Notes /
// Resources per course. Slides are PDF or PPT/PPTX (converted to
// PDF server-side, original retained); Notes are PDFs only;
// Resources may be a PDF or a link. Viewing is for everyone, guests included;
// only the owner uploads, edits or deletes (server enforces, the
// UI simply never shows those controls to anyone else).
export type MaterialKind = 'slides' | 'notes' | 'resources';

export interface Material {
  id: number;
  courseId: string;
  courseCode: string;
  courseName: string;
  kind: MaterialKind;
  title: string;
  label: string | null;
  details: string | null;
  linkUrl: string | null;
  sizeBytes: number | null;
  hasFile: boolean;
  /** PPT/PPTX slides only: converting -> ready | failed. */
  conversionStatus?: 'converting' | 'ready' | 'failed' | null;
  conversionProvider?: string | null;
  conversionError?: string | null;
  originalFormat?: 'ppt' | 'pptx' | null;
  /** Feed post grouping (27 Dec 2026); null for older uploads. */
  postId?: number | null;
  caption?: string | null;
  teacherName?: string | null;
  uploaderName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialPost {
  key: string;
  courseCode: string;
  courseName: string;
  kind: MaterialKind;
  caption: string | null;
  teacherName: string | null;
  uploaderName: string | null;
  createdAt: string;
  attachments: Material[];
}

/** Feed = own courses only (Jim, 27 Dec 2026), newest post
 *  first. Attachments of one post stay together; older uploads
 *  without a post each form their own one-attachment post. */
export function feedPosts(materials: Material[], myCourseCodes: string[]): MaterialPost[] {
  const mine = new Set(myCourseCodes.map((code) => code.toUpperCase()));
  const byKey = new Map<string, MaterialPost>();
  for (const material of materials) {
    if (!mine.has(material.courseCode.toUpperCase())) continue;
    const key = material.postId ? `post-${material.postId}` : `material-${material.id}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.attachments.push(material);
      if (material.createdAt > existing.createdAt) existing.createdAt = material.createdAt;
    } else {
      byKey.set(key, {
        key, courseCode: material.courseCode, courseName: material.courseName,
        kind: material.kind, caption: material.caption ?? null,
        teacherName: material.teacherName ?? null,
        uploaderName: material.uploaderName ?? null,
        createdAt: material.createdAt, attachments: [material],
      });
    }
  }
  for (const post of byKey.values()) {
    post.attachments.sort((a, b) => a.id - b.id);
  }
  return [...byKey.values()].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
    || Math.max(...b.attachments.map((m) => m.id)) - Math.max(...a.attachments.map((m) => m.id)));
}

export const MATERIAL_KINDS: { kind: MaterialKind; label: string; addLabel: string; emptyLabel: string }[] = [
  { kind: 'slides', label: 'Slides', addLabel: 'Add slides', emptyLabel: 'No slides yet for this course.' },
  { kind: 'notes', label: 'Notes', addLabel: 'Add note', emptyLabel: 'No notes yet for this course.' },
  { kind: 'resources', label: 'Resources', addLabel: 'Add resource', emptyLabel: 'No resources yet for this course.' },
];

export const MATERIAL_MAX_BYTES = 10 * 1024 * 1024;

/** Owner-only add/edit/delete UI. Guests and students never see it. */
export function canManageMaterials(isOwner: boolean): boolean {
  return isOwner === true;
}

export function materialCounts(materials: Material[]): Record<MaterialKind, number> {
  const counts: Record<MaterialKind, number> = { slides: 0, notes: 0, resources: 0 };
  for (const material of materials) {
    if (material.kind in counts) counts[material.kind] += 1;
  }
  return counts;
}

/** Token search: every whitespace-separated token must match
 *  (AND), as a case-insensitive substring of title, details,
 *  label, course code or course name. Empty query returns all. */
export function searchMaterials(materials: Material[], query: string): Material[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return materials;
  return materials.filter((material) => {
    const haystack = [
      material.title, material.details ?? '', material.label ?? '',
      material.courseCode, material.courseName,
    ].join(' ').toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Course-page sort (Jim, 25 Dec 2026): recent first by default,
 *  because the newest upload is what students read first; the
 *  rest is the user's choice from the slider's sort button. */
export type MaterialSort = 'recent' | 'oldest' | 'title-asc' | 'title-desc';

export const MATERIAL_SORTS: { sort: MaterialSort; label: string }[] = [
  { sort: 'recent', label: 'Recent first' },
  { sort: 'oldest', label: 'Oldest first' },
  { sort: 'title-asc', label: 'Title A-Z' },
  { sort: 'title-desc', label: 'Title Z-A' },
];

export const DEFAULT_MATERIAL_SORT: MaterialSort = 'recent';

export function isMaterialSort(value: unknown): value is MaterialSort {
  return MATERIAL_SORTS.some((entry) => entry.sort === value);
}

/** Sorted copy; input order never mutated. Recent/oldest key on
 *  upload time (createdAt), so editing a title does not jump an
 *  old file to the top. Ties fall back to id, then title. */
export function sortMaterials(materials: Material[], sort: MaterialSort): Material[] {
  const byTitle = (a: Material, b: Material) =>
    a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
    || b.id - a.id;
  const byUpload = (a: Material, b: Material) =>
    a.createdAt.localeCompare(b.createdAt) || a.id - b.id;
  const sorted = [...materials];
  switch (sort) {
    case 'oldest': return sorted.sort(byUpload);
    case 'title-asc': return sorted.sort(byTitle);
    case 'title-desc': return sorted.sort((a, b) => byTitle(b, a));
    case 'recent':
    default: return sorted.sort((a, b) => byUpload(b, a));
  }
}

export function formatMaterialSize(bytes: number | null | undefined): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Row meta line: label · PDF · size, or label · Link. A
 *  PPT/PPTX still converting (or failed) says so in the same
 *  meta line, so the row height never grows. */
export function materialMeta(material: Material): string {
  const parts = [material.label?.trim() || null];
  if (material.conversionStatus === 'converting') {
    parts.push((material.originalFormat ?? 'pptx').toUpperCase(), 'Converting to PDF…');
  } else if (material.conversionStatus === 'failed') {
    parts.push((material.originalFormat ?? 'pptx').toUpperCase(), 'Conversion failed');
  } else if (material.hasFile) {
    parts.push('PDF', formatMaterialSize(material.sizeBytes) || null);
  } else if (material.linkUrl) {
    parts.push('Link');
  }
  return parts.filter(Boolean).join(' · ');
}

/** A material opens in the viewer only when its PDF exists;
 *  converting/failed PPT/PPTX rows are placeholders. */
export function materialIsOpenable(material: Material): boolean {
  return material.hasFile || Boolean(material.linkUrl);
}

export interface MaterialInput {
  kind: MaterialKind;
  title: string;
  label?: string;
  linkUrl?: string;
  file?: { name: string; type: string; size: number } | null;
  /** Editing keeps the existing file/link unless replaced. */
  editing?: boolean;
  /** Editing a material that already has a PDF attached. */
  hasFile?: boolean;
}

export interface MaterialInputErrors {
  title?: string;
  file?: string;
  linkUrl?: string;
}

/** In-form validation, shared by add and edit so the rules cannot
 *  drift between them. Returns {} when the input is acceptable. */
export function validateMaterialInput(input: MaterialInput): MaterialInputErrors {
  const errors: MaterialInputErrors = {};
  if (!input.title.trim()) errors.title = 'Give it a title.';
  const link = (input.linkUrl ?? '').trim();
  if (input.file) {
    const name = input.file.name.toLowerCase();
    const isPdf = input.file.type === 'application/pdf' || name.endsWith('.pdf');
    const isSlidesDeck = input.kind === 'slides'
      && (name.endsWith('.ppt') || name.endsWith('.pptx'));
    if (!isPdf && !isSlidesDeck) {
      errors.file = input.kind === 'slides'
        ? 'Only PDF, PPT or PPTX files are allowed for Slides.'
        : 'Only PDF files are allowed.';
    }
    else if (input.file.size > MATERIAL_MAX_BYTES) errors.file = 'File is larger than 10 MB.';
    else if (input.file.size === 0) errors.file = 'That file is empty.';
  }
  if (link) {
    let ok = false;
    try {
      const url = new URL(link);
      ok = url.protocol === 'http:' || url.protocol === 'https:';
    } catch { ok = false; }
    if (!ok) errors.linkUrl = 'Enter a valid link starting with http:// or https://.';
  }
  if (input.editing && input.kind === 'resources' && !input.hasFile && !input.file && !link) {
    errors.file = 'Choose a PDF or paste a link.';
  }
  if (!input.editing && !input.file && !link) {
    if (input.kind === 'resources') errors.file = 'Choose a PDF or paste a link.';
    else if (input.kind === 'slides') errors.file = 'Choose a PDF, PPT or PPTX file.';
    else errors.file = 'Choose a PDF file.';
  }
  return errors;
}

/** Row icon: every PDF material (slides, notes, PDF resource)
 *  shows the PDF icon; only a link resource shows the link icon. */
export function materialIconName(
  material: Pick<Material, 'hasFile' | 'originalFormat' | 'conversionStatus'>,
): 'pdf' | 'link' {
  // A PPT/PPTX converting/failed is still a file material, never
  // a link, even though its PDF does not exist yet.
  return material.hasFile || material.originalFormat || material.conversionStatus
    ? 'pdf' : 'link';
}

export interface NotesCourseChoice extends SearchableCourse {
  mine: boolean;
}

/** All-courses search pool (Jim, 25 Dec 2026): the student's own
 *  courses are searchable too — typing "oop" must find their
 *  CSC241, not "No matching courses". Pool = my courses +
 *  catalogue + courses that only exist in materials, deduped by
 *  code (my name wins, catalogue aliases kept), mine marked. */
export function searchNotesCourses(
  myCourses: SearchableCourse[],
  catalogue: SearchableCourse[],
  materialCourses: SearchableCourse[],
  query: string,
): NotesCourseChoice[] {
  const byCode = new Map<string, NotesCourseChoice>();
  for (const course of catalogue) {
    byCode.set(course.code.toUpperCase(), { ...course, code: course.code.toUpperCase(), mine: false });
  }
  for (const course of materialCourses) {
    const code = course.code.toUpperCase();
    if (!byCode.has(code)) byCode.set(code, { ...course, code, mine: false });
  }
  for (const course of myCourses) {
    const code = course.code.toUpperCase();
    const existing = byCode.get(code);
    byCode.set(code, {
      code,
      name: course.name,
      aliases: course.aliases ?? existing?.aliases,
      mine: true,
    });
  }
  return searchCourses([...byCode.values()], query);
}
