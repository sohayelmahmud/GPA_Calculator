// Teacher name matching: timetable spelling is official, the
// teachers table name is edited to match it. Prefixes/suffixes
// (Dr/Mr/Ms/Prof/PhD...) and small spelling slips must not create
// duplicate teachers; ambiguous close matches are never guessed.
const HONORIFICS = new Set([
  'dr', 'mr', 'mrs', 'ms', 'miss', 'prof', 'professor', 'sir', 'madam',
  'phd', 'mphil', 'msc', 'bsc', 'engr', 'haji', 'muhammad', 'mohammad',
  'mohammed', 'md', 'm',
]);

export function normalizeTeacherName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[.'’,-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token && !HONORIFICS.has(token))
    .join(' ')
    .trim();
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1, dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

export interface TeacherCandidate { id: number; name: string }

// Returns exact-normalized matches first; otherwise close spelling
// matches (distance <= 2 on the normalized core, same first token
// initial). Caller treats >1 as ambiguous and asks the CR to pick.
export function matchTeachers<T extends TeacherCandidate>(name: string, teachers: T[]): T[] {
  const core = normalizeTeacherName(name);
  if (!core) return [];
  const exact = teachers.filter((t) => normalizeTeacherName(t.name) === core);
  if (exact.length) return exact;
  return teachers.filter((t) => {
    const other = normalizeTeacherName(t.name);
    return other && other[0] === core[0] && editDistance(core, other) <= 2;
  });
}
