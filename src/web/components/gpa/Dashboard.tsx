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
import CourseForm from '@/components/gpa/CourseForm';
import { DetailedCourseCard } from '@/components/gpa/CourseCards';
import { GpaSummaryCard, PreviousSemesterCard } from '@/components/gpa/StatCards';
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
  deleteSemester,
  addCourse,
  updateCourse,
  deleteCourse,
  addMark,
  updateMark,
  deleteMark,
  updatePreviousSemesters,
}: Props) {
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

  const selectedSemester =
    data.semesters.find((s) => s.id === selectedSemesterId) ?? data.semesters[0] ?? null;

  useEffect(() => {
    const storedId = loadActiveSemesterId(userId);
    if (storedId && data.semesters.some((semester) => semester.id === storedId)) {
      setSelectedSemesterId(storedId);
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
        const prefs = await fetchPreferences();
        if (cancelled || loadActiveSemesterId(userId) !== localAtStart) return;
        if (prefs && 'activeSemesterId' in prefs) {
          const serverId = prefs.activeSemesterId ?? null;
          if (serverId && data.semesters.some((s) => s.id === serverId)) {
            saveActiveSemesterId(userId, serverId);
            setSelectedSemesterId(serverId);
          } else {
            // Saved semester was deleted: fall back and correct account.
            const fallback = data.semesters[0]?.id ?? null;
            saveActiveSemesterId(userId, fallback);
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

  const handleAddSemester = () => {
    if (!newSemName.trim()) return;
    selectSemester(addSemester(newSemName.trim()));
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
    <div className="space-y-4">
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
        {data.semesters.map((sem) => (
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
                aria-pressed={selectedSemester?.id === sem.id}
                onClick={() => selectSemester(sem.id)}
                onDoubleClick={() => {
                  setEditingSemId(sem.id);
                  setEditingSemName(sem.name);
                }}
                style={{
                  WebkitMask: 'radial-gradient(circle 16px at calc(100% - 11px) 11px, transparent 14.5px, #000 15.5px)',
                  mask: 'radial-gradient(circle 16px at calc(100% - 11px) 11px, transparent 14.5px, #000 15.5px)',
                }}
                className={`pl-3 pr-10 py-1.5 rounded-xl text-sm font-medium transition ${selectedSemester?.id === sem.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white text-gray-700 border border-gray-300 hover:border-indigo-400'
                  }`}
              >
                {sem.name}
              </button>
            )}
            <button
              type="button"
              aria-label={`Delete ${sem.name} semester`}
              onClick={(e) => {
                // Open custom confirmation modal instead of deleting immediately
                e.stopPropagation();
                setConfirmDeleteSem({ id: sem.id, name: sem.name });
              }}
              style={{ width: 22, height: 22, minWidth: 22, minHeight: 22, maxHeight: 22, padding: 0 }}
              className="absolute top-0 right-0 inline-flex items-center justify-center rounded-full border border-gray-200 bg-white text-[13px] leading-none text-red-600 shadow-sm transition hover:bg-red-50 cursor-pointer"
              title="Delete semester"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="3" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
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

      {/* Course cards */}
      {selectedSemester && semResult ? (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{selectedSemester.name}</h2>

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
                  if (selectedSemesterId === targetId) {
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
