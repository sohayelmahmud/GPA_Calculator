import { Suspense, lazy, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  MATERIAL_KINDS, MATERIAL_SORTS, canManageMaterials, formatMaterialSize,
  materialCounts, materialIconName, materialIsOpenable, materialMeta, searchMaterials,
  searchNotesCourses, sortMaterials, validateMaterialInput,
  type Material, type MaterialInputErrors, type MaterialKind, type MaterialSort,
} from '@shared/materials';
import { CUI_BCS_COURSES } from '@shared/cuiCourses';
import { historyStateWith, isBottomSheetTrapEntry } from '@shared/backNavigation';
import { mergeSavedPapers } from '@shared/savedPapers';
import { GUEST_MERGED_EVENT } from '@/lib/activeAccount';
import { Card, Icon, Skeleton } from '../shared';
import BottomSheet from '../shared/BottomSheet';
import { confirmDialog } from '../shared/ConfirmDialog';
import { FieldError, invalidFieldClass, invalidProps } from '../shared/FieldError';
import {
  applyMaterialBookmarkToggle, createMaterial, deleteMaterial, fetchMaterials,
  fetchRecentMaterials, fetchSavedMaterials, forgetMaterialBookmark,
  forgetRecentMaterial, hasSyncedMaterialBookmarks, loadCachedMaterials,
  loadMaterialBookmarks, loadMaterialSort, loadPendingMaterialSaved,
  loadRecentMaterials, markMaterialBookmarksSynced, materialFileUrl,
  fetchConversionMonitor, rememberRecentMaterial, retryMaterialConversion,
  saveCachedMaterials, saveConversionConfig, saveMaterialSort, saveRecentMaterials,
  setLocalMaterialBookmarks, setPendingMaterialSaved,
  setSavedMaterial, updateMaterial,
  type ConversionConfig, type ConversionMonitor,
} from './materialStore';

const PaperViewer = lazy(() => import('../papers/PaperViewer'));

export interface NotesCourse { code: string; name: string }

function kindLabel(kind: MaterialKind): string {
  return MATERIAL_KINDS.find((entry) => entry.kind === kind)?.label ?? kind;
}

export default function NotesPage({
  myCourses,
  isOwner,
  userId,
}: {
  myCourses: NotesCourse[];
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
  // Saved/recent like Papers: bookmark only when signed in, clock
  // only when recents exist, views toggle back to courses.
  const canBookmark = Boolean(userId);
  const [bookmarks, setBookmarks] = useState<number[]>(() => loadMaterialBookmarks(userId));
  const [savedRows, setSavedRows] = useState<Material[]>([]);
  const [view, setView] = useState<'courses' | 'saved' | 'recent' | 'monitor'>('courses');
  const [showAll, setShowAll] = useState(false);
  const [courseQuery, setCourseQuery] = useState('');
  const [toast, setToast] = useState('');
  useEffect(() => { setBookmarks(loadMaterialBookmarks(userId)); }, [userId]);
  useEffect(() => {
    if (!canBookmark || !userId) return;
    const scope = userId;
    let cancelled = false;
    const syncBookmarks = () => {
      void fetchSavedMaterials(scope).then(async (result) => {
        if (!result || cancelled) return;
        setSavedRows(result.materials);
        // Re-read local/pending after fetch: an unbook made while
        // the fetch was in flight is in pending and must win.
        const pending = loadPendingMaterialSaved(scope);
        const firstSync = !hasSyncedMaterialBookmarks(scope);
        const local = loadMaterialBookmarks(scope);
        const { merged, toSaveUp } = mergeSavedPapers(result.saved, local, pending, !firstSync);
        for (const id of toSaveUp) await setSavedMaterial(id, true, scope);
        for (const [id, on] of Object.entries(pending)) {
          const saved = await setSavedMaterial(Number(id), on, scope);
          if (saved === on && loadPendingMaterialSaved(scope)[Number(id)] === on) {
            setPendingMaterialSaved(Number(id), null, scope);
          }
        }
        if (cancelled) return;
        // Refetch before settling: a toggle during the awaits may
        // already be confirmed + pending cleared, so settling from
        // the stale `merged` would resurrect an unbooked material.
        const fresh = await fetchSavedMaterials(scope);
        if (cancelled) return;
        if (fresh) setSavedRows(fresh.materials);
        const final = mergeSavedPapers(
          fresh?.saved ?? merged, loadMaterialBookmarks(scope),
          loadPendingMaterialSaved(scope), true,
        ).merged;
        setBookmarks(final);
        setLocalMaterialBookmarks(final, scope);
        markMaterialBookmarksSynced(scope);
      });
    };
    syncBookmarks();
    const onMerged = () => { setBookmarks(loadMaterialBookmarks(scope)); syncBookmarks(); };
    window.addEventListener(GUEST_MERGED_EVENT, onMerged);
    window.addEventListener('online', syncBookmarks);
    return () => {
      cancelled = true;
      window.removeEventListener(GUEST_MERGED_EVENT, onMerged);
      window.removeEventListener('online', syncBookmarks);
    };
  }, [canBookmark, userId]);
  useEffect(() => {
    if (view !== 'saved' || !userId) return;
    let cancelled = false;
    void fetchSavedMaterials(userId).then((result) => {
      if (!cancelled && result) setSavedRows(result.materials);
    });
    return () => { cancelled = true; };
  }, [view, userId, bookmarks.length]);
  // Never strand the user in a view whose header button vanished
  // (signed out, or the last recent was deleted).
  useEffect(() => {
    if (view === 'saved' && !canBookmark) setView('courses');
    if (view === 'recent' && recents.length === 0) setView('courses');
  }, [view, canBookmark, recents.length]);
  const handleBookmark = (material: Material) => {
    const on = applyMaterialBookmarkToggle(material.id, userId, bookmarks.includes(material.id));
    setBookmarks(loadMaterialBookmarks(userId));
    setToast(on ? 'Saved to bookmarks' : 'Bookmark removed');
    window.setTimeout(() => setToast(''), 1800);
  };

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
          saveRecentMaterials(userId, serverRecents); // mirror is a bonus
        });
      }
    };
    refresh();
    window.addEventListener('online', refresh);
    return () => { cancelled = true; window.removeEventListener('online', refresh); };
  }, [userId]);

  // While a PPT/PPTX is converting, poll the list so the row
  // flips to ready/failed without reopening the page.
  const hasConverting = (materials ?? []).some(
    (material) => material.conversionStatus === 'converting');
  useEffect(() => {
    if (!hasConverting) return;
    const timer = window.setInterval(() => {
      void fetchMaterials(userId)
        .then((list) => setMaterials(list))
        .catch(() => { /* keep showing converting */ });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [hasConverting, userId]);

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
  const otherCourses = useMemo(() => {
    const mine = new Set(myCourses.map((course) => course.code.toUpperCase()));
    const seen = new Map<string, NotesCourse>();
    for (const material of materials ?? []) {
      const code = material.courseCode.toUpperCase();
      if (!mine.has(code) && !seen.has(code)) {
        seen.set(code, { code, name: material.courseName });
      }
    }
    return [...seen.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [materials, myCourses]);
  // All-courses search includes my own courses too (Jim, 25 Dec
  // 2026: typing "oop" showed No matching courses because CSC241
  // was excluded). No query keeps the old list: other courses
  // with materials under my courses.
  // Default list is own courses with materials only, like
  // Past Papers (Jim, 25 Dec 2026): empty course cards waste
  // space. All toggle searches every course.
  const myWithMaterials = myCourses.filter((course) => list.some(
    (material) => material.courseCode.toUpperCase() === course.code.toUpperCase(),
  ));
  const courseResults = courseQuery.trim()
    ? searchNotesCourses(myCourses, CUI_BCS_COURSES, otherCourses, courseQuery)
    : otherCourses.map((course) => ({ ...course, mine: false }));
  // Saved shows every bookmark: union list, recents, server rows.
  const savedMaterials = [...list, ...recents, ...savedRows]
    .filter((material, index, all) => bookmarks.includes(material.id)
      && all.findIndex((other) => other.id === material.id) === index);

  const openCourse = (code: string) => {
    navigate(`/?tab=notes&course=${encodeURIComponent(code)}`, {
      state: { activeTab: 'Notes', pairLevel: 1, seeded: true },
    });
  };

  const handleOpen = (material: Material, siblings: Material[]) => {
    // Converting/failed PPT/PPTX: placeholder row, no viewer and
    // no recents entry until the PDF exists. Guests and students
    // see the same placeholder, without any actions.
    if (!materialIsOpenable(material)) {
      setToast(material.conversionStatus === 'failed'
        ? 'Conversion failed. The owner can retry it.'
        : 'Still converting to PDF. Try again in a moment.');
      window.setTimeout(() => setToast(''), 2400);
      return;
    }
    setRecents(rememberRecentMaterial(material, userId));
    if (material.hasFile) {
      setOpenSet(siblings.filter((entry) => entry.hasFile));
      setOpenMaterial(material);
    } else if (material.linkUrl) {
      window.open(material.linkUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleRetry = async (material: Material) => {
    try {
      const saved = await retryMaterialConversion(material.id);
      applyList(list.map((entry) => (entry.id === saved.id ? saved : entry)));
      setToast('Converting to PDF…');
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not retry conversion.');
    }
    window.setTimeout(() => setToast(''), 2400);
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
      : myCourse?.name ?? courseMaterials[0]?.courseName
        ?? CUI_BCS_COURSES.find((course) => course.code.toUpperCase() === code)?.name ?? code;
    const courseId = courseMaterials[0]?.courseId ?? code;
    return (
      <>
        <CourseMaterials
          key={courseParam}
          title={name}
          subtitle={isAll ? 'Slides, notes and resources from every course' : ''}
          materials={courseMaterials}
          grouped={isAll}
          initialKind={(MATERIAL_KINDS.some((entry) => entry.kind === kindParam) ? kindParam : 'slides') as MaterialKind}
          canManage={canManage}
          canAdd={canManage && !isAll}
          userId={userId}
          courseId={courseId}
          loading={materials === null}
          bookmarks={bookmarks}
          onBookmark={canBookmark ? handleBookmark : undefined}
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
            setBookmarks(forgetMaterialBookmark(id, userId));
            setSavedRows((rows) => rows.filter((material) => material.id !== id));
          }}
        />
        {toast && (
          <p role="status" className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">
            {toast}
          </p>
        )}
        {viewer}
      </>
    );
  }

  const courseCard = (course: NotesCourse & { mine?: boolean }) => {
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
              <span> · {course.name}</span>
            </span>
            <span className="mt-0.5 block text-xs text-[#667085]">
              {course.mine ? 'Your course · ' : ''}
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
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#172235]">Notes</h1>
        <div className="flex shrink-0 items-center gap-2">
          {canManage && (
            <button type="button" onClick={() => setView(view === 'monitor' ? 'courses' : 'monitor')}
              className={`rounded-full px-3 py-2 text-xs font-semibold ${view === 'monitor' ? 'bg-[#16336d] text-white' : 'bg-[#e8edf7] text-[#16336d]'}`} style={{ minHeight: 0 }}>
              Conversions
            </button>
          )}
          {canBookmark && (
            <button type="button" aria-label="Saved materials" onClick={() => setView(view === 'saved' ? 'courses' : 'saved')}
              className={`relative flex h-9 w-9 items-center justify-center rounded-full ${view === 'saved' ? 'bg-[#16336d] text-white' : 'bg-[#e8edf7] text-[#16336d]'}`} style={{ minHeight: 0 }}>
              <Icon name="bookmark" className="h-[20px] w-[20px]" />
              {bookmarks.length > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-0.5 text-[9px] font-bold text-white">{bookmarks.length}</span>}
            </button>
          )}
          {recents.length > 0 && (
            <button type="button" aria-label="Recently opened" onClick={() => setView(view === 'recent' ? 'courses' : 'recent')}
              className={`flex h-9 w-9 items-center justify-center rounded-full ${view === 'recent' ? 'bg-[#16336d] text-white' : 'bg-[#e8edf7] text-[#16336d]'}`} style={{ minHeight: 0 }}>
              <Icon name="clock" className="h-[20px] w-[20px]" />
            </button>
          )}
        </div>
        </div>
        {/* Full width under the title row so line 1 never wraps
            beside the header buttons at 390/360. */}
        <p className="mt-0.5 text-sm text-[#667085]">
          <span className="block whitespace-nowrap">Slides, notes and resources by course</span>
          <span className="block whitespace-nowrap">{list.length} {list.length === 1 ? 'material' : 'materials'}</span>
        </p>
      </header>
      {loadError && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{loadError}</p>
      )}
      {toast && (
        <p role="status" className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">
          {toast}
        </p>
      )}
      {materials === null && <Skeleton rows={4} card />}

      {view === 'monitor' && canManage && (
        <ConversionMonitorPanel
          onRetry={(material) => void handleRetry(material)}
          onBack={() => setView('courses')}
        />
      )}

      {view !== 'courses' && view !== 'monitor' && (
        <section className="notes-list-view mb-4">
          <h2 className="mb-1.5 text-xs font-semibold tracking-wide text-[#667085]">
            {view === 'saved' ? `SAVED · ${savedMaterials.length}` : `RECENTLY OPENED · ${recents.length}`}
          </h2>
          {(view === 'saved' ? savedMaterials : recents).length ? (
            <div className="overflow-hidden rounded-[20px] border border-[#e7e8e3] bg-white shadow-[0_3px_14px_rgba(22,51,109,0.06)]">
              {(view === 'saved' ? savedMaterials : recents).map((material, index) => (
                <MaterialRow
                  key={material.id}
                  material={material}
                  showCourse
                  divided={index > 0}
                  bookmarked={bookmarks.includes(material.id)}
                  canManage={canManage}
                  onBookmark={canBookmark ? () => handleBookmark(material) : undefined}
                  onOpen={() => handleOpen(material, view === 'saved' ? savedMaterials : recents)}
                  onRetry={() => void handleRetry(material)}
                />
              ))}
            </div>
          ) : (
            <p className="rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085]">
              Nothing saved yet. Tap the bookmark on a material.
            </p>
          )}
        </section>
      )}

      {view === 'courses' && (
        <section className="mb-4">
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <h2 className="text-xs font-semibold tracking-wide text-[#667085]">
              YOUR COURSES · {myCourses.length}
            </h2>
            <span className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#16336d]">All courses</span>
              <button
                type="button"
                role="switch"
                aria-checked={showAll}
                aria-label="All courses"
                onClick={() => {
                  setShowAll((prev) => !prev);
                  setCourseQuery('');
                }}
                className={`notes-all-toggle relative h-7 w-12 shrink-0 rounded-full transition-colors ${showAll ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                style={{ minHeight: 0, minWidth: 0 }}
              >
                <span className={`notes-all-toggle-knob absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform duration-300 ${showAll ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </span>
          </div>
          {showAll && (
            <input
              type="search"
              value={courseQuery}
              onChange={(event) => setCourseQuery(event.target.value)}
              placeholder="Search code, name or alias (oop, tnw…)"
              aria-label="Search courses"
              className="mb-2 w-full rounded-md border border-[#e1e4df] bg-white px-3 py-2 text-xs text-[#1d2939] outline-none focus:border-[#16336d]"
            />
          )}
          {/* While searching other courses, my courses step aside so
              results sit right under the search box. */}
          {!courseQuery.trim() && (
            myWithMaterials.length > 0 ? (
              <div className="notes-course-grid space-y-2">{myWithMaterials.map(courseCard)}</div>
            ) : (
              <p className="rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085]">
                No materials in your courses yet. Turn on All courses to browse everything.
              </p>
            )
          )}
          {showAll && (
            courseResults.length > 0 ? (
              <div className={`notes-course-grid space-y-2 ${courseQuery.trim() ? '' : 'mt-2'}`}>
                {courseResults.map(courseCard)}
              </div>
            ) : (
              <p className={`rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085] ${courseQuery.trim() ? '' : 'mt-2'}`}>
                {courseQuery.trim()
                  ? 'No matching courses.'
                  : 'No other courses have materials yet. Search to browse all courses.'}
              </p>
            )
          )}
        </section>
      )}
      {viewer}
    </main>
  );
}

function MaterialRow({
  material, showCourse, divided, canManage, bookmarked, onBookmark, onOpen, onEdit, onDelete, onRetry,
}: {
  material: Material;
  showCourse?: boolean;
  divided?: boolean;
  canManage?: boolean;
  bookmarked?: boolean;
  onBookmark?: () => void;
  onOpen: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onRetry?: () => void;
}) {
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const menuOpen = menuPos !== null;
  const toggleMenu = (event: MouseEvent<HTMLButtonElement>) => {
    if (menuOpen) { setMenuPos(null); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - rect.right);
    // Menu is ~104px tall; flip above the row when it would run
    // past the viewport bottom (fixed, so the card cannot clip it).
    setMenuPos(rect.bottom + 112 > window.innerHeight - 96
      ? { bottom: window.innerHeight - rect.top + 4, right }
      : { top: rect.bottom + 4, right });
  };
  const metaRest = [showCourse ? material.courseCode : null,
    materialMeta({ ...material, label: '' }) || null].filter(Boolean).join(' · ');
  return (
    <div className={`relative flex items-center ${divided ? 'border-t border-[#eef2f8]' : ''}`}>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 px-4 py-[13px] text-left"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] notes-tile bg-[#e3ecfb] text-[#16336d]">
          <Icon name={materialIconName(material)} className="h-[22px] w-[22px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[15px] font-semibold leading-snug text-[#172235]">
            {material.title}
          </span>
          {material.details?.trim() && (
            <span className="mt-0.5 block line-clamp-2 text-[12.5px] text-[#667085]">{material.details}</span>
          )}
          {(material.label?.trim() || metaRest) && (
            <span className="mt-0.5 block text-[12.5px] text-[#667085]">
              {material.label?.trim() && (
                <span className="font-bold text-[#16336d]">{material.label.trim()}</span>
              )}
              {material.label?.trim() && metaRest ? ' · ' : ''}
              {metaRest}
            </span>
          )}
        </span>
        {!onBookmark && !canManage && (
          <Icon name="chevron" className="h-[19px] w-[19px] shrink-0 text-[#a5b2c6]" />
        )}
      </button>
      {canManage && onRetry && material.conversionStatus === 'failed' && (
        <button
          type="button"
          onClick={onRetry}
          className="mr-1 shrink-0 rounded-full bg-[#16336d] px-3 py-1.5 text-xs font-semibold text-white"
          style={{ minHeight: 0 }}
        >
          Retry
        </button>
      )}
      {onBookmark && (
        <button
          type="button"
          aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark material'}
          onClick={onBookmark}
          className={`flex h-10 w-10 shrink-0 items-center justify-center bg-transparent ${bookmarked ? 'text-amber-500' : 'text-[#344054]'}`}
          style={{ minHeight: 40, minWidth: 40 }}
        >
          <Icon name="bookmark" className={`h-5 w-5 ${bookmarked ? 'fill-current' : ''}`} />
        </button>
      )}
      {canManage && onEdit && onDelete && (
        <>
          <button
            type="button"
            aria-label={`Options for ${material.title}`}
            aria-expanded={menuOpen}
            onClick={toggleMenu}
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
                onClick={() => setMenuPos(null)}
              />
              <div className="picker-overlay fixed z-40 w-44 overflow-hidden rounded-2xl border border-[#e7e8e3] shadow-xl" style={menuPos}>
                <button
                  type="button"
                  className="picker-option flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm font-semibold"
                  onClick={() => { setMenuPos(null); onEdit(); }}
                >
                  <Icon name="pencil" className="h-4 w-4" /> Edit
                </button>
                <button
                  type="button"
                  className="picker-option flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm font-semibold text-red-600"
                  onClick={() => { setMenuPos(null); onDelete(); }}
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
  userId, courseId, loading, bookmarks, onBookmark, onBack, onOpen, onChanged, onDeleted,
}: {
  title: string;
  subtitle: string;
  materials: Material[];
  grouped: boolean;
  initialKind: MaterialKind;
  canManage: boolean;
  canAdd: boolean;
  userId: string | null;
  courseId: string;
  loading: boolean;
  bookmarks: number[];
  onBookmark?: (material: Material) => void;
  onBack: () => void;
  onOpen: (material: Material, siblings: Material[]) => void;
  onChanged: (next: Material[]) => void;
  onDeleted: (id: number) => void;
}) {
  const [kind, setKind] = useState<MaterialKind>(initialKind);
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState<{ editing: Material | null } | null>(null);
  const [toast, setToast] = useState('');
  // Sort (Jim, 25 Dec 2026): recent first unless the user picks
  // otherwise; the choice is remembered per account on this
  // device. Saved/Recent views keep their own order.
  const [sort, setSort] = useState<MaterialSort>(() => loadMaterialSort(userId));
  const [sortOpen, setSortOpen] = useState(false);
  useEffect(() => { setSort(loadMaterialSort(userId)); }, [userId]);
  const chooseSort = (next: MaterialSort) => {
    setSort(next);
    saveMaterialSort(userId, next);
    setSortOpen(false);
  };
  // Phone back closes the sort menu first; closing any other way
  // pops the trap so entries never stack (GridMenu pattern).
  const sortTrapId = useRef(`material-sort-${Math.random().toString(36).slice(2)}`);
  const sortTrapActive = useRef(false);
  useEffect(() => {
    if (!sortOpen) return;
    window.history.pushState(
      historyStateWith(window.history.state, { bottomSheetTrap: sortTrapId.current }), '',
    );
    sortTrapActive.current = true;
    const onPop = () => {
      if (isBottomSheetTrapEntry(window.history.state, sortTrapId.current)) return;
      sortTrapActive.current = false;
      setSortOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (sortTrapActive.current && isBottomSheetTrapEntry(window.history.state, sortTrapId.current)) {
        sortTrapActive.current = false;
        window.history.back();
      }
    };
  }, [sortOpen]);
  const closeSort = () => setSortOpen(false);
  const counts = materialCounts(materials);
  const inKind = sortMaterials(
    materials.filter((material) => material.kind === kind),
    sort,
  );
  const visible = searchMaterials(inKind, query);
  const activeEntry = MATERIAL_KINDS.find((entry) => entry.kind === kind) ?? MATERIAL_KINDS[0];

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 2200);
  };

  const handleRetry = async (material: Material) => {
    try {
      const saved = await retryMaterialConversion(material.id);
      onChanged(materials.map((entry) => (entry.id === saved.id ? saved : entry)));
      showToast('Converting to PDF…');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not retry conversion.');
    }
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
        {canAdd && (
          <button
            type="button"
            onClick={() => setSheet({ editing: null })}
            className="ml-auto shrink-0 rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#102958]"
            style={{ minHeight: 0 }}
          >
            {activeEntry.addLabel}
          </button>
        )}
      </div>
      <h1 className="mt-[7px] text-[25px] font-semibold leading-[1.15] tracking-[-0.02em] text-[#172235]">{title}</h1>
      {subtitle && <p className="mt-0.5 text-sm text-[#5b6b84]">{subtitle}</p>}

      <div className="relative mb-3 mt-3.5 flex items-stretch gap-2">
        <div
          role="tablist"
          aria-label="Material type"
          className="notes-seg relative flex min-w-0 flex-1 rounded-full bg-[#e2eaf6]/85 p-[5px] shadow-[inset_0_1px_3px_rgba(22,51,109,0.06)]"
        >
          <span
            aria-hidden
            className="notes-seg-thumb absolute bottom-[5px] top-[5px] rounded-full bg-white shadow-[0_2px_8px_rgba(22,51,109,0.14)] transition-transform duration-300 ease-out"
            style={{
              left: 5,
              width: `calc((100% - 10px) / ${MATERIAL_KINDS.length})`,
              transform: `translateX(${Math.max(0, MATERIAL_KINDS.findIndex((entry) => entry.kind === kind)) * 100}%)`,
            }}
          />
          {MATERIAL_KINDS.map((entry) => {
            const selected = kind === entry.kind;
            return (
              <button
                key={entry.kind}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setKind(entry.kind)}
                className={`relative z-10 min-w-0 flex-1 whitespace-nowrap rounded-full px-0.5 py-2.5 text-[14.5px] leading-none transition-colors duration-300 ${
                  selected
                    ? 'notes-seg-on font-bold text-[#172235]'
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
        <button
          type="button"
          aria-label="Sort materials"
          aria-haspopup="menu"
          aria-expanded={sortOpen}
          onClick={() => (sortOpen ? closeSort() : setSortOpen(true))}
          className="notes-sort-btn notes-sort-default flex w-11 shrink-0 items-center justify-center rounded-full bg-[#e2eaf6]/85 text-[#16336d] shadow-[inset_0_1px_3px_rgba(22,51,109,0.06)]"
          style={{ minHeight: 0, minWidth: 44 }}
        >
          <Icon name="sort" className="h-5 w-5" />
        </button>
        {sortOpen && (
          <>
            <button
              type="button"
              aria-hidden
              tabIndex={-1}
              className="fixed inset-0 z-30 cursor-default"
              style={{ minHeight: 0, minWidth: 0 }}
              onClick={closeSort}
            />
            <div
              role="menu"
              aria-label="Sort materials"
              className="picker-overlay absolute right-0 top-full z-40 mt-2 w-52 overflow-hidden rounded-2xl border border-[#e7e8e3] shadow-xl"
            >
              {MATERIAL_SORTS.map((entry) => {
                const selected = sort === entry.sort;
                return (
                  <button
                    key={entry.sort}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className="picker-option flex w-full items-center justify-between gap-2.5 px-4 py-3 text-left text-sm font-semibold"
                    onClick={() => chooseSort(entry.sort)}
                  >
                    {entry.label}
                    {selected && (
                      <span className="text-[#16336d]">
                        <Icon name="check" className="h-4 w-4" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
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
                bookmarked={bookmarks.includes(material.id)}
                onBookmark={onBookmark ? () => onBookmark(material) : undefined}
                onOpen={() => onOpen(material, inKind)}
                onRetry={canManage ? () => void handleRetry(material) : undefined}
                onEdit={() => setSheet({ editing: material })}
                onDelete={() => void handleDelete(material)}
              />
            ))}
          </div>
        </section>
      ))}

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
            showToast(saved.conversionStatus === 'converting' ? 'Converting to PDF…' : isNew ? 'Added' : 'Saved');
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
  const [details, setDetails] = useState(editing?.details ?? '');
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
      file,
      editing: Boolean(editing),
      hasFile: Boolean(editing?.hasFile),
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    if (!navigator.onLine) {
      setFormError('You are offline. Connect to the internet, then try again — nothing was uploaded.');
      return;
    }
    // Resource PDF -> link: a new/changed link replaces the PDF
    // (server deletes it), so confirm before it is gone.
    if (editing?.hasFile && effectiveKind === 'resources' && !file
      && linkUrl.trim() && linkUrl.trim() !== (editing.linkUrl ?? '')) {
      const ok = await confirmDialog(
        'Replace the attached PDF with this link? The PDF will be deleted.',
        { title: 'Switch to link', confirmLabel: 'Replace PDF', danger: true },
      );
      if (!ok) return;
    }
    setSaving(true);
    setFormError('');
    try {
      if (editing) {
        const saved = await updateMaterial(editing.id, {
          title, details, label, linkUrl: effectiveKind === 'resources' ? linkUrl : (editing.linkUrl ?? ''),
        }, effectiveKind === 'resources' ? file : null);
        onSaved(saved, false);
      } else {
        const saved = await createMaterial({
          courseId, kind: effectiveKind, title, details, label,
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
      {/* Save/Cancel keep focus on mousedown (TaskForm pattern):
          blurring first closes the keyboard, the sheet drops, and
          the tap misses Save / lands on the backdrop, closing the
          sheet unsaved — Jim's title edit that did not add. */}
      <div className="flex items-center justify-between px-1 pb-1 pt-1">
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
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
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void save()}
          disabled={saving}
          className="text-sm font-bold text-[#16336d] disabled:opacity-50"
          style={{ minHeight: 0 }}
        >
          {saving ? 'Saving…' : editing ? 'Save' : 'Add'}
        </button>
      </div>

      <div className="space-y-3 px-1 pb-2 pt-2">
        {formError && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-700">
            {formError}
          </p>
        )}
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
          <label htmlFor="material-details" className="mb-1 block text-xs font-bold text-[#475467]">
            Details <span className="font-semibold text-[#98a2b3]">(optional)</span>
          </label>
          <textarea
            id="material-details"
            value={details}
            onChange={(event) => setDetails(event.target.value)}
            placeholder="What this covers…"
            rows={3}
            className={`${inputClass} resize-none`}
          />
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

        {(!editing || effectiveKind === 'resources') && (
          <div>
            <span className="mb-1 block text-xs font-bold text-[#475467]">
              {editing ? 'PDF file (instead of the link)' : effectiveKind === 'resources' ? 'PDF file or link'
                : effectiveKind === 'slides' ? 'PDF, PPT or PPTX file' : 'PDF file'}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept={effectiveKind === 'slides'
                ? 'application/pdf,.pdf,.ppt,.pptx,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation'
                : 'application/pdf,.pdf'}
              className="sr-only"
              aria-label={effectiveKind === 'slides' ? 'Choose PDF, PPT or PPTX file' : 'Choose PDF file'}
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
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => fileInputRef.current?.click()}
              className={`flex w-full items-center gap-2.5 rounded-xl border border-dashed px-3.5 py-3 text-left text-sm font-semibold ${
                errors.file ? 'border-[#d92d20] text-red-700' : 'border-[#aebfd9] text-[#16336d]'
              }`}
              {...invalidProps('material-file', errors.file)}
            >
              <Icon name="upload" className="h-5 w-5 shrink-0" />
              <span className="min-w-0 break-words">
                {file ? `${file.name} · ${formatMaterialSize(file.size)}`
                  : effectiveKind === 'slides' ? 'Choose PDF, PPT or PPTX (max 10 MB)' : 'Choose PDF (max 10 MB)'}
              </span>
            </button>
            <FieldError id="material-file-error" message={errors.file} />
          </div>
        )}

        {editing?.hasFile && (
          <p className="rounded-xl bg-[#eef2fa] px-3 py-2 text-xs font-semibold text-[#16336d]">
            {editing.originalFormat
              ? `${editing.originalFormat.toUpperCase()} attached${editing.conversionStatus === 'converting' ? ' · converting to PDF…' : editing.conversionStatus === 'failed' ? ' · conversion failed' : ' · converted to PDF'}. Delete and re-add to replace the file.`
              : `PDF attached${editing.sizeBytes ? ` · ${formatMaterialSize(editing.sizeBytes)}` : ''}.${effectiveKind === 'resources' ? ' Choose a new PDF above to replace it, or paste a link below to switch to a link.' : ' Delete and re-add to replace the file.'}`}
          </p>
        )}

        {effectiveKind === 'resources' && (
          <div>
            <label htmlFor="material-link" className="mb-1 block text-xs font-bold text-[#475467]">
              Link <span className="font-semibold text-[#98a2b3]">(instead of a PDF)</span>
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

      </div>
    </BottomSheet>
  );
}

// Owner-only conversion monitoring: provider credits, routing
// order/enable/force controls, converting/stuck/failed counts
// and the failed list with Retry. Rendered only for the owner;
// the API answers 403 to everyone else.
function ConversionMonitorPanel({
  onRetry, onBack,
}: {
  onRetry: (material: Material) => void;
  onBack: () => void;
}) {
  const [monitor, setMonitor] = useState<ConversionMonitor | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const refresh = () => {
    void fetchConversionMonitor()
      .then((next) => { setMonitor(next); setError(''); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load conversion status.'));
  };
  useEffect(refresh, []);

  const save = async (config: ConversionConfig) => {
    if (!monitor || saving) return;
    setSaving(true);
    try {
      const saved = await saveConversionConfig(config);
      setMonitor({ ...monitor, config: saved });
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save provider settings.');
    } finally {
      setSaving(false);
    }
  };
  const move = (id: string, delta: number) => {
    if (!monitor) return;
    const order = [...monitor.config.order];
    const index = order.indexOf(id);
    const next = index + delta;
    if (index < 0 || next < 0 || next >= order.length) return;
    [order[index], order[next]] = [order[next], order[index]];
    void save({ ...monitor.config, order });
  };
  const toggleEnabled = (id: string) => {
    if (!monitor) return;
    const disabled = monitor.config.disabled.includes(id)
      ? monitor.config.disabled.filter((entry) => entry !== id)
      : [...monitor.config.disabled, id];
    void save({ ...monitor.config, disabled });
  };
  const when = (value: string | null) => value
    ? new Date(value).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : 'Never';

  return (
    <section className="notes-list-view mb-4" aria-label="Conversion monitoring">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-xs font-semibold tracking-wide text-[#667085]">SLIDES CONVERSION</h2>
        <span className="flex items-center gap-2">
          <button type="button" onClick={refresh}
            className="rounded-full bg-[#e8edf7] px-3 py-1.5 text-xs font-semibold text-[#16336d]" style={{ minHeight: 0 }}>
            Refresh credits
          </button>
          <button type="button" onClick={onBack}
            className="rounded-full bg-[#e8edf7] px-3 py-1.5 text-xs font-semibold text-[#16336d]" style={{ minHeight: 0 }}>
            Back
          </button>
        </span>
      </div>
      {error && (
        <p role="alert" className="mb-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>
      )}
      {!monitor && !error && <Skeleton rows={3} card />}
      {monitor && (
        <>
          <p className="mb-2 text-sm text-[#667085]">
            Converting {monitor.converting} · Stuck {monitor.stuck} · Failed {monitor.failed}
            {monitor.config.force
              ? ` · Forced: ${monitor.providers.find((p) => p.id === monitor.config.force)?.label ?? monitor.config.force}`
              : ' · Automatic routing in the order below'}
          </p>
          <div className="space-y-2">
            {monitor.providers.map((provider, index) => (
              <div key={provider.id}
                className="rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-3 shadow-[0_3px_14px_rgba(22,51,109,0.06)]">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-[#172235]">
                      {index + 1}. {provider.label}
                      {!provider.enabled && <span className="font-normal text-[#667085]"> · Disabled</span>}
                      {monitor.config.force === provider.id && (
                        <span className="font-normal text-[#16336d]"> · Forced</span>
                      )}
                    </span>
                    <span className="block text-xs text-[#667085]">{provider.note} · {provider.cost} credits per file</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <button type="button" aria-label={`Move ${provider.label} up`} disabled={index === 0 || saving}
                      onClick={() => move(provider.id, -1)}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d] disabled:opacity-40"
                      style={{ minHeight: 32, minWidth: 32 }}>
                      <Icon name="chevron" className="h-4 w-4 -rotate-90" />
                    </button>
                    <button type="button" aria-label={`Move ${provider.label} down`}
                      disabled={index === monitor.providers.length - 1 || saving}
                      onClick={() => move(provider.id, 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8edf7] text-[#16336d] disabled:opacity-40"
                      style={{ minHeight: 32, minWidth: 32 }}>
                      <Icon name="chevron" className="h-4 w-4 rotate-90" />
                    </button>
                  </span>
                </div>
                <p className={`mt-1.5 text-sm font-semibold ${provider.low ? 'text-red-700' : 'text-[#172235]'}`}>
                  {!provider.configured
                    ? 'Not configured'
                    : provider.remaining === null
                      ? 'Credits unknown'
                      : `${provider.remaining} credits left${provider.low ? ' — low' : ''}`}
                  {provider.used !== null && provider.total !== null
                    ? <span className="font-normal text-[#667085]"> · used {provider.used} of {provider.total}</span>
                    : null}
                </p>
                {provider.creditError && (
                  <p className="mt-0.5 text-xs font-semibold text-red-700">{provider.creditError}</p>
                )}
                <p className="mt-0.5 text-xs text-[#667085]">
                  Last success {when(provider.lastSuccessAt)}
                  {provider.lastFailureAt
                    ? ` · Last failure ${when(provider.lastFailureAt)}${provider.lastFailureError ? `: ${provider.lastFailureError}` : ''}`
                    : ''}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" disabled={saving} onClick={() => toggleEnabled(provider.id)}
                    className="rounded-full bg-[#e8edf7] px-3 py-1.5 text-xs font-semibold text-[#16336d] disabled:opacity-50"
                    style={{ minHeight: 0 }}>
                    {provider.enabled ? 'Disable' : 'Enable'}
                  </button>
                  {monitor.config.force === provider.id ? (
                    <button type="button" disabled={saving}
                      onClick={() => void save({ ...monitor.config, force: null })}
                      className="rounded-full bg-[#16336d] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                      style={{ minHeight: 0 }}>
                      Stop forcing
                    </button>
                  ) : (
                    <button type="button" disabled={saving}
                      onClick={() => void save({ ...monitor.config, force: provider.id })}
                      className="rounded-full bg-[#e8edf7] px-3 py-1.5 text-xs font-semibold text-[#16336d] disabled:opacity-50"
                      style={{ minHeight: 0 }}>
                      Force this provider
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {monitor.failedMaterials.length > 0 && (
            <>
              <h3 className="mb-1.5 mt-4 text-xs font-semibold tracking-wide text-[#667085]">
                FAILED · {monitor.failedMaterials.length}
              </h3>
              <div className="overflow-hidden rounded-[20px] border border-[#e7e8e3] bg-white shadow-[0_3px_14px_rgba(22,51,109,0.06)]">
                {monitor.failedMaterials.map((material, index) => (
                  <MaterialRow
                    key={material.id}
                    material={material}
                    showCourse
                    divided={index > 0}
                    canManage
                    onOpen={() => undefined}
                    onRetry={() => { onRetry(material); window.setTimeout(refresh, 800); }}
                  />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
