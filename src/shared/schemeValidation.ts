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

export interface CourseCreditsInput {
  credits: number;
  has_lab: boolean;
  theory_credits: number | null;
  lab_credits: number | null;
}

// Theory + lab credits must add up to the course credits. A mismatch
// (credits 3, theory 3, lab 1) used to produce 133.3% course percents.
// Lab courses must state both parts (either may be 0, e.g. lab-only
// FYP); theory-only courses may leave both null or state theory=total.
export function validateCourseCredits(input: CourseCreditsInput): string | null {
  const { credits, has_lab, theory_credits, lab_credits } = input;
  if (!Number.isFinite(credits) || credits < 0) return 'Course credits must be 0 or more.';
  if (has_lab && (theory_credits === null || lab_credits === null)) {
    return 'Theory and lab credits are required for a lab course.';
  }
  if (theory_credits !== null && (!Number.isFinite(theory_credits) || theory_credits < 0)) {
    return 'Theory credits must be 0 or more.';
  }
  if (lab_credits !== null && (!Number.isFinite(lab_credits) || lab_credits < 0)) {
    return 'Lab credits must be 0 or more.';
  }
  if (theory_credits !== null && lab_credits !== null
    && Math.abs(theory_credits + lab_credits - credits) > 0.001) {
    return `Theory + lab credits must add up to the course credits (${theory_credits} + ${lab_credits} != ${credits}).`;
  }
  return null;
}
