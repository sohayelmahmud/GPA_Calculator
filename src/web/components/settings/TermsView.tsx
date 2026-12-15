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
        <section className="rounded-xl bg-[#eef2fa] p-3">
          <h2 className="font-semibold text-[#172235]">In short</h2>
          <p className="mt-1">
            StudentHub is a free, independent tool made by a student, not the university. Use it to plan and stay
            organised, but always trust official university notices over anything shown here.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Using StudentHub</h2>
          <p className="mt-1">
            By using StudentHub, you agree to these terms. If you do not agree, please stop using the service.
            StudentHub is not affiliated with or endorsed by COMSATS University Islamabad or CUOnline, and it is
            not a replacement for the university portal. Never use your university portal password here.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Best effort, official word wins</h2>
          <p className="mt-1">
            GPA and marks calculations, timetables, exam dates, deadlines, and makeup classes are provided for
            personal planning on a best-effort basis. They can be wrong, outdated, or entered incorrectly. Official
            transcripts, results, datesheets, and notices published by the university or your teacher always win.
            Check important dates against the official source, especially before an exam or submission.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Your account</h2>
          <p className="mt-1">
            Use an email address you control, keep your password to yourself, and do not share your account. One
            person, one account. You are responsible for activity under your account. Do not abuse verification
            codes, the contact form, or other features, and do not try to access another student's data.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Class Representatives (CRs)</h2>
          <p className="mt-1">
            A CR can add and edit deadlines, makeup classes, timetable, and exams for their own section only. If
            you are a CR, enter information carefully and honestly — your whole section relies on it. Applying to
            become a CR requires proof, such as screenshots. Fake or edited proof, impersonating a CR, or misusing
            CR access to post wrong information can lead to your application being rejected and your CR permission
            being removed. CR permission can also be removed if it is no longer needed.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Past papers</h2>
          <p className="mt-1">
            Past papers are shared by students for study and revision only. They may be incomplete, from a
            different section, or contain mistakes, and there is no guarantee a paper matches your exam. If you
            find a wrong or duplicate paper, please report it so it can be checked.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Free service, may change</h2>
          <p className="mt-1">
            StudentHub is free and maintained by a student in spare time. Features may change, break, or be
            removed, and the service may be temporarily or permanently unavailable. Keep your own copy of anything
            important.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">No liability</h2>
          <p className="mt-1">
            StudentHub is provided as-is, without guarantees. We are not responsible for a missed deadline, exam, or
            class, a wrong GPA estimate, or any loss that follows from relying only on this app. Always confirm
            important information through official university channels.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Questions</h2>
          <p className="mt-1">For questions about these terms, contact us.</p>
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
