import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../shared';

const SEEN_KEY = 'studenthub_onboarding_seen_v1';

const steps = [
  { icon: 'calendar', title: 'Timetable & exams', text: 'Your classes, rooms and final exam datesheet in one place.' },
  { icon: 'book', title: 'Past papers', text: 'Previous papers with solutions for your courses.' },
  { icon: 'check', title: 'Deadlines & tasks', text: 'Sign in and set your section to see quiz and assignment deadlines, plus your personal tasks.' },
  { icon: 'star', title: 'GPA calculator', text: 'SGPA, CGPA and marks, calculated for you.' },
] as const;

export default function OnboardingTour({ isGuest }: { isGuest: boolean }) {
  const [seen, setSeen] = useState(() => {
    try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; }
  });
  const [step, setStep] = useState(-1); // -1 = welcome

  if (seen) return null;

  const finish = () => {
    try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* ignore */ }
    setSeen(true);
  };

  const current = step >= 0 ? steps[step] : null;
  const last = step === steps.length - 1;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/45 p-4 sm:items-center" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-[#172235] shadow-xl">
        {step === -1 ? (
          <>
            <h2 className="text-[22px] font-bold tracking-[-0.02em]">Welcome to StudentHub</h2>
            <p className="mt-2 text-sm text-[#475467]">Your class, in one place \u2014 timetable, exams, past papers, deadlines and GPA.</p>
            <p className="mt-2 text-sm font-semibold text-[#16336d]">
              {isGuest
                ? 'Sign in and set your section to see your quiz & assignment deadlines.'
                : 'Set your section to see your quiz & assignment deadlines.'}
            </p>
            <div className="mt-5 flex flex-col gap-2">
              {isGuest && (
                <Link to="/auth" onClick={finish} className="rounded-full bg-[#16336d] py-3 text-center text-sm font-bold text-white">
                  Sign in
                </Link>
              )}
              <button type="button" onClick={() => setStep(0)} className="rounded-full border border-[#d0d5dd] py-3 text-sm font-bold text-[#16336d]">
                Explore as guest
              </button>
              <button type="button" onClick={finish} className="py-1 text-xs font-semibold text-[#667085]">Skip</button>
            </div>
          </>
        ) : current ? (
          <>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#eef2fa] text-[#16336d]">
              <Icon name={current.icon} className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-lg font-bold">{current.title}</h2>
            <p className="mt-1 text-sm text-[#475467]">{current.text}</p>
            <div className="mt-5 flex items-center justify-between">
              <button type="button" onClick={finish} className="text-xs font-semibold text-[#667085]">Skip</button>
              <div className="flex gap-1.5">
                {steps.map((s, i) => (
                  <span key={s.title} className={`h-1.5 rounded-full ${i === step ? 'w-5 bg-[#16336d]' : 'w-1.5 bg-[#d0d5dd]'}`} />
                ))}
              </div>
              <button
                type="button"
                onClick={() => (last ? finish() : setStep(step + 1))}
                className="rounded-full bg-[#16336d] px-5 py-2.5 text-sm font-bold text-white"
              >
                {last ? 'Done' : 'Next'}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
