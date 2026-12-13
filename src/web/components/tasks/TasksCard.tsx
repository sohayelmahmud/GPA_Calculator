import type { StudentHubTask } from '@/lib/studentHubApi';
import { Card, Icon } from '../shared';

export function isTodayTask(task: StudentHubTask) {
  const due = new Date(task.dueAt); const now = new Date();
  return due.getTime() <= new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
}
export function taskGroups(tasks: StudentHubTask[]) {
  const open = tasks.filter((t) => !t.done).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return { today: open.filter(isTodayTask), upcoming: open.filter((t) => !isTodayTask(t)), done: tasks.filter((t) => t.done) };
}
export function formatTaskWhen(task: StudentHubTask) {
  const due = new Date(task.dueAt); const now = new Date();
  const time = due.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(due) - day(now)) / 86400000);
  const date = diff <= 0 ? '' : diff === 1 ? 'Tomorrow' : due.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return [date, time, task.place].filter(Boolean).join(' · ');
}
export function TaskEntry({ task, onToggle, onEdit, onDelete }: {
  task: StudentHubTask; onToggle?: (t: StudentHubTask) => void;
  onEdit?: (t: StudentHubTask) => void; onDelete?: (t: StudentHubTask) => void;
}) {
  return (
    <div className="flex items-start gap-2 py-1.5">
      <span className="mt-0.5 flex max-w-[45%] shrink-0 flex-wrap gap-1">
        {(task.tags?.length ? task.tags : task.tag ? [{ title: task.tag, color: task.tagColor }] : []).map((tag) => (
          <span key={tag.title} className="rounded-full px-2 py-0.5 text-[10px] font-bold text-white" style={{ backgroundColor: tag.color }}>{tag.title}</span>
        ))}
        {task.courseCode && <span className="rounded-full bg-[#16336d] px-2 py-0.5 text-[10px] font-bold text-white">{task.courseCode}</span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-semibold text-[#172235] ${task.done ? 'line-through opacity-55' : ''}`}>{task.title}</span>
        <span className="block truncate text-xs text-[#667085]">{formatTaskWhen(task)}</span>
      </span>
      {onEdit && <button type="button" aria-label={`Edit ${task.title}`} onClick={() => onEdit(task)} className="shrink-0 rounded-full px-2 text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>Edit</button>}
      {onDelete && <button type="button" aria-label={`Delete ${task.title}`} onClick={() => onDelete(task)} className="shrink-0 rounded-full px-1 text-red-600" style={{ minHeight: 0 }}><Icon name="close" className="h-4 w-4" /></button>}
      {onToggle && (
        <button type="button" aria-label={task.done ? 'Mark not done' : 'Mark done'} onClick={() => onToggle(task)}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${task.done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-[#98a2b3] text-transparent'}`} style={{ minHeight: 0, minWidth: 0 }}>
          <Icon name="check" className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
function Portion({ title, tasks, onToggle }: { title: string; tasks: StudentHubTask[]; onToggle?: (t: StudentHubTask) => void }) {
  const { today, upcoming } = taskGroups(tasks);
  if (!today.length && !upcoming.length) return null;
  return (
    <div className="mt-3 border-t border-[#eef0ec] pt-3 first:mt-2 first:border-0 first:pt-0">
      <h3 className="text-sm font-bold text-[#172235]">{title}</h3>
      {today.length > 0 && <>
        <p className="mt-2 text-[11px] font-extrabold uppercase tracking-wide text-red-700">Today</p>
        {today.map((t) => <TaskEntry key={t.id} task={t} onToggle={onToggle} />)}
      </>}
      {upcoming.length > 0 && <>
        <p className="mt-2 text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">Upcoming</p>
        {upcoming.slice(0, 3).map((t) => <TaskEntry key={t.id} task={t} onToggle={onToggle} />)}
      </>}
    </div>
  );
}
export default function TasksCard({ tasks, onOpen, onToggle }: {
  tasks: StudentHubTask[]; onOpen: () => void; onToggle?: (t: StudentHubTask) => void;
}) {
  const section = tasks.filter((t) => t.scope === 'section');
  const personal = tasks.filter((t) => t.scope === 'personal');
  const sectionToday = taskGroups(section).today.length > 0;
  const personalToday = taskGroups(personal).today.length > 0;
  const portions = personalToday && !sectionToday
    ? [{ title: 'Personal', tasks: personal }, { title: 'Quizzes & Assignments', tasks: section }]
    : [{ title: 'Quizzes & Assignments', tasks: section }, { title: 'Personal', tasks: personal }];
  const hasOpen = tasks.some((t) => !t.done);
  return (
    <Card compact dense className="mt-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-[#172235]">Deadlines</h2>
        <button type="button" onClick={onOpen} className="inline-flex items-center gap-1 rounded-full px-2 text-xs font-bold text-[#16336d]" style={{ minHeight: 0 }}>
          See all <Icon name="chevron" className="h-3.5 w-3.5" />
        </button>
      </div>
      {hasOpen ? portions.map((p) => <Portion key={p.title} {...p} onToggle={onToggle} />)
        : <p className="mt-2 text-xs text-[#667085]">No deadlines yet. Tap See all to add personal tasks.</p>}
    </Card>
  );
}
