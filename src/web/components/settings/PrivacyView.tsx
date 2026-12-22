import { BackButton, Card } from '../shared';

export default function PrivacyView({
  onBack,
  onContact,
  onProfile,
}: {
  onBack: () => void;
  onContact: () => void;
  onProfile: () => void;
}) {
  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to settings" />
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">Privacy policy</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Last updated: December 2026</p>
        </div>
      </header>
      <Card primary dense className="space-y-4 text-sm leading-6 text-[#5e6876]">
        <section className="rounded-xl bg-[#eef2fa] p-3">
          <h2 className="font-semibold text-[#172235]">In short</h2>
          <p className="mt-1">
            StudentHub stores only what it needs to work: your account, section, tasks, and study data. No ads, no
            selling your data, no tracking you around the web. Your marks and personal tasks are private to you.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">About StudentHub</h2>
          <p className="mt-1">
            StudentHub is an independent educational tool and is not affiliated with or endorsed by COMSATS
            University Islamabad or CUOnline. Do not use your university portal password here.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Information we store</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Account: your name, email, optional roll number, password hash, and Google account identifier if you sign in with Google.</li>
            <li>Academic profile: programme, semester, and section, plus your courses, marks, and GPA data.</li>
            <li>Your own Study and Personal tasks, which deadlines you marked submitted, and courses you dropped or hid.</li>
            <li>Saved past papers you bookmarked.</li>
            <li>If you apply to become a CR: your application note and the proof screenshots you attach. Screenshots are reviewed to check you are really the CR and are deleted manually after review.</li>
            <li>Contact messages and past-paper reports you send, with the name and email you provide.</li>
            <li>Guest data (GPA, courses, marks) is stored only in your browser, not on our server.</li>
          </ul>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Offline cache on your device</h2>
          <p className="mt-1">
            So the app works on weak campus internet, StudentHub caches your timetable, exams, deadlines, tasks,
            and papers you opened in your browser storage. This stays on your device. Clearing the site's browser
            data removes it, and queued offline changes sync when you are back online.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Who can see what</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Your marks, GPA, and personal tasks are private — other students cannot see them.</li>
            <li>Section deadlines, makeup classes, timetable, and exams are visible to students of that section.</li>
            <li>A CR can manage only their own section's deadlines, makeup classes, timetable, and exams — not other sections, and not your personal data.</li>
            <li>Your name and email are used to run your account and reply to messages you send.</li>
          </ul>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Security and providers</h2>
          <p className="mt-1">
            Passwords are never stored as plain text — they are salted and hashed. Verification codes are hashed
            and expire. Sessions use HTTP-only cookies, marked secure over HTTPS. StudentHub runs on Cloudflare
            (hosting, database, and file storage), Google supports optional sign-in, Brevo may deliver email
            verification codes, Cloudflare Turnstile helps block bots on forms, and contact messages may be
            forwarded through Formspree so they can be answered.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">No ads, no selling, no tracking</h2>
          <p className="mt-1">
            StudentHub has no advertisements, does not sell or rent your data, and does not use advertising or
            cross-site tracking. Data is used only to provide the features you see in the app.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Deleting your account</h2>
          <p className="mt-1">
            You can export or delete your account data from Account &amp; security in Settings. Deleting removes your account, marks,
            tasks, saved papers, and messages linked to you. Section deadlines, makeup classes, timetable, or
            exams a CR posted stay, because the whole section relies on them — they no longer point to your
            account.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onProfile}
              className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#16336d] hover:bg-[#eef2fa]"
            >
              Open Account &amp; security
            </button>
            <button
              type="button"
              onClick={onContact}
              className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#16336d] hover:bg-[#eef2fa]"
            >
              Contact StudentHub
            </button>
          </div>
        </section>
      </Card>
    </main>
  );
}
