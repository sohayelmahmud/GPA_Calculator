import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../shared';

import { loadOnboardingSeen, saveOnboardingSeen, syncOnboardingSeen, ONBOARDING_CHANGE_EVENT } from '@/lib/studentHubApi';

const steps = [
  { icon: 'calendar', title: 'Calendar, exams & deadlines', text: 'Your classes, exams and deadlines for any date in one place.' },
  { icon: 'book', title: 'Past papers', text: 'Previous papers with solutions for your courses.' },
  { icon: 'check', title: 'Deadlines & tasks', text: 'Sign in and set your section to see quiz and assignment deadlines, plus your personal tasks.' },
  { icon: 'star', title: 'GPA calculator', text: 'SGPA, CGPA and marks, calculated for you.' },
] as const;

export default function OnboardingTour({ isGuest, userId, waitForSync }: { isGuest: boolean; userId?: string | null; waitForSync?: boolean }) {
  const [seen, setSeen] = useState(loadOnboardingSeen);
  // Account copy applied on sign-in (DB wins) updates the tour live.
  useEffect(() => {
    const onChange = (event: Event) => setSeen(Boolean((event as CustomEvent).detail?.seen));
    window.addEventListener(ONBOARDING_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(ONBOARDING_CHANGE_EVENT, onChange);
  }, []);
  const [step, setStep] = useState(-1); // -1 = welcome

  if (seen || waitForSync) return null;

  const finish = () => {
    saveOnboardingSeen(true, userId ?? null);
    setSeen(true);
    // Guest stays local-only; signed-in remembers on the account
    // (pending flag retries offline).
    if (userId) void syncOnboardingSeen(userId, true).catch(() => undefined);
  };

  const current = step >= 0 ? steps[step] : null;
  const last = step === steps.length - 1;

  return (
    <div className="app-popup-backdrop fixed inset-0 z-[70] flex items-end justify-center p-4 sm:items-center" role="dialog" aria-modal="true">
      <div className="app-popup w-full max-w-sm rounded-3xl p-6 shadow-xl">
        {step === -1 ? (
          <>
            <h2 className="text-[22px] font-bold tracking-[-0.02em]">Welcome to StudentHub</h2>
            <p className="mt-2 text-sm text-[#475467]">Your class, in one place — timetable, exams, past papers, deadlines and GPA.</p>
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
                {isGuest ? 'Explore as guest' : 'Explore'}
              </button>
              {!isGuest && <button type="button" onClick={finish} className="min-h-11 py-1 text-xs font-semibold text-[#667085]">Skip</button>}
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
              <button type="button" onClick={finish} className="min-h-11 min-w-11 px-2 text-xs font-semibold text-[#667085]">Skip</button>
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
