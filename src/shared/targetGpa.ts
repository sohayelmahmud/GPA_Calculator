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
  part: MarkPart; earned: number; remainingWeight: number; requiredAvgPercent: number | null;
  status: TargetStatus; remainingKinds: MarkKind[]; finalMax: number | null;
  requiredFinalMarks: number | null; scenarioFinalPercent: number | null;
  requiredMarks: RequiredMark[];
}
// Jim, 19 Dec 2026: show marks numbers — Mid based on 25, Final based on 50,
// unless an entered mark item carries its own total.
export const DEFAULT_MARK_MAX: Record<'mid' | 'final', number> = { mid: 25, final: 50 };
const KINDS: MarkKind[] = ['assignment', 'quiz', 'mid', 'final'];
export function partTarget(course: Course, marks: Mark[], part: MarkPart, weights: Record<MarkKind, number>, targetPercent: number): PartTarget {
  const partMarks = marks.filter((m) => m.course_id === course.id && m.part === part);
  const components = KINDS.map((kind) => computeComponent(partMarks, kind, weights[kind]));
  const earned = components.filter((c) => c.graded).reduce((sum, c) => sum + (c.score ?? 0), 0);
  const remaining = components.filter((c) => !c.graded && c.weight > 0);
  const remainingWeight = remaining.reduce((sum, c) => sum + c.weight, 0);
  const requiredAvgPercent = remainingWeight > 0 ? ((targetPercent - earned) / remainingWeight) * 100 : null;
  const status: TargetStatus = earned >= targetPercent ? 'secured'
    : requiredAvgPercent !== null && requiredAvgPercent > 100 ? 'impossible' : 'on-track';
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
  return { part, earned, remainingWeight, requiredAvgPercent, status, remainingKinds: remaining.map((c) => c.kind), finalMax: finalItem?.max ?? null, requiredFinalMarks, scenarioFinalPercent, requiredMarks };
}

// Theory/lab tradeoff (Jim, 19 Dec 2026): theory final is x, lab final
// needed for the target grade is y — 6 scenarios, step 1 mark, window
// centred on the current same-% required theory final. Default highlight
// is the column where |theoryFinal - labNeed| is minimum (most balanced
// pair); impossible lab columns are excluded when a feasible column
// exists, ties take the first column from the left. Only when Final is
// the sole remaining unknown in both parts; otherwise fixed lines stay.
export interface TradeoffColumn {
  theoryFinal: number; theoryMax: number;
  labNeed: number; labMax: number; labStatus: TargetStatus;
}
export interface TradeoffTable { columns: TradeoffColumn[]; defaultIndex: number; }
export function tradeoffTable(input: {
  targetPercent: number; theoryCredits: number; labCredits: number;
  theory: PartTarget; lab: PartTarget; theoryFinalWeight: number; labFinalWeight: number;
}): TradeoffTable | null {
  const { targetPercent, theoryCredits, labCredits, theory, lab, theoryFinalWeight, labFinalWeight } = input;
  if (theoryCredits <= 0 || labCredits <= 0 || theoryFinalWeight <= 0 || labFinalWeight <= 0) return null;
  const finalOnly = (part: PartTarget) => part.remainingKinds.length === 1 && part.remainingKinds[0] === 'final';
  if (!finalOnly(theory) || !finalOnly(lab)) return null;
  const theoryMax = theory.requiredMarks.find((m) => m.kind === 'final')?.max ?? theory.finalMax ?? DEFAULT_MARK_MAX.final;
  const labMax = lab.requiredMarks.find((m) => m.kind === 'final')?.max ?? lab.finalMax ?? DEFAULT_MARK_MAX.final;
  const centreRaw = theory.requiredAvgPercent === null ? theoryMax / 2 : (theory.requiredAvgPercent / 100) * theoryMax;
  const centre = Math.min(theoryMax, Math.max(0, Math.round(centreRaw)));
  // Window of 6 descending values, centre third, shifted at the 0/max edges.
  const top = Math.min(theoryMax, Math.max(5, centre + 2));
  const totalCredits = theoryCredits + labCredits;
  const columns: TradeoffColumn[] = [];
  for (let i = 0; i < 6; i += 1) {
    const theoryFinal = top - i;
    const theoryPercent = theory.earned + (theoryFinal / theoryMax) * theoryFinalWeight;
    const neededLabPercent = (targetPercent - theoryPercent * (theoryCredits / totalCredits)) / (labCredits / totalCredits);
    const rawLabNeed = ((neededLabPercent - lab.earned) / labFinalWeight) * labMax;
    const labStatus: TargetStatus = rawLabNeed <= 0 ? 'secured' : rawLabNeed > labMax ? 'impossible' : 'on-track';
    columns.push({ theoryFinal, theoryMax, labNeed: labStatus === 'secured' ? 0 : ceilHalf(rawLabNeed), labMax, labStatus });
  }
  const feasible = columns.some((column) => column.labStatus !== 'impossible');
  let defaultIndex = 0; let bestDiff = Infinity;
  columns.forEach((column, index) => {
    if (feasible && column.labStatus === 'impossible') return;
    const diff = Math.abs(column.theoryFinal - column.labNeed);
    if (diff < bestDiff) { bestDiff = diff; defaultIndex = index; }
  });
  return { columns, defaultIndex };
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
  const parts = [partTarget(course, marks, 'theory', course.scheme.theory, entry.min_percent)];
  const labSchemeMissing = course.has_lab && !course.scheme.lab;
  if (course.has_lab && course.scheme.lab) parts.push(partTarget(course, marks, 'lab', course.scheme.lab, entry.min_percent));
  const status: TargetStatus = parts.some((p) => p.status === 'impossible') ? 'impossible'
    : parts.every((p) => p.status === 'secured') ? 'secured' : 'on-track';
  const theoryCredits = course.has_lab ? (course.theory_credits ?? course.credits) : course.credits;
  const labCredits = course.has_lab && course.scheme.lab ? (course.lab_credits ?? 0) : 0;
  const totalPartCredits = theoryCredits + labCredits;
  const maxReachablePercent = totalPartCredits > 0 ? parts.reduce((sum, part) => {
    const credits = part.part === 'theory' ? theoryCredits : labCredits;
    return sum + Math.min(100, part.earned + part.remainingWeight) * (credits / totalPartCredits);
  }, 0) : 0;
  const sorted = [...gradeScale].sort((a, b) => b.min_percent - a.min_percent);
  const maxReachableLetter = sorted.find((g) => Math.round(maxReachablePercent * 100) / 100 >= g.min_percent)?.letter ?? null;
  const tradeoff = parts.length === 2 && course.scheme.lab ? tradeoffTable({
    targetPercent: entry.min_percent, theoryCredits, labCredits,
    theory: parts[0], lab: parts[1],
    theoryFinalWeight: course.scheme.theory.final, labFinalWeight: course.scheme.lab.final,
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
