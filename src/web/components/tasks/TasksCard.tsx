import { useState, type ReactNode } from 'react';
import type { StudentHubTask } from '@/lib/studentHubApi';
import { deadlineTag, homeEntries, homeTaskEntries } from '@shared/deadlines';
import { diffDays, pktToday } from '@shared/studyPlan';
import { Card, Icon } from '../shared';
import { useTaskSettings } from './taskSettings';
import { getActiveAccountOwner } from '@/lib/activeAccount';

export function formatTaskWhen(task: StudentHubTask) {
  const due = new Date(task.dueAt); const now = new Date();
  const time = due.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  // Section deadlines are campus (PKT) dates; own tasks stay device-local.
  // Display time below stays device-local either way.
  const campus = task.scope === 'section';
  const diff = campus ? diffDays(pktToday(now), pktToday(due)) : Math.round((day(due) - day(now)) / 86400000);
  const date = diff <= 0 ? '' : diff === 1 ? 'Tomorrow'
    : campus
      ? new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${pktToday(due)}T12:00:00Z`))
      : due.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return [date, time, task.place].filter(Boolean).join(' · ');
}
/** Colorless tag: stored colour 'none' — chip only, neutral
 *  theme-matched grey, task background unchanged (Jim). */
export const COLORLESS_TAG = 'none';
export const isColorlessTag = (color?: string | null) => color === COLORLESS_TAG;
export type TaskGroupPosition = 'single' | 'first' | 'middle' | 'last';
export function taskGroupPosition(index: number, length: number): TaskGroupPosition {
  if (length <= 1) return 'single';
  if (index === 0) return 'first';
  if (index === length - 1) return 'last';
  return 'middle';
}
const GROUP_RADIUS: Record<TaskGroupPosition, string> = {
  single: 'var(--task-radius-outer)',
  first: 'var(--task-radius-outer) var(--task-radius-outer) var(--task-radius-inner) var(--task-radius-inner)',
  middle: 'var(--task-radius-inner)',
  last: 'var(--task-radius-inner) var(--task-radius-inner) var(--task-radius-outer) var(--task-radius-outer)',
};
export function TaskEntry({ task, courses, onToggle, onEdit, onDelete, position = 'single', tagChip, ownTask = false, dragHandle }: {
  task: StudentHubTask; courses?: Array<{ code: string; title?: string; name?: string }>;
  onToggle?: (t: StudentHubTask) => void;
  onEdit?: (t: StudentHubTask) => void; onDelete?: (t: StudentHubTask) => void;
  position?: TaskGroupPosition;
  /** Own Study/Personal task: circle left, tap entry edits, no buttons. */
  ownTask?: boolean;
  /** Reorder handle, shown below the tag on the right (own tasks). */
  dragHandle?: ReactNode;
  /** Chip text (the CR's tag) on the course/title line, immediately before the tick circle; omit for no chip. */
  tagChip?: string;
}) {
  const tags = task.tags?.length ? task.tags : task.tag ? [{ title: task.tag, color: task.tagColor, group: 'Academic' }] : [];
  const priority = tags.find((tag) => tag.group === 'Priority' || /^(high|mid|low)$/i.test(tag.title));
  const mainTag = tags.find((tag) => tag !== priority);
  const course = courses?.find((c) => c.code.toUpperCase() === task.courseCode?.toUpperCase());
  const courseName = course?.title ?? course?.name ?? task.courseCode ?? undefined;
  const circle = onToggle && (
    <button type="button" aria-label={task.scope === 'section' ? (task.done ? 'Mark not submitted' : 'Mark submitted') : task.done ? 'Mark not done' : 'Mark done'}
      onClick={(e) => { e.stopPropagation(); onToggle(task); }}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 ${task.done ? 'border-[#16336d] bg-[#16336d] text-white' : 'border-[#98a2b3] text-transparent'}`} style={{ minHeight: 36, minWidth: 36 }}>
      <Icon name="check" className="h-4 w-4" />
    </button>
  );
  const tintTag = mainTag && !isColorlessTag(mainTag.color) ? mainTag : undefined;
  const entryStyle = {
    backgroundColor: task.done
      ? `color-mix(in srgb, ${tintTag?.color ?? '#667085'} 3%, rgba(128,128,128,0.24))`
      : tintTag ? `color-mix(in srgb, ${tintTag.color} 16%, transparent)` : undefined,
    borderLeft: priority ? `4px solid ${task.done ? `color-mix(in srgb, ${priority.color} 35%, transparent)` : priority.color}` : '4px solid transparent',
    borderRadius: GROUP_RADIUS[position],
  };
  if (ownTask) {
    return (
      <div role={onEdit ? 'button' : undefined} tabIndex={onEdit ? 0 : undefined}
        aria-label={onEdit ? `Edit ${task.title}` : undefined}
        onClick={() => onEdit?.(task)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onEdit?.(task); } }}
        className="own-task-entry relative flex cursor-pointer items-start gap-2.5 overflow-hidden px-3 py-2.5"
        style={{ ...entryStyle, backgroundColor: undefined,
          backgroundImage: task.done
            ? `linear-gradient(rgba(128,128,128,0.24), rgba(128,128,128,0.24))`
            : tintTag ? `linear-gradient(color-mix(in srgb, ${tintTag.color} 16%, transparent), color-mix(in srgb, ${tintTag.color} 16%, transparent))` : undefined }}>
        <span className="pt-0.5">{circle}</span>
        <span className="min-w-0 flex-1">
          {courseName && <span className={`block break-words text-xs font-bold ${task.done ? 'opacity-55' : ''}`} style={{ color: '#d97706' }}>{courseName}</span>}
          <span className={`block break-words text-sm font-semibold text-[#172235] ${task.done ? 'line-through opacity-55' : ''}`}>{task.title}</span>
          <span className={`block break-words text-xs text-[#667085] ${task.done ? 'opacity-60' : ''}`}>{formatTaskWhen(task)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 self-stretch">
          {mainTag && <span className={`rounded-full px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wider ${isColorlessTag(mainTag.color) ? 'tag-chip-colorless' : 'text-white'} ${task.done ? 'opacity-55' : ''}`} style={isColorlessTag(mainTag.color) ? undefined : { backgroundColor: mainTag.color }}>{mainTag.title}</span>}
          {dragHandle}
        </span>
      </div>
    );
  }
  return (
    <div className="relative overflow-hidden px-3 py-2.5"
      style={{
        // Done: background itself fades (grey wash + weaker tag tint)
        // so scrimming separates done from pending at a glance, in
        // every theme/mode. Pending keeps the full tag tint.
        backgroundColor: task.done
          ? `color-mix(in srgb, ${tintTag?.color ?? '#667085'} 3%, rgba(128,128,128,0.24))`
          : tintTag ? `color-mix(in srgb, ${tintTag.color} 16%, transparent)` : undefined,
        borderLeft: priority ? `4px solid ${task.done ? `color-mix(in srgb, ${priority.color} 35%, transparent)` : priority.color}` : '4px solid transparent',
        borderRadius: GROUP_RADIUS[position],
      }}>
      {/* Top line: course (or title when no course) left, then chip
          immediately before the tick circle — circle stays top-right,
          never pushed down. Edit/delete sit beside them on this line. */}
      <span className="flex items-center gap-2">
        {courseName
          ? <span className={`min-w-0 flex-1 break-words text-xs font-bold ${task.done ? 'opacity-55' : ''}`} style={{ color: '#d97706' }}>{courseName}</span>
          : <span className={`min-w-0 flex-1 break-words text-sm font-semibold text-[#172235] ${task.done ? 'line-through opacity-55' : ''}`}>{task.title}</span>}
        {onEdit && <button type="button" aria-label={`Edit ${task.title}`} onClick={() => onEdit(task)} className="shrink-0 rounded-full px-2 text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>Edit</button>}
        {onDelete && <button type="button" aria-label={`Delete ${task.title}`} onClick={() => onDelete(task)} className="shrink-0 rounded-full px-1 text-red-600" style={{ minHeight: 0 }}><Icon name="close" className="h-4 w-4" /></button>}
        {tagChip && (
          <span className={`shrink-0 rounded-full px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wider ${isColorlessTag(mainTag?.color) ? 'tag-chip-colorless' : ''} ${task.done ? 'opacity-55' : ''}`}
            style={isColorlessTag(mainTag?.color) ? undefined : { backgroundColor: 'rgba(255,255,255,0.65)', color: mainTag?.color ?? '#9c3b2e' }}>
            {tagChip}
          </span>
        )}
        {onToggle && (
          <button type="button" aria-label={task.scope === 'section' ? (task.done ? 'Mark not submitted' : 'Mark submitted') : task.done ? 'Mark not done' : 'Mark done'} onClick={() => onToggle(task)}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 ${task.done ? 'border-[#16336d] bg-[#16336d] text-white' : 'border-[#98a2b3] text-transparent'}`} style={{ minHeight: 36, minWidth: 36 }}>
            <Icon name="check" className="h-4 w-4" />
          </button>
        )}
      </span>
      {courseName && <span className={`block break-words text-sm font-semibold text-[#172235] ${task.done ? 'line-through opacity-55' : ''}`}>{task.title}</span>}
      <span className={`block break-words text-xs text-[#667085] ${task.done ? 'opacity-60' : ''}`}>{formatTaskWhen(task)}</span>
    </div>
  );
}
export default function TasksCard({ tasks, courses, onOpen, onOpenTasks, onToggle, loadError = '' }: {
  tasks: StudentHubTask[]; courses?: Array<{ code: string; title?: string; name?: string }>; onOpen: () => void; onOpenTasks?: () => void; onToggle?: (t: StudentHubTask) => void; loadError?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const { settings } = useTaskSettings(getActiveAccountOwner());
  // Deadlines card: CR section deadlines only. Own tasks get
  // their own Tasks card below when Show on Home is on (Jim,
  // 16 Dec 2026) — today always, upcoming capped by the picker.
  const { next24, upcoming } = homeEntries(tasks, new Date());
  const own = settings.showOnHome
    ? homeTaskEntries(tasks, new Date(), settings.homeUpcomingCount)
    : { today: [], upcoming: [] };
  const collapsedUpcoming = upcoming.slice(0, 5);
  const shownUpcoming = expanded ? upcoming : collapsedUpcoming;
  const hasMore = upcoming.length > collapsedUpcoming.length;
  const hasAny = next24.length > 0 || upcoming.length > 0;
  const group = (label: string, list: StudentHubTask[], tone: string) => list.length > 0 && (
    <>
      <p className={`mt-3 text-[11px] font-extrabold uppercase tracking-wide ${tone}`}>{label}</p>
      <div className="mt-1.5 flex flex-col gap-[3px]">
        {list.map((t, i) => (
          <TaskEntry key={t.id} task={t} courses={courses} onToggle={onToggle}
            ownTask={t.scope === 'personal'}
            position={taskGroupPosition(i, list.length)}
            tagChip={t.scope === 'section' ? deadlineTag(t) : undefined} />
        ))}
      </div>
    </>
  );
  return (
    <>
    <Card compact dense className="mt-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-[#172235]">Deadlines</h2>
        {hasMore ? (
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)} className="inline-flex items-center gap-1 rounded-full px-2 text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>
            {expanded ? 'Show less' : 'See all'} <Icon name="chevron" className={`h-3.5 w-3.5 transition-transform ${expanded ? '-rotate-90' : 'rotate-90'}`} />
          </button>
        ) : (
          <button type="button" onClick={onOpen} className="inline-flex items-center gap-1 rounded-full px-2 text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>
            Calendar <Icon name="chevron" className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {hasAny ? <>
        {group('Next 24 hours', next24, 'text-red-700')}
        {group('Upcoming', shownUpcoming, 'text-[#667085]')}
      </> : loadError
        ? <p role="alert" className="mt-2 text-xs font-semibold text-red-700">Deadlines could not be loaded — this is not an all-clear.</p>
        : <p className="mt-2 text-xs text-[#667085]">No deadlines in the next 24 hours.</p>}
    </Card>
    {settings.showOnHome && (own.today.length > 0 || own.upcoming.length > 0) && (
      <Card compact dense className="mt-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#172235]">Tasks</h2>
          {onOpenTasks && (
            <button type="button" onClick={onOpenTasks} className="inline-flex items-center gap-1 rounded-full px-2 text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>
              All tasks <Icon name="chevron" className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {own.today.length || own.upcoming.length ? <>
          {group('Today', own.today, 'text-red-700')}
          {group('Upcoming', own.upcoming, 'text-[#667085]')}
        </> : null}
      </Card>
    )}
    </>
  );
}
