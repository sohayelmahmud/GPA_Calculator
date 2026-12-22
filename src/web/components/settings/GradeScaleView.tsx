import { useEffect, useRef, useState } from 'react';
import type { AppData, GradeScaleEntry } from '@shared/types';
import { BackButton, Card } from '../shared';
import { validateGradeScale } from '@shared/gradeScaleValidation';
import { DEFAULT_ATTENDANCE, type AttendancePreference } from '@shared/preferences';
import PillStepper from '../attendance/PillStepper';
import {
  fetchPreferences, hasPendingPreferenceSync, loadAttendance, saveAttendance, syncAttendance,
} from '@/lib/studentHubApi';

type Props = {
  data: AppData;
  updateGradeScale: (scale: Omit<GradeScaleEntry, 'id' | 'user_id'>[]) => void;
  resetGradeScale: () => void;
  onBack: () => void;
  userId?: string | null;
};

export default function GradeScaleView({ data, updateGradeScale, resetGradeScale, onBack, userId = null }: Props) {
  const [scale, setScale] = useState(data.gradeScale);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const dirtyRef = useRef(false);
  const [attendance, setAttendance] = useState<AttendancePreference>(() => loadAttendance(userId) ?? DEFAULT_ATTENDANCE);
  const attendanceSyncedRef = useRef<string | null>(null);

  // Default attendance required (Jim, 19 Dec 2026): same preference
  // key the Attendance page reads, default 85%.
  useEffect(() => {
    setAttendance(loadAttendance(userId) ?? DEFAULT_ATTENDANCE);
    if (!userId || attendanceSyncedRef.current === userId) return;
    attendanceSyncedRef.current = userId;
    void (async () => {
      try {
        if (hasPendingPreferenceSync(userId, 'attendance')) {
          await syncAttendance(userId, loadAttendance(userId) ?? DEFAULT_ATTENDANCE);
          return;
        }
        const prefs = await fetchPreferences(userId);
        if (prefs?.attendance) {
          setAttendance(prefs.attendance);
          saveAttendance(userId, prefs.attendance);
        }
      } catch { attendanceSyncedRef.current = null; }
    })();
  }, [userId]);

  const saveAttendanceTarget = (targetPercent: number) => {
    const next = { ...attendance, targetPercent };
    setAttendance(next);
    saveAttendance(userId, next);
    if (userId) void syncAttendance(userId, next).catch(() => undefined);
  };

  useEffect(() => {
    // Background refetch must not wipe unsaved edits (L10).
    if (!dirtyRef.current) setScale(data.gradeScale);
  }, [data.gradeScale]);

  const saveScale = () => {
    const validationError = validateGradeScale(scale);
    if (validationError) {
      setError(validationError);
      setSaved(false);
      return;
    }
    setError('');
    updateGradeScale(
      scale.map(({ min_percent, grade_point, letter }) => ({
        min_percent,
        grade_point,
        letter,
      })),
    );
    dirtyRef.current = false;
    setSaved(true);
  };

  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to settings" />
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">Grading &amp; Attendance</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Marks grading and default attendance required.</p>
        </div>
      </header>

      <Card primary dense>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#172235]">Marks grading</h2>
          <button
            type="button"
            onClick={() => {
              dirtyRef.current = false;
              resetGradeScale();
              setSaved(false);
            }}
            className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#344054] transition hover:bg-[#f3f4f1]"
          >
            Reset defaults
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-1.5 text-[10px] font-medium uppercase tracking-wide text-[#667085] sm:gap-2 sm:text-xs">
          <span>Minimum %</span>
          <span>Grade point</span>
          <span>Letter grade</span>
        </div>
        <div className="mt-2 space-y-1.5">
          {scale.map((entry, index) => (
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2" key={entry.id}>
              <input
                type="number"
                aria-label={`Minimum percentage for ${entry.letter}`}
                value={entry.min_percent}
                onChange={(event) => {
                  dirtyRef.current = true;
                  setSaved(false);
                  setScale((items) =>
                    items.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, min_percent: Number(event.target.value) }
                        : item,
                    ),
                  );
                }}
                className="min-w-0 rounded-md border border-[#e1e4df] px-1.5 py-2 text-xs text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] sm:px-2.5 sm:text-sm"
              />
              <input
                type="number"
                step="0.01"
                aria-label={`Grade point for ${entry.letter}`}
                value={entry.grade_point}
                onChange={(event) => {
                  dirtyRef.current = true;
                  setSaved(false);
                  setScale((items) =>
                    items.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, grade_point: Number(event.target.value) }
                        : item,
                    ),
                  );
                }}
                className="min-w-0 rounded-md border border-[#e1e4df] px-1.5 py-2 text-xs text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] sm:px-2.5 sm:text-sm"
              />
              <input
                aria-label={`Letter grade for ${entry.letter}`}
                value={entry.letter}
                onChange={(event) => {
                  dirtyRef.current = true;
                  setSaved(false);
                  setScale((items) =>
                    items.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, letter: event.target.value } : item,
                    ),
                  );
                }}
                className="min-w-0 rounded-md border border-[#e1e4df] px-1.5 py-2 text-xs text-[#1d2939] focus:border-[#16336d] focus:outline-none focus:ring-1 focus:ring-[#16336d] sm:px-2.5 sm:text-sm"
              />
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={saveScale}
            className="rounded-full bg-[#16336d] px-3 py-2 text-sm font-semibold text-white transition hover:bg-[#102958]"
          >
            Save scale
          </button>
          {saved && <span role="status" className="text-xs text-emerald-700">Saved.</span>}
          {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
        </div>
      </Card>

      <Card primary dense>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#172235]">Default attendance required</h2>
            <p className="mt-0.5 text-xs text-[#667085]">Used by the Attendance calculator for every course.</p>
          </div>
          <PillStepper label="Default attendance required percent" suffix="%"
            value={attendance.targetPercent} min={0} max={100}
            onChange={saveAttendanceTarget} />
        </div>
      </Card>
    </main>
  );
}
