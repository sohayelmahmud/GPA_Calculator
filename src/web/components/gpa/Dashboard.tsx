import { useEffect, useRef, useState } from 'react';
import type {
  AppData,
  Course,
  GradingScheme,
  MarkKind,
  MarkPart,
  PreviousSemester,
} from '@shared/types';
import { computeSemester, computeCGPA, round2 } from '@shared/grade';
import { classifySemesters } from '@shared/semesterCompletion';
import { historyStateWith, isBottomSheetTrapEntry, tabLayerBackAction, type TabLayer } from '@shared/backNavigation';
import CourseForm from '@/components/gpa/CourseForm';
import { DetailedCourseCard } from '@/components/gpa/CourseCards';
import { GpaSummaryCard, PreviousSemesterCard } from '@/components/gpa/StatCards';
import { Icon } from '@/components/shared';
import {
  fetchPreferences, hasPendingPreferenceSync, loadActiveSemesterId,
  saveActiveSemesterId, syncActiveSemesterId,
} from '@/lib/studentHubApi';

interface Props {
  program?: string | null;
  userId?: string;
  data: AppData;
  addSemester: (name: string) => string;
  updateSemester: (id: string, name: string) => void;
  reorderSemesters: (ids: string[]) => void;
  deleteSemester: (id: string) => void;
  addCourse: (
    semesterId: string,
    name: string,
    credits: number,
    hasLab: boolean,
    theoryCredits: number | null,
    labCredits: number | null,
    scheme: GradingScheme,
  ) => void;
  updateCourse: (
    id: string,
    updates: Partial<Omit<Course, 'id' | 'user_id'>>,
  ) => void;
  deleteCourse: (id: string) => void;
  addMark: (
    courseId: string,
    part: MarkPart,
    kind: MarkKind,
    label: string | null,
    max: number,
    obtained?: number | null,
  ) => void;
  updateMark: (
    id: string,
    updates: { label?: string | null; obtained?: number | null; max?: number },
  ) => void;
  deleteMark: (id: string) => void;
  updatePreviousSemesters: (previousSemesters: PreviousSemester[]) => void;
}

export default function Dashboard({
  program,
  userId,
  data,
  addSemester,
  updateSemester,
  reorderSemesters,
  deleteSemester,
  addCourse,
  updateCourse,
  deleteCourse,
  addMark,
  updateMark,
  deleteMark,
  updatePreviousSemesters,
}: Props) {
  // Default semester (persisted per account) is separate from the
  // semester being viewed: tapping a chip only views it, Default in
  // the hold menu is what changes the saved default.
  const [defaultSemesterId, setDefaultSemesterId] = useState<string | null>(
    () => loadActiveSemesterId(userId) ?? data.semesters[0]?.id ?? null,
  );
  const [selectedSemesterId, setSelectedSemesterId] = useState<string | null>(
    () => loadActiveSemesterId(userId) ?? data.semesters[0]?.id ?? null,
  );
  const [newSemName, setNewSemName] = useState('');
  const [showSemForm, setShowSemForm] = useState(false);
  const [showCourseForm, setShowCourseForm] = useState(false);
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [editingSemId, setEditingSemId] = useState<string | null>(null);
  const [editingSemName, setEditingSemName] = useState('');
  const [confirmDeleteSem, setConfirmDeleteSem] = useState<{ id: string; name: string } | null>(null);
  const [confirmDeleteCourse, setConfirmDeleteCourse] = useState<{ id: string; name: string } | null>(null);
  // Semester chip hold menu, same pattern as task list tabs:
  // hold (or right-click on PC) opens Rename/Reorder/Default/Delete.
  const [semMenu, setSemMenu] = useState<{ id: string; name: string; x: number; y: number } | null>(null);
  const [reorderSemMode, setReorderSemMode] = useState(false);
  const [draggingSem, setDraggingSem] = useState<string | null>(null);
  const [dragSemDx, setDragSemDx] = useState(0);
  const semHoldTimer = useRef<number | undefined>(undefined);
  const semPressStart = useRef<{ x: number; y: number } | null>(null);
  const semSuppressClick = useRef(false);
  const semMenuReleasePending = useRef(false);
  const semDragRef = useRef<{ id: string; startX: number; lastSwapX: number } | null>(null);
  const semBtnRefs = useRef(new Map<string, HTMLButtonElement>());

  const selectedSemester =
    data.semesters.find((s) => s.id === selectedSemesterId) ?? data.semesters[0] ?? null;

  useEffect(() => {
    const storedId = loadActiveSemesterId(userId);
    if (storedId && data.semesters.some((semester) => semester.id === storedId)) {
      setDefaultSemesterId(storedId);
    }
  }, [data.semesters, userId]);

  // Active semester follows the account: DB copy wins on sign-in,
  // local per-user cache renders instantly, guest stays local-only.
  // The local key is already per-user, so another account's choice
  // on this device is never read or migrated.
  const semesterSyncForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!userId || data.semesters.length === 0) return;
    const signature = `${userId}:${data.semesters.map((s) => s.id).join(',')}`;
    if (semesterSyncForRef.current === signature) return;
    semesterSyncForRef.current = signature;
    let cancelled = false;
    void (async () => {
      try {
        if (hasPendingPreferenceSync(userId, 'activeSemesterId')) {
          await syncActiveSemesterId(userId, loadActiveSemesterId(userId));
          return;
        }
        const localAtStart = loadActiveSemesterId(userId);
        const prefs = await fetchPreferences(userId);
        if (cancelled || loadActiveSemesterId(userId) !== localAtStart) return;
        if (prefs && 'activeSemesterId' in prefs) {
          const serverId = prefs.activeSemesterId ?? null;
          if (serverId && data.semesters.some((s) => s.id === serverId)) {
            saveActiveSemesterId(userId, serverId);
            setDefaultSemesterId(serverId);
            setSelectedSemesterId(serverId);
          } else {
            // Saved semester was deleted: fall back and correct account.
            const fallback = data.semesters[0]?.id ?? null;
            saveActiveSemesterId(userId, fallback);
            setDefaultSemesterId(fallback);
            setSelectedSemesterId(fallback);
            await syncActiveSemesterId(userId, fallback);
          }
        } else if (localAtStart && data.semesters.some((s) => s.id === localAtStart)) {
          // First save for this account: migrate the local choice up.
          await syncActiveSemesterId(userId, localAtStart);
        }
      } catch {
        // Offline: local cache keeps working, pending flag retries.
        semesterSyncForRef.current = null;
      }
    })();
    return () => { cancelled = true; };
  }, [userId, data.semesters]);

  const selectSemester = (id: string | null) => {
    setSelectedSemesterId(id);
  };

  const setDefaultSemester = (id: string | null) => {
    setDefaultSemesterId(id);
    setSelectedSemesterId(id);
    saveActiveSemesterId(userId, id);
    if (userId) void syncActiveSemesterId(userId, id).catch(() => undefined);
  };

  // Current CGPA depends on which semesters are actually completed
  // (every course graded), not on which semester is selected.
  const { completed: completedSemesters, incomplete: incompleteSemesters } =
    classifySemesters(data.semesters, data.courses, data.marks, data.gradeScale);
  const currentCgpaResult = computeCGPA(
    completedSemesters,
    data.courses,
    data.marks,
    data.gradeScale,
    data.previousSemesters ?? [],
  );
  const provisionalCgpaResult = computeCGPA(
    data.semesters,
    data.courses,
    data.marks,
    data.gradeScale,
    data.previousSemesters ?? [],
  );
  const cgpaIsProvisional =
    provisionalCgpaResult.provisional ||
    incompleteSemesters.some((semester) =>
      data.courses.some((course) => course.semester_id === semester.id),
    );

  const semResult = selectedSemester
    ? computeSemester(selectedSemester, data.courses, data.marks, data.gradeScale)
    : null;

  const clearSemHold = () => {
    window.clearTimeout(semHoldTimer.current);
    semPressStart.current = null;
  };

  const openSemMenu = (sem: { id: string; name: string }, rect: DOMRect) => {
    setSemMenu({
      id: sem.id,
      name: sem.name,
      x: Math.min(Math.max(rect.left, 12), window.innerWidth - 196),
      y: Math.min(rect.bottom + 6, window.innerHeight - 220),
    });
  };

  const handleSemPointerDown = (e: React.PointerEvent<HTMLButtonElement>, sem: { id: string; name: string }) => {
    if (e.button !== 0) return; // right-click opens menu via contextmenu, no hold timer
    semSuppressClick.current = false;
    if (reorderSemMode) {
      e.preventDefault();
      e.stopPropagation();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      semDragRef.current = { id: sem.id, startX: e.clientX, lastSwapX: e.clientX };
      setDraggingSem(sem.id);
      setDragSemDx(0);
      try { navigator.vibrate?.(10); } catch { /* unsupported */ }
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    semPressStart.current = { x: e.clientX, y: e.clientY };
    window.clearTimeout(semHoldTimer.current);
    semHoldTimer.current = window.setTimeout(() => {
      if (!semPressStart.current) return;
      semSuppressClick.current = true;
      try { navigator.vibrate?.(12); } catch { /* unsupported */ }
      openSemMenu(sem, rect);
      semMenuReleasePending.current = true;
      const releaseDone = () => {
        window.removeEventListener('pointerup', releaseDone);
        window.removeEventListener('pointercancel', releaseDone);
        window.setTimeout(() => { semMenuReleasePending.current = false; }, 50);
      };
      window.addEventListener('pointerup', releaseDone);
      window.addEventListener('pointercancel', releaseDone);
      semPressStart.current = null;
    }, 350);
  };

  const handleSemPointerMove = (e: React.PointerEvent<HTMLButtonElement>, sem: { id: string }) => {
    if (reorderSemMode && semDragRef.current?.id === sem.id) {
      e.preventDefault();
      setDragSemDx(e.clientX - semDragRef.current.startX);
      const fromIdx = data.semesters.findIndex((s) => s.id === sem.id);
      if (fromIdx < 0) return;
      const swapStep = Math.sign(e.clientX - semDragRef.current.lastSwapX) as -1 | 0 | 1;
      if (swapStep === 0) return;
      const targetIdx = fromIdx + swapStep;
      if (targetIdx < 0 || targetIdx >= data.semesters.length) return;
      const targetEl = semBtnRefs.current.get(data.semesters[targetIdx].id);
      if (!targetEl) return;
      const targetRect = targetEl.getBoundingClientRect();
      const crossed = swapStep > 0
        ? e.clientX > targetRect.left + targetRect.width / 2
        : e.clientX < targetRect.left + targetRect.width / 2;
      if (crossed) {
        const ids = data.semesters.map((s) => s.id);
        [ids[fromIdx], ids[targetIdx]] = [ids[targetIdx], ids[fromIdx]];
        reorderSemesters(ids);
        semDragRef.current = { id: sem.id, startX: e.clientX, lastSwapX: e.clientX };
        setDragSemDx(0);
      }
      return;
    }
    if (semPressStart.current
      && Math.hypot(e.clientX - semPressStart.current.x, e.clientY - semPressStart.current.y) > 10) {
      clearSemHold();
    }
  };

  const handleSemPointerUpOrCancel = () => {
    clearSemHold();
    if (semDragRef.current) {
      semDragRef.current = null;
      setDraggingSem(null);
      setDragSemDx(0);
    }
  };

  useEffect(() => () => { window.clearTimeout(semHoldTimer.current); }, []);

  // Back layer for chip menu / reorder, same trap as task list tabs:
  // phone back closes the menu, or exits reorder like Done.
  const semLayer: TabLayer = semMenu ? 'menu' : reorderSemMode ? 'reorder' : null;
  const semLayerRef = useRef<TabLayer>(null);
  semLayerRef.current = semLayer;
  const semLayerTrapId = useRef(`sem-layer-${Math.random().toString(36).slice(2)}`);
  const semLayerTrapActive = useRef(false);
  useEffect(() => {
    const trapId = semLayerTrapId.current;
    const onPop = () => {
      if (!semLayerTrapActive.current) return;
      if (isBottomSheetTrapEntry(window.history.state, trapId)) {
        if (!semLayerRef.current) {
          semLayerTrapActive.current = false;
          window.history.back();
        }
        return;
      }
      semLayerTrapActive.current = false;
      const action = tabLayerBackAction(semLayerRef.current);
      if (action === 'close-menu') setSemMenu(null);
      if (action === 'exit-reorder') {
        setReorderSemMode(false);
        setDraggingSem(null);
        setDragSemDx(0);
        semDragRef.current = null;
      }
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (semLayerTrapActive.current && isBottomSheetTrapEntry(window.history.state, trapId)) {
        semLayerTrapActive.current = false;
        window.history.back();
      }
    };
  }, []);
  useEffect(() => {
    const trapId = semLayerTrapId.current;
    if (semLayer && !semLayerTrapActive.current) {
      window.history.pushState(historyStateWith(window.history.state, { bottomSheetTrap: trapId }), '');
      semLayerTrapActive.current = true;
    } else if (!semLayer && semLayerTrapActive.current
      && isBottomSheetTrapEntry(window.history.state, trapId)) {
      semLayerTrapActive.current = false;
      window.history.back();
    }
  }, [semLayer]);

  const handleAddSemester = () => {
    if (!newSemName.trim()) return;
    const newId = addSemester(newSemName.trim());
    if (data.semesters.length === 0) setDefaultSemester(newId);
    else selectSemester(newId);
    setNewSemName('');
    setShowSemForm(false);
  };

  const handleAddCourse = (
    name: string,
    credits: number,
    hasLab: boolean,
    theoryCredits: number | null,
    labCredits: number | null,
    scheme: GradingScheme,
  ) => {
    if (!selectedSemester) return;
    addCourse(selectedSemester.id, name, credits, hasLab, theoryCredits, labCredits, scheme);
    setShowCourseForm(false);
  };

  return (
    <div className="gpa-dashboard space-y-4">
      {/* Stats */}
      <div className="space-y-2">
        <GpaSummaryCard
          currentCgpa={
            currentCgpaResult.cgpa !== null ? round2(currentCgpaResult.cgpa).toFixed(2) : '—'
          }
          currentCgpaCredits={
            currentCgpaResult.totalCredits > 0 ? currentCgpaResult.totalCredits : null
          }
          sgpa={
            semResult?.sgpa !== null && semResult?.sgpa !== undefined
              ? round2(semResult.sgpa).toFixed(2)
              : '—'
          }
          activeSemesterCredits={
            semResult && semResult.totalCredits > 0 ? semResult.totalCredits : null
          }
          provisionalCgpa={
            provisionalCgpaResult.cgpa !== null
              ? round2(provisionalCgpaResult.cgpa).toFixed(2)
              : '—'
          }
          provisionalCgpaCredits={
            provisionalCgpaResult.totalCredits > 0 ? provisionalCgpaResult.totalCredits : null
          }
          sgpaIsProvisional={semResult?.provisional ?? false}
          cgpaIsProvisional={cgpaIsProvisional}
        />
        <PreviousSemesterCard
          previousSemesters={data.previousSemesters ?? []}
          updatePreviousSemesters={updatePreviousSemesters}
        />
      </div>

      {/* Semester pills */}
      <div className="flex flex-wrap items-center gap-2">
        {data.semesters.map((sem, semIdx) => (
          <div key={sem.id} className="relative group inline-flex items-center">
            {editingSemId === sem.id ? (
              <form
                className="flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (editingSemName.trim()) updateSemester(sem.id, editingSemName.trim());
                  setEditingSemId(null);
                }}
              >
                <input
                  className="border rounded-md px-2 py-1 text-sm w-28"
                  value={editingSemName}
                  onChange={(e) => setEditingSemName(e.target.value)}
                  autoFocus
                  onBlur={() => {
                    if (editingSemName.trim()) updateSemester(sem.id, editingSemName.trim());
                    setEditingSemId(null);
                  }}
                />
              </form>
            ) : (
              <button
                type="button"
                ref={(el) => { if (el) semBtnRefs.current.set(sem.id, el); else semBtnRefs.current.delete(sem.id); }}
                aria-pressed={selectedSemester?.id === sem.id}
                aria-haspopup="menu"
                onClick={(e) => {
                  if (semSuppressClick.current || reorderSemMode) {
                    e.preventDefault();
                    semSuppressClick.current = false;
                    return;
                  }
                  selectSemester(sem.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (reorderSemMode) return;
                  semSuppressClick.current = true;
                  openSemMenu(sem, e.currentTarget.getBoundingClientRect());
                }}
                onPointerDown={(e) => handleSemPointerDown(e, sem)}
                onPointerMove={(e) => handleSemPointerMove(e, sem)}
                onPointerUp={handleSemPointerUpOrCancel}
                onPointerCancel={handleSemPointerUpOrCancel}
                style={{
                  WebkitTouchCallout: 'none',
                  WebkitUserSelect: 'none',
                  userSelect: 'none',
                  touchAction: reorderSemMode ? 'none' : undefined,
                  transform: draggingSem === sem.id ? `translate3d(${dragSemDx}px, 0, 0) scale(1.04)` : undefined,
                  zIndex: draggingSem === sem.id ? 20 : undefined,
                }}
                className={`min-h-11 px-3 py-1.5 rounded-xl text-sm font-medium transition-shadow select-none ${selectedSemester?.id === sem.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white text-gray-700 border border-gray-300 hover:border-indigo-400'
                  } ${reorderSemMode ? 'cursor-grab ring-1 ring-dashed ring-[#98a2b3] active:cursor-grabbing' : ''
                  } ${reorderSemMode && draggingSem !== sem.id ? `tab-jiggle ${semIdx % 2 ? 'tab-jiggle-alt' : ''}` : ''
                  } ${draggingSem === sem.id ? 'shadow-lg' : ''}`}
              >
                {sem.name}
              </button>
            )}
          </div>
        ))}
        {showSemForm ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAddSemester();
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              placeholder="e.g. Fall 2026"
              value={newSemName}
              onChange={(e) => setNewSemName(e.target.value)}
              className="border rounded-md px-2 py-1 text-sm w-32"
              autoFocus
            />
            <button type="submit" className="px-3 py-2 bg-indigo-600 text-white rounded-md text-sm hover:bg-indigo-700">
              Add
            </button>
            <button type="button" onClick={() => setShowSemForm(false)} className="rounded-md text-gray-600 hover:text-gray-800 text-sm">
              Cancel
            </button>
          </form>
        ) : reorderSemMode ? (
          <button
            type="button"
            aria-label="Done reordering semesters"
            onClick={() => { setReorderSemMode(false); setDraggingSem(null); setDragSemDx(0); semDragRef.current = null; }}
            className="flex h-9 items-center px-1 text-sm font-bold text-[#16336d]"
            style={{ minHeight: 0, minWidth: 0 }}
          >
            Done
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowSemForm(true)}
            className="px-3 py-1.5 rounded-2xl text-sm font-medium border border-dashed border-gray-400 text-gray-500 hover:border-indigo-400 hover:text-indigo-600 transition"
          >
            + Semester
          </button>
        )}
      </div>

      {semMenu && (
        <>
          <div
            className="fixed inset-0 z-50"
            onClick={() => { if (!semMenuReleasePending.current) setSemMenu(null); }}
            onContextMenu={(e) => {
              e.preventDefault();
              if (!semMenuReleasePending.current) setSemMenu(null);
            }}
          />
          <div
            role="menu"
            className="picker-overlay fixed z-[55] w-48 overflow-hidden rounded-2xl border border-[#e7e8e3] py-1.5 shadow-xl"
            style={{ left: semMenu.x, top: semMenu.y }}
          >
            <button
              type="button"
              onClick={() => {
                const { id, name } = semMenu;
                setSemMenu(null);
                setEditingSemId(id);
                setEditingSemName(name);
              }}
              className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold text-[#172235] active:bg-[#f2f4f7]"
              style={{ minHeight: 0 }}
            >
              <Icon name="rename" className="h-4 w-4 text-[#16336d]" />
              Rename
            </button>
            {data.semesters.length > 1 && (
              <button
                type="button"
                onClick={() => { setSemMenu(null); setReorderSemMode(true); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold text-[#172235] active:bg-[#f2f4f7]"
                style={{ minHeight: 0 }}
              >
                <Icon name="reorder" className="h-4 w-4 text-[#475467]" />
                Reorder
              </button>
            )}
            <button
              type="button"
              onClick={() => { setDefaultSemester(semMenu.id); setSemMenu(null); }}
              className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold text-[#172235] active:bg-[#f2f4f7]"
              style={{ minHeight: 0 }}
            >
              <Icon name="check" className="h-4 w-4 text-[#475467]" />
              Default
              {defaultSemesterId === semMenu.id && (
                <span className="ml-auto text-xs font-semibold text-[#98a2b3]">Current</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                const { id, name } = semMenu;
                setSemMenu(null);
                setConfirmDeleteSem({ id, name });
              }}
              className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold text-red-600 active:bg-red-50"
              style={{ minHeight: 0 }}
            >
              <Icon name="trash" className="h-4 w-4" />
              Delete
            </button>
          </div>
        </>
      )}

      {/* Course cards */}
      {selectedSemester && semResult ? (
        <div className="space-y-2">
          {semResult.courses.length === 0 && !showCourseForm ? (
            <div className="text-center py-12 text-gray-600">
              <p className="text-lg mb-2">No courses yet</p>
              <p className="text-sm mb-4">Add your first course to start tracking grades</p>
              <button
                onClick={() => setShowCourseForm(true)}
                className="px-4 py-2 bg-indigo-600 text-white rounded-md text-sm hover:bg-indigo-700 transition"
              >
                + Add Course
              </button>
            </div>
          ) : (
            <>
              <div className="grid min-w-0 grid-cols-1 grid-flow-row-dense gap-3 md:grid-cols-2 lg:grid-cols-3">
                {semResult.courses.map((cr) => {
                  const course = data.courses.find((c) => c.id === cr.courseId);
                  if (!course) return null;
                  return (
                    <div
                      key={course.id}
                      className={`min-w-0 ${course.has_lab ? 'md:col-span-2 lg:col-span-2' : 'md:col-span-1 lg:col-span-1'}`}
                    >
                      <DetailedCourseCard
                        course={course}
                        data={data}
                        program={program}
                        userId={userId}
                        result={cr}
                        updateCourse={updateCourse}
                        onRequestDeleteCourse={() =>
                          setConfirmDeleteCourse({ id: course.id, name: course.name })
                        }
                        addMark={addMark}
                        updateMark={updateMark}
                        deleteMark={deleteMark}
                        editing={editingCourseId === course.id}
                        onStartEdit={() => {
                          setEditingCourseId(course.id);
                          setShowCourseForm(false);
                        }}
                        onStopEdit={() => setEditingCourseId(null)}
                      />
                    </div>
                  );
                })}
              </div>

              {showCourseForm ? (
                <CourseForm
                  program={program}
                  userId={userId}
                  onSubmit={handleAddCourse}
                  onCancel={() => setShowCourseForm(false)}
                />
              ) : (
                <button
                  onClick={() => setShowCourseForm(true)}
                  className="w-full py-3 border-2 border-dashed border-gray-300 rounded-2xl text-gray-600 hover:border-indigo-400 hover:text-indigo-700 transition text-sm font-medium"
                >
                  + Add Course
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        !selectedSemester && (
          <div className="text-center py-16 text-gray-600">
            <p className="text-lg mb-2">Welcome to GPA Calculator</p>
            <p className="text-sm">Start by adding a semester above</p>
            <p className="mt-2 text-xs text-gray-500">
              “+ Semester” is for a semester you are taking now, with courses and marks.
              “Add previous semester” only records a finished semester’s credits and SGPA for your CGPA.
            </p>
          </div>
        )
      )}

      {confirmDeleteSem && (
        <div className="app-popup-backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="app-popup w-full max-w-sm rounded-xl p-3 shadow-lg space-y-3">
            <h3 className="text-base font-semibold text-gray-900">Delete semester?</h3>
            <p className="text-sm text-gray-600">
              Are you sure you want to delete <span className="font-medium text-gray-900">"{confirmDeleteSem.name}"</span> and all its courses?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteSem(null)}
                className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  // Delete semester and fall back to first remaining semester if needed
                  const targetId = confirmDeleteSem.id;
                  const remaining = data.semesters.filter((s) => s.id !== targetId);
                  deleteSemester(targetId);
                  if (defaultSemesterId === targetId) {
                    setDefaultSemester(remaining[0]?.id ?? null);
                  } else if (selectedSemesterId === targetId) {
                    selectSemester(remaining[0]?.id ?? null);
                  }
                  setConfirmDeleteSem(null);
                }}
                className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteCourse && (
        <div className="app-popup-backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="app-popup w-full max-w-sm rounded-xl p-3 shadow-lg space-y-3">
            <h3 className="text-base font-semibold text-gray-900">Delete course?</h3>
            <p className="text-sm text-gray-600">
              Are you sure you want to delete <span className="font-medium text-gray-900">"{confirmDeleteCourse.name}"</span>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteCourse(null)}
                className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  // Delete selected course and close confirmation modal
                  deleteCourse(confirmDeleteCourse.id);
                  if (editingCourseId === confirmDeleteCourse.id) {
                    setEditingCourseId(null);
                  }
                  setConfirmDeleteCourse(null);
                }}
                className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
