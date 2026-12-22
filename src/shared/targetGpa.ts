import { computeCGPA, computeComponent, computeCourse } from './grade.ts';
import { classifySemesters } from './semesterCompletion.ts';
import type { AppData, Course, GradeScaleEntry, Mark, MarkKind, MarkPart } from './types.ts';

export type TargetStatus = 'secured' | 'on-track' | 'impossible';
export interface RequiredSgpa { required: number; status: 'secured'|'achievable'|'impossible'; maxReachableCgpa: number; firstSemester: boolean; }
export function ceilHalf(value: number): number { return Math.ceil(value * 2) / 2; }

export function requiredSgpaForTarget(input: { targetCgpa: number; currentCgpa: number | null; doneCredits: number; semesterCredits: number }): RequiredSgpa {
  const { targetCgpa, currentCgpa, doneCredits, semesterCredits } = input;
  const firstSemester = doneCredits <= 0 || currentCgpa === null;
  const required = firstSemester ? targetCgpa : semesterCredits > 0
    ? (targetCgpa * (doneCredits + semesterCredits) - currentCgpa * doneCredits) / semesterCredits
    : targetCgpa;
  const maxReachableCgpa = semesterCredits > 0
    ? ((currentCgpa ?? 0) * doneCredits + 4 * semesterCredits) / (doneCredits + semesterCredits)
    : (currentCgpa ?? targetCgpa);
  return { required, status: required <= 0 ? 'secured' : required > 4 ? 'impossible' : 'achievable', maxReachableCgpa, firstSemester };
}

export function currentBeforeSemester(data: AppData, semesterId: string | null) {
  const { completed } = classifySemesters(data.semesters, data.courses, data.marks, data.gradeScale);
  const doneSemesters = completed.filter((semester) => semester.id !== semesterId);
  const result = computeCGPA(doneSemesters, data.courses, data.marks, data.gradeScale, data.previousSemesters ?? []);
  return { cgpa: result.cgpa, doneCredits: result.totalCredits };
}

export interface RequiredMark { kind: 'mid' | 'final'; need: number; max: number; }
export interface PartTarget {
  part: MarkPart; earned: number; guaranteedEarned: number; remainingWeight: number; requiredAvgPercent: number | null;
  status: TargetStatus; remainingKinds: MarkKind[]; finalMax: number | null;
  requiredFinalMarks: number | null; scenarioFinalPercent: number | null;
  requiredMarks: RequiredMark[];
}
// Jim, 19 Dec 2026: show marks numbers — Mid based on 25, Final based on 50,
// unless an entered mark item carries its own total.
export const DEFAULT_MARK_MAX: Record<'mid' | 'final', number> = { mid: 25, final: 50 };
const KINDS: MarkKind[] = ['assignment', 'quiz', 'mid', 'final'];
// passFloorPercent is the separate theory/lab pass floor in a lab
// course; for a theory-only course it is the target itself. A part is
// only 'impossible' when it cannot reach that floor — the course
// status (credit-weighted) decides whether the target grade itself
// is reachable, so the two never contradict each other.
export function partTarget(course: Course, marks: Mark[], part: MarkPart, weights: Record<MarkKind, number>, targetPercent: number, passFloorPercent: number = targetPercent): PartTarget {
  const partMarks = marks.filter((m) => m.course_id === course.id && m.part === part);
  const components = KINDS.map((kind) => computeComponent(partMarks, kind, weights[kind]));
  const earned = components.filter((c) => c.graded).reduce((sum, c) => sum + (c.score ?? 0), 0);
  const remaining = components.filter((c) => !c.graded && c.weight > 0);
  const remainingWeight = remaining.reduce((sum, c) => sum + c.weight, 0);
  const requiredAvgPercent = remainingWeight > 0 ? ((targetPercent - earned) / remainingWeight) * 100 : null;
  // 'Secured' is a guarantee: a graded assignment/quiz average can
  // still be pulled down by future items, so it only counts as
  // guaranteed once the final is graded (nothing comes after it).
  const finalGraded = components.some((c) => c.kind === 'final' && c.graded);
  // A known future assignment/quiz item (entered, not yet obtained)
  // can still pull that average down even after the final is graded,
  // so 'secured' must wait for it too (same rule as computePart's
  // completeness in grade.ts).
  const futureItem = partMarks.some((m) =>
    (m.kind === 'assignment' || m.kind === 'quiz') && m.obtained === null && weights[m.kind] > 0);
  const atRisk = finalGraded && !futureItem ? 0
    : components.filter((c) => c.graded && (c.kind === 'assignment' || c.kind === 'quiz'))
      .reduce((sum, c) => sum + (c.score ?? 0), 0);
  const guaranteedEarned = earned - atRisk;
  const status: TargetStatus = guaranteedEarned >= targetPercent ? 'secured'
    : earned + remainingWeight < passFloorPercent - 1e-9 ? 'impossible' : 'on-track';
  const finalItem = partMarks.find((m) => m.kind === 'final' && m.max > 0);
  const onlyFinal = remaining.length === 1 && remaining[0].kind === 'final';
  const requiredFinalMarks = onlyFinal && finalItem && requiredAvgPercent !== null && requiredAvgPercent > 0
    ? ceilHalf((requiredAvgPercent / 100) * finalItem.max) : null;
  let scenarioFinalPercent: number | null = null;
  const mid = components.find((c) => c.kind === 'mid');
  const final = components.find((c) => c.kind === 'final');
  if (mid && final && !mid.graded && !final.graded && mid.weight > 0 && final.weight > 0) {
    scenarioFinalPercent = ((targetPercent - earned - 0.7 * mid.weight) / final.weight) * 100;
  }
  // Expected Mid/Final marks at the required average: before mid is entered
  // both numbers show; after mid, only the exact Final number remains.
  const requiredMarks: RequiredMark[] = [];
  if (requiredAvgPercent !== null && requiredAvgPercent > 0 && status !== 'secured') {
    for (const kind of ['mid', 'final'] as const) {
      if (!remaining.some((c) => c.kind === kind)) continue;
      const item = partMarks.find((m) => m.kind === kind && m.max > 0);
      const max = item?.max ?? DEFAULT_MARK_MAX[kind];
      requiredMarks.push({ kind, need: ceilHalf((requiredAvgPercent / 100) * max), max });
    }
  }
  return { part, earned, guaranteedEarned, remainingWeight, requiredAvgPercent, status, remainingKinds: remaining.map((c) => c.kind), finalMax: finalItem?.max ?? null, requiredFinalMarks, scenarioFinalPercent, requiredMarks };
}

// Theory/lab tradeoff (Jim, 19 Dec 2026): theory final is x, lab final
// needed for the target grade is y — 6 scenarios, step 1 mark. Default
// highlight is the column where |theoryFinal - labNeed| is minimum (most
// balanced pair); impossible lab columns are excluded when a feasible
// column exists, ties take the first column from the left. The window is
// shifted around the balanced point (theoryFinal ≈ labNeed) so that
// highlighted column lands 3rd or 4th, closer to the middle, choosing
// the window with fewer impossible columns; near the 0/max edges the
// clamp can leave it nearer an end, which is unavoidable there. Only
// when Final is the sole remaining unknown in both parts; otherwise
// fixed lines stay.
export interface TradeoffColumn {
  theoryFinal: number; theoryMax: number; theoryStatus: TargetStatus;
  labNeed: number; labMax: number; labStatus: TargetStatus;
}
export interface TradeoffTable { columns: TradeoffColumn[]; defaultIndex: number; }
export function tradeoffTable(input: {
  targetPercent: number; theoryCredits: number; labCredits: number;
  theory: PartTarget; lab: PartTarget; theoryFinalWeight: number; labFinalWeight: number;
  passFloorPercent?: number;
}): TradeoffTable | null {
  const { targetPercent, theoryCredits, labCredits, theory, lab, theoryFinalWeight, labFinalWeight } = input;
  const passFloor = input.passFloorPercent ?? 0;
  if (theoryCredits <= 0 || labCredits <= 0 || theoryFinalWeight <= 0 || labFinalWeight <= 0) return null;
  const finalOnly = (part: PartTarget) => part.remainingKinds.length === 1 && part.remainingKinds[0] === 'final';
  if (!finalOnly(theory) || !finalOnly(lab)) return null;
  const theoryMax = theory.requiredMarks.find((m) => m.kind === 'final')?.max ?? theory.finalMax ?? DEFAULT_MARK_MAX.final;
  const labMax = lab.requiredMarks.find((m) => m.kind === 'final')?.max ?? lab.finalMax ?? DEFAULT_MARK_MAX.final;
  const totalCredits = theoryCredits + labCredits;
  // Lab need must satisfy BOTH the credit-weighted course percent
  // and the separate lab pass floor — a column below the floor is
  // an F, never the target grade.
  const labFloorNeed = ((passFloor - lab.earned) / labFinalWeight) * labMax;
  const rawLabNeedAt = (theoryFinal: number) => {
    const theoryPercent = theory.earned + (theoryFinal / theoryMax) * theoryFinalWeight;
    const neededLabPercent = (targetPercent - theoryPercent * (theoryCredits / totalCredits)) / (labCredits / totalCredits);
    return Math.max(((neededLabPercent - lab.earned) / labFinalWeight) * labMax, labFloorNeed);
  };
  const buildColumns = (top: number): TradeoffColumn[] => Array.from({ length: 6 }, (_, i) => {
    const theoryFinal = top - i;
    const theoryPercent = theory.earned + (theoryFinal / theoryMax) * theoryFinalWeight;
    const theoryStatus: TargetStatus = theoryPercent < passFloor - 1e-9 ? 'impossible'
      : theoryPercent >= targetPercent ? 'secured' : 'on-track';
    const rawLabNeed = rawLabNeedAt(theoryFinal);
    const labStatus: TargetStatus = theoryStatus === 'impossible' || rawLabNeed > labMax + 1e-9 ? 'impossible'
      : rawLabNeed <= 0 ? 'secured' : 'on-track';
    return { theoryFinal, theoryMax, theoryStatus, labNeed: labStatus === 'secured' ? 0 : ceilHalf(rawLabNeed), labMax, labStatus };
  });
  const defaultIndexOf = (columns: TradeoffColumn[]) => {
    const feasible = columns.some((column) => column.labStatus !== 'impossible');
    let defaultIndex = 0; let bestDiff = Infinity;
    columns.forEach((column, index) => {
      if (feasible && column.labStatus === 'impossible') return;
      const diff = Math.abs(column.theoryFinal - column.labNeed);
      if (diff < bestDiff) { bestDiff = diff; defaultIndex = index; }
    });
    return defaultIndex;
  };
  // Balanced point: solve theoryFinal = rawLabNeed(theoryFinal), a line
  // rawLabNeed = intercept - slope * theoryFinal.
  const intercept = rawLabNeedAt(0);
  const slope = intercept - rawLabNeedAt(1);
  const balancedRaw = slope > -1 ? intercept / (1 + slope) : theoryMax / 2;
  const balanced = Math.min(theoryMax, Math.max(0, Math.round(balancedRaw)));
  // Candidate windows around the balanced point; score prefers the
  // highlight in column 3/4 (index 2/3), then fewer impossible columns,
  // then highlight closer to the middle, then window closer to balanced.
  const minTop = Math.min(5, theoryMax);
  const clampTop = (top: number) => Math.min(theoryMax, Math.max(minTop, top));
  // Also try windows around the theory pass-floor final, so a
  // feasible column exists in view when only high theory finals pass.
  const theoryFloorFinal = Math.ceil(((passFloor - theory.earned) / theoryFinalWeight) * theoryMax - 1e-9);
  const candidateTops = [...new Set([
    ...Array.from({ length: 10 }, (_, i) => clampTop(balanced - 3 + i)),
    ...Array.from({ length: 6 }, (_, i) => clampTop(theoryFloorFinal + i)),
  ])];
  let best: TradeoffTable | null = null; let bestScore: number[] | null = null;
  for (const top of candidateTops) {
    const columns = buildColumns(top);
    const defaultIndex = defaultIndexOf(columns);
    const impossibleCount = columns.filter((column) => column.labStatus === 'impossible').length;
    const score = [
      // A window with no feasible column at all never wins over one
      // that has a feasible pair (pass floors can make most columns
      // impossible); highlight position decides among the rest.
      impossibleCount === columns.length ? 1 : 0,
      defaultIndex === 2 || defaultIndex === 3 ? 0 : 1,
      impossibleCount,
      Math.abs(defaultIndex - 2.5),
      Math.abs(top - (balanced + 2.5)),
    ];
    const better = bestScore === null || score.some((value, i) => value !== bestScore![i] && value < bestScore![i]
      && score.slice(0, i).every((prev, j) => prev === bestScore![j]));
    if (better) { best = { columns, defaultIndex }; bestScore = score; }
  }
  return best;
}

export interface CourseTarget {
  entry: GradeScaleEntry; currentPercent: number | null; currentLetter: string | null;
  parts: PartTarget[]; status: TargetStatus; labSchemeMissing: boolean;
  maxReachablePercent: number; maxReachableLetter: string | null;
  tradeoff: TradeoffTable | null;
}
export function courseTarget(course: Course, marks: Mark[], gradeScale: GradeScaleEntry[], letter: string): CourseTarget | null {
  const entry = gradeScale.find((g) => g.letter === letter);
  if (!entry) return null;
  const current = computeCourse(course, marks, gradeScale);
  // Separate-pass floor: lowest passing percent in the scale. A
  // failing target (F) has no floor to clear.
  const passing = gradeScale.filter((g) => g.grade_point > 0);
  const passFloor = entry.grade_point > 0 && passing.length
    ? Math.min(...passing.map((g) => g.min_percent)) : 0;
  const labSchemeMissing = course.has_lab && !course.scheme.lab;
  const hasLabPart = Boolean(course.has_lab && course.scheme.lab);
  const parts = [partTarget(course, marks, 'theory', course.scheme.theory, entry.min_percent,
    hasLabPart ? passFloor : entry.min_percent)];
  if (hasLabPart) parts.push(partTarget(course, marks, 'lab', course.scheme.lab!, entry.min_percent, passFloor));
  const theoryCredits = course.has_lab ? (course.theory_credits ?? course.credits) : course.credits;
  const labCredits = hasLabPart ? (course.lab_credits ?? 0) : 0;
  const totalPartCredits = theoryCredits + labCredits;
  const weighted = (pick: (part: PartTarget) => number) => totalPartCredits > 0 ? parts.reduce((sum, part) => {
    const credits = part.part === 'theory' ? theoryCredits : labCredits;
    return sum + pick(part) * (credits / totalPartCredits);
  }, 0) : 0;
  const maxReachablePercent = weighted((part) => Math.min(100, part.earned + part.remainingWeight));
  // One model for status, max reachable and tradeoff: credit-weighted
  // course percent for the target grade, plus each part clearing the
  // pass floor. Secured uses guaranteed (at-risk-free) earned marks.
  const floor = hasLabPart ? passFloor : entry.min_percent;
  const status: TargetStatus =
    maxReachablePercent < entry.min_percent - 1e-9
      || parts.some((part) => part.earned + part.remainingWeight < floor - 1e-9) ? 'impossible'
    : !labSchemeMissing
      && weighted((part) => part.guaranteedEarned) >= entry.min_percent - 1e-9
      && parts.every((part) => part.guaranteedEarned >= floor - 1e-9) ? 'secured'
    : 'on-track';
  const sorted = [...gradeScale].sort((a, b) => b.min_percent - a.min_percent);
  const partFloorDead = hasLabPart
    && parts.some((part) => part.earned + part.remainingWeight < passFloor - 1e-9);
  const maxReachableLetter = partFloorDead
    ? sorted.filter((g) => g.grade_point === 0).slice(-1)[0]?.letter ?? null
    : sorted.find((g) => Math.round(maxReachablePercent * 100) / 100 >= g.min_percent)?.letter ?? null;
  const tradeoff = hasLabPart ? tradeoffTable({
    targetPercent: entry.min_percent, theoryCredits, labCredits,
    theory: parts[0], lab: parts[1],
    theoryFinalWeight: course.scheme.theory.final, labFinalWeight: course.scheme.lab!.final,
    passFloorPercent: passFloor,
  }) : null;
  return { entry, currentPercent: current.coursePercent, currentLetter: current.letter, parts, status, labSchemeMissing, maxReachablePercent, maxReachableLetter, tradeoff };
}

export function projectedTarget(data: AppData, semesterId: string, courseTargets: Record<string, string>, currentCgpa: number | null, doneCredits: number) {
  const courses = data.courses.filter((c) => c.semester_id === semesterId);
  const semesterCredits = courses.reduce((sum, c) => sum + Math.max(0, c.credits), 0);
  let weighted = 0; let targetedCredits = 0;
  for (const course of courses) {
    const entry = data.gradeScale.find((g) => g.letter === courseTargets[course.id]);
    if (entry && course.credits > 0) { weighted += entry.grade_point * course.credits; targetedCredits += course.credits; }
  }
  const projectedSgpa = semesterCredits > 0 && targetedCredits === semesterCredits ? weighted / semesterCredits : null;
  const projectedCgpa = projectedSgpa === null ? null
    : ((currentCgpa ?? 0) * doneCredits + projectedSgpa * semesterCredits) / (doneCredits + semesterCredits);
  return { semesterCredits, targetedCredits, projectedSgpa, projectedCgpa };
}
