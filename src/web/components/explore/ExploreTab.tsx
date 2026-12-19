import { Link } from 'react-router-dom';
import { Card, Icon } from '../shared';

export default function ExploreTab() {
  return (
    <>
      <header className="mb-7">
        <h1 className="text-[24px] font-semibold tracking-[-0.03em]">Explore</h1>
        <p className="mt-1 text-sm font-medium text-[#667085]">Made for your campus life</p>
      </header>
      <Link to="/gpa" className="mb-3 flex min-h-11 items-center justify-between rounded-xl bg-[#16336d] p-3 text-white shadow-[0_10px_24px_rgba(22,51,109,0.14)]">
        <div>
          <p className="text-[10px] font-semibold tracking-[0.16em] text-white/85">ACADEMIC TOOL</p>
          <h2 className="mt-2 text-lg font-semibold">GPA &amp; Marks Calculator</h2>
          <p className="mt-1 text-xs text-white/70">Calculate grades and keep track of marks</p>
        </div>
        <Icon name="arrow" />
      </Link>
      <Link to="/target-gpa" state={{ activeTab: 'Explore' }} className="mb-3 flex w-full items-center gap-3.5 rounded-2xl bg-white p-4 text-left shadow-sm">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#f3f4f1] text-[#16336d]"><Icon name="target" /></div>
        <div className="flex-1"><h2 className="text-sm font-semibold">Target GPA</h2><p className="mt-1 text-xs text-[#667085]">Marks you need for your target</p></div>
        <Icon name="arrow" />
      </Link>
      <Link to="/attendance" state={{ activeTab: 'Explore' }} className="mb-3 flex w-full items-center gap-3.5 rounded-2xl bg-white p-4 text-left shadow-sm">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#f3f4f1] text-[#16336d]"><Icon name="attendance" /></div>
        <div className="flex-1"><h2 className="text-sm font-semibold">Attendance</h2><p className="mt-1 text-xs text-[#667085]">Classes you can miss</p></div>
        <Icon name="arrow" />
      </Link>
      {/* Removed 20 Dec 2026 (Jim): Study Plans + Tasks cards —
          both live in the navbar pair now.
            <Link to="/study-plans" state={{ activeTab: 'Explore' }} className="mb-3 flex w-full items-center gap-3.5 rounded-2xl bg-white p-4 text-left shadow-sm">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#f3f4f1] text-[#16336d]"><Icon name="plan" /></div>
              <div className="flex-1"><h2 className="text-sm font-semibold">Study Plans</h2><p className="mt-1 text-xs text-[#667085]">What to study today</p></div>
              <Icon name="arrow" />
            </Link>
            <button type="button" onClick={onOpenTasks} className="mb-3 flex w-full items-center gap-3.5 rounded-2xl bg-white p-4 text-left shadow-sm">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#f3f4f1] text-[#16336d]"><Icon name="check" /></div>
              <div className="flex-1"><h2 className="text-sm font-semibold">Tasks</h2><p className="mt-1 text-xs text-[#667085]">Keep track of what’s next</p></div>
              <Icon name="arrow" />
            </button>
      */}
      {[
        ['Focus Timer', 'Make space for focused study', '◷'],
        ['Resources', 'Helpful links for your studies', '↗'],
      ].map(([title, description, symbol]) => (
        <Card key={title} className="mb-3 flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#f3f4f1] text-lg text-[#16336d]">{symbol}</div>
          <div>
            <h2 className="text-sm font-semibold">{title} <span className="ml-1 rounded bg-[#eef2fa] px-1.5 py-0.5 text-[10px] font-semibold text-[#16336d]">Coming soon</span></h2>
            <p className="mt-1 text-xs text-[#667085]">{description}</p>
          </div>
        </Card>
      ))}
    </>
  );
}
