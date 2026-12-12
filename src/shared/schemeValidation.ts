export interface SchemeWeights {
  assignment: number;
  quiz: number;
  mid: number;
  final: number;
}

// A grading scheme part is only usable when every weight is 0-100 and
// they sum to exactly 100. Anything else produces nonsense percents
// (e.g. {-10, 15, 25, 50} can give 300%).
export function validateSchemePart(scheme: SchemeWeights, label: string): string | null {
  const entries = Object.entries(scheme) as [keyof SchemeWeights, number][];
  for (const [kind, weight] of entries) {
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) {
      return `${label} ${kind} weight must be between 0 and 100.`;
    }
  }
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (Math.abs(total - 100) > 0.001) {
    return `${label} weights must add up to 100 (currently ${Math.round(total * 100) / 100}).`;
  }
  return null;
}
