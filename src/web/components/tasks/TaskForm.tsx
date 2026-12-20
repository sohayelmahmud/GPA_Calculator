import { useEffect, useRef, useState } from 'react';
import type { StudentHubTask } from '@/lib/studentHubApi';
import MiniCalendar from '../shared/MiniCalendar';
import { isColorlessTag } from './TasksCard';
import { dateStr, pad, type Draft, type TaskTagSel } from './taskDraft';

export type TagGroup = { name: string; options: TaskTagSel[] };

/** New/edit task form (split from TasksPage, 20 Dec 2026):
 *  title first, details/clock/tag icons, everything else a
 *  centred dialog. Tapping blank space inside the form keeps
 *  focus/keyboard open. Opening a dialog closes the keyboard;
 *  closing it returns focus to title or details, wherever
 *  it was. Date picker opens Calendar -> Set time -> Clock ->
 *  back to Calendar (with time chip) -> Done. */
export default function TaskForm({ draft, setDraft, editing, courses, tagGroups, toggleTag, saving, error, onSubmit, onCancel: _onCancel, onDelete }: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  editing: StudentHubTask | null;
  courses: Array<{ code: string; title: string }>;
  tagGroups: TagGroup[];
  toggleTag: (tag: TaskTagSel) => void;
  saving: boolean;
  error: string;
  onSubmit: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const [openPanel, setOpenPanel] = useState<'tag' | 'date' | 'time' | null>(null);
  const [showDetails, setShowDetails] = useState(Boolean(draft.place));
  const [dateSet, setDateSet] = useState(Boolean(editing));
  const [timeSet, setTimeSet] = useState(Boolean(editing));
  const [timeMode, setTimeMode] = useState<'dial' | 'keys'>('dial');

  // Snapshot states so Cancel reverts changes cleanly
  const [dateBefore, setDateBefore] = useState<string | null>(null);
  const [dateSetBefore, setDateSetBefore] = useState<boolean>(false);
  const [timeBefore, setTimeBefore] = useState<string | null>(null);
  const [timeSetBefore, setTimeSetBefore] = useState<boolean>(false);

  const [dialPart, setDialPart] = useState<'hour' | 'minute'>('hour');
  const detailsRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const lastFocusRef = useRef<'title' | 'details'>('title');
  const panelRef = useRef<HTMLDivElement>(null);
  const panelWasOpen = useRef(false);

  // Autofocus title on mount
  useEffect(() => {
    const id = window.setTimeout(() => {
      titleRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  // Blur keyboard when a dialog opens; restore focus when it closes
  useEffect(() => {
    if (openPanel) {
      panelWasOpen.current = true;
      (document.activeElement as HTMLElement | null)?.blur();
    } else if (panelWasOpen.current) {
      panelWasOpen.current = false;
      window.setTimeout(() => {
        (lastFocusRef.current === 'details' ? detailsRef : titleRef).current?.focus({ preventScroll: true });
      }, 0);
    }
  }, [openPanel]);

  const openDatePanel = () => {
    if (openPanel === 'date') {
      setOpenPanel(null);
      return;
    }
    setDateBefore(draft.date);
    setDateSetBefore(dateSet);
    setTimeBefore(draft.time);
    setTimeSetBefore(timeSet);
    setOpenPanel('date');
  };

  const cancelDatePanel = () => {
    if (dateBefore !== null) {
      setDraft({ ...draft, date: dateBefore, time: timeBefore ?? draft.time });
      setDateSet(dateSetBefore);
      setTimeSet(timeSetBefore);
    }
    setOpenPanel(null);
  };

  const keepFocusOnBlankTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (openPanel) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, textarea, select, a, [role="button"]')) return;
    // Prevent losing focus/keyboard when tapping blank area in form
    e.preventDefault();
    (lastFocusRef.current === 'details' ? detailsRef : titleRef).current?.focus({ preventScroll: true });
  };

  return (
    <div className="relative space-y-3 pt-1" onMouseDown={keepFocusOnBlankTap}>
      <input
        ref={titleRef}
        data-autofocus
        autoFocus
        onFocus={() => { lastFocusRef.current = 'title'; }}
        value={draft.title}
        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        placeholder="New task"
        style={{ outline: 'none', boxShadow: 'none' }}
        className="w-full border-0 bg-transparent px-1 py-1 text-lg text-[#172235] shadow-none outline-none focus:shadow-none focus:outline-none placeholder:text-[#98a2b3]"
      />
      {(showDetails || draft.place) && (
        <input
          ref={detailsRef}
          onFocus={() => { lastFocusRef.current = 'details'; }}
          value={draft.place}
          onChange={(e) => setDraft({ ...draft, place: e.target.value })}
          placeholder="Add details"
          style={{ outline: 'none', boxShadow: 'none' }}
          className="w-full border-0 bg-transparent px-1 py-1 text-sm text-[#344054] shadow-none outline-none focus:shadow-none focus:outline-none placeholder:text-[#98a2b3]"
        />
      )}

      <div className="relative">
        <div className="flex flex-wrap items-center gap-1.5">
          {(dateSet || timeSet) && (
            <span className="flex items-center gap-1 rounded-full border border-[#98a2b3] py-1.5 pl-3 pr-1.5 text-xs font-semibold text-[#344054]">
              <button type="button" onClick={openDatePanel} style={{ minHeight: 0 }}>
                {dateSet ? new Date(`${draft.date}T12:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : 'Today'}
                {timeSet ? `, ${new Date(`2000-01-01T${draft.time}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}
              </button>
              <button
                type="button"
                aria-label="Clear date and time"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setDraft({ ...draft, date: dateStr(new Date()), time: '23:59' });
                  setDateSet(false);
                  setTimeSet(false);
                }}
                className="flex h-5 w-5 items-center justify-center rounded-full text-[#667085]"
                style={{ minHeight: 0, minWidth: 0 }}
              >
                ×
              </button>
            </span>
          )}
          {draft.tags.map((t) => (
            <button
              key={t.title}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => toggleTag(t)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${isColorlessTag(t.color) ? 'tag-chip-colorless' : 'text-white'}`}
              style={{ ...(isColorlessTag(t.color) ? {} : { backgroundColor: t.color }), minHeight: 0 }}
            >
              {t.title} ×
            </button>
          ))}
          {draft.courseCode && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setDraft({ ...draft, courseCode: '' })}
              className="rounded-full bg-[#16336d] px-2.5 py-1 text-[11px] font-bold text-white"
              style={{ minHeight: 0 }}
            >
              {draft.courseCode} ×
            </button>
          )}
        </div>

        {openPanel === 'tag' && (
          <>
            <div className="app-popup-backdrop fixed inset-0 z-[65]" onClick={() => setOpenPanel(null)} />
            <div ref={panelRef} className="picker-overlay fixed left-1/2 top-1/2 z-[70] max-h-72 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-3 shadow-xl">
              {tagGroups.map((g) => (
                <div key={g.name} className="mb-2 last:mb-0">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">{g.name}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {g.options.length === 0 && <span className="text-xs text-[#98a2b3]">No tags yet — create one in Task settings.</span>}
                    {g.options.map((tag) => {
                      const selected = draft.tags.some((t) => t.title.toLowerCase() === tag.title.toLowerCase());
                      return (
                        <button
                          key={tag.title}
                          type="button"
                          onClick={() => toggleTag(tag)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${isColorlessTag(tag.color) ? 'tag-chip-colorless' : 'text-white'} ${selected ? 'ring-2 ring-[#16336d] ring-offset-1' : 'opacity-75'}`}
                          style={{ ...(isColorlessTag(tag.color) ? {} : { backgroundColor: tag.color }), minHeight: 0 }}
                        >
                          {selected ? '✓ ' : ''}{tag.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              <div className="mb-0 mt-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#667085]">Course</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {courses.length === 0 && <span className="text-xs text-[#98a2b3]">No current courses.</span>}
                  {courses.map((c) => (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => setDraft({ ...draft, courseCode: draft.courseCode === c.code ? '' : c.code })}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${draft.courseCode === c.code ? 'bg-[#16336d] text-white ring-2 ring-[#16336d] ring-offset-1' : 'bg-[#eef2fa] text-[#16336d] opacity-75'}`}
                      style={{ minHeight: 0 }}
                    >
                      {draft.courseCode === c.code ? '✓ ' : ''}{c.code}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Add details"
          onClick={() => {
            setShowDetails(true);
            lastFocusRef.current = 'details';
            window.setTimeout(() => detailsRef.current?.focus({ preventScroll: true }), 0);
          }}
          className="flex h-10 w-10 items-center justify-center rounded-full text-[#475467]"
          style={{ minHeight: 0, minWidth: 0 }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6"><path d="M4 6h16M4 12h16M4 18h10" /></svg>
        </button>
        <button
          type="button"
          aria-label="Date and time"
          onClick={openDatePanel}
          className="flex h-10 w-10 items-center justify-center rounded-full text-[#475467]"
          style={{ minHeight: 0, minWidth: 0 }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
        </button>
        <button
          type="button"
          aria-label="Tags and course"
          onClick={() => setOpenPanel(openPanel === 'tag' ? null : 'tag')}
          className="flex h-10 w-10 items-center justify-center rounded-full text-[#475467]"
          style={{ minHeight: 0, minWidth: 0 }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6"><path d="M12 2H2v10l9.3 9.3a1 1 0 0 0 1.4 0l8.6-8.6a1 1 0 0 0 0-1.4Z" /><circle cx="7" cy="7" r="1.5" fill="currentColor" stroke="none" /></svg>
        </button>
        <span className="ml-auto flex items-center gap-4">
          {editing && (
            <button type="button" onClick={onDelete} className="text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Delete</button>
          )}
          <button type="button" disabled={saving} onClick={onSubmit} className="text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </span>
      </div>

      {openPanel === 'date' && (
        <>
          <div className="app-popup-backdrop fixed inset-0 z-[65]" onClick={cancelDatePanel} />
          <div ref={panelRef} className="picker-overlay fixed left-1/2 top-1/2 z-[70] max-h-[86dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-3 shadow-xl">
            <MiniCalendar value={draft.date} onPick={(d) => { setDraft({ ...draft, date: d }); setDateSet(true); }} />
            <div className="mt-2 flex items-center justify-between gap-2">
              {timeSet ? (
                <span className="flex items-center gap-1 rounded-full border border-[#98a2b3] py-1 pl-2.5 pr-1 text-xs font-semibold text-[#16336d]">
                  <button
                    type="button"
                    onClick={() => { setTimeBefore(draft.time); setTimeSetBefore(timeSet); setDialPart('hour'); setOpenPanel('time'); }}
                    style={{ minHeight: 0 }}
                  >
                    {new Date(`2000-01-01T${draft.time}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                  </button>
                  <button
                    type="button"
                    aria-label="Clear time"
                    onClick={() => { setDraft({ ...draft, time: '23:59' }); setTimeSet(false); }}
                    className="flex h-4 w-4 items-center justify-center rounded-full text-[#667085]"
                    style={{ minHeight: 0, minWidth: 0 }}
                  >
                    ×
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => { setTimeBefore(draft.time); setTimeSetBefore(timeSet); setDialPart('hour'); setOpenPanel('time'); }}
                  className="flex items-center gap-2 text-sm font-bold text-[#16336d]"
                  style={{ minHeight: 0 }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
                  Set time
                </button>
              )}
              <span className="flex items-center gap-5">
                <button type="button" onClick={cancelDatePanel} className="text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
                <button type="button" onClick={() => setOpenPanel(null)} className="text-sm font-bold text-green-600" style={{ minHeight: 0 }}>Done</button>
              </span>
            </div>
          </div>
        </>
      )}

      {openPanel === 'time' && (() => {
        const h24 = Number(draft.time.slice(0, 2)), minute = Number(draft.time.slice(3));
        const ampm = h24 >= 12 ? 'PM' : 'AM';
        const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
        const setTime = (hh: number, mm: number, ap: string) => {
          const H = ap === 'PM' ? (hh % 12) + 12 : hh % 12;
          setDraft({ ...draft, time: `${pad(H)}:${pad(mm)}` });
        };
        const vals = dialPart === 'hour' ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
        const sel = dialPart === 'hour' ? h12 : minute;
        const dialAngle = (dialPart === 'hour' ? (h12 % 12) / 12 : minute / 60) * Math.PI * 2 - Math.PI / 2;
        const knobX = 50 + 38 * Math.cos(dialAngle), knobY = 50 + 38 * Math.sin(dialAngle);
        const pickFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
          const r = e.currentTarget.getBoundingClientRect();
          const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
          let deg = Math.atan2(dy, dx) * 180 / Math.PI + 90;
          if (deg < 0) deg += 360;
          if (dialPart === 'hour') {
            const v = Math.round(deg / 30) % 12;
            setTime(v === 0 ? 12 : v, minute, ampm);
          } else {
            setTime(h12, Math.round(deg / 6) % 60, ampm);
          }
        };
        const cancelTime = () => {
          if (timeBefore !== null) setDraft({ ...draft, time: timeBefore });
          setTimeSet(timeSetBefore);
          setOpenPanel('date');
        };
        return (
          <>
            <div className="app-popup-backdrop fixed inset-0 z-[65]" onClick={cancelTime} />
            <div ref={panelRef} className="picker-overlay fixed left-1/2 top-1/2 z-[70] max-h-[86dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#e7e8e3] p-4 shadow-xl">
              <p className="text-sm text-[#667085]">Select time</p>
              <div className="mt-2 flex items-stretch gap-2">
                {timeMode === 'keys' ? (
                  <input autoFocus type="number" min={1} max={12} value={h12} onFocus={() => setDialPart('hour')} onChange={(e) => setTime(Math.min(12, Math.max(1, Number(e.target.value) || 1)), minute, ampm)} className="w-full flex-1 rounded-2xl bg-red-100 py-3 text-center text-4xl font-bold text-red-600 outline-none" />
                ) : (
                  <button type="button" onClick={() => setDialPart('hour')} className={`flex-1 rounded-2xl py-3 text-4xl font-bold ${dialPart === 'hour' ? 'bg-red-100 text-red-600' : 'bg-[#eef0ec] text-[#172235]'}`} style={{ minHeight: 0 }}>{pad(h12)}</button>
                )}
                <span className="self-center text-3xl font-bold">:</span>
                {timeMode === 'keys' ? (
                  <input type="number" min={0} max={59} value={minute} onFocus={() => setDialPart('minute')} onChange={(e) => setTime(h12, Math.min(59, Math.max(0, Number(e.target.value) || 0)), ampm)} className="w-full flex-1 rounded-2xl bg-[#eef0ec] py-3 text-center text-4xl font-bold text-[#172235] outline-none focus:bg-red-100 focus:text-red-600" />
                ) : (
                  <button type="button" onClick={() => setDialPart('minute')} className={`flex-1 rounded-2xl py-3 text-4xl font-bold ${dialPart === 'minute' ? 'bg-red-100 text-red-600' : 'bg-[#eef0ec] text-[#172235]'}`} style={{ minHeight: 0 }}>{pad(minute)}</button>
                )}
                <div className="flex flex-col overflow-hidden rounded-2xl bg-[#eef0ec]">
                  {(['AM', 'PM'] as const).map((ap) => (
                    <button key={ap} type="button" onClick={() => setTime(h12, minute, ap)} className={`flex-1 px-3 text-sm font-bold ${ampm === ap ? 'bg-[#e44332] text-white' : 'text-[#475467]'}`} style={{ minHeight: 0 }}>{ap}</button>
                  ))}
                </div>
              </div>
              <div
                className={`relative mx-auto w-64 touch-none select-none overflow-hidden transition-all duration-300 ${timeMode === 'dial' ? 'mt-4 h-64 opacity-100' : 'mt-0 h-0 opacity-0'}`}
                key={timeMode}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pickFromPointer(e); }}
                onPointerMove={(e) => { if (e.buttons > 0) pickFromPointer(e); }}
                onPointerUp={() => { if (dialPart === 'hour') setDialPart('minute'); }}
              >
                {timeMode === 'dial' && (
                  <>
                    <div className="absolute inset-0 rounded-full bg-[#eef0ec]" />
                    <div className="pointer-events-none absolute left-1/2 top-1/2 h-[38%] w-0.5 origin-top bg-[#e44332] transition-transform duration-75 ease-linear" style={{ transform: `translateX(-50%) rotate(${dialAngle * 180 / Math.PI - 90}deg)` }} />
                    {vals.map((v, i) => {
                      const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
                      const x = 50 + 38 * Math.cos(a), y = 50 + 38 * Math.sin(a);
                      const active = v === sel;
                      return (
                        <span
                          key={v}
                          className={`pointer-events-none absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-base font-semibold ${active ? 'text-white' : 'text-[#172235]'}`}
                          style={{ left: `${x}%`, top: `${y}%`, zIndex: 2 }}
                        >
                          {v}
                        </span>
                      );
                    })}
                    <div className="pointer-events-none absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#e44332] text-base font-bold text-white transition-all duration-75 ease-linear" style={{ left: `${knobX}%`, top: `${knobY}%`, zIndex: 1 }} />
                    <div className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#e44332]" />
                  </>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between">
                <button
                  type="button"
                  aria-label={timeMode === 'dial' ? 'Type time' : 'Clock dial'}
                  onClick={() => setTimeMode(timeMode === 'dial' ? 'keys' : 'dial')}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-[#475467]"
                  style={{ minHeight: 0 }}
                >
                  {timeMode === 'dial'
                    ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6"><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6" /></svg>
                    : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>}
                </button>
                <div className="flex items-center gap-5">
                  <button type="button" onClick={cancelTime} className="text-sm font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
                  <button type="button" onClick={() => { setTimeSet(true); setOpenPanel('date'); }} className="text-sm font-bold text-green-600" style={{ minHeight: 0 }}>Ok</button>
                </div>
              </div>
            </div>
          </>
        );
      })()}

      {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
    </div>
  );
}
