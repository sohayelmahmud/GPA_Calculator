import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CharCounter } from '../shared/FieldError';
import BottomSheet from '../shared/BottomSheet';
import {
  createCrExam,
  createStudentHubTask,
  createStudentHubTaskTag,
  deleteStudentHubTask,
  deleteStudentHubTaskTag,
  fetchCrDeadlines,
  updateStudentHubTask,
  updateStudentHubTaskTag,
  createCrMakeup,
  createCrSlot,
  createCrBulkClassException,
  createCrClassException,
  deleteCrBulkClassException,
  deleteCrClassException,
  fetchCrClassExceptions,
  updateCrClassException,
  type ClassException,
  crSectionLabel,
  deleteCrExam,
  deleteCrMakeup,
  deleteCrSlot,
  fetchCrMakeup,
  fetchCrSlots,
  fetchCrTeachers,
  type CrTeacher,
  fetchStudentHubExams,
  formatStudentHubTime,
  isAppointed,
  updateCrExam,
  updateCrMakeup,
  updateCrSlot,
  type CrSection,
  type CrSlot,
  type MakeupClass,
  type StudentHubExam,
  type StudentHubTask,
  type StudentHubTaskTag,
} from '@/lib/studentHubApi';
import { BackButton, Card, EmptyState, Icon, Skeleton } from '../shared';
import OwnerSectionPicker from '../shared/OwnerSectionPicker';
import OverlayPicker from '../shared/OverlayPicker';
import CourseSearchPicker from '../shared/CourseSearchPicker';
import { confirmDialog } from '../shared/ConfirmDialog';
import { TaskEntry, isColorlessTag } from '../tasks/TasksCard';
import { crDeadlineGroups, deadlineTag } from '@shared/deadlines';
import { localDateString, sortMakeupForCr, timesOverlap, weekdayOfDate } from '@shared/makeup';
import { pktToday } from '@shared/studyPlan';

export interface CrProfileTarget {
  program: string | null;
  semester: number | null;
  section: string | null;
}

interface PageProps {
  crSections: CrSection[];
  isOwner: boolean;
  // Courses this user dropped for themselves (exams page only):
  // the CR list stays whole-section, these just get labelled so
  // its count does not look like it contradicts Home.
  droppedCourseCodes?: string[];
  profileTarget: CrProfileTarget;
  onBack: () => void;
  onChanged: () => void;
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Past entries on CR pages (Jim, 16 Dec 2026): simple collapsed
 * "Past (n) ▸" section, same plain style as MCP History — not the
 * stylish Tasks-page cards. Upcoming stays above it.
 */
function PastSection({ count, gapClass, children }: { count: number; gapClass: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!count) return null;
  return (
    <section className={`mt-2 flex flex-col ${gapClass} border-t border-[#e4e9f2] pt-3`}>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center justify-between px-1 text-sm font-semibold text-[#172235]"
        style={{ minHeight: 0 }}
        onClick={() => setOpen(!open)}
      >
        <span>Past ({count})</span>
        <span className="text-[#667085]">{open ? '▾' : '▸'}</span>
      </button>
      {open && children}
    </section>
  );
}
const inputClass =
  'w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939] outline-none focus:border-[#16336d]';
const labelClass = 'block text-xs font-medium text-[#5e6876]';

function useTarget(props: PageProps) {
  const options = props.crSections;
  const profile = props.profileTarget;
  const profileTarget: CrSection | null = profile.program && profile.semester
    ? { program: profile.program, semester: profile.semester, section: profile.section ?? String(profile.semester) }
    : null;
  const [key, setKey] = useState('');
  // Owner (Global CR) may pick any section; default to profile section.
  const [ownerTarget, setOwnerTarget] = useState<CrSection | null>(
    () => profileTarget ?? options[0] ?? null,
  );
  const appointedTarget = options.find((option) => crSectionLabel(option) === key)
    ?? (profileTarget && isAppointed(options, profileTarget.program, profileTarget.semester, profileTarget.section)
      ? options.find((option) => crSectionLabel(option) === crSectionLabel(profileTarget))
      : undefined)
    ?? options[0]
    ?? null;
  const target = props.isOwner ? ownerTarget : appointedTarget;
  return { options, target, setKey, setOwnerTarget };
}

function SectionPicker({ props, options, target, onChange, onOwnerChange }: {
  props: PageProps;
  options: CrSection[];
  target: CrSection | null;
  onChange: (key: string) => void;
  onOwnerChange: (target: CrSection) => void;
}) {
  if (props.isOwner) {
    return (
      <OwnerSectionPicker
        value={target}
        onChange={(next) => onOwnerChange({
          program: next.program,
          semester: next.semester,
          section: next.section ?? String(next.semester),
        })}
      />
    );
  }
  if (!target) return null;
  if (options.length <= 1) {
    return <p className="text-xs font-semibold text-[#16336d]">{crSectionLabel(target)}</p>;
  }
  return (
    <OverlayPicker
      label="Section"
      placeholder="Select section"
      value={crSectionLabel(target)}
      options={options.map((option) => ({ value: crSectionLabel(option), label: crSectionLabel(option) }))}
      onChange={onChange}
    />
  );
}

function PencilButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d]"
      style={{ minHeight: 0, minWidth: 0 }}
    >
      <Icon name="pencil" className="h-4 w-4" strokeWidth={2} />
    </button>
  );
}

function AddFab({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={onClick}
      className="fixed bottom-24 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-[18px] bg-[#16336d] text-white shadow-[0_10px_24px_rgba(22,51,109,0.4)] active:scale-95"
      style={{ minHeight: 0, minWidth: 0 }}>
      <Icon name="plus" className="h-7 w-7" strokeWidth={2.5} />
    </button>
  );
}

function PageShell({ title, subtitle, onBack, children }: {
  title: string;
  subtitle: string;
  onBack: () => void;
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-[calc(100vh-48px)] pb-40">
      <header className="mb-3 flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to You" />
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">{title}</h1>
          <p className="mt-0.5 text-sm text-[#667085]">{subtitle}</p>
        </div>
      </header>
      {children}
    </main>
  );
}

// Add/edit form as a bottom sheet (same pattern as the task form):
// slides up, autofocuses the title, rides above the keyboard.
// Backdrop tap or Cancel closes. Picker overlays inside use z-[59]+,
// above this z-50 backdrop, so pickers still overlay the sheet.
function FormPopup({ title, error, onClose, children }: {
  title: string;
  error: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <BottomSheet label={title} onClose={onClose}>
      <p className="text-sm font-bold text-[#172235]">{title}</p>
      {error && <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2.5 text-xs text-red-800">{error}</p>}
      <div className="mt-3 space-y-3">{children}</div>
    </BottomSheet>
  );
}

interface SlotDraft {
  id: string | null;
  courseCode: string;
  courseName: string;
  day: string;
  start: string;
  end: string;
  room: string;
  teacher: string;
  teacherId?: number | null;
  type: string;
}

interface MakeupDraft {
  id: string | null;
  courseCode: string;
  courseName: string;
  date: string;
  start: string;
  end: string;
  room: string;
  teacher: string;
  type: 'Lecture' | 'Lab' | 'Hybrid';
  note: string;
}

interface BulkChangeDraft {
  scope: 'whole-day' | 'classes-off';
  type: 'cancelled' | 'online' | 'off';
  startDate: string;
  endDate: string;
  permanent: boolean;
  note: string;
  link: string;
}

interface ClassChangeDraft {
  id: string | null;
  type: 'cancelled' | 'online' | 'off';
  startDate: string;
  endDate: string;
  permanent: boolean;
  note: string;
  link: string;
}

// Next date (today included) falling on the slot's weekday, so the
// class-change form opens on the class's next occurrence.
function nextOccurrence(day: string): string {
  const index = DAYS.indexOf(day);
  const today = pktToday(); // campus date, not device-local
  if (index === -1) return today;
  const todayIndex = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekdayOfDate(today));
  const add = (index - todayIndex + 7) % 7;
  return new Date(new Date(`${today}T12:00:00Z`).getTime() + add * 86_400_000).toISOString().slice(0, 10);
}

const CLASS_CHANGE_LABELS: Record<ClassChangeDraft['type'], string> = {
  cancelled: 'Cancelled',
  online: 'Online',
  off: 'Class off',
};

export function CrTimetablePage(props: PageProps) {
  const { options, target, setKey, setOwnerTarget } = useTarget(props);
  const [slots, setSlots] = useState<CrSlot[]>([]);
  const [exceptions, setExceptions] = useState<ClassException[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<SlotDraft | null>(null);
  const [change, setChange] = useState<ClassChangeDraft | null>(null);
  const [bulk, setBulk] = useState<BulkChangeDraft | null>(null);
  const [bulkResult, setBulkResult] = useState('');
  const [saving, setSaving] = useState(false);
  const [teacherOptions, setTeacherOptions] = useState<CrTeacher[]>([]);
  const targetKey = target ? crSectionLabel(target) : '';
  // Stale-load guard: switching section quickly must not let the
  // previous section's late response overwrite this section's list.
  const loadSeq = useRef(0);
  const draftHybrid = draft?.type === 'Hybrid';

  const load = async () => {
    if (!target) { setLoading(false); return; }
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const [slotList, exceptionList] = await Promise.all([
        fetchCrSlots(target),
        fetchCrClassExceptions(target).catch(() => [] as ClassException[]),
      ]);
      if (seq !== loadSeq.current) return;
      setSlots(slotList);
      setExceptions(exceptionList);
      setError('');
    } catch (loadError) {
      if (seq === loadSeq.current) setError(loadError instanceof Error ? loadError.message : 'Unable to load section timetable');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  };
  useEffect(() => { void load(); setDraft(null); setChange(null); setBulk(null); setBulkResult(''); }, [targetKey]);

  const save = async () => {
    if (!target || !draft) return;
    const hybrid = draft.type === 'Hybrid';
    // Hybrid: day/time/room optional, but a given time needs both
    // start and end with end after start.
    const timeInvalid = hybrid
      ? Boolean(draft.start) !== Boolean(draft.end) || (Boolean(draft.start) && draft.end <= draft.start)
      : !draft.day || !draft.start || !draft.end || draft.end <= draft.start;
    if (!draft.courseCode.trim() || timeInvalid) {
      setError(hybrid
        ? 'Pick a course from the search. If you give a time, give both start and end.'
        : 'Pick a course from the search and a valid start/end time.');
      return;
    }
    setSaving(true);
    setError('');
    const input = {
      program: target.program,
      semester: target.semester,
      section: target.section,
      courseCode: draft.courseCode.trim().toUpperCase(),
      // Hybrid day/time/room are optional — keep whatever was given.
      day: draft.day,
      start: draft.start,
      end: draft.end,
      room: draft.room.trim(),
      teacher: draft.teacher.trim(),
      teacherId: draft.teacherId ?? null,
      type: draft.type,
    };
    try {
      if (draft.id) await updateCrSlot(draft.id, input);
      else await createCrSlot(input);
      setDraft(null);
      await load();
      props.onChanged();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save class');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (slot: CrSlot) => {
    if (!(await confirmDialog(`Delete ${slot.courseCode}${slot.day ? ` on ${slot.day}` : ''}? This changes the timetable for the whole section.`, { title: 'Delete class', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await deleteCrSlot(slot.id);
      if (draft?.id === slot.id) { setDraft(null); setChange(null); }
      await load();
      props.onChanged();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Unable to delete class');
    }
  };

  // Entry tap opens the form (like Tasks). The old per-entry
  // edit/delete buttons are gone; delete lives at the form bottom
  // and class-change options sit inside the same form.
  const openSlot = (slot: CrSlot) => {
    setError('');
    setDraft({
      id: slot.id, courseCode: slot.courseCode, courseName: slot.courseName, day: slot.day,
      start: slot.start, end: slot.end, room: slot.room,
      teacher: slot.teacher, type: slot.type,
    });
    const date = nextOccurrence(slot.day);
    setChange({ id: null, type: 'cancelled', startDate: date, endDate: date, permanent: false, note: '', link: '' });
  };

  const slotExceptions = draft?.id
    ? exceptions.filter((exception) => exception.slotId === draft.id
      || (exception.courseCode.toUpperCase() === draft.courseCode.toUpperCase()
        && exception.day === draft.day && exception.start === draft.start && exception.end === draft.end))
    : [];

  const saveChange = async () => {
    if (!target || !draft?.id || !change) return;
    if (!change.startDate || (!change.permanent && (!change.endDate || change.endDate < change.startDate))) {
      setError('Pick a valid date range for the class change.');
      return;
    }
    if (change.link.trim() && !/^https?:\/\/\S+$/.test(change.link.trim())) {
      setError('Online link must start with http:// or https://');
      return;
    }
    setSaving(true);
    setError('');
    const input = {
      program: target.program,
      semester: target.semester,
      section: target.section,
      slotId: draft.id,
      courseCode: draft.courseCode.trim().toUpperCase(),
      day: draft.day,
      start: draft.start,
      end: draft.end,
      type: change.type,
      startDate: change.startDate,
      endDate: change.permanent ? null : change.endDate,
      permanent: change.type === 'off' && change.permanent,
      note: change.note.trim(),
      link: change.type === 'online' ? change.link.trim() : '',
    };
    try {
      if (change.id) await updateCrClassException(change.id, input);
      else await createCrClassException(input);
      setDraft(null);
      setChange(null);
      await load();
      props.onChanged();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save class change');
    } finally {
      setSaving(false);
    }
  };

  const removeChange = async (exception: ClassException) => {
    if (!(await confirmDialog(`Remove this ${CLASS_CHANGE_LABELS[exception.type].toLowerCase()} change?`, { title: 'Remove class change', confirmLabel: 'Remove', danger: true }))) return;
    try {
      await deleteCrClassException(exception.id);
      await load();
      props.onChanged();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Unable to delete class change');
    }
  };

  // Bulk marks: whole day, or classes off for a period. Same form
  // shape as the per-class change above (segmented type, From/Until,
  // permanent toggle, note/link, Save placement) — design constant.
  const openBulk = () => {
    const today = pktToday();
    setError('');
    setBulkResult('');
    setBulk({ scope: 'whole-day', type: 'cancelled', startDate: today, endDate: today, permanent: false, note: '', link: '' });
  };

  const saveBulk = async () => {
    if (!target || !bulk) return;
    if (!bulk.startDate || (bulk.scope === 'classes-off' && !bulk.permanent
      && (!bulk.endDate || bulk.endDate < bulk.startDate))) {
      setError('Pick a valid date range for the class change.');
      return;
    }
    if (bulk.link.trim() && !/^https?:\/\/\S+$/.test(bulk.link.trim())) {
      setError('Online link must start with http:// or https://');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await createCrBulkClassException({
        program: target.program,
        semester: target.semester,
        section: target.section,
        scope: bulk.scope,
        type: bulk.scope === 'classes-off' ? 'off' : bulk.type,
        startDate: bulk.startDate,
        endDate: bulk.scope === 'whole-day' ? bulk.startDate
          : bulk.permanent ? null : bulk.endDate,
        permanent: bulk.scope === 'classes-off' && bulk.permanent,
        note: bulk.note.trim(),
        link: bulk.scope === 'whole-day' && bulk.type === 'online' ? bulk.link.trim() : '',
      });
      setBulk(null);
      setBulkResult(result.created
        ? `Marked ${result.created} class${result.created === 1 ? '' : 'es'}${result.skipped ? `, ${result.skipped} already marked` : ''}.`
        : 'Already marked — nothing new added.');
      await load();
      props.onChanged();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save class change');
    } finally {
      setSaving(false);
    }
  };

  const bulkGroups = (() => {
    const groups = new Map<string, ClassException[]>();
    for (const exception of exceptions) {
      if (!exception.groupId) continue;
      groups.set(exception.groupId, [...(groups.get(exception.groupId) ?? []), exception]);
    }
    return [...groups.entries()].map(([groupId, rows]) => ({ groupId, rows, first: rows[0] }));
  })();

  const removeBulk = async (groupId: string, label: string) => {
    if (!(await confirmDialog(`Remove this ${label.toLowerCase()} mark for all its classes?`, { title: 'Remove class change', confirmLabel: 'Remove', danger: true }))) return;
    try {
      await deleteCrBulkClassException(groupId);
      setBulkResult('');
      await load();
      props.onChanged();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Unable to delete class change');
    }
  };

  return (
    <PageShell title="Edit section timetable" subtitle="Changes apply to the whole section" onBack={props.onBack}>
      <SectionPicker props={props} options={options} target={target} onChange={setKey} onOwnerChange={setOwnerTarget} />
      {error && !draft && <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2.5 text-xs text-red-800">{error}</p>}
      {draft && target && (
        <FormPopup title={draft.id ? 'Edit class' : 'Add class'} error={error} onClose={() => { setDraft(null); setChange(null); }}>
            <CourseSearchPicker
              autoFocus
              value={draft.courseCode}
              valueName={draft.courseName}
              onChange={(courseCode, courseName) => setDraft({ ...draft, courseCode, courseName })}
            />
            <div className="grid grid-cols-2 gap-2">
              <OverlayPicker
                label={draftHybrid ? 'Day (optional)' : 'Day'}
                placeholder="Select day"
                value={draft.day}
                options={[
                  ...(draftHybrid ? [{ value: '', label: 'No day' }] : []),
                  ...DAYS.map((day) => ({ value: day, label: day })),
                ]}
                onChange={(day) => setDraft({ ...draft, day })}
              />
              <OverlayPicker
                label="Type"
                placeholder="Select type"
                value={draft.type}
                options={['Lecture', 'Hybrid', 'Lab'].map((type) => ({ value: type, label: type }))}
                onChange={(type) => setDraft(type === 'Hybrid'
                  // Hybrid: day/time/room become optional — keep values.
                  ? { ...draft, type }
                  // Back to Lecture/Lab: restore defaults if left empty.
                  : {
                      ...draft, type,
                      day: draft.day || 'Mon',
                      start: draft.start || '08:30',
                      end: draft.end || '10:00',
                    })}
              />
              <label className={labelClass}>
                {draftHybrid ? 'Start (optional)' : 'Start'}
                <input type="time" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} className={`${inputClass} mt-1.5`} />
              </label>
              <label className={labelClass}>
                {draftHybrid ? 'End (optional)' : 'End'}
                <input type="time" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })} className={`${inputClass} mt-1.5`} />
              </label>
            </div>
            <label className={labelClass}>
              {draftHybrid ? 'Room (optional)' : 'Room'}
              <input value={draft.room} onChange={(event) => setDraft({ ...draft, room: event.target.value })} placeholder="e.g. 107 (AB-2)" className={`${inputClass} mt-1.5`} />
            </label>
            {draftHybrid && (
              <p className="text-[11px] text-[#667085]">Hybrid — day, time and room are optional.</p>
            )}
            <label className={labelClass}>
              Teacher
              <input value={draft.teacher} placeholder="Teacher name" className={`${inputClass} mt-1.5`}
                onFocus={() => { void fetchCrTeachers(draft.courseCode, draft.teacher).then(setTeacherOptions).catch(() => setTeacherOptions([])); }}
                onChange={(event) => { const v = event.target.value; setDraft({ ...draft, teacher: v, teacherId: null }); void fetchCrTeachers(draft.courseCode, v).then(setTeacherOptions).catch(() => setTeacherOptions([])); }} />
            </label>
            {teacherOptions.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-[#e6e8e3] bg-white">
                {teacherOptions.slice(0, 6).map((t) => (
                  <button key={t.id} type="button" style={{ minHeight: 0 }}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-sm text-[#172235]"
                    onClick={() => { setDraft({ ...draft, teacher: t.name, teacherId: t.id }); setTeacherOptions([]); }}>
                    <span>{t.name}{t.designation ? <span className="text-xs text-[#667085]"> · {t.designation}</span> : null}</span>
                    {t.linked && <span className="text-[11px] font-semibold text-[#16336d]">This course</span>}
                  </button>
                ))}
              </div>
            )}
            <div className="flex gap-4">
              <button type="button" disabled={saving} onClick={() => void save()} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button type="button" onClick={() => { setDraft(null); setChange(null); }} className="text-sm font-semibold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
            </div>

            {draft.id && change && (
              <div className="border-t border-[#e4e9f2] pt-3">
                <p className="text-sm font-bold text-[#172235]">Class change</p>
                {slotExceptions.length > 0 && (
                  <div className="mt-2 space-y-1.5">
                    {slotExceptions.map((exception) => (
                      <div key={exception.id} className="flex items-center gap-2 rounded-xl border border-[#e6e8e3] bg-white px-3 py-2">
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          style={{ minHeight: 0 }}
                          onClick={() => setChange({
                            id: exception.id, type: exception.type,
                            startDate: exception.startDate,
                            endDate: exception.endDate ?? exception.startDate,
                            permanent: exception.permanent,
                            note: exception.note, link: exception.link,
                          })}
                        >
                          <span className="block truncate text-xs font-semibold text-[#172235]">
                            {CLASS_CHANGE_LABELS[exception.type]} · {exception.startDate}
                            {exception.permanent ? ' · Permanent' : exception.endDate && exception.endDate !== exception.startDate ? ` – ${exception.endDate}` : ''}
                          </span>
                          {exception.note && <span className="block truncate text-[11px] text-[#667085]">{exception.note}</span>}
                        </button>
                        <button
                          type="button"
                          aria-label="Remove class change"
                          onClick={() => void removeChange(exception)}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-50"
                          style={{ minHeight: 0, minWidth: 0 }}
                        >
                          <Icon name="close" className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="mt-3 grid grid-cols-3 gap-1.5" role="group" aria-label="Class change type">
                  {(Object.keys(CLASS_CHANGE_LABELS) as Array<ClassChangeDraft['type']>).map((type) => (
                    <button
                      key={type}
                      type="button"
                      aria-pressed={change.type === type}
                      onClick={() => setChange({ ...change, type, permanent: type === 'off' ? change.permanent : false })}
                      className={`rounded-xl border px-2 py-2.5 text-xs font-bold ${change.type === type
                        ? 'border-[#16336d] bg-[#16336d] text-white'
                        : 'border-[#e1e4df] bg-white text-[#172235]'}`}
                      style={{ minHeight: 0 }}
                    >
                      {CLASS_CHANGE_LABELS[type]}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-[#667085]">
                  {change.type === 'cancelled'
                    ? 'No replacement date needed. Add a makeup class separately if the teacher gives one.'
                    : change.type === 'online'
                      ? 'Same day, same time — room becomes Online.'
                      : 'Hidden from the start date. Earlier classes stay in history.'}
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <label className={labelClass}>
                    From
                    <input type="date" value={change.startDate} onChange={(event) => setChange({ ...change, startDate: event.target.value, endDate: change.endDate < event.target.value ? event.target.value : change.endDate })} className={`${inputClass} mt-1.5`} />
                  </label>
                  <label className={labelClass}>
                    Until
                    <input type="date" value={change.endDate} disabled={change.permanent} onChange={(event) => setChange({ ...change, endDate: event.target.value })} className={`${inputClass} mt-1.5 disabled:opacity-50`} />
                  </label>
                </div>
                {change.type === 'off' && (
                  <button
                    type="button"
                    aria-pressed={change.permanent}
                    onClick={() => setChange({ ...change, permanent: !change.permanent })}
                    className="mt-2 flex w-full items-center justify-between rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-left"
                    style={{ minHeight: 0 }}
                  >
                    <span className="text-xs font-semibold text-[#172235]">Permanent (till semester end)</span>
                    <span className={`flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 ${change.permanent ? 'justify-end bg-[#16336d]' : 'justify-start bg-[#d7dce5]'}`}>
                      <span className="h-5 w-5 rounded-full bg-white shadow" />
                    </span>
                  </button>
                )}
                <label className={`${labelClass} mt-2`}>
                  Note (optional)
                  <input value={change.note} onChange={(event) => setChange({ ...change, note: event.target.value })} placeholder="e.g. Teacher on leave" className={`${inputClass} mt-1.5`} />
                </label>
                {change.type === 'online' && (
                  <label className={`${labelClass} mt-2`}>
                    Online link (optional)
                    <input value={change.link} onChange={(event) => setChange({ ...change, link: event.target.value })} placeholder="https://…" inputMode="url" className={`${inputClass} mt-1.5`} />
                  </label>
                )}
                <div className="mt-3 flex gap-4">
                  <button type="button" disabled={saving} onClick={() => void saveChange()} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
                    {saving ? 'Saving…' : change.id ? 'Save change' : 'Add change'}
                  </button>
                  {change.id && (
                    <button
                      type="button"
                      onClick={() => {
                        const date = nextOccurrence(draft.day);
                        setChange({ id: null, type: 'cancelled', startDate: date, endDate: date, permanent: false, note: '', link: '' });
                      }}
                      className="text-sm font-semibold text-[#667085]"
                      style={{ minHeight: 0 }}
                    >
                      New change
                    </button>
                  )}
                </div>
              </div>
            )}

            {draft.id && (
              <div className="border-t border-[#e4e9f2] pt-3">
                <button
                  type="button"
                  onClick={() => {
                    const slot = slots.find((item) => item.id === draft.id);
                    if (slot) void remove(slot);
                  }}
                  className="text-sm font-bold text-red-600"
                  style={{ minHeight: 0 }}
                >
                  Delete class
                </button>
              </div>
            )}
        </FormPopup>
      )}


      {bulk && target && (
        <FormPopup title="Mark day / classes" error={error} onClose={() => setBulk(null)}>
            <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Mark scope">
              {([
                ['whole-day', 'Whole day'],
                ['classes-off', 'Classes off'],
              ] as Array<[BulkChangeDraft['scope'], string]>).map(([scope, label]) => (
                <button
                  key={scope}
                  type="button"
                  aria-pressed={bulk.scope === scope}
                  onClick={() => setBulk({
                    ...bulk, scope,
                    type: scope === 'classes-off' ? 'off' : bulk.type === 'off' ? 'cancelled' : bulk.type,
                    permanent: scope === 'classes-off' ? bulk.permanent : false,
                    endDate: scope === 'whole-day' ? bulk.startDate : bulk.endDate < bulk.startDate ? bulk.startDate : bulk.endDate,
                  })}
                  className={`rounded-xl border px-2 py-2.5 text-xs font-bold ${bulk.scope === scope
                    ? 'border-[#16336d] bg-[#16336d] text-white'
                    : 'border-[#e1e4df] bg-white text-[#172235]'}`}
                  style={{ minHeight: 0 }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-1.5" role="group" aria-label="Class change type">
              {(Object.keys(CLASS_CHANGE_LABELS) as Array<BulkChangeDraft['type']>).map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={bulk.type === type}
                  disabled={bulk.scope === 'classes-off' && type !== 'off'}
                  onClick={() => setBulk({ ...bulk, type, permanent: type === 'off' ? bulk.permanent : false })}
                  className={`rounded-xl border px-2 py-2.5 text-xs font-bold disabled:opacity-40 ${bulk.type === type
                    ? 'border-[#16336d] bg-[#16336d] text-white'
                    : 'border-[#e1e4df] bg-white text-[#172235]'}`}
                  style={{ minHeight: 0 }}
                >
                  {CLASS_CHANGE_LABELS[type]}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-[#667085]">
              {bulk.scope === 'classes-off'
                ? 'Every dated class in the section hides for this period. Earlier classes stay in history.'
                : bulk.type === 'cancelled'
                  ? 'Every regular class that date is cancelled. No replacement date needed; add makeups separately.'
                  : bulk.type === 'online'
                    ? 'Every regular class that date keeps its time — room becomes Online.'
                    : 'Every regular class that date hides. Earlier classes stay in history.'}
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className={labelClass}>
                From
                <input type="date" value={bulk.startDate} onChange={(event) => setBulk({ ...bulk, startDate: event.target.value, endDate: bulk.scope === 'whole-day' || bulk.endDate < event.target.value ? event.target.value : bulk.endDate })} className={`${inputClass} mt-1.5`} />
              </label>
              <label className={labelClass}>
                Until
                <input type="date" value={bulk.endDate} disabled={bulk.permanent || bulk.scope === 'whole-day'} onChange={(event) => setBulk({ ...bulk, endDate: event.target.value })} className={`${inputClass} mt-1.5 disabled:opacity-50`} />
              </label>
            </div>
            {bulk.scope === 'classes-off' && (
              <button
                type="button"
                aria-pressed={bulk.permanent}
                onClick={() => setBulk({ ...bulk, permanent: !bulk.permanent })}
                className="mt-2 flex w-full items-center justify-between rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-left"
                style={{ minHeight: 0 }}
              >
                <span className="text-xs font-semibold text-[#172235]">Permanent (till semester end)</span>
                <span className={`flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 ${bulk.permanent ? 'justify-end bg-[#16336d]' : 'justify-start bg-[#d7dce5]'}`}>
                  <span className="h-5 w-5 rounded-full bg-white shadow" />
                </span>
              </button>
            )}
            <label className={`${labelClass} mt-2`}>
              Note (optional)
              <input value={bulk.note} onChange={(event) => setBulk({ ...bulk, note: event.target.value })} placeholder={bulk.scope === 'classes-off' ? 'e.g. Semester break' : 'e.g. University closed'} className={`${inputClass} mt-1.5`} />
            </label>
            {bulk.scope === 'whole-day' && bulk.type === 'online' && (
              <label className={`${labelClass} mt-2`}>
                Online link (optional)
                <input value={bulk.link} onChange={(event) => setBulk({ ...bulk, link: event.target.value })} placeholder="https://…" inputMode="url" className={`${inputClass} mt-1.5`} />
              </label>
            )}
            <div className="mt-3 flex gap-4">
              <button type="button" disabled={saving} onClick={() => void saveBulk()} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
                {saving ? 'Saving…' : 'Add change'}
              </button>
              <button type="button" onClick={() => setBulk(null)} className="text-sm font-semibold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
            </div>
        </FormPopup>
      )}

      {target && !draft && !bulk && (
        <button
          type="button"
          onClick={openBulk}
          className="cr-bulk-card mt-3 flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left"
          style={{ minHeight: 0 }}
        >
          <span className="cr-bulk-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
            <Icon name="calendar" className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">Mark day / classes</span>
            <span className="cr-bulk-subtitle mt-0.5 block text-xs">Whole day or classes off period</span>
          </span>
          <Icon name="chevron" className="h-4 w-4 shrink-0 opacity-70" />
        </button>
      )}
      {bulkResult && !bulk && (
        <p className="mt-2 rounded-md bg-[#e8edf7] px-3 py-2.5 text-xs font-semibold text-[#16336d]">{bulkResult}</p>
      )}
      {bulkGroups.length > 0 && !bulk && (
        <div className="mt-2 space-y-1.5">
          {bulkGroups.map(({ groupId, rows, first }) => {
            const label = first.scope === 'classes-off' ? 'Classes off' : `Whole day · ${CLASS_CHANGE_LABELS[first.type]}`;
            return (
              <div key={groupId} className="flex items-center gap-2 rounded-xl border border-[#e6e8e3] bg-white px-3 py-2">
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-[#172235]">
                    {label} · {first.startDate}
                    {first.permanent ? ' · Permanent' : first.endDate && first.endDate !== first.startDate ? ` – ${first.endDate}` : ''}
                    {` · ${rows.length} class${rows.length === 1 ? '' : 'es'}`}
                  </span>
                  {first.note && <span className="block truncate text-[11px] text-[#667085]">{first.note}</span>}
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${label} mark`}
                  onClick={() => void removeBulk(groupId, label)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-50"
                  style={{ minHeight: 0, minWidth: 0 }}
                >
                  <Icon name="close" className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {target && !draft && (
        <AddFab label="Add class" onClick={() => setDraft({ id: null, courseCode: '', courseName: '', day: 'Mon', start: '08:30', end: '10:00', room: '', teacher: '', type: 'Lecture' })} />
      )}
      <div className="mt-3 space-y-2">
        {loading ? <Skeleton rows={4} /> : slots.length ? slots.map((slot) => {
          const today = pktToday();
          const activeChange = exceptions.find((exception) =>
            (exception.slotId === slot.id
              || (exception.courseCode.toUpperCase() === slot.courseCode.toUpperCase()
                && exception.day === slot.day && exception.start === slot.start && exception.end === slot.end))
            && (exception.permanent || !exception.endDate || exception.endDate >= today));
          return (
          // Tap the entry to edit (like Tasks); class-change options
          // and Delete live inside the form, not as entry buttons.
          <button
            key={slot.id}
            type="button"
            aria-label={`Edit ${slot.courseCode} class`}
            onClick={() => openSlot(slot)}
            className="flex w-full items-center gap-2 rounded-xl border border-[#e6e8e3] bg-white px-3 py-2.5 text-left"
            style={{ minHeight: 0 }}
          >
            <div className="w-[76px] shrink-0 text-xs font-semibold text-[#16336d]">
              {slot.day || 'Hybrid'}
              <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">
                {slot.start || slot.end
                  ? `${formatStudentHubTime(slot.start)} – ${formatStudentHubTime(slot.end)}`
                  : 'Any time'}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="flex items-center text-xs font-semibold text-[#172235]">
                <span className="min-w-0 truncate">{slot.courseCode} · {slot.courseName}</span>
                {activeChange && (
                  <span className={`ml-1.5 shrink-0 rounded px-1.5 py-0.5 align-middle text-[9px] font-bold tracking-wide ${activeChange.type === 'cancelled'
                    ? 'bg-red-100 text-red-800'
                    : activeChange.type === 'online'
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-[#e8edf7] text-[#16336d]'}`}>
                    {CLASS_CHANGE_LABELS[activeChange.type].toUpperCase()}
                  </span>
                )}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-[#667085]">
                {slot.type}{slot.room ? ` · ${slot.room}` : ''}{slot.teacher ? ` · ${slot.teacher}` : ''}
              </p>
            </div>
            <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#667085]" />
          </button>
          );
        }) : (
          <Card compact dense><EmptyState>No classes for this section yet.</EmptyState></Card>
        )}
      </div>

    </PageShell>
  );
}

export function CrMakeupPage(props: PageProps) {
  const { options, target, setKey, setOwnerTarget } = useTarget(props);
  const [slots, setSlots] = useState<CrSlot[]>([]);
  const [makeupClasses, setMakeupClasses] = useState<MakeupClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [makeupDraft, setMakeupDraftState] = useState<MakeupDraft | null>(null);
  const [clashWarning, setClashWarning] = useState('');
  const [saving, setSaving] = useState(false);
  const targetKey = target ? crSectionLabel(target) : '';
  // Stale-load guard: switching section quickly must not let the
  // previous section's late response overwrite this section's list.
  const loadSeq = useRef(0);
  const todayDate = pktToday();
  // Any field change re-arms the clash warning.
  const setMakeupDraft = (next: MakeupDraft | null) => {
    setMakeupDraftState(next);
    setClashWarning('');
  };

  const load = async () => {
    if (!target) { setLoading(false); return; }
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const [slotList, makeupList] = await Promise.all([
        // Slots only for the clash warning; makeup list is the page.
        fetchCrSlots(target).catch(() => [] as CrSlot[]),
        fetchCrMakeup(target),
      ]);
      if (seq !== loadSeq.current) return;
      setSlots(slotList);
      setMakeupClasses(makeupList);
      setError('');
    } catch (loadError) {
      if (seq === loadSeq.current) setError(loadError instanceof Error ? loadError.message : 'Unable to load makeup classes');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  };
  useEffect(() => { void load(); setMakeupDraft(null); }, [targetKey]);

  const makeupClashes = makeupDraft && makeupDraft.date && makeupDraft.start && makeupDraft.end
    ? slots.filter((slot) => slot.day === weekdayOfDate(makeupDraft.date)
        && slot.type !== 'Hybrid'
        && timesOverlap(makeupDraft.start, makeupDraft.end, slot.start, slot.end))
    : [];

  const saveMakeup = async () => {
    if (!target || !makeupDraft) return;
    if (!makeupDraft.courseCode.trim() || !makeupDraft.date
      || !makeupDraft.start || !makeupDraft.end || makeupDraft.end <= makeupDraft.start) {
      setError('Pick a course from the search, a date and a valid start/end time.');
      return;
    }
    // Clash warns, never blocks — the CR knows what is changing.
    if (makeupClashes.length && !clashWarning) {
      const names = makeupClashes
        .map((slot) => `${slot.courseName} (${formatStudentHubTime(slot.start)} – ${formatStudentHubTime(slot.end)})`)
        .join(', ');
      setClashWarning(`This overlaps ${names}. Save anyway?`);
      return;
    }
    setSaving(true);
    setError('');
    const input = {
      program: target.program,
      semester: target.semester,
      section: target.section,
      courseCode: makeupDraft.courseCode.trim().toUpperCase(),
      date: makeupDraft.date,
      start: makeupDraft.start,
      end: makeupDraft.end,
      room: makeupDraft.room.trim(),
      teacher: makeupDraft.teacher.trim(),
      type: makeupDraft.type,
      note: makeupDraft.note.trim(),
    };
    try {
      if (makeupDraft.id) await updateCrMakeup(makeupDraft.id, input);
      else await createCrMakeup(input);
      setMakeupDraft(null);
      await load();
      props.onChanged();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save makeup class');
    } finally {
      setSaving(false);
    }
  };

  const removeMakeup = async (makeup: MakeupClass) => {
    if (!(await confirmDialog(`Delete the ${makeup.courseCode} makeup class on ${makeup.date}?`, { title: 'Delete makeup class', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await deleteCrMakeup(makeup.id);
      if (makeupDraft?.id === makeup.id) setMakeupDraft(null);
      await load();
      props.onChanged();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Unable to delete makeup class');
    }
  };

  const sortedMakeup = sortMakeupForCr(makeupClasses, todayDate);
  const upcomingMakeup = sortedMakeup.filter((makeup) => makeup.date >= todayDate);
  const pastMakeup = sortedMakeup.filter((makeup) => makeup.date < todayDate);
  const makeupEntry = (makeup: MakeupClass, past: boolean) => (
    <div key={makeup.id} className={`flex items-center gap-2 rounded-xl border border-[#e6e8e3] bg-white px-3 py-2.5 ${past ? 'opacity-50' : ''}`}>
      <div className="w-[76px] shrink-0 text-xs font-semibold text-[#16336d]">
        {new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${makeup.date}T12:00:00`))}
        <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">
          {formatStudentHubTime(makeup.start)} – {formatStudentHubTime(makeup.end)}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-semibold text-[#172235]">
          {makeup.courseCode} · {makeup.courseName}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-[#667085]">
          {[makeup.type, makeup.room, makeup.teacher].filter(Boolean).join(' · ')}
        </p>
        {makeup.note && (
          <p className="mt-0.5 text-[11px] text-[#667085]">{makeup.note}</p>
        )}
      </div>
      <PencilButton
        label={`Edit ${makeup.courseCode} makeup class`}
        onClick={() => setMakeupDraft({
          id: makeup.id, courseCode: makeup.courseCode, courseName: makeup.courseName,
          date: makeup.date, start: makeup.start, end: makeup.end,
          room: makeup.room, teacher: makeup.teacher,
          type: makeup.type, note: makeup.note,
        })}
      />
      <button
        type="button"
        aria-label={`Delete ${makeup.courseCode} makeup class`}
        onClick={() => void removeMakeup(makeup)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-50"
        style={{ minHeight: 0, minWidth: 0 }}
      >
        <Icon name="close" className="h-4 w-4" />
      </button>
    </div>
  );

  return (
    <PageShell title="Makeup classes" subtitle="One-time classes for a specific date" onBack={props.onBack}>
      <SectionPicker props={props} options={options} target={target} onChange={setKey} onOwnerChange={setOwnerTarget} />
      {error && !makeupDraft && <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2.5 text-xs text-red-800">{error}</p>}
      {makeupDraft && target && (
        <FormPopup title={makeupDraft.id ? 'Edit makeup class' : 'Add makeup class'} error={error} onClose={() => setMakeupDraft(null)}>
            <CourseSearchPicker
              autoFocus
              value={makeupDraft.courseCode}
              valueName={makeupDraft.courseName}
              onChange={(courseCode, courseName) => setMakeupDraft({ ...makeupDraft, courseCode, courseName })}
            />
            <div className="grid grid-cols-2 gap-2">
              <label className={labelClass}>
                Date
                <input type="date" value={makeupDraft.date} onChange={(event) => setMakeupDraft({ ...makeupDraft, date: event.target.value })} className={`${inputClass} mt-1.5`} />
              </label>
              <OverlayPicker
                label="Type"
                placeholder="Select type"
                value={makeupDraft.type}
                options={['Lecture', 'Lab', 'Hybrid'].map((type) => ({ value: type, label: type }))}
                onChange={(type) => setMakeupDraft({ ...makeupDraft, type: type as MakeupDraft['type'] })}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className={labelClass}>
                Start
                <input type="time" value={makeupDraft.start} onChange={(event) => setMakeupDraft({ ...makeupDraft, start: event.target.value })} className={`${inputClass} mt-1.5`} />
              </label>
              <label className={labelClass}>
                End
                <input type="time" value={makeupDraft.end} onChange={(event) => setMakeupDraft({ ...makeupDraft, end: event.target.value })} className={`${inputClass} mt-1.5`} />
              </label>
            </div>
            <label className={labelClass}>
              Room
              <input value={makeupDraft.room} onChange={(event) => setMakeupDraft({ ...makeupDraft, room: event.target.value })} placeholder="e.g. 107 (AB-2)" className={`${inputClass} mt-1.5`} />
            </label>
            <label className={labelClass}>
              Teacher
              <input value={makeupDraft.teacher} onChange={(event) => setMakeupDraft({ ...makeupDraft, teacher: event.target.value })} placeholder="Teacher name" className={`${inputClass} mt-1.5`} />
            </label>
            <label className={labelClass}>
              Note (optional)
              <textarea value={makeupDraft.note} onChange={(event) => setMakeupDraft({ ...makeupDraft, note: event.target.value })} placeholder="Anything students should know" rows={2} maxLength={300} className={`${inputClass} mt-1.5 resize-none`} />
              <span className="mt-1 flex justify-end"><CharCounter length={makeupDraft.note.length} showAt={250} amberAt={285} max={300} /></span>
            </label>
            {clashWarning && (
              <p role="alert" className="rounded-md bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-800">{clashWarning}</p>
            )}
            <div className="flex gap-4">
              <button type="button" disabled={saving} onClick={() => void saveMakeup()} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
                {saving ? 'Saving…' : clashWarning ? 'Save anyway' : 'Save'}
              </button>
              <button type="button" onClick={() => setMakeupDraft(null)} className="text-sm font-semibold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
            </div>
        </FormPopup>
      )}
      {target && !makeupDraft && (
        <AddFab label="Add makeup class" onClick={() => setMakeupDraft({ id: null, courseCode: '', courseName: '', date: todayDate, start: '08:30', end: '10:00', room: '', teacher: '', type: 'Lecture', note: '' })} />
      )}
      <div className="mt-3 space-y-2">
        {loading ? <Skeleton rows={3} /> : makeupClasses.length ? (
          <>
            {upcomingMakeup.map((makeup) => makeupEntry(makeup, false))}
            <PastSection count={pastMakeup.length} gapClass="gap-2">
              {pastMakeup.map((makeup) => makeupEntry(makeup, true))}
            </PastSection>
          </>
        ) : (
          <Card compact dense><EmptyState>No makeup classes yet.</EmptyState></Card>
        )}
      </div>
    </PageShell>
  );
}

interface ExamDraft {
  originalCourseCode: string | null;
  originalDate: string | null;
  // Section the exam currently lives in (captured when the edit
  // form opens) and the move destination, same section by default.
  originalProgram: string | null;
  originalSemester: number | null;
  originalSection: string | null;
  moveProgram: string;
  moveSemester: number;
  moveSection: string;
  courseCode: string;
  courseName: string;
  date: string;
  start: string;
  end: string;
  rooms: string;
  teacher: string;
}

export function CrExamsPage(props: PageProps) {
  const { options, target, setKey, setOwnerTarget } = useTarget(props);
  const [exams, setExams] = useState<StudentHubExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<ExamDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const targetKey = target ? crSectionLabel(target) : '';
  // Stale-load guard: switching section quickly must not let the
  // previous section's late response overwrite this section's list.
  const loadSeq = useRef(0);

  const load = async () => {
    if (!target) { setLoading(false); return; }
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const examList = await fetchStudentHubExams(target.program, target.semester, target.section);
      if (seq !== loadSeq.current) return;
      setExams(examList);
      setError('');
    } catch (loadError) {
      if (seq === loadSeq.current) setError(loadError instanceof Error ? loadError.message : 'Unable to load section exams');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  };
  useEffect(() => { void load(); setDraft(null); }, [targetKey]);

  const save = async () => {
    if (!target || !draft) return;
    if (!draft.courseCode.trim() || !draft.date || !draft.start || !draft.end || draft.end <= draft.start) {
      setError('Pick a course from the search, a date and a valid start/end time.');
      return;
    }
    setSaving(true);
    setError('');
    const editing = Boolean(draft.originalCourseCode && draft.originalDate);
    const input = {
      program: editing ? draft.moveProgram : target.program,
      semester: editing ? draft.moveSemester : target.semester,
      section: editing ? draft.moveSection : target.section,
      courseCode: draft.courseCode.trim().toUpperCase(),
      date: draft.date,
      start: draft.start,
      end: draft.end,
      rooms: draft.rooms.split(',').map((room) => room.trim()).filter(Boolean),
      teacher: draft.teacher.trim(),
    };
    try {
      if (draft.originalCourseCode && draft.originalDate) {
        await updateCrExam({
          ...input,
          originalCourseCode: draft.originalCourseCode, originalDate: draft.originalDate,
          // Name the section it moves from; unchanged section sends
          // the same values, which the server treats as in-place.
          ...(draft.originalProgram && draft.originalSemester && draft.originalSection
            ? {
              originalProgram: draft.originalProgram,
              originalSemester: draft.originalSemester,
              originalSection: draft.originalSection,
            }
            : {}),
        });
      } else {
        await createCrExam(input);
      }
      setDraft(null);
      await load();
      props.onChanged();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save exam');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (exam: StudentHubExam) => {
    if (!target) return;
    if (!(await confirmDialog(`Delete the ${exam.courseCode} exam on ${exam.date}? This changes the datesheet for the whole section.`, { title: 'Delete exam', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await deleteCrExam({
        program: target.program, semester: target.semester, section: target.section,
        courseCode: exam.courseCode, date: exam.date,
      });
      await load();
      props.onChanged();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Unable to delete exam');
    }
  };

  const todayDate = pktToday();
  // Dropped labels only make sense for the user's own section.
  const profile = props.profileTarget;
  const isOwnSection = Boolean(target && profile.program && profile.semester
    && target.program === profile.program && target.semester === profile.semester
    && target.section === (profile.section ?? String(profile.semester)));
  const droppedSet = new Set(isOwnSection
    ? (props.droppedCourseCodes ?? []).map((code) => code.toUpperCase()) : []);
  const droppedExamCount = exams.filter((exam) => droppedSet.has(exam.courseCode.toUpperCase())).length;
  const examKey = (exam: StudentHubExam) => `${exam.date}T${exam.startTime}`;
  const upcomingExams = exams.filter((exam) => exam.date >= todayDate)
    .sort((a, b) => examKey(a).localeCompare(examKey(b)));
  const pastExams = exams.filter((exam) => exam.date < todayDate)
    .sort((a, b) => examKey(b).localeCompare(examKey(a)));
  const examEntry = (exam: StudentHubExam, past: boolean) => (
    <div key={`${exam.courseCode}-${exam.date}`} className={`flex items-center gap-2 rounded-xl border border-[#e6e8e3] bg-white px-3 py-2.5 ${past ? 'opacity-50' : ''}`}>
      <div className="w-[76px] shrink-0 text-xs font-semibold text-[#16336d]">
        {new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${exam.date}T00:00:00`))}
        <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">
          {formatStudentHubTime(exam.startTime)} – {formatStudentHubTime(exam.endTime)}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#172235]">
          <span className="min-w-0 truncate">{exam.courseCode} · {exam.courseTitle}</span>
          {droppedSet.has(exam.courseCode.toUpperCase()) && (
            <span className="shrink-0 rounded-full bg-[#eef0ec] px-1.5 py-0.5 text-[9px] font-bold text-[#667085]">Dropped</span>
          )}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-[#667085]">
          {exam.rooms.join(' / ')}{exam.teacher ? ` · ${exam.teacher}` : ''}
        </p>
      </div>
      <PencilButton
        label={`Edit ${exam.courseCode} exam`}
        onClick={() => target && setDraft({
          originalCourseCode: exam.courseCode, originalDate: exam.date,
          originalProgram: target.program, originalSemester: target.semester,
          originalSection: target.section,
          moveProgram: target.program, moveSemester: target.semester,
          moveSection: target.section,
          courseCode: exam.courseCode, courseName: exam.courseTitle, date: exam.date,
          start: exam.startTime, end: exam.endTime,
          rooms: exam.rooms.join(', '), teacher: exam.teacher,
        })}
      />
      <button
        type="button"
        aria-label={`Delete ${exam.courseCode} exam`}
        onClick={() => void remove(exam)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-50"
        style={{ minHeight: 0, minWidth: 0 }}
      >
        <Icon name="close" className="h-4 w-4" />
      </button>
    </div>
  );

  return (
    <PageShell title="Edit section exams" subtitle="Changes apply to the whole section" onBack={props.onBack}>
      <SectionPicker props={props} options={options} target={target} onChange={setKey} onOwnerChange={setOwnerTarget} />
      {error && !draft && <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2.5 text-xs text-red-800">{error}</p>}
      {draft && target && (
        <FormPopup title={draft.originalCourseCode ? 'Edit exam' : 'Add exam'} error={error} onClose={() => setDraft(null)}>
            <CourseSearchPicker
              autoFocus
              value={draft.courseCode}
              valueName={draft.courseName}
              onChange={(courseCode, courseName) => setDraft({ ...draft, courseCode, courseName })}
            />
            <label className={labelClass}>
              Date
              <input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} className={`${inputClass} mt-1.5`} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className={labelClass}>
                Start
                <input type="time" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} className={`${inputClass} mt-1.5`} />
              </label>
              <label className={labelClass}>
                End
                <input type="time" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })} className={`${inputClass} mt-1.5`} />
              </label>
            </div>
            <label className={labelClass}>
              Rooms (comma separated)
              <input value={draft.rooms} onChange={(event) => setDraft({ ...draft, rooms: event.target.value })} placeholder="e.g. 106, G-08" className={`${inputClass} mt-1.5`} />
            </label>
            <label className={labelClass}>
              Teacher
              <input value={draft.teacher} onChange={(event) => setDraft({ ...draft, teacher: event.target.value })} placeholder="Teacher name" className={`${inputClass} mt-1.5`} />
            </label>
            {draft.originalCourseCode && (
              props.isOwner ? (
                <div>
                  <p className={labelClass}>Section (change to move this exam)</p>
                  <div className="mt-1.5">
                    <OwnerSectionPicker
                      value={{ program: draft.moveProgram, semester: draft.moveSemester, section: draft.moveSection }}
                      onChange={(next) => setDraft({
                        ...draft,
                        moveProgram: next.program,
                        moveSemester: next.semester,
                        moveSection: next.section ?? String(next.semester),
                      })}
                    />
                  </div>
                </div>
              ) : options.length > 1 ? (
                <OverlayPicker
                  label="Section (change to move this exam)"
                  placeholder="Select section"
                  value={crSectionLabel({ program: draft.moveProgram, semester: draft.moveSemester, section: draft.moveSection })}
                  options={options.map((option) => ({ value: crSectionLabel(option), label: crSectionLabel(option) }))}
                  onChange={(label) => {
                    const next = options.find((option) => crSectionLabel(option) === label);
                    if (next) setDraft({ ...draft, moveProgram: next.program, moveSemester: next.semester, moveSection: next.section });
                  }}
                />
              ) : (
                <p className={labelClass}>
                  Section
                  <span className="mt-1.5 block text-sm font-semibold text-[#172235]">
                    {crSectionLabel({ program: draft.moveProgram, semester: draft.moveSemester, section: draft.moveSection })}
                  </span>
                </p>
              )
            )}
            <div className="flex gap-4">
              <button type="button" disabled={saving} onClick={() => void save()} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button type="button" onClick={() => setDraft(null)} className="text-sm font-semibold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
            </div>
        </FormPopup>
      )}
      {target && !draft && (
        <AddFab label="Add exam" onClick={() => setDraft({
          originalCourseCode: null, originalDate: null,
          originalProgram: null, originalSemester: null, originalSection: null,
          moveProgram: target.program, moveSemester: target.semester, moveSection: target.section,
          courseCode: '', courseName: '',
          date: pktToday(), start: '08:30', end: '11:30',
          rooms: '', teacher: '',
        })} />
      )}
      {!loading && exams.length > 0 && (
        <p className="mt-3 px-1 text-xs text-[#667085]">
          {exams.length} {exams.length === 1 ? 'exam' : 'exams'} for the whole section
          {droppedExamCount > 0
            ? ` · ${droppedExamCount} for a course you dropped, so Home shows ${exams.length - droppedExamCount}`
            : ''}
        </p>
      )}
      <div className="mt-3 space-y-2">
        {loading ? <Skeleton rows={4} /> : exams.length ? (
          <>
            {upcomingExams.map((exam) => examEntry(exam, false))}
            <PastSection count={pastExams.length} gapClass="gap-2">
              {pastExams.map((exam) => examEntry(exam, true))}
            </PastSection>
          </>
        ) : (
          <Card compact dense><EmptyState>No exams for this section yet.</EmptyState></Card>
        )}
      </div>
    </PageShell>
  );
}

interface DeadlineDraft {
  id: number | null;
  title: string;
  courseCode: string;
  courseName: string;
  tags: Array<{ title: string; color: string; group: string }>;
  date: string;
  time: string;
  place: string;
}

const DEADLINE_BASE_TAGS = [
  { title: 'Quiz', color: '#2563eb', group: 'Academic' },
  { title: 'Assignment', color: '#dc2626', group: 'Academic' },
  { title: 'Lab', color: '#d97706', group: 'Academic' },
];
const DEADLINE_PALETTE = ['#2563eb', '#dc2626', '#d97706', '#059669', '#7c3aed', '#db2777', '#0891b2', '#16336d'];

export function CrDeadlinesPage(props: PageProps) {
  const { options, target, setKey, setOwnerTarget } = useTarget(props);
  const [deadlines, setDeadlines] = useState<StudentHubTask[]>([]);
  const [sectionTags, setSectionTags] = useState<StudentHubTaskTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<DeadlineDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [newColor, setNewColor] = useState(DEADLINE_PALETTE[0]);
  const [manageTags, setManageTags] = useState(false);
  const [editTag, setEditTag] = useState<{ id?: number; title: string; color: string; baseTitle?: string } | null>(null);
  const targetKey = target ? crSectionLabel(target) : '';
  // Stale-load guard: switching section quickly must not let the
  // previous section's late response overwrite this section's list.
  const loadSeq = useRef(0);
  const todayDate = pktToday();

  const load = async () => {
    if (!target) { setLoading(false); return; }
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const data = await fetchCrDeadlines(target);
      if (seq !== loadSeq.current) return;
      setDeadlines(data.tasks);
      setSectionTags(data.tags);
      setError('');
    } catch (loadError) {
      if (seq === loadSeq.current) setError(loadError instanceof Error ? loadError.message : 'Unable to load section deadlines');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  };
  useEffect(() => { void load(); setDraft(null); }, [targetKey]);

  const tagOptions = [
    ...DEADLINE_BASE_TAGS.flatMap((base) => {
      const override = sectionTags.find((tag) => tag.baseTitle?.toLowerCase() === base.title.toLowerCase());
      if (override?.deleted) return [];
      return [{ id: override?.id, title: override?.title ?? base.title, color: override?.color ?? base.color, group: 'Academic', baseTitle: base.title }];
    }),
    ...sectionTags
      .filter((tag) => !tag.deleted && !tag.baseTitle)
      .map((tag) => ({ id: tag.id, title: tag.title, color: tag.color, group: 'Academic', baseTitle: undefined as string | undefined })),
  ];

  const toggleDraftTag = (tag: { title: string; color: string; group: string }) => {
    if (!draft) return;
    const has = draft.tags.some((item) => item.title.toLowerCase() === tag.title.toLowerCase());
    setDraft({
      ...draft,
      tags: has
        ? draft.tags.filter((item) => item.title.toLowerCase() !== tag.title.toLowerCase())
        : [...draft.tags, { title: tag.title, color: tag.color, group: tag.group }],
    });
  };

  const save = async () => {
    if (!target || !draft) return;
    if (!draft.title.trim() || !draft.date) {
      setError('Title and date required. Course is optional.');
      return;
    }
    setSaving(true);
    setError('');
    const body = {
      scope: 'section',
      kind: 'deadline',
      title: draft.title.trim(),
      tags: draft.tags,
      courseCode: draft.courseCode.trim().toUpperCase() || null,
      dueAt: new Date(`${draft.date}T${draft.time || '23:59'}`).toISOString(),
      place: draft.place.trim(),
      program: target.program,
      semester: target.semester,
      section: target.section,
    };
    try {
      if (draft.id) await updateStudentHubTask(draft.id, body);
      else await createStudentHubTask(body);
      setDraft(null);
      await load();
      props.onChanged();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save deadline');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (deadline: StudentHubTask) => {
    if (!(await confirmDialog(`Delete “${deadline.title}”? This removes the deadline for the whole section.`, { title: 'Delete deadline', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await deleteStudentHubTask(deadline.id);
      if (draft?.id === deadline.id) setDraft(null);
      await load();
      props.onChanged();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Unable to delete deadline');
    }
  };

  const createTag = async () => {
    if (!target || !newTag.trim()) return;
    try {
      await createStudentHubTaskTag({ scope: 'section', title: newTag.trim(), color: newColor, program: target.program, semester: target.semester, section: target.section });
      setNewTag('');
      await load();
      if (draft) setDraft({ ...draft, tags: [...draft.tags, { title: newTag.trim(), color: newColor, group: 'Academic' }] });
    } catch (tagError) {
      setError(tagError instanceof Error ? tagError.message : 'Unable to create tag');
    }
  };

  const saveTagEdit = async () => {
    if (!target || !editTag || !editTag.title.trim()) return;
    try {
      await updateStudentHubTaskTag({ id: editTag.id, scope: 'section', title: editTag.title.trim(), color: editTag.color, baseTitle: editTag.baseTitle, program: target.program, semester: target.semester, section: target.section });
      setEditTag(null);
      await load();
      props.onChanged();
    } catch (tagError) {
      setError(tagError instanceof Error ? tagError.message : 'Unable to edit tag');
    }
  };

  const removeTag = async (tag: { id?: number; title: string; color: string; baseTitle?: string }) => {
    if (!target) return;
    try {
      await deleteStudentHubTaskTag({ id: tag.id, scope: 'section', title: tag.title, color: tag.color, baseTitle: tag.baseTitle, program: target.program, semester: target.semester, section: target.section });
      if (editTag?.title === tag.title) setEditTag(null);
      await load();
      props.onChanged();
    } catch (tagError) {
      setError(tagError instanceof Error ? tagError.message : 'Unable to delete tag');
    }
  };

  const { upcoming, past } = crDeadlineGroups(deadlines);
  const entry = (deadline: StudentHubTask, isPast: boolean) => {
    const due = new Date(deadline.dueAt);
    return (
      <div key={deadline.id} className={isPast ? 'opacity-50' : ''}>
        <TaskEntry
          task={deadline}
          position="single"
          tagChip={deadlineTag(deadline)}
          onEdit={() => setDraft({
            id: deadline.id,
            title: deadline.title,
            courseCode: deadline.courseCode ?? '',
            courseName: '',
            tags: (deadline.tags?.length ? deadline.tags : deadline.tag ? [{ title: deadline.tag, color: deadline.tagColor, group: 'Academic' }] : [])
              .map((tag) => ({ title: tag.title, color: tag.color, group: tag.group ?? 'Academic' })),
            date: localDateString(due),
            time: `${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}`,
            place: deadline.place ?? '',
          })}
          onDelete={() => void remove(deadline)}
        />
        {(deadline.slotWarning || deadline.slot_warning) && (
          <p role="alert" className="mt-1 rounded-md bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-800">
            No matching class slot — check timetable
          </p>
        )}
      </div>
    );
  };

  return (
    <PageShell title="Section deadlines" subtitle="Quizzes, assignments and labs for the whole section" onBack={props.onBack}>
      <SectionPicker props={props} options={options} target={target} onChange={setKey} onOwnerChange={setOwnerTarget} />
      {error && !draft && <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2.5 text-xs text-red-800">{error}</p>}
      {draft && target && (
        <FormPopup title={draft.id ? 'Edit deadline' : 'Add deadline'} error={error} onClose={() => setDraft(null)}>
          <input data-autofocus value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Title, e.g. EW Assignment 4" className={inputClass} />
          <CourseSearchPicker
            label="Course (optional)"
            value={draft.courseCode}
            valueName={draft.courseName}
            onChange={(courseCode, courseName) => setDraft({ ...draft, courseCode, courseName })}
          />
          {draft.courseCode && (
            <button type="button" onClick={() => setDraft({ ...draft, courseCode: '', courseName: '' })} className="text-xs font-bold text-red-600" style={{ minHeight: 0 }}>
              Clear course
            </button>
          )}
          <div>
            <div className="flex items-center justify-between">
              <p className={labelClass}>Tag</p>
              <button type="button" onClick={() => setManageTags((v) => !v)} className="text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>
                {manageTags ? 'Hide tags' : 'Manage tags'}
              </button>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {tagOptions.map((tag) => {
                const selected = draft.tags.some((item) => item.title.toLowerCase() === tag.title.toLowerCase());
                return (
                  <button key={`${tag.baseTitle ?? ''}-${tag.id ?? tag.title}`} type="button" onClick={() => toggleDraftTag(tag)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${isColorlessTag(tag.color) ? 'tag-chip-colorless' : 'text-white'} ${selected ? 'ring-2 ring-[#16336d] ring-offset-1' : 'opacity-75'}`}
                    style={{ ...(isColorlessTag(tag.color) ? {} : { backgroundColor: tag.color }), minHeight: 0 }}>
                    {selected ? '✓ ' : ''}{tag.title}
                  </button>
                );
              })}
            </div>
            {manageTags && (
              <div className="mt-3 rounded-xl border border-[#e1e4df] p-3">
                <div className="space-y-1.5">
                  {tagOptions.map((tag) => (
                    <div key={`manage-${tag.baseTitle ?? ''}-${tag.id ?? tag.title}`} className="flex items-center gap-2">
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${isColorlessTag(tag.color) ? 'tag-chip-colorless' : 'text-white'}`} style={isColorlessTag(tag.color) ? undefined : { backgroundColor: tag.color }}>{tag.title}</span>
                      <button type="button" onClick={() => setEditTag({ id: tag.id, title: tag.title, color: tag.color, baseTitle: tag.baseTitle })} className="ml-auto text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>Edit</button>
                      <button type="button" onClick={() => void removeTag(tag)} className="text-xs font-bold text-red-600" style={{ minHeight: 0 }}>Delete</button>
                    </div>
                  ))}
                </div>
                {editTag && (
                  <div className="mt-3">
                    <input value={editTag.title} onChange={(event) => setEditTag({ ...editTag, title: event.target.value })} placeholder="Tag title" className={inputClass} />
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {DEADLINE_PALETTE.map((color) => (
                        <button key={color} type="button" aria-label={`Color ${color}`} onClick={() => setEditTag({ ...editTag, color })}
                          className={`h-8 w-8 rounded-full ${editTag.color === color ? 'ring-2 ring-[#16336d] ring-offset-2' : ''}`} style={{ backgroundColor: color, minHeight: 0, minWidth: 0 }} />
                      ))}
                      <button type="button" onClick={() => setEditTag(null)} className="ml-auto text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
                      <button type="button" onClick={() => void saveTagEdit()} className="text-sm font-bold text-green-600" style={{ minHeight: 0 }}>Save</button>
                    </div>
                  </div>
                )}
                <p className="mt-4 text-xs font-bold text-[#172235]">New tag</p>
                <input value={newTag} onChange={(event) => setNewTag(event.target.value)} placeholder="Tag title" className={`${inputClass} mt-1.5`} />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {DEADLINE_PALETTE.map((color) => (
                    <button key={color} type="button" aria-label={`Color ${color}`} onClick={() => setNewColor(color)}
                      className={`h-8 w-8 rounded-full ${newColor === color ? 'ring-2 ring-[#16336d] ring-offset-2' : ''}`} style={{ backgroundColor: color, minHeight: 0, minWidth: 0 }} />
                  ))}
                  <button type="button" onClick={() => void createTag()} className="ml-auto text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>Add tag</button>
                </div>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className={labelClass}>
              Date
              <input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} className={`${inputClass} mt-1.5`} />
            </label>
            <label className={labelClass}>
              Time
              <input type="time" value={draft.time} onChange={(event) => setDraft({ ...draft, time: event.target.value })} className={`${inputClass} mt-1.5`} />
            </label>
          </div>
          <label className={labelClass}>
            Note / place
            <input value={draft.place} onChange={(event) => setDraft({ ...draft, place: event.target.value })} placeholder="Portal / Class / MS Teams / Print" className={`${inputClass} mt-1.5`} />
          </label>
          <div className="flex gap-4">
            <button type="button" disabled={saving} onClick={() => void save()} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button type="button" onClick={() => setDraft(null)} className="text-sm font-semibold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
          </div>
        </FormPopup>
      )}
      {target && !draft && (
        <AddFab label="Add deadline" onClick={() => setDraft({ id: null, title: '', courseCode: '', courseName: '', tags: [], date: todayDate, time: '23:59', place: '' })} />
      )}
      <div className="mt-3 flex flex-col gap-[3px]">
        {loading ? <Skeleton rows={4} /> : deadlines.length ? (
          <>
            {upcoming.map((deadline) => entry(deadline, false))}
            <PastSection count={past.length} gapClass="gap-[3px]">
              {past.map((deadline) => entry(deadline, true))}
            </PastSection>
          </>
        ) : (
          <Card compact dense><EmptyState>No deadlines for this section yet.</EmptyState></Card>
        )}
      </div>
    </PageShell>
  );
}
