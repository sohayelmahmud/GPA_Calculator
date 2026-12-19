import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { AuthUser } from '@shared/types';
import {
  capacityCheck, cleanTopics, mergeEditedTopics, pktToday, planStats,
  rebalancePlan, spreadPlanItems, type RebalanceMode, type StudyPlan, type StudyPlanTag,
} from '@shared/studyPlan';
import { Card, Icon } from '@/components/shared';
import BottomSheet from '@/components/shared/BottomSheet';
import MiniCalendar from '@/components/shared/MiniCalendar';
import RightDrawer from '@/components/shared/RightDrawer';
import { usePlanSettings } from './planSettings';
import { confirmDialog } from '@/components/shared/ConfirmDialog';
import PillStepper from '@/components/attendance/PillStepper';
import ManageTagsPanel, { type ManageableTag } from '@/components/tasks/ManageTagsPanel';
import {
  cacheStudentHubSchedule, fetchStudentHubExams, fetchStudentHubSchedule, fetchStudentHubTasks, loadCachedTasks,
  getDroppedCoursesStorageKey, loadAcademicProfile, loadCachedExams,
  loadDroppedCourseCodes, loadStudentHubSchedule, type StudentHubExam,
  createStudentHubTaskTag, deleteStudentHubTaskTag, updateStudentHubTaskTag,
} from '@/lib/studentHubApi';
import {
  clearGuestPlans, fetchPlans, hasPendingPlanSync, loadCachedPlans,
  persistPlan, replayPlanQueue, saveCachedPlans,
} from '@/lib/studyPlans';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Personal tags are the Tasks tags (same DB table); id rides
// along so Plan settings can edit/delete them too.
type PlanTag = StudyPlanTag & { id?: number };

function makeId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `plan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function dateLabel(dateOnly: string): string {
  const [y, m, d] = dateOnly.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
  });
}

function statusChip(plan: StudyPlan, today: string): { label: string; className: string } {
  const stats = planStats(plan, today);
  if (plan.archived) return { label: 'Archived', className: 'bg-[#eef2f7] text-[#475467]' };
  switch (stats.status) {
    case 'done': return { label: 'Done', className: 'bg-emerald-100 text-emerald-700' };
    case 'behind': return { label: 'Behind', className: 'bg-red-100 text-red-700' };
    case 'empty': return { label: 'No topics', className: 'bg-[#eef2f7] text-[#475467]' };
    case 'no-target': return { label: 'Open-ended', className: 'bg-[#eef2fa] text-[#16336d]' };
    default: return { label: 'On track', className: 'bg-emerald-100 text-emerald-700' };
  }
}

interface Draft {
  id: string | null;
  name: string;
  tags: StudyPlanTag[];
  targetDate: string;
  courseCode: string;
  topicsPerDay: number;
  restDays: number[];
  revisionBufferDays: number;
  topicsText: string;
}

const EMPTY_DRAFT: Draft = {
  id: null, name: '', tags: [], targetDate: '', courseCode: '',
  topicsPerDay: 2, restDays: [], revisionBufferDays: 0, topicsText: '',
};

export default function StudyPlansPage({ user }: { user: AuthUser | null }) {
  const userId = user?.id ?? null;
  const today = pktToday();
  const [plans, setPlans] = useState<StudyPlan[]>(() => loadCachedPlans(userId));
  // Plan detail is a history entry above All plans (Jim,
  // 20 Dec 2026): phone back lands on All plans first, the
  // next back leaves Plans. The id lives in history state,
  // so a refresh inside a plan restores the plan.
  const location = useLocation();
  const navigate = useNavigate();
  const routeState = location.state && typeof location.state === 'object'
    ? location.state as Record<string, unknown> : {};
  const openPlanId = typeof routeState.planDetail === 'string' ? routeState.planDetail : null;
  const openPlanDetail = (id: string, replace = false) => {
    navigate('/', { replace, state: { ...routeState, activeTab: 'Plans', seeded: true, planDetail: id } });
  };
  const closePlanDetail = () => navigate(-1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [courses, setCourses] = useState<Array<{ code: string; name: string }>>([]);
  const [taskTags, setTaskTags] = useState<PlanTag[]>([]);
  const [tagError, setTagError] = useState('');
  const [openPanel, setOpenPanel] = useState<'tag' | 'course' | 'date' | null>(null);
  // Focus always stays in the input; picker taps never steal
  // it, keyboard stays open (Jim, 20 Dec 2026).
  const keepFocus = (e: React.PointerEvent) => e.preventDefault();
  const [exams, setExams] = useState<StudentHubExam[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPanel, setSettingsPanel] = useState<'tags' | null>(null);
  const { settings: planSettings, updatePlanSettings } = usePlanSettings(Boolean(userId));
  const syncedForRef = useRef<string | null>(null);

  const profile = useMemo(() => {
    if (user?.program && user.semester) {
      return { program: user.program, semester: user.semester, section: user.section ?? null };
    }
    return loadAcademicProfile(userId) ?? loadAcademicProfile(null);
  }, [user, userId]);

  // Course/exam link choices come from the student's own timetable.
  useEffect(() => {
    if (!profile) return;
    const cached = loadStudentHubSchedule(profile.program, profile.semester, profile.section, userId);
    if (cached) setCourses(cached.courses);
    const cachedExams = loadCachedExams(profile.program, profile.semester, profile.section);
    if (cachedExams) setExams(cachedExams);
    let cancelled = false;
    fetchStudentHubSchedule(profile.program, profile.semester, profile.section)
      .then((fresh) => {
        if (cancelled) return;
        setCourses(fresh.courses);
        cacheStudentHubSchedule(profile.program, profile.semester, profile.section, fresh, userId);
      })
      .catch(() => undefined);
    const cachedTasks = loadCachedTasks(profile.program, profile.semester, profile.section, userId ?? '');
    const personalTags = (data: { tags?: Array<{ id: number; scope: string; title: string; color: string; baseTitle?: string | null; deleted?: number }> }) =>
      (data.tags ?? []).filter((t) => t.scope === 'personal' && !t.deleted && !t.baseTitle)
        .map((t) => ({ id: t.id, title: t.title, color: t.color, group: 'Personal' }));
    if (cachedTasks) setTaskTags(personalTags(cachedTasks));
    if (userId) fetchStudentHubTasks(profile.program, profile.semester, profile.section, userId)
      .then((fresh) => { if (!cancelled) setTaskTags(personalTags(fresh)); })
      .catch(() => undefined);
    fetchStudentHubExams(profile.program, profile.semester, profile.section)
      .then((fresh) => { if (!cancelled) setExams(fresh); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [profile, userId]);

  // Sync: guest plans merge up on sign-in; queued offline changes
  // replay before pulling, and a pending local copy wins over server.
  useEffect(() => {
    setPlans(loadCachedPlans(userId));
    if (!userId || syncedForRef.current === userId) return;
    syncedForRef.current = userId;
    let cancelled = false;
    void (async () => {
      try {
        const guestPlans = loadCachedPlans(null);
        if (guestPlans.length) {
          const mine = loadCachedPlans(userId);
          const merged = [...mine];
          for (const guest of guestPlans) {
            if (!merged.some((plan) => plan.id === guest.id)) merged.push(guest);
          }
          setPlans(merged);
          for (const guest of guestPlans) {
            persistPlan(userId, merged, { kind: 'upsert', plan: guest });
          }
          clearGuestPlans();
        }
        await replayPlanQueue(userId);
        const server = await fetchPlans();
        if (cancelled) return;
        const local = loadCachedPlans(userId);
        const pending = hasPendingPlanSync(userId);
        const merged = pending
          ? [...server.filter((plan) => !local.some((mine) => mine.id === plan.id)), ...local]
          : server;
        setPlans(merged);
        saveCachedPlans(userId, merged);
      } catch { syncedForRef.current = null; }
    })();
    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    const onOnline = () => { if (userId) void replayPlanQueue(userId).catch(() => undefined); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [userId]);

  const droppedCodes = profile
    ? loadDroppedCourseCodes(getDroppedCoursesStorageKey(userId, profile.program, profile.semester))
    : [];

  // Tag CRUD from Plan settings writes the same personal-tags
  // table Task settings uses, then re-reads it (Jim, 20 Dec
  // 2026) — a tag made here shows in Tasks and vice versa.
  const refreshTaskTags = async () => {
    if (!profile || !userId) return;
    const fresh = await fetchStudentHubTasks(profile.program, profile.semester, profile.section, userId);
    setTaskTags((fresh.tags ?? [])
      .filter((t) => t.scope === 'personal' && !t.deleted && !t.baseTitle)
      .map((t) => ({ id: t.id, title: t.title, color: t.color, group: 'Personal' })));
  };
  const tagTarget = profile
    ? { program: profile.program, semester: profile.semester, section: profile.section }
    : { program: '', semester: 0, section: null };
  const createPlanTag = async (title: string, color: string) => {
    setTaskTags((cur) => [...cur, { id: -Date.now(), title, color, group: 'Personal' }]);
    try {
      await createStudentHubTaskTag({ scope: 'personal', title, color, ...tagTarget });
      await refreshTaskTags();
    } catch (e) { await refreshTaskTags().catch(() => undefined); throw e; }
  };
  const updatePlanTag = async (tag: ManageableTag) => {
    setTaskTags((cur) => cur.map((x) => (tag.id && x.id === tag.id) || x.title === tag.baseTitle
      ? { ...x, title: tag.title, color: tag.color } : x));
    try {
      await updateStudentHubTaskTag({ id: tag.id, scope: 'personal', title: tag.title, color: tag.color, baseTitle: tag.baseTitle, ...tagTarget });
      await refreshTaskTags();
    } catch (e) { await refreshTaskTags().catch(() => undefined); throw e; }
  };
  const deletePlanTag = async (tag: ManageableTag) => {
    setTaskTags((cur) => cur.filter((x) => !(tag.id && x.id === tag.id) && x.title !== tag.baseTitle && x.title !== tag.title));
    try {
      await deleteStudentHubTaskTag({ id: tag.id, scope: 'personal', title: tag.title, color: tag.color, baseTitle: tag.baseTitle, ...tagTarget });
      await refreshTaskTags();
    } catch (e) { await refreshTaskTags().catch(() => undefined); throw e; }
  };

  const commit = (next: StudyPlan[], op: Parameters<typeof persistPlan>[2]) => {
    setPlans(next);
    persistPlan(userId, next, op);
  };

  const updatePlan = (plan: StudyPlan) => {
    const stamped = { ...plan, updatedAt: new Date().toISOString() };
    commit(plans.map((item) => (item.id === plan.id ? stamped : item)), { kind: 'upsert', plan: stamped });
  };

  const toggleItem = (plan: StudyPlan, itemId: string) => {
    updatePlan({
      ...plan,
      items: plan.items.map((item) => item.id === itemId
        ? { ...item, done: !item.done, doneAt: !item.done ? new Date().toISOString() : null }
        : item),
    });
  };

  const applyRebalance = (plan: StudyPlan, mode: RebalanceMode) => {
    const result = rebalancePlan(plan, mode, today);
    if (mode !== 'keep') updatePlan({ ...plan, items: result.items });
  };

  const deletePlan = async (plan: StudyPlan) => {
    if (!(await confirmDialog(`Delete “${plan.name}” and its topics?`, { danger: true, confirmLabel: 'Delete' }))) return;
    commit(plans.filter((item) => item.id !== plan.id), { kind: 'delete', planId: plan.id });
    if (openPlanId === plan.id) closePlanDetail();
  };

  const startCreate = () => { setOpenPanel(null); setFormError(''); setDraft({ ...EMPTY_DRAFT }); };
  const startEdit = (plan: StudyPlan) => {
    setOpenPanel(null); setFormError('');
    setDraft({
      id: plan.id, name: plan.name, tags: plan.tags ?? [], targetDate: plan.targetDate ?? '',
      courseCode: plan.courseCode ?? '', topicsPerDay: plan.topicsPerDay,
      restDays: plan.restDays, revisionBufferDays: plan.revisionBufferDays,
      topicsText: [...plan.items].sort((a, b) => a.sortOrder - b.sortOrder).map((item) => item.title).join('\n'),
    });
  };

  const draftTopics = draft ? cleanTopics(draft.topicsText) : [];
  const draftCapacity = draft
    ? capacityCheck(draftTopics.length, today, {
      targetDate: draft.targetDate || null, topicsPerDay: draft.topicsPerDay,
      restDays: draft.restDays, revisionBufferDays: draft.revisionBufferDays,
    })
    : null;
  const draftExam = draft?.courseCode
    ? exams.find((exam) => exam.courseCode.toUpperCase() === draft.courseCode.toUpperCase())
    : undefined;

  const saveDraft = async () => {
    if (!draft) return;
    if (!draft.name.trim()) { setFormError('Give the plan a name.'); return; }
    if (draftTopics.length === 0) { setFormError('Add at least one topic, one per line.'); return; }
    const existing = draft.id ? plans.find((plan) => plan.id === draft.id) : undefined;
    // Moving the target re-spreads undone topics; done stays untouched.
    if (existing && (existing.targetDate ?? '') !== draft.targetDate && existing.items.some((item) => item.done)) {
      const ok = await confirmDialog(
        'Target date changed. Undone topics will re-spread from today; done topics stay as they are.',
        { confirmLabel: 'Re-spread' },
      );
      if (!ok) return;
    }
    const now = new Date().toISOString();
    const base: StudyPlan = {
      id: existing?.id ?? makeId(),
      name: draft.name.trim(),
      tags: draft.tags,
      targetDate: draft.targetDate || null,
      courseCode: draft.courseCode || null,
      topicsPerDay: draft.topicsPerDay,
      restDays: draft.restDays,
      revisionBufferDays: draft.revisionBufferDays,
      archived: existing?.archived ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      items: mergeEditedTopics(existing?.items ?? [], draftTopics, makeId),
    };
    const plan = { ...base, items: spreadPlanItems(base, today) };
    commit(
      existing ? plans.map((item) => (item.id === plan.id ? plan : item)) : [plan, ...plans],
      { kind: 'upsert', plan },
    );
    setDraft(null);
    // New plan opens its detail, replacing the form's trap
    // entry so back goes straight to All plans. Editing from
    // the list stays on the list; editing inside the plan
    // stays inside it.
    if (!existing) openPlanDetail(plan.id, true);
  };

  // Show done off hides completed + archived plans from the grid.
  const activePlans = plans.filter((plan) => !plan.archived
    && (planSettings.showDone || planStats(plan, today).status !== 'done'));
  const archivedPlans = planSettings.showDone ? plans.filter((plan) => plan.archived) : [];
  const openPlan = openPlanId ? plans.find((plan) => plan.id === openPlanId) : undefined;

  const planCard = (plan: StudyPlan) => {
    const stats = planStats(plan, today);
    const chip = statusChip(plan, today);
    const todayTopics = stats.todayItems.length ? stats.todayItems : stats.overdueItems;
    // Round progress ring beside only the first three lines
    // (title / status / date) on the right; Today's topic and
    // the topic count below take the full width (Jim,
    // 20 Dec 2026).
    const ringR = 26;
    const ringC = 2 * Math.PI * ringR;
    return (
      <button key={plan.id} type="button" onClick={() => { setShowUpcoming(false); setShowDone(false); openPlanDetail(plan.id); }}
        className="flex min-h-[150px] flex-col rounded-2xl bg-white p-3.5 text-left shadow-sm">
        <span className="flex items-start gap-3">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="line-clamp-2 text-[15px] font-semibold leading-snug text-[#172235]">{plan.name}</span>
            {/* Status chip and tags on the same line (Jim,
                20 Dec 2026). */}
            <span className="mt-1.5 flex flex-wrap items-center gap-1">
              <span className={`w-fit rounded-full px-2 py-0.5 text-[11px] font-extrabold ${chip.className}`}>{chip.label}</span>
              {(plan.tags ?? []).map((tag) => (
                <span key={tag.title} className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ backgroundColor: tag.color === 'none' ? '#64748b' : tag.color }}>{tag.title}</span>
              ))}
            </span>
            <span className="mt-1 text-xs text-[#667085]">
              {plan.targetDate
                ? `${dateLabel(plan.targetDate)}${stats.daysLeft !== null ? ` · ${stats.daysLeft < 0 ? `${-stats.daysLeft}d ago` : stats.daysLeft === 0 ? 'today' : `${stats.daysLeft}d left`}` : ''}`
                : 'No target date'}
              {plan.courseCode ? ` · ${plan.courseCode}` : ''}
            </span>
            {plan.courseCode && droppedCodes.includes(plan.courseCode) && (
              <span className="mt-1 w-fit rounded bg-[#eef2f7] px-1.5 py-0.5 text-[11px] font-bold text-[#475467]">Course dropped</span>
            )}
          </span>
          <span className="relative h-16 w-16 shrink-0" aria-label={`${stats.percent}% done`}>
            <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
              <circle cx="32" cy="32" r={ringR} fill="none" stroke="#e8edf7" strokeWidth="7" />
              <circle cx="32" cy="32" r={ringR} fill="none" stroke="#059669" strokeWidth="7"
                strokeLinecap="round" strokeDasharray={ringC}
                strokeDashoffset={ringC * (1 - stats.percent / 100)} />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-[15px] font-extrabold text-[#16336d]">
              {stats.percent}%
            </span>
          </span>
        </span>
        {/* All of today's topics, full width (Jim, 20 Dec 2026). */}
        <span className="mt-2 w-full text-[13px] font-semibold text-[#344054]">
          {todayTopics.length
            ? todayTopics.map((item, i) => (
              <span key={item.id} className="block">{i === 0 ? 'Today: ' : ''}{item.title}</span>
            ))
            : stats.status === 'done' ? 'All topics done' : 'Nothing due today'}
        </span>
        <span className="mt-auto w-full pt-2 text-xs text-[#667085]">{stats.doneCount}/{stats.total} topics</span>
      </button>
    );
  };
  const itemRow = (plan: StudyPlan, itemId: string, title: string, done: boolean) => (
    <div key={itemId} className="flex items-center gap-3 py-2">
      <button type="button" aria-label={done ? `Mark ${title} not done` : `Mark ${title} done`}
        aria-pressed={done} onClick={() => toggleItem(plan, itemId)}
        style={{ minWidth: 0, minHeight: 0 }}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 transition active:scale-95 ${done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-[#94a3b8] bg-white text-transparent'}`}>
        <Icon name="check" className="h-4 w-4" />
      </button>
      <span className={`min-w-0 break-words text-sm font-medium ${done ? 'text-[#667085] line-through' : 'text-[#172235]'}`}>{title}</span>
    </div>
  );

  const detail = (plan: StudyPlan) => {
    const stats = planStats(plan, today);
    const chip = statusChip(plan, today);
    const spreadPreview = rebalancePlan(plan, 'spread', today);
    const catchupPreview = rebalancePlan(plan, 'catchup', today);
    return (
      <div className="space-y-3">
        <button type="button" onClick={closePlanDetail}
          className="flex items-center gap-1 text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
          <Icon name="chevron" className="h-4 w-4 rotate-180" /> All plans
        </button>
        <Card>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="break-words text-lg font-semibold text-[#172235]">{plan.name}</h2>
              <p className="mt-0.5 text-xs text-[#667085]">
                {plan.targetDate ? `Target ${dateLabel(plan.targetDate)}` : 'No target date'}
                {stats.daysLeft !== null && plan.targetDate
                  ? ` · ${stats.daysLeft < 0 ? `${-stats.daysLeft} days ago` : stats.daysLeft === 0 ? 'today' : `${stats.daysLeft} days left`}` : ''}
                {plan.courseCode ? ` · ${plan.courseCode}` : ''}
                {` · ${plan.topicsPerDay}/day`}
              </p>
              {(plan.tags?.length ?? 0) > 0 && (
                <span className="mt-1.5 flex flex-wrap gap-1">
                  {plan.tags.map((tag) => (
                    <span key={tag.title} className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ backgroundColor: tag.color === 'none' ? '#64748b' : tag.color }}>{tag.title}</span>
                  ))}
                </span>
              )}
              {plan.courseCode && droppedCodes.includes(plan.courseCode) && (
                <span className="mt-1 inline-block rounded bg-[#eef2f7] px-1.5 py-0.5 text-[11px] font-bold text-[#475467]">Course dropped — plan kept</span>
              )}
            </div>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-extrabold ${chip.className}`}>{chip.label}</span>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#e8edf7]">
            <div className="h-full rounded-full bg-emerald-600" style={{ width: `${stats.percent}%` }} />
          </div>
          <p className="mt-1.5 text-xs font-semibold text-[#667085]">
            {stats.percent}% done · {stats.doneCount}/{stats.total} topics
            {stats.finishDate ? ` · finishes ${dateLabel(stats.finishDate)}` : ''}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => startEdit(plan)}
              className="rounded-full bg-[#eef2fa] px-3.5 py-2 text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>Edit</button>
            <button type="button" onClick={() => updatePlan({ ...plan, archived: !plan.archived })}
              className="rounded-full bg-[#eef2f7] px-3.5 py-2 text-sm font-bold text-[#475467]" style={{ minHeight: 0 }}>
              {plan.archived ? 'Unarchive' : 'Archive'}
            </button>
            <button type="button" onClick={() => void deletePlan(plan)}
              className="rounded-full bg-red-50 px-3.5 py-2 text-sm font-bold text-red-700" style={{ minHeight: 0 }}>Delete</button>
          </div>
        </Card>

        {stats.overdueItems.length > 0 && (
          <Card>
            <h3 className="text-sm font-extrabold text-red-700">Missed ({stats.overdueItems.length})</h3>
            <div className="divide-y divide-[#eef0ec]">
              {stats.overdueItems.map((item) => itemRow(plan, item.id, item.title, item.done))}
            </div>
            <p className="mt-2 text-xs font-bold text-[#475467]">Get back on track:</p>
            <div className="mt-2 space-y-2">
              <button type="button" onClick={() => applyRebalance(plan, 'spread')}
                className="w-full rounded-xl bg-[#16336d] px-3.5 py-2.5 text-left text-sm font-bold text-white" style={{ minHeight: 0 }}>
                Spread remaining — {plan.topicsPerDay}/day from today
                {spreadPreview.finishDate ? `, finishes ${dateLabel(spreadPreview.finishDate)}` : ''}
              </button>
              <button type="button" onClick={() => applyRebalance(plan, 'catchup')}
                className="w-full rounded-xl bg-[#eef2fa] px-3.5 py-2.5 text-left text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
                Catch up — missed topics on top of next 3 study days
                {catchupPreview.finishDate ? `, finishes ${dateLabel(catchupPreview.finishDate)}` : ''}
              </button>
              <button type="button" onClick={() => applyRebalance(plan, 'keep')}
                className="w-full rounded-xl bg-[#eef2f7] px-3.5 py-2.5 text-left text-sm font-bold text-[#475467]" style={{ minHeight: 0 }}>
                Keep dates — missed stays missed
              </button>
            </div>
          </Card>
        )}

        <Card>
          <h3 className="text-sm font-extrabold text-[#172235]">Today · {dateLabel(today)}</h3>
          {stats.todayItems.length === 0
            ? <p className="mt-2 text-sm text-[#667085]">{stats.status === 'done' ? 'All topics done.' : 'Nothing scheduled today.'}</p>
            : <div className="divide-y divide-[#eef0ec]">
              {stats.todayItems.map((item) => itemRow(plan, item.id, item.title, item.done))}
            </div>}
        </Card>

        {stats.upcomingByDate.length > 0 && (
          <section className="rounded-xl border border-[#e7e8e3] bg-white shadow-sm">
            <button type="button" aria-expanded={showUpcoming} onClick={() => setShowUpcoming((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-3 text-left">
              <span className="text-sm font-extrabold text-[#475467]">
                Upcoming ({stats.upcomingByDate.reduce((sum, day) => sum + day.items.length, 0)})
              </span>
              <Icon name="chevron" className={`h-4 w-4 text-[#667085] transition-transform ${showUpcoming ? 'rotate-90' : ''}`} />
            </button>
            {showUpcoming && (
              <div className="px-4 pb-3">
                {stats.upcomingByDate.map((day) => (
                  <div key={day.date} className="mb-2 last:mb-0">
                    <p className="text-xs font-extrabold uppercase tracking-wide text-[#667085]">{dateLabel(day.date)}</p>
                    <div className="divide-y divide-[#eef0ec]">
                      {day.items.map((item) => itemRow(plan, item.id, item.title, item.done))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {planSettings.showDone && stats.doneItems.length > 0 && (
          <section className="rounded-xl border border-[#e7e8e3] bg-white shadow-sm">
            <button type="button" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-3 text-left">
              <span className="text-sm font-extrabold text-[#475467]">Done ({stats.doneItems.length})</span>
              <Icon name="chevron" className={`h-4 w-4 text-[#667085] transition-transform ${showDone ? 'rotate-90' : ''}`} />
            </button>
            {showDone && (
              <div className="px-4 pb-3">
                <div className="divide-y divide-[#eef0ec]">
                  {stats.doneItems.map((item) => itemRow(plan, item.id, item.title, item.done))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3 pb-24">
      {/* Major navbar page like Tasks (Jim, 20 Dec 2026): title
          header, no back arrow, settings lines top-right. */}
      <div className="flex items-start justify-between">
        <h1 className="text-2xl font-bold text-[#172235]">Study Plans</h1>
        <button type="button" aria-label="Plan settings" onClick={() => { setSettingsPanel(null); setSettingsOpen(true); }}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d]" style={{ minHeight: 0, minWidth: 0 }}>
          <Icon name="grip" className="h-5 w-5" />
        </button>
      </div>
      {settingsOpen && (
        <RightDrawer label="Plan settings" onClose={() => { setSettingsOpen(false); setSettingsPanel(null); }}>
          <h2 className="flex items-center gap-2 text-base font-bold text-[#172235]"><Icon name="plan" className="h-5 w-5 text-[#16336d]" /> Plan settings</h2>
          <div className="mt-2">
            {/* Manage tags only for now — no Manage plans
                (Jim, 20 Dec 2026). */}
            <button type="button" aria-expanded={settingsPanel === 'tags'}
              onClick={() => setSettingsPanel(settingsPanel === 'tags' ? null : 'tags')}
              className="flex w-full items-center justify-between border-b border-[#e7e8e3] py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
              Manage tags <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === 'tags' ? '-rotate-90' : 'rotate-90'}`} />
            </button>
            {settingsPanel === 'tags' && (userId ? (
              <>
                <ManageTagsPanel
                  tags={taskTags}
                  onCreate={createPlanTag}
                  onUpdate={updatePlanTag}
                  onDelete={deletePlanTag}
                  onError={setTagError}
                />
                {tagError && <p role="alert" className="py-2 text-xs font-semibold text-red-600">{tagError}</p>}
              </>
            ) : (
              <p className="border-b border-[#e7e8e3] py-3 text-xs text-[#98a2b3]">Sign in to create tags.</p>
            ))}
            <div aria-hidden className="h-5" />
            {/* Second section: Home / done / Calendar only.
                No third section for now (Jim, 20 Dec 2026). */}
            {([
              ['showOnHome', 'Show on Home'],
              ['showDone', 'Show done'],
              ['showOnCalendar', 'Show on Calendar'],
            ] as const).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between border-b border-[#e7e8e3] py-3.5">
                <span className="text-sm font-semibold text-[#172235]">{label}</span>
                <button type="button" role="switch" aria-checked={planSettings[key]} aria-label={label}
                  onClick={() => updatePlanSettings({ [key]: !planSettings[key] })}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${planSettings[key] ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                  style={{ minHeight: 0, minWidth: 0 }}>
                  <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${planSettings[key] ? 'left-[22px]' : 'left-0.5'}`} />
                </button>
              </div>
            ))}
          </div>
        </RightDrawer>
      )}
      {!userId && <p className="rounded-xl bg-[#eef2fa] px-3 py-2 text-xs font-semibold text-[#16336d]">Guest plans stay on this device. Sign in to sync.</p>}
      {openPlan ? detail(openPlan) : (
        <>
          {activePlans.length === 0 ? (
            <Card className="text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#eef2fa] text-[#16336d]"><Icon name="plan" /></div>
              <h2 className="font-semibold text-[#172235]">{plans.length ? 'Nothing to show' : 'No study plans yet'}</h2>
              <p className="mt-1 text-sm text-[#667085]">{plans.length ? 'Done plans are hidden — turn on Show done in Plan settings.' : 'Paste your topics, pick topics per day, and see what to study today.'}</p>
              <button type="button" onClick={startCreate}
                className="mt-4 rounded-full bg-[#16336d] px-4 py-2 text-sm font-bold text-white" style={{ minHeight: 0 }}>
                New plan
              </button>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-2.5">{activePlans.map(planCard)}</div>
          )}
          {archivedPlans.length > 0 && (
            <section className="rounded-xl border border-[#e7e8e3] bg-white shadow-sm">
              <button type="button" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-3 text-left">
                <span className="text-sm font-extrabold text-[#475467]">Archived ({archivedPlans.length})</span>
                <Icon name="chevron" className={`h-4 w-4 text-[#667085] transition-transform ${showArchived ? 'rotate-90' : ''}`} />
              </button>
              {showArchived && <div className="grid grid-cols-1 gap-2.5 px-3 pb-3">{archivedPlans.map(planCard)}</div>}
            </section>
          )}
        </>
      )}

      {/* + like the Tasks page, flat — no glow (Jim, 19 Dec
          2026). All plans only, never inside a plan. */}
      {!draft && !openPlan && (
        <button type="button" aria-label="New study plan" onClick={startCreate}
          className="fixed bottom-24 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-[18px] bg-[#e44332] text-white active:scale-95"
          style={{ minHeight: 0, minWidth: 0 }}>
          <Icon name="plus" className="h-7 w-7" />
        </button>
      )}

      {draft && (
        <BottomSheet label={draft.id ? 'Edit study plan' : 'New study plan'} onClose={() => setDraft(null)}>
          <div className="space-y-4 pb-1">
            <h2 className="text-base font-bold text-[#172235]">{draft.id ? 'Edit plan' : 'New plan'}</h2>
            <div>
              <label htmlFor="plan-name" className="mb-1 block text-xs font-bold text-[#475467]">Plan name</label>
              <input id="plan-name" data-autofocus value={draft.name} maxLength={80}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                placeholder="DS Final"
                className="w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
            </div>
            <div className="relative">
              <div className="flex flex-wrap items-center gap-1.5">
                {draft.tags.map((tag) => (
                  <button key={tag.title} type="button" aria-label={`Remove tag ${tag.title}`}
                    onClick={() => setDraft({ ...draft, tags: draft.tags.filter((t) => t.title !== tag.title) })}
                    className="rounded-full px-2.5 py-1 text-[11px] font-bold text-white"
                    style={{ backgroundColor: tag.color === 'none' ? '#64748b' : tag.color, minHeight: 0 }}>{tag.title} ×</button>
                ))}
                {draft.courseCode && (
                  <button type="button" aria-label="Remove course"
                    onClick={() => setDraft({ ...draft, courseCode: '' })}
                    className="rounded-full bg-[#16336d] px-2.5 py-1 text-[11px] font-bold text-white" style={{ minHeight: 0 }}>{draft.courseCode} ×</button>
                )}
                <button type="button" aria-expanded={openPanel === 'tag'} onPointerDown={keepFocus}
                  onClick={() => setOpenPanel(openPanel === 'tag' ? null : 'tag')}
                  className="rounded-full border border-dashed border-[#98a2b3] px-2.5 py-1 text-[11px] font-bold text-[#475467]" style={{ minHeight: 0 }}>+ tag</button>
                <button type="button" aria-expanded={openPanel === 'course'} onPointerDown={keepFocus}
                  onClick={() => setOpenPanel(openPanel === 'course' ? null : 'course')}
                  className="rounded-full border border-dashed border-[#98a2b3] px-2.5 py-1 text-[11px] font-bold text-[#475467]" style={{ minHeight: 0 }}>+ course</button>
              </div>
              {openPanel === 'tag' && (
                <>
                {/* Own backdrop: outside tap closes only the
                    picker, never the whole form (Jim, 20 Dec
                    2026). Same layering as the Tasks pickers. */}
                <div className="app-popup-backdrop fixed inset-0 z-[65]" onPointerDown={keepFocus} onClick={() => setOpenPanel(null)} />
                <div onPointerDown={keepFocus} className="picker-overlay fixed left-1/2 top-[4dvh] z-[70] max-h-[52dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 overflow-y-auto max-h-56 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-3 shadow-xl">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">Personal tags</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {taskTags.length === 0 && <span className="text-xs text-[#98a2b3]">No tags yet — create one in Plan settings.</span>}
                    {taskTags.map((tag) => {
                      const selected = draft.tags.some((t) => t.title.toLowerCase() === tag.title.toLowerCase());
                      return (
                        <button key={tag.title} type="button" aria-pressed={selected}
                          onClick={() => setDraft({ ...draft, tags: selected ? draft.tags.filter((t) => t.title !== tag.title) : [...draft.tags, tag].slice(0, 6) })}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-bold text-white ${selected ? 'ring-2 ring-[#16336d] ring-offset-1' : 'opacity-75'}`}
                          style={{ backgroundColor: tag.color === 'none' ? '#64748b' : tag.color, minHeight: 0 }}>{selected ? '✓ ' : ''}{tag.title}</button>
                      );
                    })}
                  </div>
                </div>
                </>
              )}
              {openPanel === 'course' && (
                <>
                {/* Own backdrop: outside tap closes only the
                    picker, never the whole form (Jim, 20 Dec
                    2026). Same layering as the Tasks pickers. */}
                <div className="app-popup-backdrop fixed inset-0 z-[65]" onPointerDown={keepFocus} onClick={() => setOpenPanel(null)} />
                <div onPointerDown={keepFocus} className="picker-overlay fixed left-1/2 top-[4dvh] z-[70] max-h-[52dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 overflow-y-auto max-h-56 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-2 shadow-xl">
                  {courses.length === 0 && <p className="px-2 py-2 text-xs text-[#667085]">No current courses.</p>}
                  {courses.map((course) => (
                    <button key={course.code} type="button"
                      onClick={() => { setDraft({ ...draft, courseCode: draft.courseCode === course.code ? '' : course.code }); setOpenPanel(null); }}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-semibold ${draft.courseCode === course.code ? 'bg-[#16336d] text-white' : 'text-[#172235]'}`} style={{ minHeight: 0 }}>
                      <span>{course.code} · {course.name}</span>{draft.courseCode === course.code && <Icon name="check" className="h-4 w-4" />}
                    </button>
                  ))}
                </div>
                </>
              )}
              {draftExam && draft.targetDate !== draftExam.date.slice(0, 10) && (
                <button type="button"
                  onClick={() => setDraft({ ...draft, targetDate: draftExam.date.slice(0, 10) })}
                  className="mt-2 rounded-full bg-[#eef2fa] px-3 py-1.5 text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>
                  Use exam date {dateLabel(draftExam.date.slice(0, 10))}
                </button>
              )}
            </div>
            <div className="relative">
              <span className="mb-1 block text-xs font-bold text-[#475467]">Target / exam date (optional)</span>
              {/* Our own calendar popup, same as the Task form —
                  not the phone's native picker (Jim, 20 Dec 2026). */}
              <button type="button" onPointerDown={keepFocus}
                onClick={() => setOpenPanel(openPanel === 'date' ? null : 'date')}
                className="w-[58%] min-w-[170px] rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-left text-sm text-[#1d2939]" style={{ minHeight: 0 }}>
                {draft.targetDate ? dateLabel(draft.targetDate) : 'No target date'}
              </button>
              {openPanel === 'date' && (
                <>
                  <div className="app-popup-backdrop fixed inset-0 z-[65]" onPointerDown={keepFocus} onClick={() => setOpenPanel(null)} />
                  <div className="picker-overlay fixed left-1/2 top-[4dvh] z-[70] max-h-[52dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-3 shadow-xl">
                    <MiniCalendar value={draft.targetDate}
                      onPick={(d) => { setDraft({ ...draft, targetDate: d }); setOpenPanel(null); }} />
                    <div className="mt-2 flex items-center justify-between" onPointerDown={keepFocus}>
                      <button type="button" onClick={() => { setDraft({ ...draft, targetDate: '' }); setOpenPanel(null); }}
                        className="text-sm font-bold text-red-600" style={{ minHeight: 0 }}>No date</button>
                      <button type="button" onClick={() => setOpenPanel(null)}
                        className="text-sm font-bold text-green-600" style={{ minHeight: 0 }}>Done</button>
                    </div>
                  </div>
                </>
              )}
            </div>
            <div>
              <label htmlFor="plan-topics" className="mb-1 block text-xs font-bold text-[#475467]">
                Topics — one per line{draftTopics.length ? ` (${draftTopics.length})` : ''}
              </label>
              <textarea id="plan-topics" value={draft.topicsText} rows={6}
                onChange={(event) => setDraft({ ...draft, topicsText: event.target.value })}
                placeholder={'Sets & Relations\nFunctions\nRecurrence'}
                className="w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-[#344054]">Topics per day</span>
              <PillStepper label="Topics per day" value={draft.topicsPerDay} min={1} max={50}
                onChange={(value) => setDraft({ ...draft, topicsPerDay: value })} />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-[#344054]">Revision days before target</span>
              <PillStepper label="Revision days before target" value={draft.revisionBufferDays} min={0} max={30}
                onChange={(value) => setDraft({ ...draft, revisionBufferDays: value })} />
            </div>
            <div>
              <span className="mb-1 block text-xs font-bold text-[#475467]">Rest days</span>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((label, day) => {
                  const selected = draft.restDays.includes(day);
                  return (
                    <button key={label} type="button" aria-pressed={selected}
                      onClick={() => setDraft({
                        ...draft,
                        restDays: selected ? draft.restDays.filter((d) => d !== day) : [...draft.restDays, day],
                      })}
                      className={`rounded-full px-3 py-1.5 text-xs font-bold ${selected ? 'bg-[#16336d] text-white' : 'bg-[#eef2f7] text-[#475467]'}`}
                      style={{ minHeight: 0 }}>{label}</button>
                  );
                })}
              </div>
            </div>
            {draftCapacity && draftTopics.length > 0 && !draftCapacity.fits && (
              <div role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-700">
                {draftCapacity.availableDays !== null && draftCapacity.availableDays > 0 && draftCapacity.neededPerDay
                  ? <>{draftTopics.length} topics in {draftCapacity.availableDays} study days need {draftCapacity.neededPerDay}/day at this pace.
                    <button type="button" onClick={() => setDraft({ ...draft, topicsPerDay: draftCapacity.neededPerDay! })}
                      className="ml-2 rounded-full bg-red-700 px-2.5 py-1 text-xs font-bold text-white" style={{ minHeight: 0 }}>
                      Use {draftCapacity.neededPerDay}/day
                    </button></>
                  : <>No study days left before the target — topics would finish {draftCapacity.finishDate ? dateLabel(draftCapacity.finishDate) : 'late'}.</>}
                <span className="mt-1 block text-xs font-medium">You can still save; the plan will show Behind.</span>
              </div>
            )}
            {draftCapacity?.fits && draftTopics.length > 0 && draftCapacity.finishDate && (
              <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                Fits — topics finish {dateLabel(draftCapacity.finishDate)}.
              </p>
            )}
            {formError && <p role="alert" className="text-xs font-semibold text-red-600">{formError}</p>}
            <div className="flex items-center gap-4 pb-1">
              <button type="button" onClick={() => setDraft(null)}
                className="ml-auto text-sm font-semibold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
              <button type="button" onClick={() => void saveDraft()}
                className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>Save</button>
            </div>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}
