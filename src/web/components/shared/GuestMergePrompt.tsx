import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../shared';
import { confirmDialog } from './ConfirmDialog';
import { clearGuestData, hasGuestData, loadGuestData } from '@/hooks/useData';
import { clearGuestPlans, loadCachedPlans, persistPlan, saveCachedPlans } from '@/lib/studyPlans';
import {
  clearGuestBookmarks, loadBookmarks, loadGuestBookmarks,
  setLocalBookmarks, setPendingSaved, setSavedPaper,
} from '@/components/papers/paperStore';
import { guestMergeDecisionKey, guestWorkFingerprint, ownerScopedKey } from '@shared/accountScope';
import { mergeGuestPlans } from '@shared/studyPlan';
import { validateGradeScale } from '@shared/gradeScaleValidation';
import {
  loadMode, loadTheme, saveMode, saveTheme, saveThemeOwner,
  setPendingThemeSync, THEME_CHANGE_EVENT,
} from '@/lib/theme';
import {
  loadOnboardingSeen, saveOnboardingSeen, syncOnboardingSeen, updatePreferences,
} from '@/lib/studentHubApi';
import { GUEST_MERGED_EVENT, isActiveAccountOwner } from '@/lib/activeAccount';
import { isFailureBody } from '@shared/apiErrors';

// Explicit guest merge choice. Guest plans/bookmarks/GPA used to
// merge silently into whichever account signed in next on a shared
// phone. Now nothing merges until the student chooses: add it to
// this account, keep it on this device as guest work, or discard it.
// "Not now" dismisses for this session only.

interface GuestSnapshot {
  planCount: number;
  bookmarkCount: number;
  gpaSemesterCount: number;
  gpaCourseCount: number;
  hasGuestPrefs: boolean;
  fingerprint: string;
  total: number;
}

/** Guest preferences (theme/mode/onboarding) awaiting the explicit
 *  merge choice. They never adopt silently on sign-in. */
function guestPrefs() {
  const theme = loadTheme(null);
  const mode = loadMode(null);
  const onboardingSeen = loadOnboardingSeen(null);
  // Presence of guest-scoped keys, not the owner pointer: signing
  // in sets the pointer to the account, which must not hide the
  // guest choice that is still waiting.
  let has = false;
  try {
    has = localStorage.getItem(ownerScopedKey('studenthub_theme_v1', null)) !== null
      || localStorage.getItem(ownerScopedKey('studenthub_mode_v1', null)) !== null
      || onboardingSeen;
  } catch { /* ignore */ }
  return { theme, mode, onboardingSeen, has };
}

function clearGuestPrefs() {
  try {
    localStorage.removeItem(ownerScopedKey('studenthub_theme_v1', null));
    localStorage.removeItem(ownerScopedKey('studenthub_mode_v1', null));
    localStorage.removeItem(ownerScopedKey('studenthub_onboarding_seen_v1', null));
  } catch { /* ignore */ }
}

function snapshotGuestWork(): GuestSnapshot {
  const plans = loadCachedPlans(null);
  const bookmarks = loadGuestBookmarks();
  const gpa = hasGuestData() ? loadGuestData() : null;
  const prefs = guestPrefs();
  const fingerprint = guestWorkFingerprint({
    planIds: plans.map((plan) => `${plan.id}:${plan.updatedAt}`),
    bookmarkIds: bookmarks,
    gpaIds: [
      ...(gpa
        ? [...gpa.semesters.map((s) => s.id), ...gpa.courses.map((c) => c.id),
          ...gpa.marks.map((m) => m.id), ...gpa.previousSemesters.map((p) => p.id)]
        : []),
      ...(prefs.has ? [`prefs:${prefs.theme}:${prefs.mode}:${prefs.onboardingSeen}`] : []),
    ],
  });
  return {
    planCount: plans.length,
    bookmarkCount: bookmarks.length,
    gpaSemesterCount: gpa?.semesters.length ?? 0,
    gpaCourseCount: gpa?.courses.length ?? 0,
    hasGuestPrefs: prefs.has,
    fingerprint,
    total: plans.length + bookmarks.length + (gpa ? 1 : 0) + (prefs.has ? 1 : 0),
  };
}

export default function GuestMergePrompt({
  userId,
  userName,
  onMerged,
}: {
  userId: string;
  userName?: string;
  onMerged?: () => void | Promise<void>;
}) {
  const [snapshot, setSnapshot] = useState<GuestSnapshot>(snapshotGuestWork);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dismissed, setDismissed] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setSnapshot(snapshotGuestWork());
    setDismissed(false);
    setError('');
  }, [userId]);

  const decidedFingerprint = useMemo(() => {
    try { return localStorage.getItem(guestMergeDecisionKey(userId)); } catch { return null; }
    // Re-read when the snapshot changes (e.g. after a partial merge).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, snapshot.fingerprint]);

  const sessionDismissed = useMemo(() => {
    try {
      return sessionStorage.getItem(`${guestMergeDecisionKey(userId)}:later`) === snapshot.fingerprint;
    } catch { return false; }
  }, [userId, snapshot.fingerprint]);

  const visible = snapshot.total > 0 && !dismissed && !sessionDismissed
    && decidedFingerprint !== snapshot.fingerprint;

  useEffect(() => {
    if (visible) confirmRef.current?.focus();
  }, [visible]);

  if (!visible) return null;

  const lines: string[] = [];
  if (snapshot.planCount) lines.push(`${snapshot.planCount} study plan${snapshot.planCount === 1 ? '' : 's'}`);
  if (snapshot.bookmarkCount) lines.push(`${snapshot.bookmarkCount} saved paper${snapshot.bookmarkCount === 1 ? '' : 's'}`);
  if (snapshot.hasGuestPrefs) lines.push('appearance/onboarding settings');
  if (snapshot.gpaSemesterCount || snapshot.gpaCourseCount) {
    lines.push(`GPA data (${snapshot.gpaSemesterCount} semester${snapshot.gpaSemesterCount === 1 ? '' : 's'}, ${snapshot.gpaCourseCount} course${snapshot.gpaCourseCount === 1 ? '' : 's'})`);
  }

  const finish = () => {
    setSnapshot(snapshotGuestWork());
    try { window.dispatchEvent(new CustomEvent(GUEST_MERGED_EVENT)); } catch { /* ignore */ }
    void onMerged?.();
  };

  const merge = async () => {
    if (!isActiveAccountOwner(userId)) return;
    setBusy(true);
    setError('');
    const failures: string[] = [];
    try {
      // Plans: same ID on both sides, newest updatedAt wins — a
      // newer guest edit is not discarded for an older account
      // copy. New/guest-newer plans queue as upserts.
      const guestPlans = loadCachedPlans(null);
      if (guestPlans.length) {
        const { merged, toSync } = mergeGuestPlans(loadCachedPlans(userId), guestPlans);
        for (const plan of toSync) persistPlan(userId, merged, { kind: 'upsert', plan });
        if (!toSync.length) saveCachedPlans(userId, merged);
        clearGuestPlans();
      }
      // Guest preferences adopt only here, on the explicit choice.
      const prefs = guestPrefs();
      if (prefs.has) {
        saveTheme(prefs.theme, { silent: true });
        saveMode(prefs.mode, { silent: true });
        saveThemeOwner(userId);
        setPendingThemeSync(userId, true);
        try {
          window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: { fromServer: true } }));
        } catch { /* ignore */ }
        void updatePreferences({ theme: prefs.theme, mode: prefs.mode }, userId)
          .then(() => setPendingThemeSync(userId, false))
          .catch(() => undefined);
        if (prefs.onboardingSeen) {
          saveOnboardingSeen(true, userId);
          void syncOnboardingSeen(userId, true).catch(() => undefined);
        }
        clearGuestPrefs();
      }
      // Bookmarks: union into this account, pending desired-state
      // syncs survive offline; guest copy clears only after the
      // account copy + pending map hold them.
      const guestBookmarks = loadGuestBookmarks();
      if (guestBookmarks.length) {
        const union = [...new Set([...loadBookmarks(userId), ...guestBookmarks])];
        setLocalBookmarks(union, userId);
        for (const id of guestBookmarks) setPendingSaved(id, true, userId);
        clearGuestBookmarks();
        for (const id of guestBookmarks) {
          const result = await setSavedPaper(id, true, userId);
          if (result === true) setPendingSaved(id, null, userId);
        }
      }
      // GPA: server merge; guest copy clears only on success, so a
      // failed merge keeps the only copy and asks again.
      if (hasGuestData()) {
        const guest = loadGuestData();
        const guestScale = guest.gradeScale.map(({ min_percent, grade_point, letter }) => ({
          min_percent, grade_point, letter,
        }));
        // Validate before merge: an invalid guest scale must never
        // replace the account's scale. Merge the rest without it.
        const scaleValid = validateGradeScale(guestScale) === null;
        if (!scaleValid) {
          failures.push('The guest grade scale was not valid, so it was not added. Your account grade scale is unchanged.');
        }
        const payload = {
          semesters: guest.semesters,
          courses: guest.courses,
          marks: guest.marks,
          previousSemesters: guest.previousSemesters,
          gradeScale: scaleValid ? guestScale : [],
        };
        const post = (body: unknown) => fetch('/api/sync-guest', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }).catch(() => null);
        let response = await post(payload);
        let body: any = response ? await response.clone().json().catch(() => null) : null;
        // Ids already owned by another account: mint fresh ids for
        // the conflicting rows (and references to them) and retry
        // once, instead of attaching guest rows across accounts.
        if (response?.status === 409 && body?.conflicts) {
          const remap = new Map<string, string>();
          for (const ids of Object.values(body.conflicts) as string[][]) {
            for (const id of ids) remap.set(id, crypto.randomUUID());
          }
          const swap = (id: string) => remap.get(id) ?? id;
          response = await post({
            ...payload,
            semesters: payload.semesters.map((s) => ({ ...s, id: swap(s.id) })),
            courses: payload.courses.map((c) => ({
              ...c, id: swap(c.id), semester_id: swap(c.semester_id),
            })),
            marks: payload.marks.map((m) => ({
              ...m, id: swap(m.id), course_id: swap(m.course_id),
            })),
            previousSemesters: payload.previousSemesters.map((p) => ({ ...p, id: swap(p.id) })),
          });
          body = response ? await response.json().catch(() => null) : null;
        }
        if (response?.ok && !isFailureBody(body) && isActiveAccountOwner(userId)) clearGuestData();
        else if (response?.status === 413) failures.push('GPA data is too large to add in one go — nothing was added, and it is still saved as guest data on this device. Please try again.');
        else failures.push('GPA data could not be added yet — it is still saved as guest data on this device. Please try again.');
      }
    } catch {
      failures.push('Some guest work could not be added yet. It is still on this device.');
    } finally {
      setBusy(false);
    }
    finish();
    if (failures.length) setError(failures.join(' '));
    else setDismissed(true);
  };

  const keepOnDevice = () => {
    try { localStorage.setItem(guestMergeDecisionKey(userId), snapshot.fingerprint); } catch { /* ignore */ }
    setDismissed(true);
  };

  const discard = async () => {
    const ok = await confirmDialog(
      `Discard the guest work on this device (${lines.join(', ')})? This cannot be undone.`,
      { title: 'Discard guest work', confirmLabel: 'Discard', danger: true },
    );
    if (!ok) return;
    clearGuestPlans();
    clearGuestBookmarks();
    clearGuestData();
    clearGuestPrefs();
    finish();
    setDismissed(true);
  };

  const notNow = () => {
    try { sessionStorage.setItem(`${guestMergeDecisionKey(userId)}:later`, snapshot.fingerprint); } catch { /* ignore */ }
    setDismissed(true);
  };

  return (
    <div className="app-popup-backdrop fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="Guest work on this device"
        className="confirm-pop app-popup w-full max-w-sm rounded-[24px] p-5 shadow-xl"
      >
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eef2fa] text-[#16336d]">
            <Icon name="user" className="h-5 w-5" />
          </span>
          <p className="text-base font-bold text-[#172235]">Guest work on this device</p>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-[#172235]">
          Before signing in, this device was used as a guest: {lines.join(', ')}.
          {' '}Add it to {userName ? `${userName}'s` : 'this'} account, or keep it separate?
          Nothing is added unless you choose it.
        </p>
        {error && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="mt-5 space-y-2">
          <button
            ref={confirmRef}
            type="button"
            disabled={busy}
            onClick={() => void merge()}
            className="w-full rounded-full bg-[#16336d] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {busy ? 'Adding…' : 'Add to this account'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={keepOnDevice}
            className="w-full rounded-full border border-[#dce4f2] px-5 py-2.5 text-sm font-semibold text-[#172235] disabled:opacity-60"
          >
            Keep as guest work on this device
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={notNow}
              className="flex-1 rounded-full border border-[#dce4f2] px-5 py-2.5 text-sm font-semibold text-[#172235] disabled:opacity-60"
            >
              Not now
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void discard()}
              className="flex-1 rounded-full border border-red-200 px-5 py-2.5 text-sm font-semibold text-red-700 disabled:opacity-60"
            >
              Discard
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
