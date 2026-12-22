import type {
  Mark,
  MarkKind,
  MarkPart,
  Course,
  GradeScaleEntry,
  ComponentResult,
  PartResult,
  CourseResult,
  SemesterResult,
  Semester,
} from './types';

const KINDS: MarkKind[] = ['assignment', 'quiz', 'mid', 'final'];

/**
 * Compute a single component (assignment / quiz / mid / final) score.
 *
 * - assignment & quiz: average of (obtained/max) ratios for entered items, × weight
 * - mid & final: single ratio × weight
 * - Items with obtained === null are skipped.
 */
export function computeComponent(
  marks: Mark[],
  kind: MarkKind,
  weight: number,
): ComponentResult {
  const items = marks.filter((m) => m.kind === kind && m.obtained !== null);

  if (items.length === 0 || weight === 0) {
    return { kind, weight, score: null, graded: items.length > 0 && weight > 0 };
  }

  if (kind === 'assignment' || kind === 'quiz') {
    const ratios = items
      .filter((m) => m.max > 0)
      .map((m) => m.obtained! / m.max);
    if (ratios.length === 0) {
      return { kind, weight, score: null, graded: false };
    }
    const avg = ratios.reduce((a, b) => a + b, 0) / ratios.length;
    return { kind, weight, score: avg * weight, graded: true };
  }

  // mid or final — use the first entered item
  const item = items[0];
  if (item.max <= 0) {
    return { kind, weight, score: null, graded: false };
  }
  const ratio = item.obtained! / item.max;
  return { kind, weight, score: ratio * weight, graded: true };
}

/**
 * Compute a part (theory or lab) percentage.
 */
export function computePart(
  marks: Mark[],
  part: MarkPart,
  weights: { assignment: number; quiz: number; mid: number; final: number },
): PartResult {
  const partMarks = marks.filter((m) => m.part === part);
  const components = KINDS.map((kind) =>
    computeComponent(partMarks, kind, weights[kind]),
  );

  const graded = components.filter((c) => c.graded);
  if (graded.length === 0) {
    return { part, percent: null, complete: false, components };
  }

  const earned = graded.reduce((sum, c) => sum + (c.score ?? 0), 0);
  const possible = graded.reduce((sum, c) => sum + c.weight, 0);
  const percent = (earned / possible) * 100;

  // Complete when every component with weight > 0 is graded and no
  // known future assignment/quiz item (entered, not yet obtained)
  // can still pull that component's average down.
  const futureItem = partMarks.some((m) =>
    (m.kind === 'assignment' || m.kind === 'quiz') && m.obtained === null && weights[m.kind] > 0);
  const complete = !futureItem && components.every((c) => c.weight === 0 || c.graded);

  return { part, percent, complete, components };
}

/**
 * Compute course percentage, grade point and letter.
 */
export function computeCourse(
  course: Course,
  marks: Mark[],
  gradeScale: GradeScaleEntry[],
): CourseResult {
  const courseMarks = marks.filter((m) => m.course_id === course.id);
  const scheme = course.scheme;

  const theoryResult = computePart(courseMarks, 'theory', scheme.theory);

  let labResult: PartResult | null = null;
  if (course.has_lab && scheme.lab) {
    labResult = computePart(courseMarks, 'lab', scheme.lab);
  }

  let coursePercent: number | null = null;
  let provisional = false;

  if (!course.has_lab) {
    // No lab
    coursePercent = theoryResult.percent;
    provisional = theoryResult.percent !== null && !theoryResult.complete;
  } else if (!labResult) {
    // Has a lab but no lab scheme: theory-only percent is never final,
    // however complete theory is — the lab part is still missing.
    coursePercent = theoryResult.percent;
    provisional = theoryResult.percent !== null;
  } else {
    // Has lab
    const theoryCredits = course.theory_credits ?? course.credits;
    const labCredits = course.lab_credits ?? 0;
    // Normalize by the split itself: a legacy row whose theory+lab
    // credits do not add up to course credits must not exceed 100%
    // (credits 3, theory 3, lab 1, both 100% used to give 133.3%).
    // Write paths now reject the mismatch; this keeps old rows sane.
    const totalCredits = theoryCredits + labCredits > 0
      ? theoryCredits + labCredits : course.credits;

    if (theoryResult.percent !== null && labResult.percent !== null) {
      coursePercent =
        totalCredits > 0
          ? theoryResult.percent * (theoryCredits / totalCredits) +
          labResult.percent * (labCredits / totalCredits)
          : (theoryResult.percent + labResult.percent) / 2;
      provisional = !theoryResult.complete || !labResult.complete;
    } else if (theoryResult.percent !== null) {
      coursePercent = theoryResult.percent;
      provisional = true;
    } else if (labResult.percent !== null) {
      coursePercent = labResult.percent;
      provisional = true;
    }
  }

  let gradePoint: number | null = null;
  let letter: string | null = null;

  if (coursePercent !== null) {
    const rounded = Math.round(coursePercent * 100) / 100;
    // Sort scale descending by min_percent
    const sorted = [...gradeScale].sort((a, b) => b.min_percent - a.min_percent);
    for (const entry of sorted) {
      if (rounded >= entry.min_percent) {
        gradePoint = entry.grade_point;
        letter = entry.letter;
        break;
      }
    }

    // COMSATS rule: must pass theory and lab separately in lab courses
    if (
      course.has_lab &&
      labResult &&
      theoryResult.percent !== null &&
      labResult.percent !== null
    ) {
      const passingEntries = gradeScale.filter((g) => g.grade_point > 0);
      if (passingEntries.length > 0) {
        const minPass = Math.min(...passingEntries.map((g) => g.min_percent));
        const theoryRounded = Math.round(theoryResult.percent * 100) / 100;
        const labRounded = Math.round(labResult.percent * 100) / 100;

        // A part fails the separate-pass rule when it is complete
        // below the floor, OR when it is mathematically dead: even
        // perfect remaining work cannot reach the floor (theory
        // 90% complete + lab capped at 35% used to read B+ in the
        // SGPA). A merely provisional percent (lab's first
        // assignment 0/25, final still to come) can still recover
        // and must not read F mid-semester. Max reachable per
        // component: graded mid/final keep their score; assignment
        // /quiz can still rise to their full weight with perfect
        // future items; ungraded components can reach full weight.
        const maxReachable = (part: PartResult) => part.components.reduce(
          (sum, comp) => sum + (comp.graded && comp.kind !== 'assignment' && comp.kind !== 'quiz'
            ? (comp.score ?? 0) : comp.weight), 0);
        const dead = (part: PartResult, rounded: number) =>
          (rounded < minPass && part.complete) || maxReachable(part) < minPass - 1e-9;
        if (dead(theoryResult, theoryRounded) || dead(labResult, labRounded)) {
          gradePoint = 0;
          letter = 'F';
        }
      }
    }
  }

  return {
    courseId: course.id,
    theoryResult,
    labResult,
    coursePercent,
    provisional,
    gradePoint,
    letter,
  };
}

/**
 * Compute SGPA for a semester.
 */
export function computeSemester(
  semester: Semester,
  courses: Course[],
  marks: Mark[],
  gradeScale: GradeScaleEntry[],
): SemesterResult {
  const semCourses = courses.filter((c) => c.semester_id === semester.id);
  const courseResults = semCourses.map((c) => computeCourse(c, marks, gradeScale));

  const gradedCourses = courseResults.filter((cr) => cr.coursePercent !== null);

  let sgpa: number | null = null;
  let totalCredits = 0;
  let provisional = false;

  if (gradedCourses.length > 0) {
    let weightedSum = 0;
    let creditSum = 0;
    for (const cr of gradedCourses) {
      const course = semCourses.find((c) => c.id === cr.courseId)!;
      if (course.credits > 0) {
        weightedSum += (cr.gradePoint ?? 0) * course.credits;
        creditSum += course.credits;
        if (cr.provisional) provisional = true;
      }
    }
    sgpa = creditSum > 0 ? weightedSum / creditSum : null;
    totalCredits = creditSum;
  }

  return {
    semesterId: semester.id,
    sgpa,
    totalCredits,
    provisional,
    courses: courseResults,
  };
}

/**
 * Compute CGPA across all semesters.
 */
export function computeCGPA(
  semesters: Semester[],
  courses: Course[],
  marks: Mark[],
  gradeScale: GradeScaleEntry[],
  previousSemesters: { credits: number; sgpa: number }[] = [],
): { cgpa: number | null; totalCredits: number; provisional: boolean } {
  const semResults = semesters.map((s) =>
    computeSemester(s, courses, marks, gradeScale),
  );

  let weightedSum = 0;
  let creditSum = 0;
  let provisional = false;

  for (const previous of previousSemesters) {
    if (previous.credits > 0 && Number.isFinite(previous.sgpa)) {
      weightedSum += previous.sgpa * previous.credits;
      creditSum += previous.credits;
    }
  }

  for (const sr of semResults) {
    if (sr.sgpa !== null) {
      for (const cr of sr.courses) {
        if (cr.coursePercent !== null) {
          const course = courses.find((c) => c.id === cr.courseId)!;
          if (course.credits > 0) {
            weightedSum += (cr.gradePoint ?? 0) * course.credits;
            creditSum += course.credits;
            if (cr.provisional) provisional = true;
          }
        }
      }
    }
  }

  return {
    cgpa: creditSum > 0 ? weightedSum / creditSum : null,
    totalCredits: creditSum,
    provisional,
  };
}

/**
 * Round a number to 2 decimal places for display.
 */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Impact on SGPA for per grade in a course
 */
export function calcSgpaGradeStepImpact(
  courseCredits: number,
  totalSemesterCredits: number,
): number {
  if (totalSemesterCredits <= 0 || courseCredits <= 0) return 0;
  return (courseCredits * (1 / 3)) / totalSemesterCredits;
}