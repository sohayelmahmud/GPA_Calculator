export interface GradeScaleInput {
  min_percent: number;
  grade_point: number;
  letter: string;
}

// Returns an error message, or null when the scale is safe to save.
export function validateGradeScale(scale: GradeScaleInput[]): string | null {
  if (scale.length === 0) return 'Grade scale cannot be empty.';
  const seenPercents = new Set<number>();
  const seenLetters = new Set<string>();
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
    const letter = entry.letter.trim().toUpperCase();
    if (seenLetters.has(letter)) {
      return `Duplicate letter grade: ${entry.letter.trim()}.`;
    }
    seenLetters.add(letter);
  }
  // Without a 0% entry some percents map to no grade at all, and a
  // 0% entry above 0 points would pass everyone.
  const zero = scale.find((entry) => entry.min_percent === 0);
  if (!zero || zero.grade_point !== 0) {
    return 'Grade scale needs a 0% entry with 0.00 grade points.';
  }
  // Grade points must not rise as the percent band drops.
  const sorted = [...scale].sort((a, b) => b.min_percent - a.min_percent);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].grade_point > sorted[i - 1].grade_point) {
      return 'Grade points must be monotonic: a lower percent band cannot carry higher grade points.';
    }
  }
  return null;
}
