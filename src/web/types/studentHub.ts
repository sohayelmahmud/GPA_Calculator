import type { AuthUser } from '@/pages/Auth';

export type StudentHubTab = 'Today' | 'Timetable' | 'Explore' | 'You';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface AcademicProfile {
  program: string;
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

export interface RoutineSlot {
  id: string;
  section: string | null;
  course_code: string;
  day_of_week: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
  start_time: string;
  end_time: string;
  room: string;
  teacher_name: string;
  slot_type: 'Lecture' | 'Lab';
  course?: ScheduleCourse;
}

export interface StudentHubSchedule {
  courses: ScheduleCourse[];
  slots: RoutineSlot[];
}

export type StudentHubUser = AuthUser;

export const studentHubPrograms = ['BCS', 'BSE', 'BAI', 'BDS'] as const;
export const studentHubSections = ['A', 'B', 'C', 'D'] as const;
export const studentHubWeekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function isStudentHubTab(value: unknown): value is StudentHubTab {
  return value === 'Today' || value === 'Timetable' || value === 'Explore' || value === 'You';
}
