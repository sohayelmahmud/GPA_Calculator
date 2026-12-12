export interface GradeScaleInput {
  min_percent: number;
  grade_point: number;
  letter: string;
}

// Returns an error message, or null when the scale is safe to save.
export function validateGradeScale(scale: GradeScaleInput[]): string | null {
  if (scale.length === 0) return 'Grade scale cannot be empty.';
  const seenPercents = new Set<number>();
  for (const entry of scale) {
    if (!Number.isFinite(entry.min_percent) || entry.min_percent < 0 || entry.min_percent > 100) {
      return 'Minimum percent must be between 0 and 100.';
    }
    if (!Number.isFinite(entry.grade_point) || entry.grade_point < 0 || entry.grade_point > 5) {
      return 'Grade point must be between 0 and 5.00.';
    }
    if (!entry.letter.trim()) {
      return 'Letter grade cannot be empty.';
    }
    if (entry.letter.trim().length > 10) {
      return 'Letter grade must be 10 characters or less.';
    }
    if (seenPercents.has(entry.min_percent)) {
      return `Duplicate minimum percent: ${entry.min_percent}.`;
    }
    seenPercents.add(entry.min_percent);
  }
  return null;
}
