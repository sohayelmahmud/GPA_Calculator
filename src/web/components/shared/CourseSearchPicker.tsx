import { useEffect, useRef, useState } from 'react';
import { searchPresetCourses, type CourseSearchResult } from '@/lib/studentHubApi';
import { Icon } from '../shared';
import { COURSE_DROPDOWN_MAX_HEIGHT, COURSE_DROPDOWN_MAX_RESULTS, courseDropdownMaxHeight, courseDropdownVisible } from '@shared/courseSearch';

// Course picker for CR forms: type to search preset courses by code,
// name or alias ("oop" -> CSC241 - Object Oriented Programming),
// tap a result to select it. The list stays hidden until the first
// character is typed, then overlays anchored just under the field
// (never above it, solid .picker-overlay background, never pushes
// content down), at most 5 entries and no taller than the gap to
// the keyboard top. Free text alone never changes the selection.
export default function CourseSearchPicker({ label = 'Course', value, valueName, onChange, autoFocus = false }: {
  label?: string;
  /** Bottom-sheet forms autofocus the course field on open. */
  autoFocus?: boolean;
  value: string;
  valueName?: string;
  onChange: (code: string, name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CourseSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [maxHeight, setMaxHeight] = useState(COURSE_DROPDOWN_MAX_HEIGHT);
  const [selectedName, setSelectedName] = useState(valueName ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);

  // Keep the shown name in sync when editing an existing slot/exam.
  useEffect(() => {
    if (!value) { setSelectedName(''); return; }
    if (valueName) { setSelectedName(valueName); return; }
    let active = true;
    searchPresetCourses(value)
      .then((courses) => {
        if (!active) return;
        const match = courses.find((course) => course.code === value.toUpperCase());
        setSelectedName(match?.name ?? '');
      })
      .catch(() => { if (active) setSelectedName(''); });
    return () => { active = false; };
  }, [value, valueName]);

  const showResults = open && courseDropdownVisible(query);

  useEffect(() => {
    if (!showResults) { setResults([]); setLoading(false); return; }
    const request = ++requestRef.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      searchPresetCourses(query.trim())
        .then((courses) => {
          if (requestRef.current !== request) return;
          setResults(courses);
          setFailed(false);
        })
        .catch(() => {
          if (requestRef.current !== request) return;
          setResults([]);
          setFailed(true);
        })
        .finally(() => { if (requestRef.current === request) setLoading(false); });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [showResults, query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Height cap: distance from the field's bottom to the keyboard
  // top (visualViewport bottom; full height when no keyboard).
  const measure = () => {
    if (!inputRef.current) return;
    const vv = window.visualViewport;
    const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
    setMaxHeight(courseDropdownMaxHeight(inputRef.current.getBoundingClientRect().bottom, visibleBottom));
  };
  useEffect(() => {
    if (!showResults) return;
    measure();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', measure);
    vv?.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);
    return () => {
      vv?.removeEventListener('resize', measure);
      vv?.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showResults, query]);

  const close = () => { setOpen(false); setQuery(''); };
  const focus = () => {
    // Focus alone shows nothing; the list appears under the field
    // once the first character is typed.
    setQuery('');
    setOpen(true);
  };
  const pick = (course: CourseSearchResult) => {
    onChange(course.code, course.name);
    setSelectedName(course.name);
    close();
    inputRef.current?.blur();
  };
  const selectedLabel = value
    ? (selectedName && selectedName !== value ? `${value} - ${selectedName}` : value)
    : '';

  return (
    <div className="relative block text-xs font-medium text-[#5e6876]">
      {label}
      <div className="relative z-[61] mt-1.5">
        <input
          ref={inputRef}
          data-autofocus={autoFocus || undefined}
          value={open ? query : selectedLabel}
          onFocus={focus}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          placeholder="Search by name or code, e.g. oop"
          autoComplete="off"
          role="combobox"
          aria-expanded={showResults}
          aria-controls="course-search-results"
          className="w-full rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 pr-9 text-sm text-[#1d2939] outline-none focus:border-[#16336d]"
        />
        <Icon
          name="chevron"
          className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#98a2b3] transition ${showResults ? '-rotate-90' : 'rotate-90'}`}
        />
      </div>
      {showResults && (
        <>
          <button
            type="button"
            aria-label="Close course search"
            onClick={close}
            className="fixed inset-0 z-[59] cursor-default"
            style={{ minHeight: 0, minWidth: 0 }}
          />
          <div
            id="course-search-results"
            role="listbox"
            style={{ maxHeight }}
            className="picker-overlay absolute left-0 right-0 top-full z-[62] mt-1.5 space-y-1 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-2 shadow-[0_16px_40px_rgba(16,24,40,0.22)]"
          >
            {results.slice(0, COURSE_DROPDOWN_MAX_RESULTS).map((course) => (
              <button
                key={course.code}
                type="button"
                role="option"
                aria-selected={course.code === value}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(course)}
                className="picker-option flex w-full items-center justify-between gap-2 rounded-xl px-3 py-3 text-left text-sm font-semibold"
              >
                <span className="min-w-0 truncate">{course.code} - {course.name}</span>
                {course.code === value && (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0">
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                )}
              </button>
            ))}
            {loading && <p className="px-3 py-2 text-xs opacity-60">Searching…</p>}
            {!loading && failed && <p className="px-3 py-2 text-xs opacity-60">Couldn’t load courses. Keep typing to retry.</p>}
            {!loading && !failed && results.length === 0 && (
              <p className="px-3 py-2 text-xs opacity-60">No preset course found for “{query.trim()}”.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
