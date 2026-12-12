import { computeSemester } from './grade.ts';
import type { Course, GradeScaleEntry, Mark, Semester } from './types.ts';

// A semester is completed only when it has courses and every course is
// graded and non-provisional. computeSemester's provisional flag only
// reflects graded courses, so an ungraded course used to make a running
// semester look finished.
export function isSemesterCompleted(
  semester: Semester,
  courses: Course[],
  marks: Mark[],
  gradeScale: GradeScaleEntry[],
): boolean {
  const result = computeSemester(semester, courses, marks, gradeScale);
  if (result.courses.length === 0 || result.sgpa === null || result.provisional) {
    return false;
  }
  return result.courses.every((course) => course.coursePercent !== null);
}

export function classifySemesters(
  semesters: Semester[],
  courses: Course[],
  marks: Mark[],
  gradeScale: GradeScaleEntry[],
): { completed: Semester[]; incomplete: Semester[] } {
  const completed: Semester[] = [];
  const incomplete: Semester[] = [];
  for (const semester of semesters) {
    if (isSemesterCompleted(semester, courses, marks, gradeScale)) {
      completed.push(semester);
    } else {
      incomplete.push(semester);
    }
  }
  return { completed, incomplete };
}
