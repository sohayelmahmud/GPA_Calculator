import { useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { PreviousSemester } from '@shared/types';
import { validatePreviousSemester } from '@shared/previousSemester';

export function PreviousSemesterCard({
  previousSemesters,
  updatePreviousSemesters,
}: {
  previousSemesters: PreviousSemester[];
  updatePreviousSemesters: (previousSemesters: PreviousSemester[]) => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [credits, setCredits] = useState('');
  const [sgpa, setSgpa] = useState('');
  const [formError, setFormError] = useState('');

  const addPreviousSemester = () => {
    const validation = validatePreviousSemester(credits, sgpa);
    if (!validation.ok) {
      setFormError(validation.error);
      return;
    }
    setFormError('');
    updatePreviousSemesters([
      ...previousSemesters,
      {
        id: uuidv4(),
        name: name.trim() || `Previous semester ${previousSemesters.length + 1}`,
        credits: validation.credits,
        sgpa: validation.sgpa,
      },
    ]);
    setName('');
    setCredits('');
    setSgpa('');
    setShowForm(false);
  };

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-2.5">
      <p className="text-xs uppercase tracking-wide text-gray-500">Previous semesters</p>
      {previousSemesters.length > 0 && (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {previousSemesters.map((semester) => (
            <div key={semester.id} className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 text-sm">
              <span className="truncate text-gray-700">
                {semester.name || 'Previous'} · {semester.credits} cr
              </span>
              <div className="flex flex-none items-center gap-2">
                <span className="font-semibold">{semester.sgpa.toFixed(2)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${semester.name || 'previous'} semester`}
                  className="rounded-md text-red-600"
                  onClick={() =>
                    updatePreviousSemesters(
                      previousSemesters.filter((item) => item.id !== semester.id),
                    )
                  }
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="3" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showForm ? (
        <div className="mt-2 space-y-2">
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Semester name (optional)"
            maxLength={100}
            className="w-full rounded-md border px-2 py-1 text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min={1}
              step={1}
              value={credits}
              onChange={(event) => setCredits(event.target.value)}
              placeholder="Credits"
              className="min-w-0 rounded-md border px-2 py-1 text-sm"
            />
            <input
              type="number"
              min={0}
              step={0.01}
              value={sgpa}
              onChange={(event) => setSgpa(event.target.value)}
              placeholder="SGPA"
              className="min-w-0 rounded-md border px-2 py-1 text-sm"
            />
          </div>
          {formError && (
            <p role="alert" className="text-xs text-red-600">{formError}</p>
          )}
          <div className="flex gap-2">
            <button type="button" className="text-sm text-indigo-600" onClick={addPreviousSemester}>
              Add
            </button>
            <button type="button" className="text-sm text-gray-500" onClick={() => setShowForm(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="mt-3 text-sm text-indigo-600" onClick={() => setShowForm(true)}>
          + Add previous semester
        </button>
      )}
    </div>
  );
}

export function GpaSummaryCard({
  currentCgpa,
  currentCgpaCredits,
  sgpa,
  activeSemesterCredits,
  provisionalCgpa,
  provisionalCgpaCredits,
  sgpaIsProvisional,
  cgpaIsProvisional,
}: {
  currentCgpa: string;
  currentCgpaCredits: number | null;
  sgpa: string;
  activeSemesterCredits: number | null;
  provisionalCgpa: string;
  provisionalCgpaCredits: number | null;
  sgpaIsProvisional: boolean;
  cgpaIsProvisional: boolean;
}) {
  const stats = [
    {
      label: 'Current CGPA',
      value: currentCgpa,
      credits: currentCgpaCredits,
      provisional: false,
    },
    { label: 'SGPA', value: sgpa, credits: activeSemesterCredits, provisional: sgpaIsProvisional },
    {
      label: 'Provisional CGPA',
      value: provisionalCgpa,
      credits: provisionalCgpaCredits,
      provisional: cgpaIsProvisional,
    },
  ];

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-2.5">
      <div className="grid grid-cols-3 divide-x divide-gray-200">
        {stats.map((stat) => (
          <div key={stat.label} className="flex min-w-0 flex-col items-center px-0.5 text-center">
            <p className="whitespace-nowrap text-[11px] leading-4 text-gray-500">
              {stat.label}
            </p>
            <p className="mt-0.5 text-lg font-bold leading-tight sm:text-xl">{stat.value}</p>
            <p className="mt-0.5 min-h-4 whitespace-nowrap text-xs leading-4 text-gray-600">
              {stat.credits !== null ? `${stat.credits} cr` : ''}
            </p>
            {stat.provisional ? (
              <span className="mt-1 whitespace-nowrap rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] leading-3 text-amber-800">
                Provisional
              </span>
            ) : (
              <span className="mt-1 h-4" aria-hidden="true" />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
