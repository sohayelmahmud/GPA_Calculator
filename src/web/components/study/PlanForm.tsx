import { useEffect, useRef, useState } from 'react';
import { capacityCheck, cleanTopics } from '@shared/studyPlan';
import { Icon } from '@/components/shared';
import BottomSheet from '@/components/shared/BottomSheet';
import MiniCalendar from '@/components/shared/MiniCalendar';
import PillStepper from '@/components/attendance/PillStepper';
import type { StudentHubExam } from '@/lib/studentHubApi';
import { WEEKDAYS, dateLabel, type PlanDraft, type PlanTag } from './planHelpers';

/** New/edit plan form (split from StudyPlansPage,
 *  20 Dec 2026). Focus behaviour follows Jim's TaskForm
 *  fix (1a8cecb): autofocus in setTimeout(0), blur when a
 *  dialog opens, refocus name/topics in setTimeout(0)
 *  when it closes, blank tap keeps focus. */
export default function PlanForm({ draft, setDraft, courses, taskTags, exams, today, formError, onSave, onCancel }: {
  draft: PlanDraft;
  setDraft: (d: PlanDraft) => void;
  courses: Array<{ code: string; name: string }>;
  taskTags: PlanTag[];
  exams: StudentHubExam[];
  today: string;
  formError: string;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [openPanel, setOpenPanel] = useState<'tag' | 'course' | 'date' | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const topicsRef = useRef<HTMLTextAreaElement>(null);
  const lastFocusRef = useRef<'name' | 'topics'>('name');
  const panelWasOpen = useRef(false);

  useEffect(() => {
    const id = window.setTimeout(() => {
      nameRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (openPanel) {
      panelWasOpen.current = true;
      (document.activeElement as HTMLElement | null)?.blur();
    } else if (panelWasOpen.current) {
      panelWasOpen.current = false;
      window.setTimeout(() => {
        (lastFocusRef.current === 'topics' ? topicsRef : nameRef).current?.focus({ preventScroll: true });
      }, 0);
    }
  }, [openPanel]);

  const keepFocusOnBlankTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (openPanel) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, textarea, select, a, [role="button"]')) return;
    e.preventDefault();
    (lastFocusRef.current === 'topics' ? topicsRef : nameRef).current?.focus({ preventScroll: true });
  };

  const draftTopics = cleanTopics(draft.topicsText);
  const draftCapacity = capacityCheck(draftTopics.length, today, {
    targetDate: draft.targetDate || null, topicsPerDay: draft.topicsPerDay,
    restDays: draft.restDays, revisionBufferDays: draft.revisionBufferDays,
  });
  const draftExam = draft.courseCode
    ? exams.find((exam) => exam.courseCode.toUpperCase() === draft.courseCode.toUpperCase())
    : undefined;

  return (
    <BottomSheet label={draft.id ? 'Edit study plan' : 'New study plan'} onClose={onCancel}>
<div className="space-y-4 pb-1" onMouseDown={keepFocusOnBlankTap}>
  <h2 className="text-base font-bold text-[#172235]">{draft.id ? 'Edit plan' : 'New plan'}</h2>
  <div>
    <label htmlFor="plan-name" className="mb-1 block text-xs font-bold text-[#475467]">Plan name</label>
    <input id="plan-name" ref={nameRef} data-autofocus autoFocus onFocus={() => { lastFocusRef.current = 'name'; }} value={draft.name} maxLength={80}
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
      <button type="button" aria-expanded={openPanel === 'tag'}
        onClick={() => setOpenPanel(openPanel === 'tag' ? null : 'tag')}
        className="rounded-full border border-dashed border-[#98a2b3] px-2.5 py-1 text-[11px] font-bold text-[#475467]" style={{ minHeight: 0 }}>+ tag</button>
      <button type="button" aria-expanded={openPanel === 'course'}
        onClick={() => setOpenPanel(openPanel === 'course' ? null : 'course')}
        className="rounded-full border border-dashed border-[#98a2b3] px-2.5 py-1 text-[11px] font-bold text-[#475467]" style={{ minHeight: 0 }}>+ course</button>
    </div>
    {openPanel === 'tag' && (
      <>
      {/* Own backdrop: outside tap closes only the
          picker, never the whole form (Jim, 20 Dec
          2026). Same layering as the Tasks pickers. */}
      <div className="app-popup-backdrop fixed inset-0 z-[65]" onClick={() => setOpenPanel(null)} />
      <div className="picker-overlay fixed left-1/2 top-1/2 z-[70] max-h-[86dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto max-h-56 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-3 shadow-xl">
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
      <div className="app-popup-backdrop fixed inset-0 z-[65]" onClick={() => setOpenPanel(null)} />
      <div className="picker-overlay fixed left-1/2 top-1/2 z-[70] max-h-[86dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto max-h-56 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-2 shadow-xl">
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
    <button type="button"
      onClick={() => setOpenPanel(openPanel === 'date' ? null : 'date')}
      className="w-[58%] min-w-[170px] rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-left text-sm text-[#1d2939]" style={{ minHeight: 0 }}>
      {draft.targetDate ? dateLabel(draft.targetDate) : 'No target date'}
    </button>
    {openPanel === 'date' && (
      <>
        <div className="app-popup-backdrop fixed inset-0 z-[65]" onClick={() => setOpenPanel(null)} />
        <div className="picker-overlay fixed left-1/2 top-1/2 z-[70] max-h-[86dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-3 shadow-xl">
          <MiniCalendar value={draft.targetDate}
            onPick={(d) => { setDraft({ ...draft, targetDate: d }); setOpenPanel(null); }} />
          <div className="mt-2 flex items-center justify-between">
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
    <textarea id="plan-topics" ref={topicsRef} onFocus={() => { lastFocusRef.current = 'topics'; }} value={draft.topicsText} rows={6}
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
    <button type="button" onClick={onCancel}
      className="ml-auto text-sm font-semibold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
    <button type="button" onClick={onSave}
      className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>Save</button>
  </div>
</div>    </BottomSheet>
  );
}
