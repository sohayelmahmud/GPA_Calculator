import { BackButton, Card } from '../shared';

export default function TermsView({
  onBack,
  onContact,
}: {
  onBack: () => void;
  onContact: () => void;
}) {
  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to settings" />
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">Terms &amp; Conditions</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Last updated: December 2026</p>
        </div>
      </header>
      <Card primary dense className="space-y-4 text-sm leading-6 text-[#5e6876]">
        <section>
          <h2 className="font-semibold text-[#172235]">Using StudentHub</h2>
          <p className="mt-1">
            By using StudentHub, you agree to these terms. If you do not agree, please stop using the service.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Educational estimates</h2>
          <p className="mt-1">
            GPA and marks calculations are provided for personal planning. Official transcripts and results published by the university remain authoritative.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Accounts and acceptable use</h2>
          <p className="mt-1">
            Use an email address you control, protect your sign-in credentials, and do not abuse verification, contact, or other service features.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Availability and changes</h2>
          <p className="mt-1">
            StudentHub is an independent student-maintained project. Features may change or be temporarily unavailable. Keep an export of important data.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Questions</h2>
          <p className="mt-1">For questions about these terms or grade calculations, contact us.</p>
          <button
            type="button"
            onClick={onContact}
            className="mt-2 rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#16336d] hover:bg-[#eef2fa]"
          >
            Contact StudentHub
          </button>
        </section>
      </Card>
    </main>
  );
}
