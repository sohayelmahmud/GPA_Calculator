import type { MarkKind, MarkPart } from '@shared/types';

export interface ParsedPortalMark {
  part: MarkPart;
  kind: MarkKind;
  label: string;
  obtained: number;
  max: number;
}

export interface PortalParseResult {
  marks: ParsedPortalMark[];
  errors: string[];
  warnings: string[];
}

const SECTION_MAP: Record<string, { part: MarkPart; kind: MarkKind } | undefined> = {
  quizzes: { part: 'theory', kind: 'quiz' },
  quiz: { part: 'theory', kind: 'quiz' },
  assignments: { part: 'theory', kind: 'assignment' },
  assignment: { part: 'theory', kind: 'assignment' },
  'lab quizzes': { part: 'lab', kind: 'quiz' },
  'lab quiz': { part: 'lab', kind: 'quiz' },
  'lab assignments': { part: 'lab', kind: 'assignment' },
  'lab assignment': { part: 'lab', kind: 'assignment' },
  'midterm marks': { part: 'theory', kind: 'mid' },
  'lab midterm marks': { part: 'lab', kind: 'mid' },
  'final marks': { part: 'theory', kind: 'final' },
  'lab final marks': { part: 'lab', kind: 'final' },
};

// Heading-shaped lines that are not in SECTION_MAP. Without this, rows
// under an unrecognised heading inherit the previous section and get
// misfiled (e.g. lab final parsed as lab mid).
const UNKNOWN_HEADING = /^(lab )?(quizzes|assignments|midterm|final)( marks)?$/;

function normalizeSectionName(value: string): string {
  // Portal headings sometimes carry a trailing colon ("Quizzes:");
  // without stripping it the heading was unrecognised and its rows
  // were skipped or inherited the previous section.
  return value.trim().toLowerCase().replace(/:+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function splitDesktopRow(line: string): string[] {
  if (line.includes('\t')) {
    return line.split('\t').map((cell) => cell.trim()).filter((cell) => cell !== '');
  }
  return line.split(/\s{2,}/).map((cell) => cell.trim()).filter((cell) => cell !== '');
}

function addMark(
  marks: ParsedPortalMark[],
  errors: string[],
  section: { part: MarkPart; kind: MarkKind },
  sectionName: string,
  label: string,
  obtainedText: string,
  maxText: string,
  hasLab: boolean,
  warnings: string[],
): void {
  const cleanedLabel = label.trim();
  const obtained = Number(obtainedText.trim());
  const max = Number(maxText.trim());

  if (!cleanedLabel) {
    warnings.push(`Skipped a row in ${sectionName} because it has no title.`);
    return;
  }
  if (!Number.isFinite(obtained) || obtained < 0) {
    errors.push(`Invalid obtained marks for "${cleanedLabel}" in ${sectionName}.`);
    return;
  }
  if (!Number.isFinite(max) || max <= 0) {
    errors.push(`Invalid total marks for "${cleanedLabel}" in ${sectionName}.`);
    return;
  }
  if (obtained > max) {
    errors.push(`Obtained marks exceed total marks for "${cleanedLabel}" in ${sectionName}.`);
    return;
  }
  if (section.part === 'lab' && !hasLab) {
    warnings.push(`Skipped lab mark "${cleanedLabel}" because this course has no lab.`);
    return;
  }

  marks.push({
    part: section.part,
    kind: section.kind,
    label: cleanedLabel,
    obtained,
    max,
  });
}

export function parsePortalMarks(text: string, hasLab: boolean): PortalParseResult {
  const marks: ParsedPortalMark[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  let section: { part: MarkPart; kind: MarkKind } | null = null;
  let sectionName = '';

  let mobileTitle: string | null = null;
  let mobileObtained: string | null = null;
  let mobileMax: string | null = null;

  for (const rawLine of text.replace(/\r/g, '').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const normalized = normalizeSectionName(line);
    if (UNKNOWN_HEADING.test(normalized) && !SECTION_MAP[normalized]) {
      warnings.push(`Skipped unrecognised section "${line}".`);
      section = null;
      sectionName = '';
      mobileTitle = null;
      mobileObtained = null;
      mobileMax = null;
      continue;
    }
    if (SECTION_MAP[normalized]) {
      section = SECTION_MAP[normalized]!;
      sectionName = normalized;
      mobileTitle = null;
      mobileObtained = null;
      mobileMax = null;
      continue;
    }

    const normalizedCells = splitDesktopRow(line).map(normalizeSectionName);
    if (
      normalizedCells.length >= 3 &&
      normalizedCells[0] === 'title' &&
      normalizedCells.includes('obtained marks') &&
      normalizedCells.includes('total marks')
    ) {
      continue;
    }

    if (/^no .*marks? are available/i.test(line) || /^no .*available/i.test(line)) {
      mobileTitle = null;
      mobileObtained = null;
      mobileMax = null;
      continue;
    }

    if (!section) continue;

    const cells = splitDesktopRow(line);
    const isDesktopRow =
      cells.length >= 3 &&
      cells[0].toLowerCase() !== 'title';

    if (isDesktopRow) {
      mobileTitle = null;
      mobileObtained = null;
      mobileMax = null;
      addMark(
        marks,
        errors,
        section,
        sectionName,
        cells[0],
        cells[1],
        cells[2],
        hasLab,
        warnings,
      );
      continue;
    }

    if (mobileTitle === null) {
      // Mobile paste may include a date line after each row; skip it
      // instead of treating it as the next row's title.
      if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}/.test(line) || /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b.*\d{4}/i.test(line)) {
        continue;
      }
      mobileTitle = line;
      continue;
    }
    if (mobileObtained === null) {
      if (/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(line)) {
        mobileObtained = line;
        continue;
      }
      warnings.push(`Expected obtained marks after "${mobileTitle}" in ${sectionName}.`);
      mobileTitle = null;
      continue;
    }
    if (mobileMax === null) {
      if (/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(line)) {
        // Row complete: emit now. Waiting for a following line used to
        // consume the next row's title and lose the last row entirely.
        addMark(
          marks,
          errors,
          section,
          sectionName,
          mobileTitle,
          mobileObtained,
          line,
          hasLab,
          warnings,
        );
        mobileTitle = null;
        mobileObtained = null;
        mobileMax = null;
        continue;
      }
      warnings.push(`Expected total marks after "${mobileTitle}" in ${sectionName}.`);
      mobileTitle = null;
      mobileObtained = null;
      continue;
    }
  }

  if (mobileTitle !== null) {
    warnings.push(`Incomplete mobile-copied row "${mobileTitle}" in ${sectionName}.`);
  }

  return { marks, errors, warnings };
}

export default parsePortalMarks;
