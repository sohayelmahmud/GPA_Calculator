import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AuthUser } from '@shared/types';
import { attendanceCards, attendanceResult, attendanceWithRemaining, type AttendanceCard } from '@shared/attendance';
import { DEFAULT_ATTENDANCE, type AttendancePreference } from '@shared/preferences';
import { pktToday } from '@shared/studyPlan';
import { Card, Icon, Skeleton } from '@/components/shared';
import PillStepper from './PillStepper';
import {
  cacheStudentHubSchedule, fetchPreferences, fetchStudentHubSchedule,
  getDroppedCoursesStorageKey, hasPendingPreferenceSync, loadAcademicProfile,
  loadAttendance, loadDroppedCourseCodes, loadStudentHubSchedule,
  saveAttendance, syncAttendance,
} from '@/lib/studentHubApi';
import type { StudentHubSchedule } from '@/types/studentHub';

function resultLine(card: AttendanceCard, attended: number, missed: number, target: number): string {
  if (card.off?.kind === 'permanent') return 'Class off — no attendance needed.';
  if (card.off?.kind === 'range') return `Paused${card.off.until ? ` until ${card.off.until}` : ''} — class off for now.`;
  if (card.off?.kind === 'future-permanent') {
    const left = card.off.remainingSessions ?? 0;
    const outcome = attendanceWithRemaining(attended, missed, target, left);
    const head = `${left} class${left === 1 ? '' : 'es'} left until off on ${card.off.startDate}`;
    if (outcome.status === 'secured') return `${head} — already secured, can miss all ${left}.`;
    if (outcome.status === 'impossible') return `${head} — even attending all stays below ${target}%.`;
    if (outcome.status === 'must-attend') return `${head} — must attend at least ${outcome.mustAttend} of them.`;
    if (outcome.status === 'exact') return `${head} — attend the next class to stay at target.`;
    if (outcome.status === 'no-minimum') return `${head} — no minimum required.`;
    return `${head} — can miss ${outcome.canMiss} of them.`;
  }
  const result = attendanceResult(attended, missed, target);
  switch (result.status) {
    case 'no-classes': return 'No classes counted yet.';
    case 'no-minimum': return 'No minimum required.';
    case 'can-miss': return `Can miss ${result.canMiss} more class${result.canMiss === 1 ? '' : 'es'}`;
    case 'exact': return 'Exactly at target — attend the next class.';
    case 'must-attend': return `Must attend next ${result.mustAttend} class${result.mustAttend === 1 ? '' : 'es'}`;
    case 'impossible': return 'Below 100% — a miss cannot be recovered.';
  }
}

export default function AttendancePage({ user }: { user: AuthUser | null }) {
  const userId = user?.id ?? null;
  const [pref, setPref] = useState<AttendancePreference>(() => loadAttendance(userId) ?? DEFAULT_ATTENDANCE);
  const [schedule, setSchedule] = useState<StudentHubSchedule | null>(null);
  const [loadError, setLoadError] = useState('');
  const [showOff, setShowOff] = useState(false);
  const syncedForRef = useRef<string | null>(null);

  const profile = useMemo(() => {
    if (user?.program && user.semester) {
      return { program: user.program, semester: user.semester, section: user.section ?? null };
    }
    // Signed-in without a profile never falls back to guest profile.
    return loadAcademicProfile(userId);
  }, [user, userId]);

  const save = (next: AttendancePreference) => {
    setPref(next);
    saveAttendance(userId, next);
    if (userId) void syncAttendance(userId, next).catch(() => undefined);
  };

  // Account sync, same pattern as Target GPA: pending offline change
  // wins, otherwise account copy wins, guest stays local-only.
  useEffect(() => {
    setPref(loadAttendance(userId) ?? DEFAULT_ATTENDANCE);
    if (!userId || syncedForRef.current === userId) return;
    syncedForRef.current = userId;
    let cancelled = false;
    void (async () => {
      try {
        if (hasPendingPreferenceSync(userId, 'attendance')) {
          await syncAttendance(userId, loadAttendance(userId) ?? DEFAULT_ATTENDANCE);
          return;
        }
        const localAtStart = JSON.stringify(loadAttendance(userId));
        const prefs = await fetchPreferences(userId);
        if (cancelled || JSON.stringify(loadAttendance(userId)) !== localAtStart) return;
        if (prefs?.attendance) {
          setPref(prefs.attendance);
          saveAttendance(userId, prefs.attendance);
        } else if (loadAttendance(userId)) {
          await syncAttendance(userId, loadAttendance(userId) ?? DEFAULT_ATTENDANCE);
        }
      } catch { syncedForRef.current = null; }
    })();
    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    if (!profile) return;
    const cached = loadStudentHubSchedule(profile.program, profile.semester, profile.section, userId);
    if (cached) setSchedule(cached);
    let cancelled = false;
    fetchStudentHubSchedule(profile.program, profile.semester, profile.section)
      .then((fresh) => {
        if (cancelled) return;
        setSchedule(fresh);
        cacheStudentHubSchedule(profile.program, profile.semester, profile.section, fresh, userId);
      })
      .catch(() => { if (!cancelled && !cached) setLoadError('Could not load your timetable. Check your connection and reopen.'); });
    return () => { cancelled = true; };
  }, [profile, userId]);

  const droppedCodes = profile
    ? loadDroppedCourseCodes(getDroppedCoursesStorageKey(userId, profile.program, profile.semester))
    : [];
  const cards = schedule
    ? attendanceCards(schedule.courses, schedule.slots, droppedCodes, schedule.classExceptions ?? [], pktToday(), schedule.makeupClasses ?? [])
    : [];
  const activeCards = cards.filter((card) => card.off?.kind !== 'permanent');
  const offCards = cards.filter((card) => card.off?.kind === 'permanent');

  const setEntry = (key: string, field: 'attended' | 'missed', value: number) => {
    const entry = pref.entries[key] ?? { attended: 0, missed: 0 };
    save({ ...pref, entries: { ...pref.entries, [key]: { ...entry, [field]: value } } });
  };

  const renderCard = (card: AttendanceCard) => {
    const entry = pref.entries[card.key] ?? { attended: 0, missed: 0 };
    const result = attendanceResult(entry.attended, entry.missed, pref.targetPercent);
    const below = result.percent !== null && result.percent < pref.targetPercent;
    return (
      <Card key={card.key}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold text-[#172235]">
              {card.name}{card.part === 'lab' ? ' Lab' : ''}
            </h2>
            <p className="mt-0.5 text-xs text-[#667085]">
              {card.code} · {card.part === 'lab' ? 'Lab' : 'Theory'}
            </p>
          </div>
          {/* Current percentage on every card, off courses included
              (Jim, 25 Dec 2026) — replaces the old target text. No
              classes counted yet says so, never a fake 0/100. */}
          <span className="flex shrink-0 items-center gap-1.5">
            {card.off && (
              <span className="rounded-full bg-[#eef2f7] px-2.5 py-1 text-xs font-extrabold text-[#475467]">
                {card.off.kind === 'permanent' ? 'Class off' : card.off.kind === 'future-permanent' ? 'Off soon' : 'Paused'}
              </span>
            )}
            {result.percent !== null ? (
              <span className={`rounded-full px-2.5 py-1 text-xs font-extrabold ${below ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>
                {result.percent % 1 ? result.percent.toFixed(1) : result.percent}%
              </span>
            ) : (
              <span className="rounded-full bg-[#eef2f7] px-2.5 py-1 text-xs font-extrabold text-[#475467]">
                not counted yet
              </span>
            )}
          </span>
        </div>
        {/* Concise card (Jim, 19 Dec 2026): Attended/Missed side by
            side in one row, labels above each half, result as a plain
            bold line instead of a filled box. */}
        <div className="mt-2.5 flex gap-2.5">
          <div className="min-w-0 flex-1">
            <span className="mb-1 block text-xs font-bold text-[#475467]">Attended</span>
            <PillStepper compact label={`${card.name} attended`} value={entry.attended}
              onChange={(value) => setEntry(card.key, 'attended', value)} />
          </div>
          <div className="min-w-0 flex-1">
            <span className="mb-1 block text-xs font-bold text-[#475467]">Missed</span>
            <PillStepper compact label={`${card.name} missed`} value={entry.missed}
              onChange={(value) => setEntry(card.key, 'missed', value)} />
          </div>
        </div>
        <p className={`attendance-result mt-2 text-sm font-extrabold ${card.off && card.off.kind !== 'future-permanent' ? 'text-[#475467]' : below ? 'text-red-700' : 'text-[#16336d]'}`}>
          {resultLine(card, entry.attended, entry.missed, pref.targetPercent)}
        </p>
      </Card>
    );
  };

  if (!profile) {
    return <Card className="text-center">
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#eef2fa] text-[#16336d]"><Icon name="attendance" /></div>
      <h2 className="font-semibold text-[#172235]">Set your programme first</h2>
      <p className="mt-1 text-sm text-[#667085]">Attendance reads your timetable courses.</p>
      <Link to="/?tab=you" state={{ activeTab: 'You' }} className="mt-4 inline-flex rounded-full bg-[#16336d] px-4 py-2 text-sm font-bold text-white">Open profile</Link>
    </Card>;
  }

  return (
    <div className="space-y-3">
      {!userId && <p className="rounded-xl bg-[#eef2fa] px-3 py-2 text-xs font-semibold text-[#16336d]">Guest attendance stays on this device. Sign in to sync.</p>}
      <p className="px-1 text-xs text-[#667085]">
        Hybrid courses are skipped. A makeup class counts as attended — tap + when you attend one.
        Cancelled classes do not count as held, so do not add them to Missed.
      </p>
      {loadError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{loadError}</p>}
      {!schedule && !loadError && <Skeleton rows={4} card />}
      {schedule && cards.length === 0 && (
        <Card className="text-center">
          <h2 className="font-semibold text-[#172235]">No attendance courses</h2>
          <p className="mt-1 text-sm text-[#667085]">Your timetable courses will appear here.</p>
        </Card>
      )}
      <div className="attendance-grid space-y-3">{activeCards.map(renderCard)}</div>
      {offCards.length > 0 && (
        <section>
          <button type="button" aria-expanded={showOff} onClick={() => setShowOff((v) => !v)}
            className="flex w-full items-center justify-between rounded-xl border border-[#e7e8e3] bg-white px-4 py-3 text-left shadow-sm">
            <span className="text-sm font-extrabold text-[#475467]">Classes off ({offCards.length})</span>
            <Icon name="chevron" className={`h-4 w-4 text-[#667085] transition-transform ${showOff ? 'rotate-90' : ''}`} />
          </button>
          {showOff && <div className="attendance-grid mt-3 space-y-3">{offCards.map(renderCard)}</div>}
        </section>
      )}
    </div>
  );
}
