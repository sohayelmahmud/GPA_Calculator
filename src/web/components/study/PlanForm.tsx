import { useEffect, useRef, useState } from 'react';
import { capacityCheck, cleanTopics } from '@shared/studyPlan';
import { Icon } from '@/components/shared';
import BottomSheet from '@/components/shared/BottomSheet';
import MiniCalendar from '@/components/shared/MiniCalendar';
import TagPopup from '@/components/shared/TagPopup';
import { isColorlessTag } from '@/components/tasks/TasksCard';
import type { StudentHubExam } from '@/lib/studentHubApi';
import { WEEKDAYS, dateLabel, type PlanDraft, type PlanTag } from './planHelpers';

/** New/edit plan form — approved mock (Jim, 20 Dec 2026):
 *  no heading, name first, topics under it, chips only when
 *  set, TaskForm clock/tag icon row with Save, topics/day +
 *  revision steppers under the icons, rest days last.
 *  Focus behaviour follows Jim's TaskForm fix (1a8cecb):
 *  autofocus in setTimeout(0), blur when a dialog opens,
 *  refocus name/topics in setTimeout(0) when it closes,
 *  blank tap keeps focus. */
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
  const [openPanel, setOpenPanel] = useState<'tag' | 'date' | null>(null);
  const [dateBefore, setDateBefore] = useState<string | null>(null);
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
    // Tag popup never takes focus (keyboard stays open); only
    // the date dialog blurs and refocuses on close.
    if (openPanel && openPanel !== 'tag') {
      panelWasOpen.current = true;
      (document.activeElement as HTMLElement | null)?.blur();
    } else if (!openPanel && panelWasOpen.current) {
      panelWasOpen.current = false;
      window.setTimeout(() => {
        (lastFocusRef.current === 'topics' ? topicsRef : nameRef).current?.focus({ preventScroll: true });
      }, 0);
    }
  }, [openPanel]);

  // Escape dismisses the open panel exactly like its backdrop.
  useEffect(() => {
    if (!openPanel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (openPanel === 'date') cancelDatePanel();
      else setOpenPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openPanel, draft, dateBefore]);

  const keepFocusOnBlankTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (openPanel) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, textarea, select, a, [role="button"]')) return;
    e.preventDefault();
    (lastFocusRef.current === 'topics' ? topicsRef : nameRef).current?.focus({ preventScroll: true });
  };

  // Calendar behaviour exactly like TaskForm: picking a date
  // selects it but keeps the panel open; Done keeps the pick,
  // Cancel (or backdrop/Escape) restores the before-value.
  const openDatePanel = () => {
    if (openPanel === 'date') { setOpenPanel(null); return; }
    setDateBefore(draft.targetDate);
    setOpenPanel('date');
  };
  const cancelDatePanel = () => {
    if (dateBefore !== null) setDraft({ ...draft, targetDate: dateBefore });
    setOpenPanel(null);
  };

  const draftTopics = cleanTopics(draft.topicsText);
  const draftCapacity = capacityCheck(draftTopics.length, today, {
    targetDate: draft.targetDate || null, topicsPerDay: draft.topicsPerDay,
    restDays: draft.restDays, revisionBufferDays: draft.revisionBufferDays,
  });
  const draftExam = draft.courseCode
    ? exams.find((exam) => exam.courseCode.toUpperCase() === draft.courseCode.toUpperCase())
    : undefined;
  const hasChips = Boolean(draft.targetDate || draft.tags.length || draft.courseCode);

  return (
    <BottomSheet label={draft.id ? 'Edit study plan' : 'New study plan'} onClose={onCancel}>
      <div className="relative space-y-3 pb-1 pt-1" onMouseDown={keepFocusOnBlankTap}>
        <input
          id="plan-name"
          ref={nameRef}
          data-autofocus
          autoFocus
          aria-label="Plan name"
          onFocus={() => { lastFocusRef.current = 'name'; }}
          value={draft.name}
          maxLength={80}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          placeholder="New plan"
          style={{ outline: 'none', boxShadow: 'none' }}
          className="w-full border-0 bg-transparent px-1 py-1 text-lg text-[#172235] shadow-none outline-none focus:shadow-none focus:outline-none placeholder:text-[#98a2b3]"
        />
        <textarea
          id="plan-topics"
          ref={topicsRef}
          aria-label="Topics, one per line"
          onFocus={() => { lastFocusRef.current = 'topics'; }}
          value={draft.topicsText}
          rows={5}
          onChange={(event) => setDraft({ ...draft, topicsText: event.target.value })}
          placeholder={'Topics — one per line\nSets & Relations\nFunctions\nRecurrence'}
          style={{ outline: 'none', boxShadow: 'none' }}
          className="w-full resize-none border-0 bg-transparent px-1 py-1 text-sm leading-6 text-[#344054] shadow-none outline-none focus:shadow-none focus:outline-none placeholder:text-[#98a2b3]"
        />

        {hasChips && (
          <div className="flex flex-wrap items-center gap-1.5 px-1">
            {draft.targetDate && (
              <span className="flex items-center gap-1 rounded-full border border-[#98a2b3] py-1.5 pl-3 pr-1.5 text-xs font-semibold text-[#344054]">
                <button type="button" onClick={openDatePanel} style={{ minHeight: 0 }}>
                  {dateLabel(draft.targetDate)}
                </button>
                <button
                  type="button"
                  aria-label="Clear target date"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setDraft({ ...draft, targetDate: '' })}
                  className="flex h-5 w-5 items-center justify-center rounded-full text-[#667085]"
                  style={{ minHeight: 0, minWidth: 0 }}
                >
                  ×
                </button>
              </span>
            )}
            {draft.tags.map((tag) => (
              <button
                key={tag.title}
                type="button"
                aria-label={`Remove tag ${tag.title}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setDraft({ ...draft, tags: draft.tags.filter((t) => t.title !== tag.title) })}
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${isColorlessTag(tag.color) ? 'tag-chip-colorless' : 'text-white'}`}
                style={{ ...(isColorlessTag(tag.color) ? {} : { backgroundColor: tag.color }), minHeight: 0 }}
              >
                {tag.title} ×
              </button>
            ))}
            {draft.courseCode && (
              <button
                type="button"
                aria-label="Remove course"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setDraft({ ...draft, courseCode: '' })}
                className="rounded-full bg-[#16336d] px-2.5 py-1 text-[11px] font-bold text-white"
                style={{ minHeight: 0 }}
              >
                {draft.courseCode} ×
              </button>
            )}
          </div>
        )}

        {formError && <p role="alert" className="px-1 text-xs font-semibold text-red-600">{formError}</p>}

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Target date"
            aria-expanded={openPanel === 'date'}
            onClick={openDatePanel}
            className="flex h-10 w-10 items-center justify-center rounded-full text-[#475467]"
            style={{ minHeight: 0, minWidth: 0 }}
          >
            <Icon name="clock-outline" className="h-6 w-6" strokeWidth={2} />
          </button>
          <button
            type="button"
            aria-label="Tags and course"
            aria-expanded={openPanel === 'tag'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpenPanel(openPanel === 'tag' ? null : 'tag')}
            className={`flex h-10 w-10 items-center justify-center rounded-full ${openPanel === 'tag' ? 'bg-[#eef2fa] text-[#16336d]' : 'text-[#475467]'}`}
            style={{ minHeight: 0, minWidth: 0 }}
          >
            <Icon name="tag" className="h-6 w-6" strokeWidth={2} />
          </button>
          <span className="ml-auto">
            <button type="button" onClick={onSave} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
              Save
            </button>
          </span>
        </div>

        {/* Compact plain rows (Jim mock, 22 Dec 2026): no card/block,
            Topics + Revision side by side, small white steppers. */}
        <div className="flex gap-[18px] px-1">
          {([
            { label: 'Topics per day', value: draft.topicsPerDay, min: 1, max: 50, set: (v: number) => setDraft({ ...draft, topicsPerDay: v }) },
            { label: 'Revision days', value: draft.revisionBufferDays, min: 0, max: 30, set: (v: number) => setDraft({ ...draft, revisionBufferDays: v }) },
          ]).map((row) => (
            <div key={row.label} className="flex-1">
              <div className="mb-[7px] whitespace-nowrap text-[13px] text-[#667085]">{row.label}</div>
              <div className="flex items-center gap-2.5">
                <button type="button" aria-label={`Decrease ${row.label}`} disabled={row.value <= row.min}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => row.set(row.value - 1)}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-lg text-[#16336d] shadow-[0_1px_3px_rgba(23,34,53,.08)] disabled:opacity-40"
                  style={{ minHeight: 0, minWidth: 0 }}>−</button>
                <span className="min-w-[18px] text-center text-[17px] font-semibold text-[#172235]">{row.value}</span>
                <button type="button" aria-label={`Increase ${row.label}`} disabled={row.value >= row.max}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => row.set(row.value + 1)}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-lg text-[#16336d] shadow-[0_1px_3px_rgba(23,34,53,.08)] disabled:opacity-40"
                  style={{ minHeight: 0, minWidth: 0 }}>+</button>
              </div>
            </div>
          ))}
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

        <div className="mt-[18px] px-1">
          <div className="mb-[7px] text-[13px] text-[#667085]">Rest days</div>
          <div className="mt-1 flex">
            {WEEKDAYS.map((label, day) => {
              const selected = draft.restDays.includes(day);
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={selected}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setDraft({
                    ...draft,
                    restDays: selected ? draft.restDays.filter((d) => d !== day) : [...draft.restDays, day],
                  })}
                  className={`flex-1 py-1.5 text-center text-sm ${selected ? 'font-bold text-[#16336d]' : 'text-[#475467]'}`}
                  style={{ minHeight: 0 }}
                >
                  {label}
                  {selected && <span className="mx-auto mt-[3px] block h-1 w-1 rounded-full bg-[#16336d]" />}
                </button>
              );
            })}
          </div>
        </div>

        {openPanel === 'tag' && (
          <TagPopup onDone={() => setOpenPanel(null)}>
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">Personal tags</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {taskTags.length === 0 && <span className="text-xs text-[#98a2b3]">No tags yet — create one in Plan settings.</span>}
                {taskTags.map((tag) => {
                  const selected = draft.tags.some((t) => t.title.toLowerCase() === tag.title.toLowerCase());
                  return (
                    <button
                      key={tag.title}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setDraft({ ...draft, tags: selected ? draft.tags.filter((t) => t.title !== tag.title) : [...draft.tags, tag].slice(0, 6) })}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${isColorlessTag(tag.color) ? 'tag-chip-colorless' : 'text-white'} ${selected ? 'ring-2 ring-[#16336d] ring-offset-1' : 'opacity-75'}`}
                      style={{ ...(isColorlessTag(tag.color) ? {} : { backgroundColor: tag.color }), minHeight: 0 }}
                    >
                      {selected ? '✓ ' : ''}{tag.title}
                    </button>
                  );
                })}
              </div>
              <div className="mb-0 mt-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">Course</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {courses.length === 0 && <span className="text-xs text-[#98a2b3]">No current courses.</span>}
                  {courses.map((course) => (
                    <button
                      key={course.code}
                      type="button"
                      aria-pressed={draft.courseCode === course.code}
                      onClick={() => setDraft({ ...draft, courseCode: draft.courseCode === course.code ? '' : course.code })}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${draft.courseCode === course.code ? 'bg-[#16336d] text-white ring-2 ring-[#16336d] ring-offset-1' : 'bg-[#eef2fa] text-[#16336d] opacity-75'}`}
                      style={{ minHeight: 0 }}
                    >
                      {draft.courseCode === course.code ? '✓ ' : ''}{course.code}
                    </button>
                  ))}
                </div>
              </div>
          </TagPopup>
        )}

        {openPanel === 'date' && (
          <>
            <div className="app-popup-backdrop fixed inset-0 z-[65]" onClick={cancelDatePanel} />
            <div className="picker-overlay fixed left-1/2 top-1/2 z-[70] max-h-[86dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-3 shadow-xl">
              <MiniCalendar value={draft.targetDate}
                onPick={(d) => setDraft({ ...draft, targetDate: d })} />
              {draftExam && draft.targetDate !== draftExam.date.slice(0, 10) && (
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, targetDate: draftExam.date.slice(0, 10) })}
                  className="mt-2 rounded-full bg-[#eef2fa] px-3 py-1.5 text-xs font-bold text-[#16336d]"
                  style={{ minHeight: 0 }}
                >
                  Use exam date {dateLabel(draftExam.date.slice(0, 10))}
                </button>
              )}
              <div className="mt-2 flex items-center justify-between">
                <button type="button" onClick={() => setDraft({ ...draft, targetDate: '' })}
                  className="text-sm font-bold text-[#667085]" style={{ minHeight: 0 }}>No date</button>
                <span className="flex items-center gap-5">
                  <button type="button" onClick={cancelDatePanel}
                    className="text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
                  <button type="button" onClick={() => setOpenPanel(null)}
                    className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>Done</button>
                </span>
              </div>
            </div>
          </>
        )}
      </div>
    </BottomSheet>
  );
}
