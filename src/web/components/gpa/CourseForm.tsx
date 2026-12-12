import { useState, useMemo, useRef, useEffect } from 'react';
import type { GradingScheme } from '@shared/types';
import { SCHEME_PRESETS } from '@shared/types';
import { CUI_BCS_COURSES, type PresetCourse } from '@shared/cuiCourses';
import { loadAcademicProfile } from '@/lib/studentHubApi';
import DecimalInput from './DecimalInput';
import { validateSchemePart } from '@shared/schemeValidation';

const cachedCoursesByProgram = new Map<string, PresetCourse[]>();
const fetchPromises = new Map<
  string,
  Promise<{ courses: PresetCourse[]; error?: string }>
>();

function fallbackCourses(program: string): PresetCourse[] {
  const normalized = program.trim().toUpperCase();
  if (!normalized || normalized === 'BCS') return CUI_BCS_COURSES;
  return CUI_BCS_COURSES.filter(
    (c: PresetCourse) => c.code.toUpperCase().startsWith(normalized),
  );
}

function loadPresetCourses(
  program: string,
): Promise<{ courses: PresetCourse[]; error?: string }> {
  const normalized = program.trim().toUpperCase();
  const cacheKey = normalized || 'all';
  if (cachedCoursesByProgram.has(cacheKey)) {
    return Promise.resolve({ courses: cachedCoursesByProgram.get(cacheKey) ?? [] });
  }
  const existingRequest = fetchPromises.get(cacheKey);
  if (existingRequest) return existingRequest;

  const query = normalized ? `?program=${encodeURIComponent(normalized)}` : '';
  const request = fetch(`/api/preset-courses${query}`)
    .then(async (response) => {
      if (!response.ok) throw new Error(`Course catalog request failed (HTTP ${response.status}).`);
      const result = (await response.json()) as { courses?: unknown };
      if (!Array.isArray(result.courses)) throw new Error('The course catalog response is invalid.');
      const courses = result.courses as PresetCourse[];
      cachedCoursesByProgram.set(cacheKey, courses);
      return { courses };
    })
    .catch((error: unknown) => {
      console.error(`Unable to load ${normalized || 'default'} course suggestions:`, error);
      return {
        courses: fallbackCourses(normalized),
        error: error instanceof Error ? error.message : 'Course suggestions could not be loaded.',
      };
    })
    .finally(() => {
      fetchPromises.delete(cacheKey);
    });

  fetchPromises.set(cacheKey, request);
  return request;
}

interface Props {
  onSubmit: (
    name: string,
    credits: number,
    hasLab: boolean,
    theoryCredits: number | null,
    labCredits: number | null,
    scheme: GradingScheme,
  ) => void;
  onCancel: () => void;
  program?: string | null;
  userId?: string;
  initial?: {
    name: string;
    credits: number;
    hasLab: boolean;
    theoryCredits: number | null;
    labCredits: number | null;
    scheme: GradingScheme;
  };
}

export default function CourseForm({ onSubmit, onCancel, initial, program, userId }: Props) {
  const [savedProfile] = useState(() => loadAcademicProfile(userId));
  const courseProgram = (program?.trim() || savedProfile?.program || '').toUpperCase();
  const courseCacheKey = courseProgram || 'all';
  const [name, setName] = useState(initial?.name ?? '');
  const [credits, setCredits] = useState(initial?.credits ?? 3);
  const [hasLab, setHasLab] = useState(initial?.hasLab ?? false);
  const [theoryCredits, setTheoryCredits] = useState<number>(initial?.theoryCredits ?? 3);
  const [labCredits, setLabCredits] = useState<number>(initial?.labCredits ?? 1);
  const [theoryScheme, setTheoryScheme] = useState(
    initial?.scheme.theory ?? { ...SCHEME_PRESETS.standardTheory },
  );
  const [labScheme, setLabScheme] = useState(
    initial?.scheme.lab ?? { ...SCHEME_PRESETS.standardLab },
  );

  const [presetCourses, setPresetCourses] = useState<PresetCourse[]>(
    () => cachedCoursesByProgram.get(courseCacheKey) ?? fallbackCourses(courseProgram),
  );
  const [presetError, setPresetError] = useState('');
  const [formError, setFormError] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    let active = true;
    setPresetCourses(cachedCoursesByProgram.get(courseCacheKey) ?? fallbackCourses(courseProgram));
    setPresetError('');
    loadPresetCourses(courseProgram).then(({ courses, error }) => {
      if (!active) return;
      setPresetCourses(courses);
      setPresetError(error ?? '');
    });
    return () => {
      active = false;
    };
  }, [courseCacheKey, courseProgram]);

  const filteredCourses = useMemo(() => {
    const query = name.trim().toLowerCase();
    if (!query) return [];

    const matches = presetCourses
      .map((c) => {
        const acronym = c.name
          .split(/\s+/)
          .map((w) => w[0]?.toLowerCase() ?? '')
          .join('');
        const lowerName = c.name.toLowerCase();
        const lowerCode = c.code.toLowerCase();
        const aliases = c.aliases?.map((a) => a.toLowerCase()) ?? [];

        let score = 0;
        if (acronym === query || aliases.includes(query) || lowerCode === query) {
          score = 3;
        } else if (
          acronym.startsWith(query) ||
          aliases.some((a) => a.startsWith(query)) ||
          lowerName.startsWith(query) ||
          lowerCode.startsWith(query)
        ) {
          score = 2;
        } else if (lowerName.includes(query) || lowerCode.includes(query)) {
          score = 1;
        }

        return { course: c, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    return matches.map((m) => m.course).slice(0, 15);
  }, [name, presetCourses]);

  useEffect(() => {
    setActiveIndex(0);
  }, [filteredCourses]);

  useEffect(() => {
    if (!showSuggestions || !listRef.current) return;
    const activeItem = listRef.current.children[activeIndex] as HTMLElement | undefined;
    activeItem?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, showSuggestions]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const submitCourse = (
    courseName: string,
    courseCredits: number,
    courseHasLab: boolean,
    courseTheoryCredits: number,
    courseLabCredits: number,
  ) => {
    const trimmedName = courseName.trim();
    if (!trimmedName) {
      setFormError('Enter a course name.');
      return;
    }
    if (!Number.isInteger(courseCredits) || courseCredits < 0) {
      setFormError('Total credits must be a whole number, 0 or more.');
      return;
    }
    if (courseHasLab) {
      if (!Number.isInteger(courseTheoryCredits) || !Number.isInteger(courseLabCredits)) {
        setFormError('Theory and lab credits must be whole numbers.');
        return;
      }
      if (courseTheoryCredits + courseLabCredits !== courseCredits) {
        setFormError(
          `Theory + lab credits must add up to the total credits (${courseTheoryCredits} + ${courseLabCredits} ≠ ${courseCredits}).`,
        );
        return;
      }
    }
    const theoryError = validateSchemePart(theoryScheme, 'Theory');
    if (theoryError) {
      setFormError(theoryError);
      return;
    }
    if (courseHasLab) {
      const labError = validateSchemePart(labScheme, 'Lab');
      if (labError) {
        setFormError(labError);
        return;
      }
    }
    setFormError('');
    const scheme: GradingScheme = {
      theory: theoryScheme,
      ...(courseHasLab ? { lab: labScheme } : {}),
    };
    onSubmit(
      trimmedName,
      courseCredits,
      courseHasLab,
      courseHasLab ? courseTheoryCredits : null,
      courseHasLab ? courseLabCredits : null,
      scheme,
    );
  };

  const handleSelectPreset = (course: PresetCourse) => {
    const nextTheoryCredits = course.hasLab ? course.theoryCredits : course.credits;
    const nextLabCredits = course.hasLab ? course.labCredits : 1;

    setName(course.name);
    setCredits(course.credits);
    setHasLab(course.hasLab);
    setTheoryCredits(nextTheoryCredits);
    setLabCredits(nextLabCredits);
    setShowSuggestions(false);

    if (!initial) {
      submitCourse(
        course.name,
        course.credits,
        course.hasLab,
        nextTheoryCredits,
        course.hasLab ? nextLabCredits : 0,
      );
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showSuggestions || filteredCourses.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filteredCourses.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filteredCourses.length) % filteredCourses.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const selected = filteredCourses[activeIndex];
      if (selected) handleSelectPreset(selected);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setShowSuggestions(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitCourse(name, credits, hasLab, theoryCredits, labCredits);
  };

  return (
    <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-gray-200 p-3 space-y-3">
      <h3 className="font-semibold text-gray-900">{initial ? 'Edit Course' : 'Add Course'}</h3>

      <div className="relative" ref={dropdownRef}>
        <label className="block text-sm font-medium text-gray-700 mb-1">Course Name</label>
        <input
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setShowSuggestions(true);
          }}
          onFocus={() => setShowSuggestions(true)}
          onKeyDown={handleKeyDown}
          placeholder="Search by course name or code (e.g. Data Structures, CSC211)"
          className="w-full border rounded-md px-3 py-2 text-sm"
          autoComplete="off"
          autoFocus
        />

        {showSuggestions && filteredCourses.length > 0 && (
          <ul
            ref={listRef}
            role="listbox"
            className="absolute z-20 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-56 overflow-y-auto divide-y divide-gray-100"
          >
            {filteredCourses.map((course, idx) => {
              const isActive = idx === activeIndex;
              return (
                <li key={course.code} role="option" aria-selected={isActive}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelectPreset(course)}
                    className={`w-full text-left px-3 py-2 transition flex items-center justify-between gap-2 ${isActive ? 'bg-indigo-50' : 'hover:bg-indigo-50'
                      }`}
                  >
                    <div className="min-w-0">
                      <span className="text-xs font-semibold text-indigo-600 mr-2">{course.code}</span>
                      <span className="text-sm text-gray-800">{course.name}</span>
                    </div>
                    <span className="text-xs text-gray-500 shrink-0 bg-gray-100 px-2 py-0.5 rounded-md">
                      {course.hasLab
                        ? `${course.credits} (${course.theoryCredits}+${course.labCredits})`
                        : `${course.credits} Cr`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {showSuggestions && name.trim() && filteredCourses.length === 0 && (
          <p className="mt-1 rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-600" role={presetError ? 'alert' : 'status'}>
            {presetError || `No ${courseProgram || 'default'} catalog match. You can still add this course manually.`}
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Total Credits</label>
          <input
            type="number"
            min={0}
            step={1}
            value={credits}
            onChange={(e) => {
              const raw = parseInt(e.target.value, 10);
              const v = Number.isNaN(raw) ? 0 : Math.max(0, raw);
              setCredits(v);
              if (hasLab) {
                const nextLab = v === 0 ? 0 : Math.min(labCredits, v);
                setLabCredits(nextLab);
                setTheoryCredits(Math.max(0, v - nextLab));
              }
            }}
            className="w-full border rounded-md px-3 py-2 text-sm"
          />
        </div>
        <div className="flex items-end">
          <label className="flex items-center gap-2 cursor-pointer text-sm">
            <input
              type="checkbox"
              checked={hasLab}
              onChange={(e) => {
                setHasLab(e.target.checked);
                if (e.target.checked) {
                  const defaultLab = credits > 0 ? 1 : 0;
                  setLabCredits(defaultLab);
                  setTheoryCredits(Math.max(0, credits - defaultLab));
                }
              }}
              className="rounded-md"
            />
            Has Lab
          </label>
        </div>
      </div>

      {hasLab && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Theory Credits</label>
            <input
              type="number"
              min={0}
              max={credits}
              step={1}
              value={theoryCredits}
              onChange={(e) => {
                const raw = parseInt(e.target.value, 10);
                const v = Number.isNaN(raw) ? 0 : Math.min(Math.max(0, raw), credits);
                setTheoryCredits(v);
                setLabCredits(credits - v);
              }}
              className="w-full border rounded-md px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Lab Credits</label>
            <input
              type="number"
              min={0}
              max={credits}
              step={1}
              value={labCredits}
              onChange={(e) => {
                const raw = parseInt(e.target.value, 10);
                const v = Number.isNaN(raw) ? 0 : Math.min(Math.max(0, raw), credits);
                setLabCredits(v);
                setTheoryCredits(credits - v);
              }}
              className="w-full border rounded-md px-3 py-2 text-sm"
            />
          </div>
        </div>
      )}

      <SchemeEditor
        label="Theory Weights"
        scheme={theoryScheme}
        onChange={setTheoryScheme}
        presets={[
          { label: 'Standard', value: { ...SCHEME_PRESETS.standardTheory } },
          { label: 'Project Based', value: { ...SCHEME_PRESETS.noAssignmentQuiz } },
        ]}
      />

      {hasLab && (
        <SchemeEditor
          label="Lab Weights"
          scheme={labScheme}
          onChange={setLabScheme}
          presets={[{ label: 'Standard Lab', value: { ...SCHEME_PRESETS.standardLab } }]}
        />
      )}

      {formError && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {formError}
        </p>
      )}

      <div className="flex gap-2 pt-2">
        <button type="submit" className="px-4 py-2 bg-indigo-600 text-white rounded-md text-sm font-medium hover:bg-indigo-700 transition">
          {initial ? 'Save Changes' : 'Add Course'}
        </button>
        <button type="button" onClick={onCancel} className="px-4 py-2 text-gray-500 hover:text-gray-700 text-sm">
          Cancel
        </button>
      </div>
    </form>
  );
}

function SchemeEditor({
  label,
  scheme,
  onChange,
  presets,
}: {
  label: string;
  scheme: { assignment: number; quiz: number; mid: number; final: number };
  onChange: (s: { assignment: number; quiz: number; mid: number; final: number }) => void;
  presets: { label: string; value: typeof scheme }[];
}) {
  const total = scheme.assignment + scheme.quiz + scheme.mid + scheme.final;
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <label className="text-sm font-medium text-gray-700">{label}</label>
        <div className="flex gap-1">
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => onChange({ ...p.value })}
              className="px-2 py-1 text-xs bg-gray-100 hover:bg-indigo-100 text-gray-600 hover:text-indigo-700 rounded-md transition"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {(['assignment', 'quiz', 'mid', 'final'] as const).map((k) => (
          <div key={k}>
            <label className="block text-xs text-gray-500 capitalize mb-0.5">{k}</label>
            <DecimalInput
              value={scheme[k]}
              ariaLabel={`${k} weight`}
              className="w-full border rounded-md px-2 py-1 text-sm"
              onCommit={(value) => {
                if (value === null) return false;
                onChange({ ...scheme, [k]: value });
                return true;
              }}
            />
          </div>
        ))}
      </div>
      {total !== 100 && (
        <p className="text-xs text-red-700 mt-1">Weights sum to {total}, should be 100</p>
      )}
    </div>
  );
}
