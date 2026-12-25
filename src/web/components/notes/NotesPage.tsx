import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  MATERIAL_KINDS, canManageMaterials, formatMaterialSize, materialCounts,
  materialMeta, searchMaterials, validateMaterialInput,
  type Material, type MaterialInputErrors, type MaterialKind,
} from '@shared/materials';
import { Card, Icon, Skeleton, type IconName } from '../shared';
import BottomSheet from '../shared/BottomSheet';
import { confirmDialog } from '../shared/ConfirmDialog';
import { FieldError, invalidFieldClass, invalidProps } from '../shared/FieldError';
import {
  createMaterial, deleteMaterial, fetchMaterials, fetchRecentMaterials,
  forgetRecentMaterial, loadCachedMaterials, loadRecentMaterials,
  materialFileUrl, rememberRecentMaterial, saveCachedMaterials, updateMaterial,
} from './materialStore';

const PaperViewer = lazy(() => import('../papers/PaperViewer'));

export interface NotesCourse { code: string; name: string }

const KIND_ICON: Record<MaterialKind, IconName> = {
  slides: 'presentation',
  notes: 'note',
  resources: 'link',
};

function kindLabel(kind: MaterialKind): string {
  return MATERIAL_KINDS.find((entry) => entry.kind === kind)?.label ?? kind;
}

export default function NotesPage({
  myCourses,
  teacherByCode,
  isOwner,
  userId,
}: {
  myCourses: NotesCourse[];
  teacherByCode: Record<string, string>;
  isOwner: boolean;
  userId: string | null;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const courseParam = params.get('course');
  const kindParam = params.get('kind');
  const [materials, setMaterials] = useState<Material[] | null>(
    () => loadCachedMaterials(userId),
  );
  const [loadError, setLoadError] = useState('');
  const [recents, setRecents] = useState<Material[]>(() => loadRecentMaterials(userId));
  const [openMaterial, setOpenMaterial] = useState<Material | null>(null);
  const [openSet, setOpenSet] = useState<Material[]>([]);
  const canManage = canManageMaterials(isOwner);

  useEffect(() => {
    setMaterials(loadCachedMaterials(userId));
    setRecents(loadRecentMaterials(userId));
    let cancelled = false;
    const refresh = () => {
      void fetchMaterials(userId)
        .then((list) => { if (!cancelled) { setMaterials(list); setLoadError(''); } })
        .catch(() => {
          if (!cancelled && !loadCachedMaterials(userId)) {
            setMaterials([]);
            setLoadError('Could not load notes. Check your connection and reopen.');
          }
        });
      if (userId) {
        void fetchRecentMaterials(userId).then((serverRecents) => {
          if (cancelled || !serverRecents) return;
          // Server recents win when signed in; mirror locally so
          // the next open (or offline) shows them instantly.
          setRecents(serverRecents);
          try {
            localStorage.setItem(
              `studenthub_recent_materials_v1:${encodeURIComponent(userId)}`,
              JSON.stringify(serverRecents),
            );
          } catch { /* mirror is a bonus */ }
        });
      }
    };
    refresh();
    window.addEventListener('online', refresh);
    return () => { cancelled = true; window.removeEventListener('online', refresh); };
  }, [userId]);

  // Phone back closes the viewer first, like the paper viewer.
  const viewerTrapRef = useRef(false);
  useEffect(() => {
    if (!openMaterial) return;
    window.history.pushState({ materialViewer: true }, '');
    viewerTrapRef.current = true;
    const onPop = () => { viewerTrapRef.current = false; setOpenMaterial(null); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [openMaterial]);
  const closeViewer = () => {
    if (viewerTrapRef.current) window.history.back();
    else setOpenMaterial(null);
  };

  const list = materials ?? [];
  const myCodes = myCourses.map((course) => course.code.toUpperCase());
  const otherCourses = useMemo(() => {
    const seen = new Map<string, NotesCourse>();
    for (const material of list) {
      const code = material.courseCode.toUpperCase();
      if (!myCodes.includes(code) && !seen.has(code)) {
        seen.set(code, { code, name: material.courseName });
      }
    }
    return [...seen.values()].sort((a, b) => a.code.localeCompare(b.code));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [materials, myCourses]);

  const openCourse = (code: string) => {
    navigate(`/?tab=notes&course=${encodeURIComponent(code)}`, {
      state: { activeTab: 'Notes', pairLevel: 1, seeded: true },
    });
  };

  const handleOpen = (material: Material, siblings: Material[]) => {
    setRecents(rememberRecentMaterial(material, userId));
    if (material.hasFile) {
      setOpenSet(siblings.filter((entry) => entry.hasFile));
      setOpenMaterial(material);
    } else if (material.linkUrl) {
      window.open(material.linkUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const applyList = (next: Material[]) => {
    setMaterials(next);
    saveCachedMaterials(userId, next);
  };

  const viewer = openMaterial && (
    <Suspense fallback={null}>
      <PaperViewer
        paper={{
          id: openMaterial.id,
          courseCode: openMaterial.courseCode,
          term: '',
          type: kindLabel(openMaterial.kind),
          title: openMaterial.title,
          sizeBytes: openMaterial.sizeBytes,
        }}
        set={openSet.map((entry) => ({
          id: entry.id,
          courseCode: entry.courseCode,
          term: '',
          type: kindLabel(entry.kind),
          title: entry.title,
          sizeBytes: entry.sizeBytes,
        }))}
        canBookmark={false}
        userId={userId}
        fileUrl={materialFileUrl(openMaterial)}
        title={`${openMaterial.courseCode} · ${openMaterial.title}`}
        downloadName={`${openMaterial.courseCode}-${openMaterial.title}.pdf`}
        backLabel="Back to notes"
        onNavigate={(paper) => {
          const next = openSet.find((entry) => entry.id === paper.id);
          if (next) {
            setRecents(rememberRecentMaterial(next, userId));
            setOpenMaterial(next);
          }
        }}
        onBack={closeViewer}
      />
    </Suspense>
  );

  if (courseParam) {
    const isAll = courseParam === 'all';
    const code = courseParam.toUpperCase();
    const courseMaterials = isAll
      ? list
      : list.filter((material) => material.courseCode.toUpperCase() === code);
    const myCourse = myCourses.find((course) => course.code.toUpperCase() === code);
    const name = isAll
      ? 'All courses'
      : myCourse?.name ?? courseMaterials[0]?.courseName ?? code;
    const teacher = isAll ? '' : teacherByCode[code] ?? '';
    const courseId = courseMaterials[0]?.courseId ?? code;
    return (
      <>
        <CourseMaterials
          key={courseParam}
          title={name}
          subtitle={isAll ? 'Slides, notes and resources from every course' : [code, teacher].filter(Boolean).join(' · ')}
          materials={courseMaterials}
          grouped={isAll}
          initialKind={(MATERIAL_KINDS.some((entry) => entry.kind === kindParam) ? kindParam : 'slides') as MaterialKind}
          canManage={canManage}
          canAdd={canManage && !isAll}
          courseId={courseId}
          loading={materials === null}
          onBack={() => navigate(-1)}
          onOpen={handleOpen}
          onChanged={(next) => applyList(
            isAll
              ? next
              : [...list.filter((material) => material.courseCode.toUpperCase() !== code), ...next],
          )}
          onDeleted={(id) => {
            applyList(list.filter((material) => material.id !== id));
            setRecents(forgetRecentMaterial(id, userId));
          }}
        />
        {viewer}
      </>
    );
  }

  const courseCard = (course: NotesCourse) => {
    const courseMaterials = list.filter(
      (material) => material.courseCode.toUpperCase() === course.code.toUpperCase(),
    );
    const counts = materialCounts(courseMaterials);
    const parts = MATERIAL_KINDS
      .filter((entry) => counts[entry.kind] > 0)
      .map((entry) => `${entry.label} ${counts[entry.kind]}`);
    return (
      <Card key={course.code} flush className="overflow-hidden">
        <button
          type="button"
          onClick={() => openCourse(course.code.toUpperCase())}
          className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-[#fafbf9]"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] notes-tile bg-[#e3ecfb] text-[#16336d]">
            <Icon name="note" className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-sm font-semibold leading-snug text-[#172235]">
              {course.code}
              <span className="font-normal text-[#667085]"> · {course.name}</span>
            </span>
            <span className="mt-0.5 block text-xs text-[#667085]">
              {courseMaterials.length === 0
                ? 'No materials yet'
                : `${courseMaterials.length} ${courseMaterials.length === 1 ? 'material' : 'materials'}${parts.length ? ` · ${parts.join(' · ')}` : ''}`}
            </span>
          </span>
          <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#98a2b3]" />
        </button>
      </Card>
    );
  };

  return (
    <main>
      <header className="mb-4">
        <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#172235]">Notes</h1>
        <p className="mt-0.5 text-sm text-[#667085]">
          Slides, notes and resources by course · {list.length} {list.length === 1 ? 'material' : 'materials'}
        </p>
      </header>
      {loadError && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{loadError}</p>
      )}
      {materials === null && <Skeleton rows={4} card />}

      {recents.length > 0 && (
        <section className="notes-recents mb-4">
          <h2 className="mb-1.5 text-xs font-semibold tracking-wide text-[#667085]">RECENTLY OPENED</h2>
          <div className="overflow-hidden rounded-[20px] border border-[#e7e8e3] bg-white shadow-[0_3px_14px_rgba(22,51,109,0.06)]">
            {recents.slice(0, 5).map((material, index) => (
              <MaterialRow
                key={material.id}
                material={material}
                showCourse
                divided={index > 0}
                onOpen={() => handleOpen(material, recents)}
              />
            ))}
          </div>
        </section>
      )}

      <section className="mb-4">
        <div className="notes-course-grid space-y-2">
          <Card flush className="overflow-hidden">
            <button
              type="button"
              onClick={() => openCourse('all')}
              className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-[#fafbf9]"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] notes-tile bg-[#e3ecfb] text-[#16336d]">
                <Icon name="grid" className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold leading-snug text-[#172235]">All courses</span>
                <span className="mt-0.5 block text-xs text-[#667085]">
                  {list.length} {list.length === 1 ? 'material' : 'materials'} from every course
                </span>
              </span>
              <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#98a2b3]" />
            </button>
          </Card>
          {myCourses.map(courseCard)}
        </div>
      </section>

      {otherCourses.length > 0 && (
        <section>
          <h2 className="mb-1.5 text-xs font-semibold tracking-wide text-[#667085]">
            OTHER COURSES · {otherCourses.length}
          </h2>
          <div className="notes-course-grid space-y-2">{otherCourses.map(courseCard)}</div>
        </section>
      )}
      {viewer}
    </main>
  );
}

function MaterialRow({
  material, showCourse, divided, canManage, onOpen, onEdit, onDelete,
}: {
  material: Material;
  showCourse?: boolean;
  divided?: boolean;
  canManage?: boolean;
  onOpen: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const meta = [showCourse ? material.courseCode : null, materialMeta(material) || null]
    .filter(Boolean).join(' · ');
  return (
    <div className={`relative flex items-center ${divided ? 'border-t border-[#eef2f8]' : ''}`}>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 px-4 py-[13px] text-left"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] notes-tile bg-[#e3ecfb] text-[#16336d]">
          <Icon name={material.hasFile ? KIND_ICON[material.kind] : 'link'} className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[15px] font-semibold leading-snug text-[#172235]">
            {material.title}
          </span>
          {meta && <span className="mt-0.5 block text-[12.5px] text-[#667085]">{meta}</span>}
        </span>
        <Icon name="chevron" className="h-[19px] w-[19px] shrink-0 text-[#a5b2c6]" />
      </button>
      {canManage && onEdit && onDelete && (
        <>
          <button
            type="button"
            aria-label={`Options for ${material.title}`}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            className="mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#667085]"
            style={{ minHeight: 40, minWidth: 40 }}
          >
            <Icon name="more" className="h-5 w-5" />
          </button>
          {menuOpen && (
            <>
              <button
                type="button"
                aria-hidden
                tabIndex={-1}
                className="fixed inset-0 z-30 cursor-default"
                style={{ minHeight: 0, minWidth: 0 }}
                onClick={() => setMenuOpen(false)}
              />
              <div className="picker-overlay absolute right-2 top-12 z-40 w-44 overflow-hidden rounded-2xl border border-[#e7e8e3] shadow-xl">
                <button
                  type="button"
                  className="picker-option flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm font-semibold"
                  onClick={() => { setMenuOpen(false); onEdit(); }}
                >
                  <Icon name="pencil" className="h-4 w-4" /> Edit
                </button>
                <button
                  type="button"
                  className="picker-option flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm font-semibold text-red-600"
                  onClick={() => { setMenuOpen(false); onDelete(); }}
                >
                  <Icon name="trash" className="h-4 w-4" /> Delete
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function CourseMaterials({
  title, subtitle, materials, grouped, initialKind, canManage, canAdd,
  courseId, loading, onBack, onOpen, onChanged, onDeleted,
}: {
  title: string;
  subtitle: string;
  materials: Material[];
  grouped: boolean;
  initialKind: MaterialKind;
  canManage: boolean;
  canAdd: boolean;
  courseId: string;
  loading: boolean;
  onBack: () => void;
  onOpen: (material: Material, siblings: Material[]) => void;
  onChanged: (next: Material[]) => void;
  onDeleted: (id: number) => void;
}) {
  const [kind, setKind] = useState<MaterialKind>(initialKind);
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState<{ editing: Material | null } | null>(null);
  const [toast, setToast] = useState('');
  const counts = materialCounts(materials);
  const inKind = materials
    .filter((material) => material.kind === kind)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const visible = searchMaterials(inKind, query);
  const activeEntry = MATERIAL_KINDS.find((entry) => entry.kind === kind) ?? MATERIAL_KINDS[0];

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 2200);
  };

  const handleDelete = async (material: Material) => {
    const ok = await confirmDialog(
      `Delete “${material.title}”? Students will no longer see it.`,
      { title: 'Delete material', confirmLabel: 'Delete', danger: true },
    );
    if (!ok) return;
    try {
      await deleteMaterial(material.id);
      onDeleted(material.id);
      showToast('Deleted');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not delete. Try again.');
    }
  };

  const groups = grouped
    ? [...new Map(visible.map((material) => [material.courseCode, visible.filter((m) => m.courseCode === material.courseCode)])).entries()]
    : [[title, visible] as [string, Material[]]];

  return (
    <main className="notes-course-page">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to notes courses"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/75 text-[#16336d] shadow-[0_1px_4px_rgba(22,51,109,0.10)]"
          style={{ minHeight: 32, minWidth: 32 }}
        >
          <Icon name="chevron-left" className="h-5 w-5" strokeWidth={2.2} />
        </button>
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#5b6b84]">Notes</p>
      </div>
      <h1 className="mt-[7px] text-[25px] font-semibold leading-[1.15] tracking-[-0.02em] text-[#172235]">{title}</h1>
      <p className="mt-0.5 text-sm text-[#5b6b84]">{subtitle}</p>

      <div
        role="tablist"
        aria-label="Material type"
        className="notes-seg mb-3 mt-3.5 flex rounded-full bg-[#e2eaf6]/85 p-[5px] shadow-[inset_0_1px_3px_rgba(22,51,109,0.06)]"
      >
        {MATERIAL_KINDS.map((entry) => {
          const selected = kind === entry.kind;
          return (
            <button
              key={entry.kind}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setKind(entry.kind)}
              className={`min-w-0 flex-1 whitespace-nowrap rounded-full px-0.5 py-2.5 text-[14.5px] leading-none ${
                selected
                  ? 'notes-seg-on bg-white font-bold text-[#172235] shadow-[0_2px_8px_rgba(22,51,109,0.14)]'
                  : 'font-semibold text-[#5b6b84]'
              }`}
              style={{ minHeight: 0 }}
            >
              {entry.label}
              <span className="ml-[3px] text-xs font-bold text-[#8a97ab]">{counts[entry.kind]}</span>
            </button>
          );
        })}
      </div>

      <label className="notes-search mb-2.5 flex items-center gap-2 rounded-2xl bg-white/80 px-3.5 py-1 shadow-[0_2px_10px_rgba(22,51,109,0.05)]">
        <Icon name="search" className="h-[17px] w-[17px] shrink-0 text-[#8a97ab]" strokeWidth={2.2} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={grouped ? 'Search all courses' : 'Search in this course'}
          aria-label={grouped ? 'Search all courses' : 'Search in this course'}
          className="min-w-0 flex-1 bg-transparent text-sm text-[#172235] outline-none placeholder:text-[#8a97ab]"
          style={{ minHeight: 40 }}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery('')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#667085]"
            style={{ minHeight: 32, minWidth: 32 }}
          >
            <Icon name="x" className="h-4 w-4" />
          </button>
        )}
      </label>

      {loading && <Skeleton rows={3} card />}
      {!loading && visible.length === 0 && (
        <p className="rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085]">
          {query.trim()
            ? `Nothing matches “${query.trim()}” in ${activeEntry.label.toLowerCase()}.`
            : grouped
              ? `No ${activeEntry.label.toLowerCase()} yet.`
              : activeEntry.emptyLabel}
        </p>
      )}

      {groups.map(([groupTitle, rows]) => rows.length > 0 && (
        <section key={groupTitle} className={grouped ? 'mb-4' : ''}>
          {grouped && (
            <h2 className="mb-1.5 text-xs font-semibold tracking-wide text-[#667085]">
              {groupTitle} · {rows[0]?.courseName}
            </h2>
          )}
          <div className="overflow-hidden rounded-[20px] border border-[#e7e8e3] bg-white shadow-[0_3px_14px_rgba(22,51,109,0.06)]">
            {rows.map((material, index) => (
              <MaterialRow
                key={material.id}
                material={material}
                divided={index > 0}
                canManage={canManage}
                onOpen={() => onOpen(material, inKind)}
                onEdit={() => setSheet({ editing: material })}
                onDelete={() => void handleDelete(material)}
              />
            ))}
          </div>
        </section>
      ))}

      {canAdd && (
        <button
          type="button"
          onClick={() => setSheet({ editing: null })}
          className="notes-add mt-2.5 w-full rounded-[20px] border-[1.5px] border-dashed border-[#aebfd9] bg-white/45 px-4 py-3 text-[15px] font-bold text-[#16336d]"
        >
          + {activeEntry.addLabel}
        </button>
      )}

      {toast && (
        <p role="status" className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">
          {toast}
        </p>
      )}

      {sheet && (
        <MaterialSheet
          kind={kind}
          courseId={courseId}
          editing={sheet.editing}
          onClose={() => setSheet(null)}
          onSaved={(saved, isNew) => {
            onChanged(isNew ? [saved, ...materials] : materials.map((m) => (m.id === saved.id ? saved : m)));
            setSheet(null);
            showToast(isNew ? 'Added' : 'Saved');
          }}
        />
      )}
    </main>
  );
}

function MaterialSheet({
  kind, courseId, editing, onClose, onSaved,
}: {
  kind: MaterialKind;
  courseId: string;
  editing: Material | null;
  onClose: () => void;
  onSaved: (material: Material, isNew: boolean) => void;
}) {
  const effectiveKind = editing?.kind ?? kind;
  const [title, setTitle] = useState(editing?.title ?? '');
  const [label, setLabel] = useState(editing?.label ?? '');
  const [linkUrl, setLinkUrl] = useState(editing?.linkUrl ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<MaterialInputErrors>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const entry = MATERIAL_KINDS.find((item) => item.kind === effectiveKind) ?? MATERIAL_KINDS[0];
  const inputClass = 'w-full rounded-xl border border-[#dce4f2] bg-white px-3.5 py-2.5 text-sm text-[#172235] outline-none focus:border-[#16336d]';

  const save = async () => {
    const nextErrors = validateMaterialInput({
      kind: effectiveKind,
      title,
      label,
      linkUrl: effectiveKind === 'resources' ? linkUrl : '',
      file: editing ? null : file,
      editing: Boolean(editing),
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    if (!navigator.onLine) {
      setFormError('You are offline. Connect to the internet, then try again — nothing was uploaded.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      if (editing) {
        const saved = await updateMaterial(editing.id, {
          title, label, linkUrl: effectiveKind === 'resources' ? linkUrl : (editing.linkUrl ?? ''),
        });
        onSaved(saved, false);
      } else {
        const saved = await createMaterial({
          courseId, kind: effectiveKind, title, label,
          linkUrl: effectiveKind === 'resources' ? linkUrl : '', file,
        });
        onSaved(saved, true);
      }
    } catch (error) {
      setFormError(
        !navigator.onLine
          ? 'You went offline. Nothing was uploaded — try again when connected.'
          : error instanceof Error ? error.message : 'Could not save. Try again.',
      );
      setSaving(false);
    }
  };

  return (
    <BottomSheet label={editing ? `Edit ${entry.label.toLowerCase()}` : entry.addLabel} onClose={onClose}>
      <div className="flex items-center justify-between px-1 pb-1 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="text-sm font-bold text-red-600"
          style={{ minHeight: 0 }}
        >
          Cancel
        </button>
        <h2 className="text-[15px] font-bold text-[#172235]">
          {editing ? 'Edit' : entry.addLabel}
        </h2>
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="text-sm font-bold text-[#16336d] disabled:opacity-50"
          style={{ minHeight: 0 }}
        >
          {saving ? 'Saving…' : editing ? 'Save' : 'Add'}
        </button>
      </div>

      <div className="space-y-3 px-1 pb-2 pt-2">
        <div>
          <label htmlFor="material-title" className="mb-1 block text-xs font-bold text-[#475467]">Title</label>
          <input
            id="material-title"
            data-autofocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={effectiveKind === 'slides' ? 'Lecture 17 — Abstract classes' : 'Unit 3 — Inheritance'}
            className={`${inputClass} ${errors.title ? invalidFieldClass : ''}`}
            {...invalidProps('material-title', errors.title)}
          />
          <FieldError id="material-title-error" message={errors.title} />
        </div>
        <div>
          <label htmlFor="material-label" className="mb-1 block text-xs font-bold text-[#475467]">
            Label <span className="font-semibold text-[#98a2b3]">(optional)</span>
          </label>
          <input
            id="material-label"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Lectures 11–17"
            className={inputClass}
          />
        </div>

        {!editing && (
          <div>
            <span className="mb-1 block text-xs font-bold text-[#475467]">
              {effectiveKind === 'resources' ? 'PDF file or link' : 'PDF file'}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              aria-label="Choose PDF file"
              onChange={(event) => {
                const chosen = event.target.files?.[0] ?? null;
                setFile(chosen);
                if (chosen) {
                  const fileErrors = validateMaterialInput({
                    kind: effectiveKind, title: title || 'x', file: chosen,
                  });
                  setErrors((prev) => ({ ...prev, file: fileErrors.file }));
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`flex w-full items-center gap-2.5 rounded-xl border border-dashed px-3.5 py-3 text-left text-sm font-semibold ${
                errors.file ? 'border-[#d92d20] text-red-700' : 'border-[#aebfd9] text-[#16336d]'
              }`}
              {...invalidProps('material-file', errors.file)}
            >
              <Icon name="upload" className="h-5 w-5 shrink-0" />
              <span className="min-w-0 break-words">
                {file ? `${file.name} · ${formatMaterialSize(file.size)}` : 'Choose PDF (max 10 MB)'}
              </span>
            </button>
            <FieldError id="material-file-error" message={errors.file} />
          </div>
        )}

        {editing?.hasFile && (
          <p className="rounded-xl bg-[#eef2fa] px-3 py-2 text-xs font-semibold text-[#16336d]">
            PDF attached{editing.sizeBytes ? ` · ${formatMaterialSize(editing.sizeBytes)}` : ''}. Delete and re-add to replace the file.
          </p>
        )}

        {effectiveKind === 'resources' && (
          <div>
            <label htmlFor="material-link" className="mb-1 block text-xs font-bold text-[#475467]">
              Link {editing ? '' : <span className="font-semibold text-[#98a2b3]">(instead of a PDF)</span>}
            </label>
            <input
              id="material-link"
              value={linkUrl}
              onChange={(event) => setLinkUrl(event.target.value)}
              placeholder="https://…"
              inputMode="url"
              className={`${inputClass} ${errors.linkUrl ? invalidFieldClass : ''}`}
              {...invalidProps('material-link', errors.linkUrl)}
            />
            <FieldError id="material-link-error" message={errors.linkUrl} />
          </div>
        )}

        {formError && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-700">
            {formError}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
