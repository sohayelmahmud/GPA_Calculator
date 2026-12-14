import { useEffect, useRef, useState } from 'react';
import { fetchStudentHubAvailability } from '@/lib/studentHubApi';
import type { RoutineSectionChoice } from '@/types/studentHub';
import { Icon } from '../shared';

export interface SectionTargetValue {
  program: string;
  semester: number;
  section: string | null;
}

function Picker({ label, value, placeholder, options, onChange }: {
  label: string;
  value: string;
  placeholder: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  return (
    <div className="block text-xs font-medium text-[#5e6876]">
      {label}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="mt-1.5 flex w-full items-center justify-between rounded-xl border border-[#e1e4df] bg-white px-3 py-2.5 text-sm text-[#1d2939]"
      >
        <span>{selected?.label ?? placeholder}</span>
        <Icon name="chevron" className={`h-4 w-4 text-[#98a2b3] transition ${open ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      {open && (
        <div className="mt-1.5 max-h-[50vh] space-y-1 overflow-y-auto rounded-2xl border border-[#e7e8e3] bg-white/70 p-2">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => { onChange(option.value); setOpen(false); }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-sm font-semibold ${option.value === value ? 'bg-[#16336d] text-white' : 'text-[#172235] hover:bg-[#eef2fa]'}`}
            >
              {option.label}
              {option.value === value && (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                  <path d="M20 6L9 17l-5-5" />
                </svg>
              )}
            </button>
          ))}
          {options.length === 0 && <p className="px-3 py-2 text-xs text-[#98a2b3]">Loading…</p>}
        </div>
      )}
    </div>
  );
}

// Program / Semester / Section pickers over the same availability data
// as the profile form, for picking any section. Calls onChange only
// once a complete section is chosen.
export default function OwnerSectionPicker({ value, onChange }: {
  value: SectionTargetValue | null;
  onChange: (target: SectionTargetValue) => void;
}) {
  const [program, setProgram] = useState(value?.program ?? '');
  const [semester, setSemester] = useState<number | null>(value?.semester ?? null);
  const [section, setSection] = useState<string | null>(value?.section ?? null);
  const [programs, setPrograms] = useState<string[]>([]);
  const [semesters, setSemesters] = useState<number[]>([]);
  const [choices, setChoices] = useState<RoutineSectionChoice[]>([]);
  const [error, setError] = useState('');
  const emittedKey = useRef('');

  useEffect(() => {
    let cancelled = false;
    void fetchStudentHubAvailability(program || undefined, semester ?? undefined)
      .then((availability) => {
        if (cancelled) return;
        setError('');
        if (availability.programs.length) setPrograms(availability.programs);
        setSemesters(availability.semesters);
        setChoices(availability.sectionChoices);
        // Single-section (or no-section) program/semester: complete
        // as soon as the semester is picked.
        if (program && semester && availability.sectionChoices.length <= 1) {
          const only = availability.sectionChoices[0]?.section ?? null;
          const key = `${program}-${semester}-${only ?? ''}`;
          if (emittedKey.current !== key) {
            emittedKey.current = key;
            setSection(only);
            onChange({ program, semester, section: only });
          }
        }
      })
      .catch(() => {
        if (!cancelled) setError('Could not load programmes/sections. Check your connection and try again.');
      });
    return () => { cancelled = true; };
    // onChange is a fresh closure each render; program/semester drive refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program, semester]);

  const programOptions = [...new Set([...programs, program].filter(Boolean))];
  const semesterOptions = [...new Set([...semesters, ...(semester ? [semester] : [])])].sort((a, b) => a - b);
  const sectionOptions = choices.map((choice) => ({
    value: choice.section ?? '',
    label: choice.short,
  }));
  if (section && !sectionOptions.some((option) => option.value === section)) {
    sectionOptions.push({ value: section, label: section });
  }

  return (
    <div className="space-y-3">
      <Picker
        label="Program"
        placeholder="Select program"
        value={program}
        options={programOptions.map((entry) => ({ value: entry, label: entry }))}
        onChange={(next) => { setProgram(next); setSemester(null); setSection(null); setSemesters([]); setChoices([]); emittedKey.current = ''; }}
      />
      {program && (
        <Picker
          label="Semester"
          placeholder="Select semester"
          value={semester ? String(semester) : ''}
          options={semesterOptions.map((entry) => ({ value: String(entry), label: `Semester ${entry}` }))}
          onChange={(next) => { setSemester(Number(next)); setSection(null); setChoices([]); emittedKey.current = ''; }}
        />
      )}
      {program && semester && choices.length > 1 && (
        <Picker
          label="Section"
          placeholder="Select section"
          value={section ?? ''}
          options={sectionOptions}
          onChange={(next) => {
            setSection(next || null);
            emittedKey.current = `${program}-${semester}-${next}`;
            onChange({ program, semester, section: next || null });
          }}
        />
      )}
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
