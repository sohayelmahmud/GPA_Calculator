import { useEffect, useMemo, useRef, useState } from 'react';
import type { StudentHubTask, StudentHubTaskTag } from '@/lib/studentHubApi';
import { movedDueAt, ownTaskGroups, ownTaskKind, taskGroupName, taskGroupSlug } from '@shared/deadlines';
import { Card, Icon } from '../shared';
import { TaskEntry, taskGroupPosition } from './TasksCard';
import { confirmDialog } from '../shared/ConfirmDialog';
import BottomSheet from '../shared/BottomSheet';
import RightDrawer from '../shared/RightDrawer';
import ManageTagsPanel from './ManageTagsPanel';
import TaskForm from './TaskForm';
import MoveTaskSheet from './MoveTaskSheet';
import { loadCachedTaskSettings, useTaskSettings } from './taskSettings';
import type { TaskSwipeAction } from '@shared/preferences';
import { fetchPreferences, updatePreferences } from '@/lib/studentHubApi';
import { PRIORITY, dateStr, emptyDraft, pad, type Draft, type TaskTagSel, type TaskTarget } from './taskDraft';
import SwipeRow, { SWIPE_META } from './SwipeRow';
import { ListReorder, ReorderList } from './ReorderList';

export default function TasksPage({ tasks, tags, courses, canUse, onToggle, onSave, onDelete, onCreateTag, onUpdateTag, onDeleteTag }: {
  tasks: StudentHubTask[]; tags: StudentHubTaskTag[]; courses: Array<{ code: string; title: string }>;
  canUse: boolean;
  onToggle: (t: StudentHubTask) => Promise<void>;
  onSave: (draft: Draft & { dueAt: string }, editing: StudentHubTask | null) => Promise<void>;
  onDelete: (t: StudentHubTask) => Promise<void>;
  onCreateTag: (scope: 'personal', title: string, color: string, target: TaskTarget | null) => Promise<void>;
  onUpdateTag: (tag: { id?: number; scope: 'personal'; title: string; color: string; baseTitle?: string; target?: TaskTarget | null }) => Promise<void>;
  onDeleteTag: (tag: { id?: number; scope: 'personal'; title: string; color: string; baseTitle?: string; target?: TaskTarget | null }) => Promise<void>;
}) {
  const [view, setView] = useState<string>(() => loadCachedTaskSettings().defaultList);
  const viewTouched = useRef(false);
  const { settings, updateTaskSettings } = useTaskSettings(canUse, (loaded) => {
    // Account default list applies on load, unless the user has
    // already tapped a list tab this visit.
    if (!viewTouched.current) setView(loaded.defaultList);
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [homePickerOpen, setHomePickerOpen] = useState(false);
  // Default list sits leftmost in the tab row. Set instantly when
  // settings close (Jim, 16 Dec 2026); starts from the cached
  // default so the row opens that way too.
  const [pinnedDefault, setPinnedDefault] = useState<string>(() => loadCachedTaskSettings().defaultList);
  const [settingsPanel, setSettingsPanel] = useState<'lists' | 'tags' | 'default' | 'home' | 'swipeLeft' | 'swipeRight' | null>(null);
  // Add/rename list opens inline inside settings, same constant
  // design as Add Tag (Jim, 16 Dec 2026) — no centre popup.
  // One form at a time: New and Edit never stay open together.
  const [listForm, setListForm] = useState<'new' | 'edit' | null>(null);
  const [listName, setListName] = useState('');
  const [editListName, setEditListName] = useState<string | null>(null);
  const [customGroups, setCustomGroups] = useState<string[]>(() => {
    try { const v = JSON.parse(localStorage.getItem('studenthub_task_groups_v1') ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
    catch { return []; }
  });
  useEffect(() => {
    if (!canUse) return;
    let cancelled = false;
    fetchPreferences().then((prefs) => {
      if (cancelled || !prefs) return;
      if (prefs.taskGroups) {
        setCustomGroups(prefs.taskGroups);
        try { localStorage.setItem('studenthub_task_groups_v1', JSON.stringify(prefs.taskGroups)); } catch { /* cache only */ }
      }
      if (prefs.taskOrder) {
        setTaskOrder(prefs.taskOrder);
        try { localStorage.setItem('studenthub_task_order_v1', JSON.stringify(prefs.taskOrder)); } catch { /* cache only */ }
      }
    }).catch(() => { /* local groups/order stay */ });
    return () => { cancelled = true; };
  }, [canUse]);
  // Personal is the only built-in group. Custom groups come from
  // preferences; any group already holding tasks (e.g. existing
  // Study tasks) shows too, so nothing becomes unreachable.
  const groupTabs = useMemo(() => {
    const tabs = [{ slug: 'personal', name: 'Personal' }];
    const seen = new Set(['personal']);
    for (const name of customGroups) {
      const slug = taskGroupSlug(name);
      if (slug && !seen.has(slug)) { seen.add(slug); tabs.push({ slug, name }); }
    }
    for (const t of tasks) {
      if (t.scope !== 'personal') continue;
      const slug = ownTaskKind(t);
      if (!seen.has(slug)) { seen.add(slug); tabs.push({ slug, name: taskGroupName(slug) }); }
    }
    return tabs;
  }, [customGroups, tasks]);
  const openNewList = () => {
    setEditListName(null); setListName(''); setListForm('new');
    setSettingsPanel('lists'); setSettingsOpen(true);
  };
  const createGroup = () => {
    const clean = listName.trim().replace(/\s+/g, ' ').slice(0, 24);
    const slug = taskGroupSlug(clean);
    if (!clean || !slug || slug === 'personal' || slug === 'deadline') return;
    setListForm(null); setListName('');
    if (!groupTabs.some((g) => g.slug === slug)) {
      const next = [...customGroups, clean].slice(0, 10);
      setCustomGroups(next);
      try { localStorage.setItem('studenthub_task_groups_v1', JSON.stringify(next)); } catch { /* cache only */ }
      if (canUse) void updatePreferences({ taskGroups: next }).catch(() => { /* local copy kept */ });
    }
    viewTouched.current = true; setView(slug); setDraft(null);
  };
  const persistGroups = (next: string[]) => {
    const clean = next.slice(0, 10);
    setCustomGroups(clean);
    try { localStorage.setItem('studenthub_task_groups_v1', JSON.stringify(clean)); } catch { /* cache only */ }
    if (canUse) void updatePreferences({ taskGroups: clean }).catch(() => { /* local copy kept */ });
  };
  // Custom lists as shown (preferences + any list already holding
  // tasks, e.g. legacy Study). Managing one materializes the
  // whole set into preferences so order/names stick.
  const customNames = groupTabs.slice(1).map((g) => g.name);
  const displayTabs = useMemo(() => {
    const i = groupTabs.findIndex((g) => g.slug === pinnedDefault);
    return i > 0 ? [groupTabs[i], ...groupTabs.filter((_, j) => j !== i)] : groupTabs;
  }, [groupTabs, pinnedDefault]);
  const retagTask = (task: StudentHubTask, kind: string) => {
    const due = new Date(task.dueAt);
    const draft: Draft = {
      scope: 'personal', kind, title: task.title,
      tags: (task.tags?.length ? task.tags : task.tag ? [{ title: task.tag, color: task.tagColor, group: 'Personal' }] : []).map((t) => ({ title: t.title, color: t.color, group: t.group ?? 'Personal' })),
      courseCode: task.courseCode ?? '', date: dateStr(due), time: `${pad(due.getHours())}:${pad(due.getMinutes())}`,
      place: task.place ?? '', target: null
    };
    void onSave({ ...draft, dueAt: task.dueAt }, task);
  };
  const renameGroup = () => {
    if (!editListName) return;
    const name = editListName;
    const oldSlug = taskGroupSlug(name);
    const clean = listName.trim().replace(/\s+/g, ' ').slice(0, 24);
    const slug = taskGroupSlug(clean);
    if (!clean || !slug || slug === 'personal' || slug === 'deadline') return;
    if (slug !== oldSlug && groupTabs.some((g) => g.slug === slug)) return;
    setListForm(null); setEditListName(null); setListName('');
    persistGroups(customNames.map((n) => (n === name ? clean : n)));
    if (slug !== oldSlug) {
      for (const t of tasks) if (t.scope === 'personal' && ownTaskKind(t) === oldSlug) retagTask(t, slug);
      if (view === oldSlug) setView(slug);
    }
  };
  const deleteGroup = async (name: string) => {
    const slug = taskGroupSlug(name);
    const held = tasks.filter((t) => t.scope === 'personal' && ownTaskKind(t) === slug);
    const ok = await confirmDialog(
      held.length ? `Delete list "${name}"? Its ${held.length} task${held.length === 1 ? '' : 's'} move to Personal.` : `Delete list "${name}"?`,
      { danger: true, confirmLabel: 'Delete' });
    if (!ok) return;
    for (const t of held) retagTask(t, 'personal');
    persistGroups(customNames.filter((n) => n !== name));
    if (view === slug) setView('personal');
  };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<StudentHubTask | null>(null);
  const [error, setError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [taskOrder, setTaskOrder] = useState<number[]>(() => {
    try { const v = JSON.parse(localStorage.getItem('studenthub_task_order_v1') ?? '[]'); return Array.isArray(v) ? v.filter((x) => Number.isInteger(x)) : []; }
    catch { return []; }
  });
  const tabRowRef = useRef<HTMLDivElement>(null);
  // Keep the active list tab visible in the scrolling row (e.g.
  // a list just created from the manage sheet sits at the end).
  useEffect(() => {
    tabRowRef.current?.querySelector('[data-active]')?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
  }, [view, groupTabs.length]);
  const closeSettings = () => {
    setSettingsOpen(false); setSettingsPanel(null); setHomePickerOpen(false); setListForm(null); setEditListName(null); setListName('');
    // Default list moves to the leftmost tab instantly on closing
    // settings, and becomes the current view (Jim, 16 Dec 2026).
    const slug = settings.defaultList;
    setPinnedDefault(slug);
    viewTouched.current = true; setView(slug); setDraft(null);
    if (slug !== 'personal') {
      const name = customNames.find((n) => taskGroupSlug(n) === slug);
      if (name && customNames[0] !== name) {
        persistGroups([name, ...customNames.filter((n) => n !== name)]);
      }
    }
    requestAnimationFrame(() => {
      if (tabRowRef.current) tabRowRef.current.scrollLeft = 0;
    });
  };
  const [move, setMove] = useState<{ task: StudentHubTask; date: string } | null>(null);
  const [overdueOpen, setOverdueOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  // Own tasks only. Section deadlines live on Calendar/Home and are
  // managed from the CR profile card, never here.
  const visible = tasks.filter((t) => t.scope === 'personal' && ownTaskKind(t) === view);
  const groups = ownTaskGroups(visible, new Date(), taskOrder);
  const canAdd = canUse;
  const custom: TaskTagSel[] = tags.filter((t) => t.scope === 'personal' && !t.deleted && !t.baseTitle)
    .filter((t) => !PRIORITY.some((d) => d.title.toLowerCase() === t.title.toLowerCase()))
    .map((t) => ({ id: t.id, title: t.title, color: t.color, group: 'Personal', program: t.program, semester: t.semester, section: t.section }));
  const tagGroups = [
    { name: 'Priority', options: PRIORITY },
    { name: 'Personal', options: custom },
  ];
  const editableTags: TaskTagSel[] = custom;
  const startAdd = () => {
    // + always opens a completely blank new form, never the last
    // edited/closed draft.
    setEditing(null); setDraft(emptyDraft(view));
    setFormKey((k) => k + 1);
    setFormOpen(true); setError('');
  };
  const closeForm = () => { setFormOpen(false); setDraft(null); setEditing(null); };
  const startEdit = (task: StudentHubTask) => {
    const due = new Date(task.dueAt);
    setEditing(task);
    setDraft({
      scope: 'personal', kind: ownTaskKind(task), title: task.title,
      tags: (task.tags?.length ? task.tags : task.tag ? [{ title: task.tag, color: task.tagColor, group: 'Personal' }] : []).map((t) => ({ title: t.title, color: t.color, group: t.group ?? 'Personal' })),
      courseCode: task.courseCode ?? '', date: dateStr(due), time: `${pad(due.getHours())}:${pad(due.getMinutes())}`, place: task.place ?? '',
      target: null
    });
    setError(''); setFormKey((k) => k + 1); setFormOpen(true);
  };
  const toggleTag = (tag: TaskTagSel) => {
    if (!draft) return;
    const has = draft.tags.some((t) => t.title.toLowerCase() === tag.title.toLowerCase());
    let next = has ? draft.tags.filter((t) => t.title.toLowerCase() !== tag.title.toLowerCase()) : [...draft.tags, tag];
    if (tag.group === 'Priority' && !has) next = [...draft.tags.filter((t) => t.group !== 'Priority'), tag];
    setDraft({ ...draft, tags: next });
  };
  const submit = async () => {
    if (!draft) return;
    if (!draft.title.trim() || !draft.date) { setError('Title and date required.'); return; }
    setSaving(true); setError('');
    try {
      await onSave({ ...draft, dueAt: new Date(`${draft.date}T${draft.time || '23:59'}`).toISOString() }, editing);
      setDraft(null); setEditing(null); setFormOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save task'); }
    finally { setSaving(false); }
  };
  const moveTask = (task: StudentHubTask, dateKey: string) => {
    const dueAt = movedDueAt(task.dueAt, dateKey);
    if (!dueAt) return;
    const due = new Date(dueAt);
    const draft: Draft = {
      scope: 'personal', kind: ownTaskKind(task), title: task.title,
      tags: (task.tags?.length ? task.tags : task.tag ? [{ title: task.tag, color: task.tagColor, group: 'Personal' }] : []).map((t) => ({ title: t.title, color: t.color, group: t.group ?? 'Personal' })),
      courseCode: task.courseCode ?? '', date: dateStr(due), time: `${pad(due.getHours())}:${pad(due.getMinutes())}`,
      place: task.place ?? '', target: null
    };
    void onSave({ ...draft, dueAt }, task);
  };
  // Tomorrow was commented out when Move replaced it, then
  // brought back as a configurable swipe action (Jim, 16 Dec
  // 2026) — commenting instead of deleting paid off.
  const rescheduleTomorrow = (task: StudentHubTask) => {
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    moveTask(task, dateStr(tomorrow));
  };
  const swipeHandler = (action: TaskSwipeAction, task: StudentHubTask) => {
    if (action === 'delete') return () => void deleteWithConfirm(task);
    if (task.done) return undefined; // done: delete only
    if (action === 'move') return () => openMove(task);
    if (action === 'tomorrow') return () => rescheduleTomorrow(task);
    return undefined;
  };
  const openMove = (task: StudentHubTask) => {
    const due = new Date(task.dueAt);
    setMove({ task, date: dateStr(due) });
  };
  const deleteWithConfirm = async (task: StudentHubTask) => {
    if (!(await confirmDialog(`Delete "${task.title}"?`, { danger: true, confirmLabel: 'Delete' }))) return false;
    void onDelete(task);
    return true;
  };
  const persistOrder = (ids: number[]) => {
    // Merge this list's new order into the saved order, keeping
    // other lists' positions; unknown ids append in list order.
    const idSet = new Set(ids);
    const next: number[] = [];
    let k = 0;
    for (const id of taskOrder) next.push(idSet.has(id) ? ids[k++] : id);
    while (k < ids.length) next.push(ids[k++]);
    const clean = [...new Set(next)].slice(0, 500);
    setTaskOrder(clean);
    try { localStorage.setItem('studenthub_task_order_v1', JSON.stringify(clean)); } catch { /* cache only */ }
    if (canUse) void updatePreferences({ taskOrder: clean }).catch(() => { /* local copy kept */ });
  };
  const list = (items: StudentHubTask[]) => (
    <ReorderList items={items} onReorder={persistOrder}
      render={(t, i, length, drag) => (
        <SwipeRow key={t.id} position={taskGroupPosition(i, length)}
          lifted={drag.lifted} shift={drag.shift} showHandle={length > 1}
          swipeLeft={t.done && settings.swipeLeft !== 'delete' ? 'none' : settings.swipeLeft}
          swipeRight={t.done && settings.swipeRight !== 'delete' ? 'none' : settings.swipeRight}
          onSwipeRight={swipeHandler(settings.swipeRight, t)}
          onSwipeLeft={swipeHandler(settings.swipeLeft, t)}
          onHoldStart={drag.onHoldStart} onDragMove={drag.onDragMove} onDragEnd={drag.onDragEnd}
          rowRef={drag.rowRef}>
          {(dragHandle) => (
            <TaskEntry task={t} courses={courses} ownTask position={taskGroupPosition(i, length)}
              dragHandle={dragHandle}
              onToggle={(task) => void onToggle(task)} onEdit={startEdit} />
          )}
        </SwipeRow>
      )} />
  );
  const heading = (label: string, tone = 'text-[#667085]') => (
    <p className={`text-[11px] font-extrabold uppercase tracking-wide ${tone}`}>{label}</p>
  );
  // Overdue / Done: each its own thin collapsed card, expanding in place.
  const collapsed = (label: string, items: StudentHubTask[], open: boolean, setOpen: (v: boolean) => void) => items.length > 0 && (
    <Card compact dense className="mt-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between py-0.5 text-left" style={{ minHeight: 0 }}>
        <span className="text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">{label} ({items.length})</span>
        <Icon name="chevron" className={`h-4 w-4 text-[#667085] transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      {open && <div className="mt-2">{list(items)}</div>}
    </Card>
  );
  const todayList = [...groups.today, ...groups.todayDone];
  const dateLabel = (items: StudentHubTask[]) => {
    const byDay = new Map<string, StudentHubTask[]>();
    for (const t of items) { const k = dateStr(new Date(t.dueAt)); byDay.set(k, [...(byDay.get(k) ?? []), t]); }
    return [...byDay.entries()].map(([day, dayItems]) => (
      <div key={day} className="mt-3 first:mt-2">
        <p className="mb-1.5 flex items-center gap-2 text-xs font-bold text-[#667085]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[#98a2b3]" />
          {day === dateStr(new Date()) ? 'Today' : new Date(`${day}T12:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
        </p>
        {list(dayItems)}
      </div>
    ));
  };
  return (
    <div className="pb-24">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#172235]">Tasks</h1>
        </div>
        {/* Task settings: three horizontal lines, top-right, same
            design/colour as the old tag button (Jim, 16 Dec 2026).
            Manage lists + tags live inside the drawer now, so the
            tag icon and the lists three-dot button are gone. */}
        <button type="button" aria-label="Task settings" onClick={() => { setSettingsPanel(null); setSettingsOpen(true); }}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d]" style={{ minHeight: 0, minWidth: 0 }}>
          <Icon name="grip" className="h-5 w-5" />
        </button>
      </div>
      <div className="mt-4 flex items-center gap-2">
        {/* One scrolling row: list tabs, then + List always last. */}
        <div ref={tabRowRef} className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {displayTabs.map((group) => (
            <button key={group.slug} type="button" data-active={view === group.slug || undefined} onClick={() => { viewTouched.current = true; setView(group.slug); setDraft(null); }}
              className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm font-bold ${view === group.slug ? 'bg-[#16336d] text-white' : 'bg-white text-[#344054]'}`} style={{ minHeight: 0 }}>
              {group.name}
            </button>
          ))}
          <button type="button" onClick={openNewList}
            className="shrink-0 whitespace-nowrap rounded-full border border-dashed border-[#98a2b3] px-4 py-2 text-sm font-bold text-[#475467]" style={{ minHeight: 0 }}>
            + List
          </button>
        </div>
      </div>
      {settingsOpen && (
        <RightDrawer label="Task settings" onClose={closeSettings}>
          <h2 className="text-base font-bold text-[#172235]">Task settings</h2>
          <div className="mt-2">
            <button type="button" aria-expanded={settingsPanel === 'lists'}
              onClick={() => setSettingsPanel(settingsPanel === 'lists' ? null : 'lists')}
              className="flex w-full items-center justify-between border-b border-[#e7e8e3] py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
              Manage lists <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === 'lists' ? '-rotate-90' : 'rotate-90'}`} />
            </button>
            {settingsPanel === 'lists' && (
              <div className="border-b border-[#e7e8e3] pb-3">
                {/* Same constant style as Tags (Jim, 16 Dec 2026):
                    entries start straight under the headline, no
                    entry separators, add button full-width at the
                    bottom like + New. */}
                <div className="flex items-center gap-2.5 py-2.5">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">Personal</span>
                  <span className="text-xs font-semibold text-[#98a2b3]">Default</span>
                </div>
                {customNames.length === 0
                  ? <p className="py-2 text-xs text-[#98a2b3]">No custom lists yet.</p>
                  : <ListReorder names={customNames} onReorder={persistGroups}
                    render={(name, drag) => (
                      <div className="flex items-center gap-1 py-1">
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{name}</span>
                        <button type="button" aria-label={`Rename ${name}`} title="Rename"
                          onClick={() => { setEditListName(name); setListName(name); setListForm('edit'); }}
                          className="flex h-9 w-9 items-center justify-center rounded-full text-[#16336d]" style={{ minHeight: 0, minWidth: 0 }}>
                          <Icon name="pencil" className="h-5 w-5" />
                        </button>
                        <button type="button" aria-label={`Delete ${name}`} title="Delete"
                          onClick={() => void deleteGroup(name)}
                          className="flex h-9 w-9 items-center justify-center rounded-full text-red-600" style={{ minHeight: 0, minWidth: 0 }}>
                          <Icon name="trash" className="h-5 w-5" />
                        </button>
                        <button type="button" aria-label={`Drag ${name} to reorder`} {...drag.handleProps}
                          className={`flex h-9 w-9 cursor-grab items-center justify-center rounded-full text-[#98a2b3] ${drag.lifted ? 'cursor-grabbing text-[#16336d]' : ''}`}>
                          <Icon name="grip" className="h-5 w-5" />
                        </button>
                      </div>
                    )} />}
                {listForm ? (
                  <div className="mt-3">
                    <p className="text-sm font-bold text-[#172235]">{listForm === 'edit' ? 'Edit' : 'New'}</p>
                    <input autoFocus value={listName} onChange={(e) => setListName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (listForm === 'edit') renameGroup(); else createGroup(); } }}
                      placeholder="List name, e.g. Study" maxLength={24}
                      className="mt-2 w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
                    <div className="mt-2.5 flex items-center justify-end gap-2">
                      <button type="button" onClick={() => { setListForm(null); setEditListName(null); setListName(''); }}
                        className="rounded-xl px-4 py-2 text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
                      <button type="button" onClick={() => { if (listForm === 'edit') renameGroup(); else createGroup(); }}
                        className="rounded-xl bg-[#16336d] px-4 py-2 text-sm font-bold text-white" style={{ minHeight: 0 }}>{listForm === 'edit' ? 'Save' : 'Add'}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={openNewList}
                    className="mt-3 w-full rounded-xl bg-[#16336d] px-4 py-2.5 text-sm font-bold text-white" style={{ minHeight: 0 }}>
                    + List
                  </button>
                )}
              </div>
            )}
            <button type="button" aria-expanded={settingsPanel === 'tags'}
              onClick={() => setSettingsPanel(settingsPanel === 'tags' ? null : 'tags')}
              className="flex w-full items-center justify-between border-b border-[#e7e8e3] py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
              Manage tags <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === 'tags' ? '-rotate-90' : 'rotate-90'}`} />
            </button>
            {settingsPanel === 'tags' && canAdd && (
              <ManageTagsPanel
                tags={editableTags}
                showPriority
                onCreate={(title, color) => onCreateTag('personal', title, color, null)}
                onUpdate={(tag) => onUpdateTag({ id: tag.id, scope: 'personal', title: tag.title, color: tag.color, baseTitle: tag.baseTitle, target: null })}
                onDelete={(tag) => onDeleteTag({ id: tag.id, scope: 'personal', title: tag.title, color: tag.color, baseTitle: tag.baseTitle, target: null })}
                onError={setError}
              />
            )}
            <button type="button" aria-expanded={settingsPanel === 'default'}
              onClick={() => setSettingsPanel(settingsPanel === 'default' ? null : 'default')}
              className="flex w-full items-center justify-between py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
              Default list
              <span className="flex items-center gap-1 text-sm font-semibold text-[#667085]">
                {groupTabs.find((g) => g.slug === settings.defaultList)?.name ?? taskGroupName(settings.defaultList)}
                <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === 'default' ? '-rotate-90' : 'rotate-90'}`} />
              </span>
            </button>
            {settingsPanel === 'default' && groupTabs.map((g) => (
              <button key={g.slug} type="button" aria-pressed={settings.defaultList === g.slug}
                onClick={() => { updateTaskSettings({ defaultList: g.slug }); setSettingsPanel(null); }}
                className="flex w-full items-center justify-between py-2.5 pl-3 text-left text-sm font-semibold text-[#344054]" style={{ minHeight: 0 }}>
                {g.name}
                {settings.defaultList === g.slug && <Icon name="check" className="h-4 w-4 text-[#16336d]" />}
              </button>
            ))}
            <div aria-hidden className="h-5" />
            {([
              ['showOverdue', 'Show overdue'],
              ['showDone', 'Show done'],
            ] as const).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between border-b border-[#e7e8e3] py-3.5">
                <span className="text-sm font-semibold text-[#172235]">{label}</span>
                <button type="button" role="switch" aria-checked={settings[key]} aria-label={label}
                  onClick={() => updateTaskSettings({ [key]: !settings[key] })}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${settings[key] ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                  style={{ minHeight: 0, minWidth: 0 }}>
                  <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${settings[key] ? 'left-[22px]' : 'left-0.5'}`} />
                </button>
              </div>
            ))}
            {/* Show on Home: expandable, On/Off visible collapsed.
                Expanded: Home toggle + Upcoming simple picker
                (up/down chevron, dropdown under it). Today tasks
                always show when Home is on — note only, no row. */}
            <button type="button" aria-expanded={settingsPanel === 'home'}
              onClick={() => { setSettingsPanel(settingsPanel === 'home' ? null : 'home'); setHomePickerOpen(false); }}
              className="flex w-full items-center justify-between border-b border-[#e7e8e3] py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
              Show on Home
              <span className="flex items-center gap-1.5 text-sm font-bold">
                <span className={settings.showOnHome ? 'text-emerald-600' : 'text-[#98a2b3]'}>{settings.showOnHome ? 'On' : 'Off'}</span>
                <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === 'home' ? '-rotate-90' : 'rotate-90'}`} />
              </span>
            </button>
            {settingsPanel === 'home' && (
              <div className="border-b border-[#e7e8e3] pb-3 pl-3">
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-sm font-semibold text-[#344054]">Home</span>
                  <button type="button" role="switch" aria-checked={settings.showOnHome} aria-label="Show on Home"
                    onClick={() => updateTaskSettings({ showOnHome: !settings.showOnHome })}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${settings.showOnHome ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                    style={{ minHeight: 0, minWidth: 0 }}>
                    <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${settings.showOnHome ? 'left-[22px]' : 'left-0.5'}`} />
                  </button>
                </div>
                <div className="relative flex items-center justify-between py-2.5">
                  <span className="text-sm font-semibold text-[#344054]">Upcoming</span>
                  <button type="button" aria-expanded={homePickerOpen} aria-label="Upcoming tasks on Home"
                    onClick={() => setHomePickerOpen(!homePickerOpen)}
                    className="flex items-center gap-2 rounded-[10px] border border-[#d0d5dd] px-3 py-1.5 text-sm font-bold text-[#172235]" style={{ minHeight: 0 }}>
                    {settings.homeUpcomingCount === 0 ? 'Off' : settings.homeUpcomingCount}
                    <span className="flex flex-col items-center leading-none text-[#98a2b3]">
                      <Icon name="chevron" className="h-3 w-3 -rotate-90" />
                      <Icon name="chevron" className="h-3 w-3 rotate-90" />
                    </span>
                  </button>
                  {homePickerOpen && (
                    <div className="picker-overlay absolute right-0 top-full z-20 mt-1 w-24 overflow-hidden rounded-xl border border-[#e1e4df] shadow-xl">
                      {[0, 3, 4, 5, 6, 10].map((n) => (
                        <button key={n} type="button" aria-pressed={settings.homeUpcomingCount === n}
                          onClick={() => { updateTaskSettings({ homeUpcomingCount: n }); setHomePickerOpen(false); }}
                          className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm ${settings.homeUpcomingCount === n ? 'bg-[#e8eefc] font-extrabold text-[#16336d]' : 'font-semibold text-[#344054]'}`} style={{ minHeight: 0 }}>
                          {n === 0 ? 'Off' : n}
                          {settings.homeUpcomingCount === n && <Icon name="check" className="h-4 w-4" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <p className="pt-1 text-xs text-[#667085]">Today tasks always show when Home is on.</p>
              </div>
            )}
            <div className="flex items-center justify-between border-b border-[#e7e8e3] py-3.5">
              <span className="text-sm font-semibold text-[#172235]">Show on Calendar</span>
              <button type="button" role="switch" aria-checked={settings.showOnCalendar} aria-label="Show on Calendar"
                onClick={() => updateTaskSettings({ showOnCalendar: !settings.showOnCalendar })}
                className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${settings.showOnCalendar ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                style={{ minHeight: 0, minWidth: 0 }}>
                <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${settings.showOnCalendar ? 'left-[22px]' : 'left-0.5'}`} />
              </button>
            </div>
            <div aria-hidden className="h-5" />
            {([
              ['swipeLeft', 'Swipe left'],
              ['swipeRight', 'Swipe right'],
            ] as const).map(([key, label]) => (
              <div key={key}>
                <button type="button" aria-expanded={settingsPanel === key}
                  onClick={() => setSettingsPanel(settingsPanel === key ? null : key)}
                  className="flex w-full items-center justify-between border-b border-[#e7e8e3] py-3.5 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
                  {label}
                  <span className="flex items-center gap-1 text-sm font-semibold text-[#667085]">
                    {settings[key] === 'none' ? 'None' : SWIPE_META[settings[key]].label}
                    <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition-transform ${settingsPanel === key ? '-rotate-90' : 'rotate-90'}`} />
                  </span>
                </button>
                {settingsPanel === key && (['none', 'move', 'tomorrow', 'delete'] as TaskSwipeAction[]).map((action) => (
                  <button key={action} type="button" aria-pressed={settings[key] === action}
                    onClick={() => { updateTaskSettings({ [key]: action }); setSettingsPanel(null); }}
                    className="flex w-full items-center justify-between py-2.5 pl-3 text-left text-sm font-semibold text-[#344054]" style={{ minHeight: 0 }}>
                    {action === 'none' ? 'None' : SWIPE_META[action].label}
                    {settings[key] === action && <Icon name="check" className="h-4 w-4 text-[#16336d]" />}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </RightDrawer>
      )}
      {!canUse && <Card compact dense className="mt-3"><p className="text-sm text-[#667085]">Sign in to add your study and personal tasks.</p></Card>}
      {draft && formOpen && (
        <BottomSheet key={formKey} label={editing ? 'Edit task' : `Add ${taskGroupName(draft.kind)} task`} onClose={closeForm}>
          <TaskForm draft={draft} setDraft={setDraft} editing={editing} courses={courses}
            tagGroups={tagGroups} toggleTag={toggleTag} saving={saving} error={error}
            onSubmit={() => void submit()}
            onCancel={() => { setDraft(null); setEditing(null); setFormOpen(false); }}
            onDelete={() => { if (editing) void deleteWithConfirm(editing).then((done) => { if (done) closeForm(); }); }} />
        </BottomSheet>
      )}
      {move && (
        <MoveTaskSheet task={move.task} initialDate={move.date}
          onClose={() => setMove(null)}
          onMove={(task, date) => { moveTask(task, date); setMove(null); }} />
      )}
      <div className="-mx-3">
        {visible.length === 0
          || (todayList.length === 0 && groups.upcoming.length === 0
            && (!settings.showOverdue || groups.overdue.length === 0)
            && (!settings.showDone || groups.done.length === 0))
          ? <Card compact dense className="mt-3"><p className="py-4 text-center text-sm text-[#667085]">No {taskGroupName(view)} tasks yet.</p></Card>
          : <>
            {settings.showOverdue && collapsed('Overdue', groups.overdue, overdueOpen, setOverdueOpen)}
            {todayList.length > 0 && (
              <Card compact dense className="mt-3">
                {heading('Today', 'text-red-700')}
                {dateLabel(todayList)}
              </Card>
            )}
            {groups.upcoming.length > 0 && (
              <Card compact dense className="mt-3">
                {heading('Upcoming')}
                {dateLabel(groups.upcoming)}
              </Card>
            )}
            {settings.showDone && collapsed('Done', groups.done, doneOpen, setDoneOpen)}
          </>}
      </div>
      {canAdd && !formOpen && !move && (
        <button type="button" aria-label="Add task" onClick={startAdd}
          className="fixed bottom-24 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-[18px] bg-[#e44332] text-white shadow-[0_10px_24px_rgba(228,67,50,0.4)] active:scale-95"
          style={{ minHeight: 0, minWidth: 0 }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="h-7 w-7"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      )}
    </div>
  );
}
