export const APP_VERSION = '1.0.0';
export const APP_UPDATED = 'December 2026';
export const GITHUB_REPO_URL = 'https://github.com/sohayelmahmud/GPA_Calculator';

export type ReleaseNotes = { version: string; date: string; paragraphs: string[] };

export const WHATS_NEW: ReleaseNotes[] = [
  {
    version: '1.0.0',
    date: 'December 2026',
    paragraphs: [
      'Timetable is now Calendar. The week strip follows your finger and settles on Monday, weekday letters stay fixed, and expanding unfolds five weeks from where you are. Each day reads exam, classes, then deadlines. Past deadlines remain on their date, faded, with submitted ones struck through — your record of what you handed in.',
      'Deadlines stopped disappearing. Marking one submitted fades it in place until its date passes; Home shows the next 24 hours first. Your own Study and Personal tasks live separately, free of section noise. CRs now control section deadlines, makeup classes, timetable and exams from their profile, and makeup classes join the day they fall on.',
      'Your account remembers you: navbar tabs, theme, dark mode, onboarding and active GPA semester follow you across devices. Paper bookmarks sync and unbookmarking stays removed. Forms name the exact error under the field. Terms and Privacy now say plainly what CRs, deadlines, papers and offline data mean for you.',
    ],
  },
  {
    version: '0.9.0',
    date: 'December 2026',
    paragraphs: [
      'StudentHub went offline-first. Timetable, exams, tasks, deadlines and opened papers work without internet; offline edits queue on your device and sync when connection returns, surviving even an expired session.',
      'Hide a course and it leaves the timetable but keeps its credits, exam and deadlines. Hybrid courses never clash. The navbar marks the active page with an expanding line, phone back returns instead of exiting, and pickers open under the field you tapped.',
    ],
  },
  {
    version: '0.8.0',
    date: 'November–December 2026',
    paragraphs: [
      'The GPA calculator became StudentHub: semesters, marks and grade scale joined by your section timetable, exam datesheet, next class on Home, searchable past papers and CR section tasks.',
      'Glass and Classic themes arrived with dark mode, a rearrangeable navbar, a first-visit welcome tour and guest browsing before sign-up.',
    ],
  },
];
