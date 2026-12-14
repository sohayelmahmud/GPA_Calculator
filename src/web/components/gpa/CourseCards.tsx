import { useState } from 'react';
import type { AppData, Course, CourseResult, MarkKind, MarkPart } from '@shared/types';
import { round2, calcSgpaGradeStepImpact } from '@shared/grade';
import CourseForm from './CourseForm';
import DecimalInput from './DecimalInput';
import { parsePortalMarks, type ParsedPortalMark } from '@shared/portalMarksParser';
import { confirmDialog } from '../shared/ConfirmDialog';

interface DetailedCourseCardProps {
  course: Course;
  data: AppData;
  program?: string | null;
  userId?: string;
  result: CourseResult;
  updateCourse: (id: string, updates: Partial<Omit<Course, 'id' | 'user_id'>>) => void;
  onRequestDeleteCourse: () => void;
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
  editing: boolean;
  onStartEdit: () => void;
  onStopEdit: () => void;
}

const markKinds: MarkKind[] = ['assignment', 'quiz', 'mid', 'final'];
const markKindPlurals: Record<MarkKind, string> = {
  assignment: 'assignments',
  quiz: 'quizzes',
  mid: 'mids',
  final: 'finals',
};

export function DetailedCourseCard({
  course,
  data,
  program,
  userId,
  result,
  updateCourse,
  onRequestDeleteCourse,
  addMark,
  updateMark,
  deleteMark,
  editing,
  onStartEdit,
  onStopEdit,
}: DetailedCourseCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [addingMark, setAddingMark] = useState<{ part: MarkPart; kind: MarkKind } | null>(null);
  const [label, setLabel] = useState('');
  const [obtained, setObtained] = useState('');
  const [maximum, setMaximum] = useState('10');
  const [markErrors, setMarkErrors] = useState<Record<string, string>>({});
  const [showImport, setShowImport] = useState(false);
  const [portalText, setPortalText] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);

  const totalSemesterCredits = data.courses
    .filter((c) => c.semester_id === course.semester_id)
    .reduce((sum, c) => sum + c.credits, 0);
  const sgpaImpact = calcSgpaGradeStepImpact(course.credits, totalSemesterCredits);

  const isExpanded = expanded || editing;

  const setFieldError = (key: string, msg: string) => {
    setMarkErrors((prev) => ({ ...prev, [key]: msg }));
  };

  const clearFieldError = (key: string) => {
    setMarkErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const openAddMark = (part: MarkPart, kind: MarkKind) => {
    const isSingle = kind === 'mid' || kind === 'final';
    const count = data.marks.filter(
      (mark) => mark.course_id === course.id && mark.part === part && mark.kind === kind,
    ).length;
    if (isSingle && count >= 1) return;

    const title = `${kind[0].toUpperCase()}${kind.slice(1)}`;
    setAddingMark({ part, kind });
    setLabel(isSingle ? title : `${title} ${count + 1}`);
    setMaximum(kind === 'mid' ? '25' : kind === 'final' ? '50' : '10');
    setObtained('');
    clearFieldError(`${part}-${kind}-add`);
  };

  const submitAddMark = () => {
    if (!addingMark) return;
    const errKey = `${addingMark.part}-${addingMark.kind}-add`;
    const isSingle = addingMark.kind === 'mid' || addingMark.kind === 'final';
    const existingCount = data.marks.filter(
      (mark) =>
        mark.course_id === course.id &&
        mark.part === addingMark.part &&
        mark.kind === addingMark.kind,
    ).length;
    if (isSingle && existingCount >= 1) {
      setAddingMark(null);
      return;
    }

    const max = Number(maximum);
    if (!Number.isFinite(max) || max <= 0) {
      setFieldError(errKey, 'Maximum marks must be a positive number.');
      return;
    }
    const markObtained = obtained === '' ? null : Number(obtained);
    if (markObtained !== null && (!Number.isFinite(markObtained) || markObtained < 0)) {
      setFieldError(errKey, 'Obtained marks cannot be negative.');
      return;
    }
    if (markObtained !== null && markObtained > max) {
      setFieldError(errKey, `Obtained marks cannot exceed maximum marks (${max}).`);
      return;
    }
    clearFieldError(errKey);
    addMark(
      course.id,
      addingMark.part,
      addingMark.kind,
      label.trim() || null,
      max,
      markObtained,
    );
    setAddingMark(null);
  };

  const importPortalMarks = async () => {
    const parsed = parsePortalMarks(portalText, course.has_lab);
    setImportErrors(parsed.errors);
    setImportWarnings(parsed.warnings);
    if (parsed.errors.length > 0 || parsed.marks.length === 0) return;
    if (
      parsed.warnings.length > 0 &&
      !(await confirmDialog(
        `Some rows could not be read:\n${parsed.warnings.join('\n')}\n\nImporting replaces existing marks in those sections. Import anyway?`,
        { title: 'Import marks', confirmLabel: 'Import anyway' },
      ))
    ) {
      return;
    }

    const sections = new Set(
      parsed.marks.map((mark: ParsedPortalMark) => `${mark.part}:${mark.kind}`),
    );

    for (const mark of data.marks) {
      if (
        mark.course_id === course.id &&
        sections.has(`${mark.part}:${mark.kind}`)
      ) {
        deleteMark(mark.id);
      }
    }

    for (const mark of parsed.marks) {
      if (mark.kind === 'mid' || mark.kind === 'final') {
        const existing = parsed.marks.filter(
          (item) => item.part === mark.part && item.kind === mark.kind,
        );
        if (existing[0] !== mark) continue;
      }
      addMark(
        course.id,
        mark.part,
        mark.kind,
        mark.label,
        mark.max,
        mark.obtained,
      );
    }

    setExpanded(true);
    setShowImport(false);
    setPortalText('');
  };

  const renderPart = (part: MarkPart) => {
    const partResult = part === 'theory' ? result.theoryResult : result.labResult;
    if (!partResult) return null;
    const weights = course.scheme[part];
    if (!weights) return null;

    return (
      <section className="min-w-0 overflow-hidden rounded-lg border border-gray-200 p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-semibold capitalize">{part}</h4>
          <span className="text-sm font-medium">
            {partResult.percent === null ? '—' : `${round2(partResult.percent).toFixed(2)}%`}
          </span>
        </div>

        {markKinds.map((kind) => {
          const items = data.marks.filter(
            (mark) => mark.course_id === course.id && mark.part === part && mark.kind === kind,
          );
          const isSingle = kind === 'mid' || kind === 'final';
          const canAdd = !isSingle || items.length === 0;
          const addErrKey = `${part}-${kind}-add`;

          return (
            <div key={kind} className="min-w-0">
              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                <span className="font-medium capitalize truncate">
                  {kind} ({weights[kind]}%)
                </span>
                {canAdd && (
                  <button
                    type="button"
                    className="inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-xs text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                    onClick={() => openAddMark(part, kind)}
                  >
                    + Add
                  </button>
                )}
              </div>

              {addingMark?.part === part && addingMark.kind === kind && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-1.5">
                  <div className="grid grid-cols-[1fr_2.75rem_2.75rem] gap-1 sm:grid-cols-[1fr_3.5rem_3.5rem] sm:gap-1.5">
                    <input
                      type="text"
                      value={label}
                      onChange={(event) => setLabel(event.target.value)}
                      placeholder="Label"
                      className="h-8 w-full min-w-0 rounded-md border bg-white px-2 text-xs sm:text-sm placeholder:text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      max={Number(maximum) || undefined}
                      step={0.25}
                      value={obtained}
                      onChange={(event) => {
                        clearFieldError(addErrKey);
                        setObtained(event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          submitAddMark();
                        }
                      }}
                      placeholder="Obt"
                      className="h-8 w-full min-w-0 rounded-md border bg-white px-1 text-center text-xs sm:text-sm placeholder:text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      autoFocus
                    />
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={maximum}
                      onChange={(event) => {
                        clearFieldError(addErrKey);
                        setMaximum(event.target.value);
                      }}
                      placeholder="Max"
                      className="h-8 w-full min-w-0 rounded-md border bg-white px-1 text-center text-xs sm:text-sm placeholder:text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </div>
                  {markErrors[addErrKey] && (
                    <p className="mt-1 text-xs text-red-600" role="alert">
                      {markErrors[addErrKey]}
                    </p>
                  )}
                  <div className="mt-1.5 flex items-center gap-2">
                    <button
                      type="button"
                      className="px-1 py-0 text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}
                      onClick={submitAddMark}
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      className="px-1 py-0 text-sm font-semibold text-red-600" style={{ minHeight: 0 }}
                      onClick={() => {
                        clearFieldError(addErrKey);
                        setAddingMark(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {items.length === 0 ? (
                <p className="text-xs text-gray-600">No {markKindPlurals[kind]} added yet.</p>
              ) : (
                <div
                  className={`space-y-1.5 ${addingMark?.part === part && addingMark.kind === kind ? 'mt-2' : ''
                    }`}
                >
                  {items.map((mark) => (
                    <div key={mark.id}>
                      <div className="flex w-full min-w-0 items-center gap-1 text-xs">
                        <input
                          type="text"
                          size={1}
                          value={mark.label ?? ''}
                          onChange={(event) => updateMark(mark.id, { label: event.target.value || null })}
                          placeholder={kind}
                          className="h-8 min-w-0 flex-1 rounded-md border px-2 text-xs"
                        />
                        <DecimalInput
                          value={mark.obtained}
                          allowEmpty
                          placeholder="—"
                          ariaLabel="Obtained marks"
                          className="h-8 w-11 shrink-0 rounded-md border px-1 text-center text-xs sm:w-12 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          onCommit={(value) => {
                            if (value === null) {
                              clearFieldError(mark.id);
                              updateMark(mark.id, { obtained: null });
                              return true;
                            }
                            if (value < 0) {
                              setFieldError(mark.id, 'Obtained marks cannot be negative.');
                              return false;
                            }
                            if (value > mark.max) {
                              setFieldError(mark.id, `Obtained marks cannot exceed maximum marks (${mark.max}).`);
                              return false;
                            }
                            clearFieldError(mark.id);
                            updateMark(mark.id, { obtained: value });
                            return true;
                          }}
                        />
                        <span className="shrink-0 text-xs text-gray-500">/</span>
                        <DecimalInput
                          value={mark.max}
                          ariaLabel="Maximum marks"
                          className="h-8 w-11 shrink-0 rounded-md border px-1 text-center text-xs sm:w-12 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          onCommit={(value) => {
                            if (value === null || !Number.isFinite(value) || value <= 0) {
                              setFieldError(mark.id, 'Maximum marks must be a positive number.');
                              return false;
                            }
                            clearFieldError(mark.id);
                            const clampedObtained =
                              mark.obtained !== null && mark.obtained > value ? value : mark.obtained;
                            updateMark(mark.id, { max: value, obtained: clampedObtained });
                            return true;
                          }}
                        />
                        <button
                          type="button"
                          aria-label="Delete mark"
                          title="Delete mark"
                          className="inline-flex h-7 w-6 shrink-0 items-center justify-center rounded-md text-xs text-red-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                          onClick={() => {
                            clearFieldError(mark.id);
                            deleteMark(mark.id);
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="3" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
                        </button>
                      </div>
                      {markErrors[mark.id] && (
                        <p className="mt-0.5 text-xs text-red-600" role="alert">
                          {markErrors[mark.id]}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </section>
    );
  };

  return (
    <article className="w-full min-w-0 overflow-hidden rounded-xl border border-gray-200 bg-white p-2 space-y-2">
      <div
        role="button"
        tabIndex={0}
        aria-expanded={isExpanded}
        onClick={() => {
          if (!editing) setExpanded((prev) => !prev);
        }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !editing) {
            e.preventDefault();
            setExpanded((prev) => !prev);
          }
        }}
        className="space-y-1.5 cursor-pointer select-none outline-none focus:outline-none"
      >
        <div className="flex items-start justify-between gap-1.5">
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-semibold text-base sm:text-lg" title={course.name}>{course.name}</h3>
            <p className="text-xs text-gray-600">
              {course.credits} credit{course.credits === 1 ? '' : 's'}{course.has_lab && ` (${course.theory_credits}T + ${course.lab_credits}L)`}
            </p>
          </div>

          <div className="shrink-0 self-start flex h-fit items-center justify-end gap-1 rounded-full border border-gray-200 bg-gray-50 px-1.5 course-actions-pill py-1 [&>button]:!min-h-0 [&>button]:h-7 [&>button]:w-7 [&>button]:!border-0 [&>button]:!bg-transparent [&>button]:!outline-none [&>button]:focus:!outline-none [&>button]:focus-visible:!outline-none">
            {isExpanded && (
              <>
                <button
                  type="button"
                  aria-label="Import marks"
                  title="Import marks"
                  className="inline-flex items-center justify-center rounded-full p-1 text-emerald-600 hover:!bg-emerald-50 transition-colors cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(true);
                    setShowImport(true);
                    setImportErrors([]);
                    setImportWarnings([]);
                  }}
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v12" />
                    <path d="m7 10 5 5 5-5" />
                    <path d="M5 21h14" />
                    <path d="M5 21v-4" />
                    <path d="M19 21v-4" />
                  </svg>
                </button>

                <button
                  type="button"
                  aria-label="Delete course"
                  title="Delete course"
                  className="inline-flex items-center justify-center rounded-full p-1 text-red-500 hover:!bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestDeleteCourse();
                  }}
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 6h18" />
                    <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                    <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                    <line x1="10" x2="10" y1="11" y2="17" />
                    <line x1="14" x2="14" y1="11" y2="17" />
                  </svg>
                </button>

                <button
                  type="button"
                  aria-label={editing ? 'Close course settings' : 'Edit course'}
                  title={editing ? 'Close course settings' : 'Edit course'}
                  className="inline-flex items-center justify-center rounded-full p-1 text-indigo-600 hover:!bg-indigo-50 transition-colors cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (editing) {
                      onStopEdit();
                    } else {
                      setExpanded(true);
                      onStartEdit();
                    }
                  }}
                >
                  {editing ? (
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M18 6 6 18" />
                      <path d="m6 6 12 12" />
                    </svg>
                  ) : (
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                      <path d="m15 5 4 4" />
                    </svg>
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              aria-label={isExpanded ? 'Collapse course' : 'Expand course'}
              title={isExpanded ? 'Collapse course' : 'Expand course'}
              className="inline-flex items-center justify-center rounded-full p-1 text-gray-500 hover:!bg-gray-100 transition-colors cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                if (!editing) setExpanded((prev) => !prev);
              }}
            >
              <svg
                className={`h-4 w-4 transition-transform duration-150 ease-out ${isExpanded ? 'rotate-180' : ''}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
          </div>
        </div>

        <div className="flex items-end justify-between gap-2">
          {totalSemesterCredits > 0 ? (
            <div className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-md border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-xs text-slate-600">
              <span className="font-semibold text-slate-800">
                SGPA impact: ±{sgpaImpact.toFixed(2)}
              </span>
              <span className="text-slate-600">·</span>
              <span className="text-slate-500">per grade step</span>
            </div>
          ) : (
            <div />
          )}

          <div className="shrink-0 flex flex-col items-end text-right">
            <p className="text-xl sm:text-2xl font-bold leading-tight">
              {result.coursePercent === null ? '—' : `${round2(result.coursePercent).toFixed(2)}%`}
            </p>
            <p className="text-xs sm:text-sm font-medium text-indigo-600">
              {result.letter ?? 'No grade'}{result.gradePoint === null ? '' : ` · ${result.gradePoint.toFixed(2)}`}
            </p>
            {result.provisional && <span className="text-xs text-amber-700">Provisional</span>}
          </div>
        </div>
      </div>

      {isExpanded && (
        <>
          {showImport && (
            <section className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="font-semibold text-gray-900">Import marks from portal text</h4>
                  <p className="text-xs text-gray-500">Paste the copied theory and lab marks table.</p>
                </div>
                <button
                  type="button"
                  aria-label="Close import marks"
                  title="Close"
                  className="rounded-md p-1 text-gray-500 hover:bg-white"
                  onClick={() => {
                    setShowImport(false);
                    setPortalText('');
                    setImportErrors([]);
                    setImportWarnings([]);
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="3" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
                </button>
              </div>
              <textarea
                value={portalText}
                onChange={(event) => {
                  setPortalText(event.target.value);
                  setImportErrors([]);
                  setImportWarnings([]);
                }}
                rows={9}
                placeholder="Paste portal text here..."
                className="w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-xs text-gray-800"
              />
              {importErrors.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700" role="alert">
                  {importErrors.map((error) => (
                    <p key={error}>{error}</p>
                  ))}
                </div>
              )}
              {importWarnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-700">
                  {importWarnings.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="rounded-md bg-[#16336d] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#102958]"
                  onClick={importPortalMarks}
                  disabled={!portalText.trim()}
                >
                  Import
                </button>
                <button
                  type="button"
                  className="text-sm text-gray-500 hover:text-gray-700"
                  onClick={() => {
                    setShowImport(false);
                    setPortalText('');
                    setImportErrors([]);
                    setImportWarnings([]);
                  }}
                >
                  Cancel
                </button>
              </div>
            </section>
          )}

          {editing && (
            <CourseForm
              program={program}
              userId={userId}
              initial={{
                name: course.name,
                credits: course.credits,
                hasLab: course.has_lab,
                theoryCredits: course.theory_credits,
                labCredits: course.lab_credits,
                scheme: course.scheme,
              }}
              onSubmit={(name, credits, hasLab, theoryCredits, labCredits, scheme) => {
                updateCourse(course.id, {
                  name,
                  credits,
                  has_lab: hasLab,
                  theory_credits: theoryCredits,
                  lab_credits: labCredits,
                  scheme,
                });
                onStopEdit();
              }}
              onCancel={onStopEdit}
            />
          )}

          <div className={`grid min-w-0 gap-2.5 ${course.has_lab ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
            {renderPart('theory')}
            {course.has_lab && renderPart('lab')}
          </div>
        </>
      )}
    </article>
  );
}
