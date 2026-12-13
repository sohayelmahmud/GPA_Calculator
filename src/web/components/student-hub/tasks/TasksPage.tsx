import { useState } from 'react';
import type { StudentHubTask, StudentHubTaskTag } from '@/lib/studentHubApi';
import { Card } from '../shared';
import { TaskEntry, taskGroups } from './TasksCard';

const DEFAULT_TAGS = [
  { title: 'Quiz', color: '#1e40af' }, { title: 'Assignment', color: '#991b1b' }, { title: 'Lab', color: '#92400e' },
];
type Draft = { scope: 'section' | 'personal'; title: string; tag: string; tagColor: string; dueAt: string; place: string };
const emptyDraft = (scope: Draft['scope']): Draft => ({ scope, title: '', tag: 'Assignment', tagColor: '#991b1b', dueAt: '', place: '' });

export default function TasksPage({ tasks, tags, isAdmin, canUse, onToggle, onSave, onDelete, onCreateTag }: {
  tasks: StudentHubTask[]; tags: StudentHubTaskTag[]; isAdmin: boolean; canUse: boolean;
  onToggle: (t: StudentHubTask) => Promise<void>;
  onSave: (draft: Draft, editing: StudentHubTask | null) => Promise<void>;
  onDelete: (t: StudentHubTask) => Promise<void>;
  onCreateTag: (scope: Draft['scope'], title: string, color: string) => Promise<void>;
}) {
  const [view, setView] = useState<'section' | 'personal'>('section');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<StudentHubTask | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const visible = tasks.filter((t) => t.scope === view);
  const groups = taskGroups(visible);
  const tagOptions = [...DEFAULT_TAGS, ...tags.filter((t) => t.scope === view).map((t) => ({ title: t.title, color: t.color }))]
    .filter((t, i, all) => all.findIndex((x) => x.title.toLowerCase() === t.title.toLowerCase()) === i);
  const canAdd = canUse && (view === 'personal' || isAdmin);
  const startAdd = () => { setEditing(null); setDraft(emptyDraft(view)); setError(''); };
  const startEdit = (task: StudentHubTask) => {
    setEditing(task);
    setDraft({ scope: task.scope, title: task.title, tag: task.tag, tagColor: task.tagColor, dueAt: task.dueAt.slice(0, 16), place: task.place ?? '' });
    setError('');
  };
  const submit = async () => {
    if (!draft) return;
    if (!draft.title.trim() || !draft.dueAt) { setError('Title and date/time required.'); return; }
    setSaving(true); setError('');
    try {
      const known = tagOptions.some((t) => t.title.toLowerCase() === draft.tag.trim().toLowerCase());
      if (!known) await onCreateTag(draft.scope, draft.tag.trim(), draft.tagColor);
      await onSave({ ...draft, dueAt: new Date(draft.dueAt).toISOString() }, editing);
      setDraft(null); setEditing(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save task'); }
    finally { setSaving(false); }
  };
  const section = (label: string, list: StudentHubTask[], tone: string) => list.length > 0 && (
    <div className="mt-4">
      <p className={`text-[11px] font-extrabold uppercase tracking-wide ${tone}`}>{label}</p>
      <div className="divide-y divide-[#eef0ec]">
        {list.map((t) => <TaskEntry key={t.id} task={t} onToggle={(task) => void onToggle(task)}
          onEdit={view === 'personal' || isAdmin ? startEdit : undefined}
          onDelete={view === 'personal' || isAdmin ? (task) => void onDelete(task) : undefined} />)}
      </div>
    </div>
  );
  return (
    <div>
      <h1 className="text-2xl font-bold text-[#172235]">Tasks</h1>
      <p className="mt-1 text-sm text-[#667085]">Quizzes, assignments & personal deadlines</p>
      <div className="mt-4 flex items-center gap-2">
        {(['section', 'personal'] as const).map((scope) => (
          <button key={scope} type="button" onClick={() => { setView(scope); setDraft(null); }}
            className={`rounded-full px-4 py-2 text-sm font-bold ${view === scope ? 'bg-[#16336d] text-white' : 'bg-white text-[#344054]'}`} style={{ minHeight: 0 }}>
            {scope === 'section' ? 'Section' : 'Personal'}
          </button>
        ))}
        {canAdd && <button type="button" onClick={startAdd} className="ml-auto rounded-full bg-[#16336d] px-4 py-2 text-sm font-bold text-white" style={{ minHeight: 0 }}>+ Add</button>}
      </div>
      {!canUse && <Card compact dense className="mt-3"><p className="text-sm text-[#667085]">Sign in to see section deadlines and add personal tasks.</p></Card>}
      {view === 'section' && !isAdmin && canUse && <p className="mt-3 text-xs text-[#667085]">Section tasks are added by verified CR/owner. You can mark your own done.</p>}
      {draft && (
        <Card compact dense className="mt-3">
          <h2 className="text-sm font-bold text-[#172235]">{editing ? 'Edit task' : `Add ${draft.scope} task`}</h2>
          <div className="mt-3 space-y-3">
            <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Title, e.g. EW Assignment 4"
              className="w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
            <div className="flex flex-wrap gap-2">
              {tagOptions.map((tag) => (
                <button key={tag.title} type="button" onClick={() => setDraft({ ...draft, tag: tag.title, tagColor: tag.color })}
                  className={`rounded-full px-3 py-1.5 text-xs font-bold text-white ${draft.tag === tag.title ? 'ring-2 ring-[#16336d] ring-offset-2' : 'opacity-80'}`}
                  style={{ backgroundColor: tag.color, minHeight: 0 }}>{tag.title}</button>
              ))}
            </div>
            <div className="flex gap-2">
              <input value={draft.tag} onChange={(e) => setDraft({ ...draft, tag: e.target.value })} placeholder="Custom tag"
                className="min-w-0 flex-1 rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
              <input type="color" aria-label="Tag color" value={draft.tagColor} onChange={(e) => setDraft({ ...draft, tagColor: e.target.value })}
                className="h-11 w-14 shrink-0 rounded-xl border border-[#e1e4df] bg-white p-1" />
            </div>
            <input type="datetime-local" value={draft.dueAt} onChange={(e) => setDraft({ ...draft, dueAt: e.target.value })}
              className="w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
            <input value={draft.place} onChange={(e) => setDraft({ ...draft, place: e.target.value })} placeholder="Portal / Class / MS Teams / Print"
              className="w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
            {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
            <div className="flex gap-4">
              <button type="button" disabled={saving} onClick={() => void submit()} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>{saving ? 'Saving…' : 'Save'}</button>
              <button type="button" onClick={() => { setDraft(null); setEditing(null); }} className="text-sm font-semibold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
            </div>
          </div>
        </Card>
      )}
      <Card compact dense className="mt-3">
        {visible.length === 0
          ? <p className="py-4 text-center text-sm text-[#667085]">No {view} tasks yet.</p>
          : <>{section('Today', groups.today, 'text-red-700')}{section('Upcoming', groups.upcoming, 'text-[#667085]')}{section('Done', groups.done, 'text-emerald-700')}</>}
      </Card>
    </div>
  );
}
