import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AppData } from '@shared/types';
import { pruneTargetGpa, type TargetGpaPreference } from '@shared/preferences';
import { courseTarget, currentBeforeSemester, projectedTarget, requiredSgpaForTarget, type PartTarget, type TradeoffTable } from '@shared/targetGpa';
import { classifySemesters } from '@shared/semesterCompletion';
import { computeCourse } from '@shared/grade';
import { Card, Icon } from '@/components/shared';
import {
  fetchPreferences, hasPendingPreferenceSync, loadActiveSemesterId, loadTargetGpa,
  saveTargetGpa, syncTargetGpa,
} from '@/lib/studentHubApi';

const EMPTY: TargetGpaPreference = { cgpa: null, semesterId: null, courseTargets: {} };
const fmt = (value: number | null | undefined, digits = 2) => value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(digits);

function SimplePicker({ label, value, options, onChange, compact = false }: {
  label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void; compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <span className="relative block">
      <button type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        style={compact ? { minHeight: 36 } : undefined}
        className={`flex w-full items-center justify-between gap-2 rounded-[10px] border border-[#d0d5dd] bg-white px-3 text-sm font-bold text-[#172235] ${compact ? 'py-1.5' : 'py-2'}`}>
        <span className="truncate">{selected?.label ?? 'No target'}</span>
        <span className="flex shrink-0 flex-col items-center leading-none text-[#98a2b3]">
          <Icon name="chevron" className="h-3 w-3 -rotate-90" />
          <Icon name="chevron" className="h-3 w-3 rotate-90" />
        </span>
      </button>
      {open && <>
        <button type="button" aria-label="Close picker" onClick={() => setOpen(false)} className="fixed inset-0 z-[59] cursor-default" style={{ minHeight: 0, minWidth: 0 }} />
        <span role="listbox" className="picker-overlay absolute right-0 top-full z-[60] mt-1 block max-h-64 w-44 overflow-y-auto rounded-xl border border-[#e1e4df] shadow-xl">
          {options.map((option) => (
            <button key={option.value || 'none'} type="button" role="option" aria-selected={option.value === value}
              onClick={() => { onChange(option.value); setOpen(false); }}
              className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm ${option.value === value ? 'bg-[#e8eefc] font-extrabold text-[#16336d]' : 'font-semibold text-[#344054]'}`}>
              {option.label}{option.value === value && <Icon name="check" className="h-4 w-4 shrink-0" />}
            </button>
          ))}
        </span>
      </>}
    </span>
  );
}

function partLine(part: PartTarget): string {
  const name = part.part === 'theory' ? 'Theory' : 'Lab';
  if (part.status === 'secured') return `${name}: already secured for this target.`;
  if (part.requiredAvgPercent === null) return `${name}: no marks remaining.`;
  // Marks numbers first (Mid /25, Final /50), percent secondary — Jim, 19 Dec 2026.
  // Old avg%-only line kept for reference:
  // return `${name}: need avg ${fmt(part.requiredAvgPercent, 1)}% in ${remaining}.`;
  if (part.requiredAvgPercent <= 0) return `${name}: keep your current average — not yet guaranteed.`;
  if (part.requiredMarks.length > 0) {
    const marks = part.requiredMarks
      .map((item) => {
        const percent = (item.need / item.max) * 100;
        return `${item.kind === 'mid' ? 'Mid' : 'Final'} ${fmt(item.need, item.need % 1 ? 1 : 0)}/${item.max} (${fmt(percent, percent % 1 ? 1 : 0)}%)`;
      })
      .join(' · ');
    return `${name}: ${marks}`;
  }
  const remaining = part.remainingKinds.map((kind) => kind === 'mid' ? 'Mid' : kind === 'final' ? 'Final' : kind).join(' + ');
  return `${name}: need avg ${fmt(part.requiredAvgPercent, 1)}% in ${remaining}.`;
}

const markText = (need: number, max: number) => {
  const percent = (need / max) * 100;
  return `${fmt(need, need % 1 ? 1 : 0)}/${max} (${fmt(percent, percent % 1 ? 1 : 0)}%)`;
};

// Theory final x → lab final y needed (Jim, 19 Dec 2026): 2-row, 6-value
// table in the same space as the fixed lines. Tap a column to select it.
function Tradeoff({ table }: { table: TradeoffTable }) {
  const [selected, setSelected] = useState(table.defaultIndex);
  const column = table.columns[selected] ?? table.columns[table.defaultIndex] ?? table.columns[0];
  // No feasible theory/lab split (e.g. pass floors rule every column out).
  if (!column) return <p className="text-xs text-[#667085]">No feasible theory/lab split for this target.</p>;
  // Selected column: soft tint joining both rows (rounded top/bottom),
  // bold navy numbers, no outline (Jim, 19 Dec 2026).
  const cell = (index: number, content: string, row: 'top' | 'bottom', impossible = false) => (
    <td key={index} className="p-0">
      <button type="button" aria-pressed={index === selected} onClick={() => setSelected(index)}
        style={{ minWidth: 0, minHeight: 0 }}
        className={`w-full min-w-0 px-0.5 py-2 text-center ${index === selected ? `${row === 'top' ? 'rounded-t-lg' : 'rounded-b-lg'} bg-[#d9e6fc] font-extrabold text-[#16336d]` : impossible ? 'font-bold text-red-600' : 'font-semibold text-[#344054]'}`}>
        {content}
      </button>
    </td>
  );
  return <div>
    <table className="w-full border-collapse text-[13px] min-[360px]:text-sm">
      <tbody>
        <tr className="border-b border-[#e4e6e1]">
          <th className="py-2 pr-1 text-left font-extrabold text-[#475467]">Theory Final</th>
          {table.columns.map((item, index) => cell(index, fmt(item.theoryFinal, item.theoryFinal % 1 ? 1 : 0), 'top', item.theoryStatus === 'impossible'))}
        </tr>
        <tr>
          <th className="py-2 pr-1 text-left font-extrabold text-[#475467]">Lab Final</th>
          {table.columns.map((item, index) => cell(index,
            item.labStatus === 'impossible' ? `>${item.labMax}` : fmt(item.labNeed, item.labNeed % 1 ? 1 : 0),
            'bottom', item.labStatus === 'impossible'))}
        </tr>
      </tbody>
    </table>
    <p className="mt-1 text-xs text-[#667085]">
      Theory {markText(column.theoryFinal, column.theoryMax)}{column.theoryStatus === 'impossible' ? ' (below theory pass floor)' : ''} → Lab need{' '}
      {column.labStatus === 'impossible' ? `>${column.labMax} (impossible)` : markText(column.labNeed, column.labMax)}
      {column.labStatus === 'secured' ? ' — already secured' : ''}
    </p>
  </div>;
}

export default function TargetGpaPage({ data, userId }: { data: AppData; userId: string | null }) {
  const [pref, setPref] = useState<TargetGpaPreference>(() => loadTargetGpa(userId) ?? EMPTY);
  const [cgpaText, setCgpaText] = useState(() => pref.cgpa === null ? '' : String(pref.cgpa));
  const [cgpaError, setCgpaError] = useState('');
  const [heroOut, setHeroOut] = useState(false);
  const heroRef = useRef<HTMLDivElement | null>(null);
  const syncedForRef = useRef<string | null>(null);
  const prefRef = useRef(pref);
  prefRef.current = pref;

  const save = (next: TargetGpaPreference) => {
    const pruned = pruneTargetGpa(next, data.courses.map((course) => course.id));
    setPref(pruned);
    saveTargetGpa(userId, pruned);
    if (userId) void syncTargetGpa(userId, pruned).catch(() => undefined);
  };

  useEffect(() => {
    const local = loadTargetGpa(userId) ?? EMPTY;
    setPref(local);
    setCgpaText(local.cgpa === null ? '' : String(local.cgpa));
    if (!userId || syncedForRef.current === userId) return;
    syncedForRef.current = userId;
    let cancelled = false;
    void (async () => {
      try {
        if (hasPendingPreferenceSync(userId, 'targetGpa')) {
          await syncTargetGpa(userId, loadTargetGpa(userId) ?? EMPTY);
          return;
        }
        const localAtStart = JSON.stringify(loadTargetGpa(userId));
        const prefs = await fetchPreferences(userId);
        if (cancelled || JSON.stringify(loadTargetGpa(userId)) !== localAtStart) return;
        if (prefs && 'targetGpa' in prefs && prefs.targetGpa) {
          const server = pruneTargetGpa(prefs.targetGpa, data.courses.map((course) => course.id));
          setPref(server); setCgpaText(server.cgpa === null ? '' : String(server.cgpa)); saveTargetGpa(userId, server);
        } else if (loadTargetGpa(userId)) {
          await syncTargetGpa(userId, loadTargetGpa(userId) ?? EMPTY);
        }
      } catch { syncedForRef.current = null; }
    })();
    return () => { cancelled = true; };
    // Course ids only prune stale targets; account sync runs once per user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const { incomplete } = classifySemesters(data.semesters, data.courses, data.marks, data.gradeScale);
  const activeId = loadActiveSemesterId(userId);
  const semester = data.semesters.find((s) => s.id === pref.semesterId)
    ?? data.semesters.find((s) => s.id === activeId)
    ?? incomplete[0] ?? data.semesters[0] ?? null;
  const courses = useMemo(() => semester ? data.courses.filter((course) => course.semester_id === semester.id) : [], [data.courses, semester]);
  const current = currentBeforeSemester(data, semester?.id ?? null);
  const projection = semester ? projectedTarget(data, semester.id, pref.courseTargets, current.cgpa, current.doneCredits) : null;
  const required = pref.cgpa !== null && projection
    ? requiredSgpaForTarget({ targetCgpa: pref.cgpa, currentCgpa: current.cgpa, doneCredits: current.doneCredits, semesterCredits: projection.semesterCredits })
    : null;
  // Transforming header (Jim, 19 Dec 2026): hero scrolled out → mini summary
  // card replaces the idle page header. No back arrow (wastes space; phone
  // back still returns to Explore), strictly 2 lines: titles top, points
  // bottom. Fixed overlay, so no layout jump; GPA page header untouched.
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const io = new IntersectionObserver(
      ([entry]) => setHeroOut(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { rootMargin: '-56px 0px 0px 0px' },
    );
    io.observe(hero);
    return () => io.disconnect();
  }, [data.semesters.length, data.courses.length]);

  const gradeOptions = useMemo(() => {
    const seen = new Set<string>();
    return [...data.gradeScale].sort((a, b) => b.min_percent - a.min_percent)
      .filter((entry) => !seen.has(entry.letter) && seen.add(entry.letter))
      .map((entry) => ({ value: entry.letter, label: `${entry.letter} · ${fmt(entry.grade_point)}` }));
  }, [data.gradeScale]);

  if (data.semesters.length === 0 || data.courses.length === 0) {
    return <Card className="text-center">
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#eef2fa] text-[#16336d]"><Icon name="target" /></div>
      <h2 className="font-semibold text-[#172235]">Add a semester and courses first</h2>
      <p className="mt-1 text-sm text-[#667085]">Target GPA reads your GPA Calculator courses and marks.</p>
      <Link to="/?tab=gpa" state={{ activeTab: 'Gpa', pairLevel: 0, seeded: true }} className="mt-4 inline-flex rounded-full bg-[#16336d] px-4 py-2 text-sm font-bold text-white">Open GPA Calculator</Link>
    </Card>;
  }

  return (
    <div className="target-page space-y-3">
      {!userId && <p className="rounded-xl bg-[#eef2fa] px-3 py-2 text-xs font-semibold text-[#16336d]">Guest targets stay on this device. Sign in to sync targets.</p>}
      {projection && projection.projectedSgpa !== null && (
        <div aria-hidden={!heroOut}
          className={`fixed left-1/2 top-1.5 z-30 w-[calc(100%-1.5rem)] max-w-[26.5rem] -translate-x-1/2 rounded-2xl bg-[#16336d] px-5 py-2.5 text-white shadow-lg transition-[translate,opacity] duration-300 ${heroOut ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-3 opacity-0'}`}>
          <div className="flex items-start justify-between gap-3 text-center">
            <div className="min-w-0">
              <p className="whitespace-nowrap text-[11px] font-bold uppercase tracking-wide text-[#cbd8f2]">Projected</p>
              <p className="text-lg font-extrabold leading-tight">{fmt(projection.projectedSgpa)}</p>
            </div>
            <div className="min-w-0">
              <p className="whitespace-nowrap text-[11px] font-bold uppercase tracking-wide text-[#cbd8f2]">New CGPA</p>
              <p className="text-lg font-extrabold leading-tight">{fmt(projection.projectedCgpa)}</p>
            </div>
            <div className="min-w-0">
              <p className="whitespace-nowrap text-[11px] font-bold uppercase tracking-wide text-[#cbd8f2]">Buffer</p>
              {required
                ? <p className={`text-lg font-extrabold leading-tight ${projection.projectedSgpa >= required.required ? 'text-emerald-300' : 'text-red-300'}`}>
                    {projection.projectedSgpa >= required.required ? '+' : '−'}{fmt(Math.abs(projection.projectedSgpa - required.required))}
                  </p>
                : <p className="text-lg font-extrabold leading-tight text-[#cbd8f2]">—</p>}
            </div>
          </div>
        </div>
      )}
      {/* Combined hero (Jim, 19 Dec 2026): projected summary moved from the
          bottom card into this hero — no sticky floating card, no duplicate.
          Compacted same day at Jim's request: three-column top
          (Current | Target | Required), projected columns below, Meets
          line dropped (Buffer says it), semester picker outside the hero. */}
      <div ref={heroRef}>
      <Card dense>
        {/* Three-column top (Jim, 19 Dec 2026): Current | Target | Required,
            then projected columns. Meets line dropped — Buffer says it.
            Semester picker sits outside the hero as its own row below. */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase leading-tight tracking-wide text-[#667085] min-[360px]:text-[11px]">Current CGPA</p>
            <p className="mt-0.5 text-[22px] font-extrabold leading-tight text-[#172235]">{fmt(current.cgpa)}</p>
            <p className="text-[10px] leading-tight text-[#667085] min-[360px]:text-[11px]">{current.doneCredits} credits done</p>
          </div>
          <div className="min-w-0">
            <label className="block text-[10px] font-bold uppercase tracking-wide text-[#344054] min-[360px]:text-[11px]">Target CGPA
              <input value={cgpaText} inputMode="decimal" placeholder="3.90" aria-invalid={Boolean(cgpaError)} style={{ minHeight: 36 }}
              onChange={(event) => {
                const text = event.target.value; setCgpaText(text);
                if (!text.trim()) { setCgpaError(''); save({ ...prefRef.current, cgpa: null }); return; }
                const value = Number(text);
                if (!Number.isFinite(value) || value < 0 || value > 4) { setCgpaError('Enter a CGPA from 0.00 to 4.00.'); return; }
                setCgpaError(''); save({ ...prefRef.current, cgpa: value });
              }}
              className={`mt-0.5 w-full rounded-[10px] border bg-white px-2 py-1 text-center text-sm font-bold text-[#172235] ${cgpaError ? 'border-red-500' : 'border-[#d0d5dd]'}`} />
            </label>
            <p className="mt-0.5 whitespace-nowrap text-[10px] text-[#667085]">tap to edit</p>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase leading-tight tracking-wide text-[#667085] min-[360px]:text-[11px]">Required SGPA</p>
            <p className="mt-0.5 text-[22px] font-extrabold leading-tight text-[#16336d]">{required ? fmt(Math.max(0, required.required)) : '—'}</p>
            <p className={`whitespace-nowrap text-[11px] font-extrabold ${required?.status === 'impossible' ? 'text-red-600' : 'text-emerald-700'}`}>
              {required ? (required.status === 'impossible' ? 'Impossible' : required.status === 'secured' ? 'Secured ✓' : 'Achievable ✓') : 'set target'}
            </p>
          </div>
        </div>
        {cgpaError && <p className="mt-0.5 text-center text-[11px] font-semibold text-red-600">{cgpaError}</p>}
        {required && (required.status === 'impossible'
          ? <p className="mt-1 text-center text-xs text-[#344054]">Impossible this semester. Max reachable CGPA is {fmt(required.maxReachableCgpa)}.</p>
          : required.status === 'secured'
            ? <p className="mt-1 text-center text-xs text-[#344054]">Already above target — this target is secured.</p>
            : required.firstSemester
              ? <p className="mt-1 text-center text-xs text-[#344054]">No earlier semester recorded — required SGPA equals your target.</p>
              : null)}
        {projection && projection.projectedSgpa !== null && <>
          <hr className="my-2.5 border-[#e4e6e1]" />
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#667085]">If every target is hit</p>
          <div className="mt-1.5 grid grid-cols-3 gap-2 text-center">
            <div className="min-w-0">
              <p className="text-[11px] font-bold leading-tight text-[#667085]">Projected SGPA</p>
              <p className="mt-0.5 text-xl font-extrabold leading-tight text-[#16336d]">{fmt(projection.projectedSgpa)}</p>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold leading-tight text-[#667085]">New CGPA</p>
              <p className="mt-0.5 text-xl font-extrabold leading-tight text-[#16336d]">{fmt(projection.projectedCgpa)}</p>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold leading-tight text-[#667085]">Buffer</p>
              {required
                ? <p className={`mt-0.5 text-xl font-extrabold leading-tight ${projection.projectedSgpa >= required.required ? 'text-emerald-700' : 'text-red-600'}`}>
                    {projection.projectedSgpa >= required.required ? '+' : '−'}{fmt(Math.abs(projection.projectedSgpa - required.required))}
                  </p>
                : <p className="mt-0.5 text-xl font-extrabold leading-tight text-[#98a2b3]">—</p>}
            </div>
          </div>
        </>}
        {projection && projection.projectedSgpa === null && projection.targetedCredits > 0 && <>
          <hr className="my-2.5 border-[#e4e6e1]" />
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#667085]">If every target is hit</p>
          <p className="mt-1 text-xs text-[#667085]">Set a target for every course to see the projection ({projection.targetedCredits}/{projection.semesterCredits} credits targeted).</p>
        </>}
      </Card>
      </div>

      <div className="flex items-center gap-2.5 px-1">
        <p className="shrink-0 text-[11px] font-bold text-[#344054]">Semester</p>
        <div className="min-w-0 flex-1">
          <SimplePicker compact label="Semester" value={semester?.id ?? ''}
            options={data.semesters.map((item) => ({ value: item.id, label: item.name }))}
            onChange={(id) => save({ ...prefRef.current, semesterId: id })} />
        </div>
      </div>

      {courses.length === 0 && <Card><p className="text-sm text-[#667085]">No courses in this semester yet. Add them in GPA Calculator.</p></Card>}
      {courses.map((course) => {
        const letter = pref.courseTargets[course.id] ?? '';
        const target = letter ? courseTarget(course, data.marks, data.gradeScale, letter) : null;
        // Current marks show whether or not a target grade is picked;
        // before this, no target read as "no marks yet" (audit fix).
        const computed = computeCourse(course, data.marks, data.gradeScale);
        const current = { coursePercent: target?.currentPercent ?? computed.coursePercent, letter: target?.currentLetter ?? computed.letter };
        const chip = target?.status === 'secured' ? 'bg-emerald-100 text-emerald-800'
          : target?.status === 'impossible' ? 'bg-red-100 text-red-800' : 'bg-blue-100 text-blue-800';
        return <Card key={course.id}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-[#172235]">{course.code ? `${course.code} · ` : ''}{course.name}</h2>
              <p className="mt-1 text-xs text-[#667085]">{course.credits} credits{current.coursePercent !== null && current.coursePercent !== undefined ? ` · now ${fmt(current.coursePercent, 1)}%${current.letter ? ` (${current.letter})` : ''}` : ' · no marks yet'}</p>
            </div>
            {target && <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-extrabold ${chip}`}>
              {target.status === 'secured' ? 'Secured' : target.status === 'impossible' ? 'Impossible' : 'On track'}
            </span>}
          </div>
          <div className="mt-3 flex items-center gap-3">
            <span className="text-xs font-bold text-[#344054]">Target grade</span>
            <div className="w-36"><SimplePicker label={`Target grade for ${course.name}`} value={letter}
              options={[{ value: '', label: 'No target' }, ...gradeOptions]}
              onChange={(value) => {
                const courseTargets = { ...prefRef.current.courseTargets };
                if (value) courseTargets[course.id] = value; else delete courseTargets[course.id];
                save({ ...prefRef.current, courseTargets });
              }} /></div>
          </div>
          {target && <div className="mt-3 space-y-1 text-sm text-[#344054]">
            {target.tradeoff
              ? <Tradeoff key={`${course.id}-${letter}`} table={target.tradeoff} />
              : target.parts.map((part) => <p key={part.part}>{partLine(part)}</p>)}
            {target.labSchemeMissing && <p className="text-xs font-semibold text-[#667085]">Lab scheme missing — add it in GPA Calculator. Theory only for now.</p>}
            {target.status === 'impossible' && <p className="font-semibold">Best reachable: {fmt(target.maxReachablePercent, 1)}%{target.maxReachableLetter ? ` (${target.maxReachableLetter})` : ''}.</p>}
            <p className="text-xs text-[#667085]">Based on entered marks.</p>
          </div>}
        </Card>;
      })}
    </div>
  );
}
