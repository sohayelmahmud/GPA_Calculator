export type PreviousSemesterValidation =
  | { ok: true; credits: number; sgpa: number }
  | { ok: false; error: string };

// Validate previous-semester form input. Empty strings must be checked
// before Number() conversion: Number('') is 0, which used to add a bogus
// 0.00 SGPA semester and drag CGPA down.
export function validatePreviousSemester(
  creditsText: string,
  sgpaText: string,
  maxSgpa = 4,
): PreviousSemesterValidation {
  if (creditsText.trim() === '') return { ok: false, error: 'Enter credits.' };
  if (sgpaText.trim() === '') return { ok: false, error: 'Enter SGPA.' };
  const credits = Number(creditsText);
  const sgpa = Number(sgpaText);
  if (!Number.isInteger(credits) || credits <= 0) {
    return { ok: false, error: 'Credits must be a positive whole number.' };
  }
  if (!Number.isFinite(sgpa) || sgpa < 0 || sgpa > maxSgpa) {
    return { ok: false, error: `SGPA must be between 0 and ${maxSgpa.toFixed(2)}.` };
  }
  return { ok: true, credits, sgpa };
}
