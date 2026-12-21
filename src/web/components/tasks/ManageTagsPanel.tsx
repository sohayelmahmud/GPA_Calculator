import { useState } from 'react';
import { Icon } from '../shared';
import { COLORLESS_TAG, isColorlessTag } from './TasksCard';
import { confirmDialog } from '../shared/ConfirmDialog';

export type ManageableTag = {
  id?: number;
  title: string;
  color: string;
  baseTitle?: string;
};

const PALETTE = [COLORLESS_TAG, '#2563eb', '#dc2626', '#d97706', '#059669', '#7c3aed', '#db2777', '#0891b2', '#16336d'];

/** Shared Manage-tags panel (Jim, 20 Dec 2026): the same panel
 *  in Task settings and Plan settings, working on the same
 *  personal tags in the same DB table — create/edit/delete from
 *  either place shows in both. Priority rows are Tasks-only. */
export default function ManageTagsPanel({ tags, showPriority = false, onCreate, onUpdate, onDelete, onError }: {
  tags: ManageableTag[];
  showPriority?: boolean;
  onCreate: (title: string, color: string) => Promise<void>;
  onUpdate: (tag: ManageableTag) => Promise<void>;
  onDelete: (tag: ManageableTag) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [newTag, setNewTag] = useState('');
  const [newColor, setNewColor] = useState(PALETTE[0]);
  const [editTag, setEditTag] = useState<ManageableTag | null>(null);
  const [tagForm, setTagForm] = useState<'new' | 'edit' | null>(null);
  const [colorPopup, setColorPopup] = useState<'new' | 'edit' | null>(null);

  const saveTagEdit = async () => {
    if (!editTag || !editTag.title.trim()) return;
    try {
      await onUpdate({ ...editTag, title: editTag.title.trim() });
      setEditTag(null); setTagForm(null); setColorPopup(null);
    } catch (e) { onError(e instanceof Error ? e.message : 'Unable to edit tag'); }
  };
  const removeTag = async (tag: ManageableTag) => {
    if (!(await confirmDialog(`Delete tag "${tag.title}"? Tasks and plans keep staying, only the tag is removed from them.`, { danger: true, confirmLabel: 'Delete' }))) return;
    try {
      await onDelete(tag);
      if (editTag?.title === tag.title) { setEditTag(null); setTagForm(null); }
    } catch (e) { onError(e instanceof Error ? e.message : 'Unable to delete tag'); }
  };
  const createTag = async () => {
    if (!newTag.trim()) return;
    try {
      await onCreate(newTag.trim(), newColor);
      setNewTag(''); setTagForm(null); setColorPopup(null);
    } catch (e) { onError(e instanceof Error ? e.message : 'Unable to create tag'); }
  };

  const colorButton = (which: 'new' | 'edit', color: string, pick: (c: string) => void) => (
    // The wrapper is the popover anchor (Jim, 22 Dec 2026): the old
    // popover used right-full against the whole input row (the row
    // was the relative parent), so the 3x3 grid landed left of the
    // row — outside the settings drawer, circles clipped at its
    // edge. Anchored to the colour button itself, on the left
    // side of the circle (Jim's placement), the grid stays inside
    // the drawer — the button sits at the drawer's right edge and
    // the 124px grid fits the drawer width.
    <div className="relative shrink-0">
      <button type="button" aria-label="Tag colour" aria-expanded={colorPopup === which}
        onClick={() => setColorPopup(colorPopup === which ? null : which)}
        className={`h-9 w-9 shrink-0 rounded-full ring-2 ring-[#e1e4df] ring-offset-2 ${isColorlessTag(color) ? 'tag-dot-colorless' : ''}`}
        style={{ ...(isColorlessTag(color) ? {} : { backgroundColor: color }), minHeight: 0, minWidth: 0 }} />
      {colorPopup === which && (
        <div className="picker-overlay absolute right-full top-1/2 z-20 mr-2 grid w-[124px] -translate-y-1/2 grid-cols-3 gap-1.5 rounded-2xl border border-[#e1e4df] p-2 shadow-xl">
          {PALETTE.map((c) => (
            <button key={c} type="button"
              onClick={() => { pick(c); setColorPopup(null); }}
              aria-label={isColorlessTag(c) ? 'Colorless' : `Color ${c}`} title={isColorlessTag(c) ? 'Colorless' : undefined}
              className={`h-8 w-8 shrink-0 rounded-full ${isColorlessTag(c) ? 'tag-dot-colorless' : ''} ${color === c ? 'ring-2 ring-[#16336d] ring-offset-2' : ''}`}
              style={{ ...(isColorlessTag(c) ? {} : { backgroundColor: c }), minHeight: 0, minWidth: 0 }} />
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="border-b border-[#e7e8e3] pb-3">
      {/* Vertical tag list: tap a personal tag to Edit it, trash
          top-right of each entry deletes with confirmation.
          One form at a time: New and Edit never open together. */}
      <div>
        {showPriority && [
          { title: 'High', color: '#dc2626' },
          { title: 'Mid', color: '#d97706' },
          { title: 'Low', color: '#059669' },
        ].map((t) => (
          <div key={t.title} className="flex items-center gap-2.5 py-2.5">
            <span className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: t.color }} />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{t.title}</span>
            <span className="text-xs font-semibold text-[#98a2b3]">Fixed</span>
          </div>
        ))}
        {tags.map((t) => (
          <div key={`${t.baseTitle ?? ''}-${t.id ?? t.title}`} className="flex items-center gap-2.5 py-1">
            <button type="button" onClick={() => { setEditTag({ ...t }); setTagForm('edit'); setColorPopup(null); }}
              className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left" style={{ minHeight: 0 }}>
              <span className={`h-3.5 w-3.5 shrink-0 rounded-full ${isColorlessTag(t.color) ? 'tag-dot-colorless' : ''}`} style={isColorlessTag(t.color) ? undefined : { backgroundColor: t.color }} />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{t.title}</span>
            </button>
            <button type="button" aria-label={`Delete tag ${t.title}`} title="Delete"
              onClick={() => void removeTag(t)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-red-600" style={{ minHeight: 0, minWidth: 0 }}>
              <Icon name="trash" className="h-5 w-5" />
            </button>
          </div>
        ))}
        {tags.length === 0 && <p className="py-2 text-xs text-[#98a2b3]">No personal tags yet.</p>}
      </div>
      {tagForm === 'edit' && editTag && (
        <div className="mt-3">
          <p className="text-sm font-bold text-[#172235]">Edit</p>
          <div className="relative mt-2 flex items-center gap-2.5">
            <input autoFocus value={editTag.title} onChange={(e) => setEditTag({ ...editTag, title: e.target.value })} placeholder="Tag name"
              className="min-w-0 flex-1 rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
            {colorButton('edit', editTag.color, (c) => setEditTag({ ...editTag, color: c }))}
          </div>
          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button type="button" onClick={() => { setEditTag(null); setTagForm(null); setColorPopup(null); }}
              className="rounded-xl px-4 py-2 text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
            <button type="button" onClick={() => void saveTagEdit()}
              className="rounded-xl bg-[#16336d] px-4 py-2 text-sm font-bold text-white" style={{ minHeight: 0 }}>Save</button>
          </div>
        </div>
      )}
      {tagForm === 'new' ? (
        <div className="mt-3">
          <p className="text-sm font-bold text-[#172235]">New</p>
          <div className="relative mt-2 flex items-center gap-2.5">
            <input autoFocus value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="Tag name"
              className="min-w-0 flex-1 rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]" />
            {colorButton('new', newColor, setNewColor)}
          </div>
          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button type="button" onClick={() => { setTagForm(null); setColorPopup(null); setNewTag(''); }}
              className="rounded-xl px-4 py-2 text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
            <button type="button" onClick={() => void createTag()}
              className="rounded-xl bg-[#16336d] px-4 py-2 text-sm font-bold text-white" style={{ minHeight: 0 }}>Add</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => { setTagForm('new'); setEditTag(null); setColorPopup(null); }}
          className="mt-3 w-full rounded-xl bg-[#16336d] px-4 py-2.5 text-sm font-bold text-white" style={{ minHeight: 0 }}>
          + New
        </button>
      )}
    </div>
  );
}
