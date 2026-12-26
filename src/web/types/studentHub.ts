import type { AuthUser } from '@/pages/Auth';
import type { ClassException, ClassStatus } from '@shared/classExceptions';

export type { ClassException, ClassStatus };

export type StudentHubTab = 'Today' | 'Timetable' | 'Tasks' | 'Plans' | 'Papers' | 'Notes' | 'Gpa' | 'Target' | 'Attendance' | 'You';
export const NULL_SECTION_SELECTION = '__studenthub_null_section__';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type StudentHubProgram = string;

export interface AcademicProfile {
  program: StudentHubProgram;
  semester: number;
  section: string | null;
}

export type SavedAcademicProfile = AcademicProfile;

export interface ScheduleCourse {
  code: string;
  name: string;
  credits: number;
  has_lab: boolean;
}

export interface RoutineSectionChoice {
  section: string | null;
  short: string;
}

export interface RoutineOptionSlot {
  id?: string;
  day: 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday';
  from: string;
  to: string;
  type: string;
  room: string;
}

export interface RoutineOptionGroup {
  id: string;
  term: string;
  courseCode: string;
  courseTitle: string;
  creditHours: string;
  sectionShort: string;
  program: StudentHubProgram;
  semesterNo: number;
  theoryInstructor: string;
  labInstructor: string;
  weeklySlotCount: number;
  aliases?: string[];
  slots: RoutineOptionSlot[];
}

export interface ActiveRoutineGroup {
  option: RoutineOptionGroup;
  status: 'default' | 'added' | 'edited' | 'dropped';
}

export interface RoutineSlot {
  id: string;
  section: string | null;
  section_short?: string | null;
  course_code: string;
  day_of_week: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
  start_time: string;
  end_time: string;
  room: string;
  teacher_name: string;
  slot_type: string;
  course?: ScheduleCourse;
  // One-time makeup class merged into today's list (tagged in UI).
  makeup?: boolean;
  makeupDate?: string;
  makeupNote?: string;
  // Class change for the date this slot is shown on: cancelled stays
  // greyed with a tag, online keeps day/time with room "Online".
  // Class-off slots are removed before display, never tagged.
  classStatus?: ClassStatus;
  exceptionNote?: string;
  exceptionLink?: string;
}

export interface MakeupClass {
  id: string;
  program: string;
  semester: number;
  section: string | null;
  courseCode: string;
  courseName: string;
  date: string;
  start: string;
  end: string;
  room: string;
  teacher: string;
  type: 'Lecture' | 'Lab' | 'Hybrid';
  note: string;
}

export interface StudentHubSchedule {
  courses: ScheduleCourse[];
  slots: RoutineSlot[];
  term?: string | null;
  options?: RoutineOptionGroup[];
  groups?: ActiveRoutineGroup[];
  sectionChoices?: RoutineSectionChoice[];
  needsSection?: boolean;
  hasOverrides?: boolean;
  makeupClasses?: MakeupClass[];
  classExceptions?: ClassException[];
}

export interface StudentHubAvailability {
  programs: StudentHubProgram[];
  semesters: number[];
  sectionChoices: RoutineSectionChoice[];
}

export type StudentHubUser = AuthUser;

export const studentHubWeekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function isStudentHubTab(value: unknown): value is StudentHubTab {
  return value === 'Today' || value === 'Timetable' || value === 'Tasks' || value === 'Plans' || value === 'Papers' || value === 'Notes' || value === 'Gpa' || value === 'Target' || value === 'Attendance' || value === 'You';
}
