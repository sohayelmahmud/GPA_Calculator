import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { AuthUser } from '@shared/types';
import {
  cleanTopics, mergeEditedTopics, pktToday, planStats,
  rebalancePlan, spreadPlanItems, type RebalanceMode, type StudyPlan,
} from '@shared/studyPlan';
import { Card, Icon } from '@/components/shared';
import RightDrawer from '@/components/shared/RightDrawer';
import { usePlanSettings } from './planSettings';
import { EMPTY_DRAFT, makeId, type PlanDraft, type PlanTag } from './planHelpers';
import PlanForm from './PlanForm';
import PlanCard from './PlanCard';
import PlanDetail from './PlanDetail';
import { confirmDialog } from '@/components/shared/ConfirmDialog';
import ManageTagsPanel, { type ManageableTag } from '@/components/tasks/ManageTagsPanel';
import {
  cacheStudentHubSchedule, fetchStudentHubExams, fetchStudentHubSchedule, fetchStudentHubTasks, loadCachedTasks,
  getDroppedCoursesStorageKey, loadAcademicProfile, loadCachedExams,
  loadDroppedCourseCodes, loadStudentHubSchedule, type StudentHubExam,
  createStudentHubTaskTag, deleteStudentHubTaskTag, updateStudentHubTaskTag,
} from '@/lib/studentHubApi';
import {
  fetchPlans, hasPendingPlanSync, lastPlanSyncError, loadCachedPlans,
  persistPlan, replayPlanQueue, saveCachedPlans,
} from '@/lib/studyPlans';
import { GUEST_MERGED_EVENT } from '@/lib/activeAccount';
import { nextTempId } from '@shared/offlineQueue';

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
    navigate('/?tab=plans', { replace, state: { ...routeState, activeTab: 'Plans', seeded: true, planDetail: id } });
  };
  const closePlanDetail = () => navigate(-1);
  const [draft, setPlanDraft] = useState<PlanDraft | null>(null);
  const [formError, setFormError] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [courses, setCourses] = useState<Array<{ code: string; name: string }>>([]);
  const [taskTags, setTaskTags] = useState<PlanTag[]>([]);
  const [tagError, setTagError] = useState('');
  const [syncError, setSyncError] = useState('');
  const [exams, setExams] = useState<StudentHubExam[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPanel, setSettingsPanel] = useState<'tags' | null>(null);
  const { settings: planSettings, updatePlanSettings } = usePlanSettings(userId);
  const syncedForRef = useRef<string | null>(null);

  const profile = useMemo(() => {
    if (user?.program && user.semester) {
      return { program: user.program, semester: user.semester, section: user.section ?? null };
    }
    // Signed-in without a profile: never fall back to the guest
    // profile (it may be another student's on a shared phone).
    return loadAcademicProfile(userId);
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

  // Sync: queued offline changes replay before pulling, and a
  // pending local copy wins over server. Guest plans merge only
  // through the explicit guest-merge choice, never here.
  useEffect(() => {
    setPlans(loadCachedPlans(userId));
    if (!userId || syncedForRef.current === userId) return;
    syncedForRef.current = userId;
    let cancelled = false;
    void (async () => {
      try {
        await replayPlanQueue(userId);
        if (!cancelled) setSyncError(lastPlanSyncError(userId));
        const server = await fetchPlans(userId);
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

  // Explicit guest merge added plans to this account's cache.
  useEffect(() => {
    const onMerged = () => setPlans(loadCachedPlans(userId));
    window.addEventListener(GUEST_MERGED_EVENT, onMerged);
    return () => window.removeEventListener(GUEST_MERGED_EVENT, onMerged);
  }, [userId]);

  useEffect(() => {
    const onOnline = () => {
      if (userId) void replayPlanQueue(userId)
        .then(() => setSyncError(lastPlanSyncError(userId)))
        .catch(() => undefined);
    };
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
    setTaskTags((cur) => [...cur, { id: nextTempId(cur.flatMap((t) => t.id === undefined ? [] : [t.id])), title, color, group: 'Personal' }]);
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

  const refreshSyncError = () => {
    if (userId) setSyncError(lastPlanSyncError(userId));
  };
  const commit = (next: StudyPlan[], op: Parameters<typeof persistPlan>[2]) => {
    setPlans(next);
    // Local copy is saved either way; a failed server sync (e.g.
    // too large) shows a retryable banner, never silent loss.
    void persistPlan(userId, next, op)?.then(refreshSyncError);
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

  const startCreate = () => { setFormError(''); setPlanDraft({ ...EMPTY_DRAFT }); };
  const startEdit = (plan: StudyPlan) => {
    setFormError('');
    setPlanDraft({
      id: plan.id, name: plan.name, tags: plan.tags ?? [], targetDate: plan.targetDate ?? '',
      courseCode: plan.courseCode ?? '', topicsPerDay: plan.topicsPerDay,
      restDays: plan.restDays, revisionBufferDays: plan.revisionBufferDays,
      topicsText: [...plan.items].sort((a, b) => a.sortOrder - b.sortOrder).map((item) => item.title).join('\n'),
    });
  };

  const draftTopics = draft ? cleanTopics(draft.topicsText) : [];

  const savePlanDraft = async () => {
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
    setPlanDraft(null);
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
                  <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform duration-300 ${planSettings[key] ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>
            ))}
          </div>
        </RightDrawer>
      )}
      {!userId && <p className="rounded-xl bg-[#eef2fa] px-3 py-2 text-xs font-semibold text-[#16336d]">Guest plans stay on this device. Sign in to sync.</p>}
      {syncError && userId && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
          <p className="min-w-0 flex-1">{syncError}</p>
          <button type="button" className="shrink-0 rounded-full bg-[#16336d] px-3 py-1.5 text-xs font-bold text-white"
            style={{ minHeight: 0, minWidth: 0 }}
            onClick={() => void replayPlanQueue(userId).then(refreshSyncError).catch(() => undefined)}>
            Retry
          </button>
        </div>
      )}
      {openPlan ? (
        <PlanDetail plan={openPlan} today={today} droppedCodes={droppedCodes}
          showDoneSection={planSettings.showDone}
          showUpcoming={showUpcoming} setShowUpcoming={setShowUpcoming}
          showDone={showDone} setShowDone={setShowDone}
          onClose={closePlanDetail} onEdit={() => startEdit(openPlan)}
          onToggleArchive={() => updatePlan({ ...openPlan, archived: !openPlan.archived })}
          onDelete={() => void deletePlan(openPlan)}
          onToggleItem={(itemId) => toggleItem(openPlan, itemId)}
          onRebalance={(mode) => applyRebalance(openPlan, mode)} />
      ) : (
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
            <div className="grid grid-cols-1 gap-2.5">{activePlans.map((plan) => (
              <PlanCard key={plan.id} plan={plan} today={today} droppedCodes={droppedCodes}
                onOpen={() => { setShowUpcoming(false); setShowDone(false); openPlanDetail(plan.id); }} />
            ))}</div>
          )}
          {archivedPlans.length > 0 && (
            <section className="rounded-xl border border-[#e7e8e3] bg-white shadow-sm">
              <button type="button" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-3 text-left">
                <span className="text-sm font-extrabold text-[#475467]">Archived ({archivedPlans.length})</span>
                <Icon name="chevron" className={`h-4 w-4 text-[#667085] transition-transform ${showArchived ? 'rotate-90' : ''}`} />
              </button>
              {showArchived && <div className="grid grid-cols-1 gap-2.5 px-3 pb-3">{archivedPlans.map((plan) => (
                <PlanCard key={plan.id} plan={plan} today={today} droppedCodes={droppedCodes}
                  onOpen={() => { setShowUpcoming(false); setShowDone(false); openPlanDetail(plan.id); }} />
              ))}</div>}
            </section>
          )}
        </>
      )}

      {/* + like the Tasks page, flat — no glow (Jim, 19 Dec
          2026). All plans only, never inside a plan. */}
      {!draft && !openPlan && (
        <button type="button" aria-label="New study plan" onClick={startCreate}
          className="fixed bottom-24 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-[18px] bg-[#16336d] text-white active:scale-95"
          style={{ minHeight: 0, minWidth: 0 }}>
          <Icon name="plus" className="h-7 w-7" />
        </button>
      )}

      {draft && (
        <PlanForm draft={draft} setDraft={setPlanDraft} courses={courses} taskTags={taskTags}
          exams={exams} today={today} formError={formError}
          onSave={() => void savePlanDraft()} onCancel={() => setPlanDraft(null)} />
      )}
    </div>
  );
}
