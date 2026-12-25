export const APP_VERSION = '1.1.0';
export const APP_UPDATED = 'December 2026';
export const GITHUB_REPO_URL = 'https://github.com/sohayelmahmud/StudentHub_CUISB';

export type ReleaseNotes = { version: string; date: string; bullets: string[] };

export const WHATS_NEW: ReleaseNotes[] = [
  {
    version: '1.1.0',
    date: 'December 2026',
    bullets: [
      'GPA in the navbar, extra features in the Home grid menu',
      'Study Plans with topics per day and missed-day rebalance',
      'Target GPA and Attendance calculators',
      'Tasks redesigned: Personal first, your own lists and tags',
      'Cancelled, online and classes-off days',
      'Floating navbar with Tasks/Plans and GPA/Target toggle',
    ],
  },
  {
    version: '1.0.0',
    date: 'December 2026',
    bullets: [
      'Calendar swipe strip, fixed weekdays, folded 5-week expand',
      'Past deadlines stay faded on their date',
      'Home deadlines: next 24 hours first',
      'Study / Personal tasks, separate from section deadlines',
      'CR tools: deadlines, makeup, timetable, exams',
      'Customization remembered across devices',
      'Paper bookmarks sync; unbookmark stays removed',
      'Exact form errors; plain Terms & Privacy',
    ],
  },
  {
    version: '0.9.0',
    date: 'December 2026',
    bullets: [
      'Offline-first: loaded data works without internet',
      'Offline edits queue and sync on reconnect',
      'Hide course: off timetable, credits and exam kept',
      'Hybrid courses never clash',
      'Navbar line, phone back, anchored pickers',
    ],
  },
  {
    version: '0.8.0',
    date: 'November–December 2026',
    bullets: [
      'GPA calculator became StudentHub',
      'Section timetable, exam datesheet, next class',
      'Past papers search and offline reading',
      'Glass / Classic themes with dark mode',
      'Rearrangeable navbar, guest browsing, welcome tour',
    ],
  },
];
