import { useEffect, useRef, useState } from 'react';
import { fetchStudentHubAvailability } from '@/lib/studentHubApi';
import type { RoutineSectionChoice } from '@/types/studentHub';
import OverlayPicker from './OverlayPicker';

export interface SectionTargetValue {
  program: string;
  semester: number;
  section: string | null;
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
      <OverlayPicker
        label="Program"
        placeholder="Select program"
        value={program}
        options={programOptions.map((entry) => ({ value: entry, label: entry }))}
        onChange={(next) => { setProgram(next); setSemester(null); setSection(null); setSemesters([]); setChoices([]); emittedKey.current = ''; }}
      />
      {program && (
        <OverlayPicker
          label="Semester"
          placeholder="Select semester"
          value={semester ? String(semester) : ''}
          options={semesterOptions.map((entry) => ({ value: String(entry), label: `Semester ${entry}` }))}
          onChange={(next) => { setSemester(Number(next)); setSection(null); setChoices([]); emittedKey.current = ''; }}
        />
      )}
      {program && semester && choices.length > 1 && (
        <OverlayPicker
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
