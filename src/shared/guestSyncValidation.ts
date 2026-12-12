export interface GuestSyncPayload {
  semesters: { id: string }[];
  courses: { id: string; semester_id: string }[];
  marks: { course_id: string; obtained: number | null; max: number }[];
}

// Cross-field checks the zod shape schema cannot express. Returns an
// error message, or null when the payload is safe to insert.
export function validateGuestSyncPayload(payload: GuestSyncPayload): string | null {
  const semesterIds = new Set(payload.semesters.map((semester) => semester.id));
  for (const course of payload.courses) {
    if (!semesterIds.has(course.semester_id)) {
      return 'A course references a semester that is not in the sync payload.';
    }
  }
  const courseIds = new Set(payload.courses.map((course) => course.id));
  for (const mark of payload.marks) {
    if (!courseIds.has(mark.course_id)) {
      return 'A mark references a course that is not in the sync payload.';
    }
    if (mark.obtained !== null && mark.obtained > mark.max) {
      return 'Obtained marks cannot exceed maximum marks.';
    }
  }
  return null;
}
