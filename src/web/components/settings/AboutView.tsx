import { APP_UPDATED, APP_VERSION, GITHUB_REPO_URL, WHATS_NEW } from '@shared/appInfo';
import { BackButton, Card, Icon } from '../shared';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="font-semibold text-[#172235]">{title}</h2>
      <div className="mt-1 space-y-2">{children}</div>
    </section>
  );
}

export function WhatsNewView({ onBack }: { onBack: () => void }) {
  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to settings" />
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">What's new</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Version {APP_VERSION} · {APP_UPDATED}</p>
        </div>
      </header>
      {WHATS_NEW.map((release) => (
        <Card key={release.version} primary dense className="space-y-3 text-sm leading-6 text-[#5e6876]">
          <header className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#eef2fa] text-[#16336d]">
              <Icon name="sparkles" className="h-[18px] w-[18px]" />
            </span>
            <span>
              <span className="block font-semibold text-[#172235]">Version {release.version}</span>
              <span className="block text-xs">{release.date}</span>
            </span>
          </header>
          {release.paragraphs.map((paragraph) => (
            <p key={paragraph.slice(0, 32)}>{paragraph}</p>
          ))}
        </Card>
      ))}
    </main>
  );
}

export default function AboutView({
  onBack,
  onContact,
  onTerms,
  onPrivacy,
  onWhatsNew,
}: {
  onBack: () => void;
  onContact: () => void;
  onTerms: () => void;
  onPrivacy: () => void;
  onWhatsNew: () => void;
}) {
  return (
    <main className="space-y-3">
      <header className="flex items-center gap-3">
        <BackButton onClick={onBack} aria-label="Back to settings" />
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">About StudentHub</h1>
          <p className="mt-0.5 text-xs text-[#667085]">Version {APP_VERSION} · Updated {APP_UPDATED}</p>
        </div>
      </header>
      <Card primary dense className="space-y-4 text-sm leading-6 text-[#5e6876]">
        <section className="rounded-xl bg-[#eef2fa] p-3">
          <h2 className="font-semibold text-[#172235]">Made by a student, for students</h2>
          <p className="mt-1">
            StudentHub is a free, independent tool for campus life — timetable, exams, deadlines, GPA and past
            papers in one place, working offline from what you already loaded. It is not COMSATS University
            Islamabad and not the university portal; official notices always win.
          </p>
        </section>
        <Section title="What's inside">
          <ul className="list-disc space-y-1 pl-5">
            <li>Calendar with classes, makeup classes, exams and section deadlines</li>
            <li>Your own Study and Personal tasks</li>
            <li>GPA calculator with your grade scale</li>
            <li>Past papers you can bookmark and revise offline</li>
            <li>CR tools for section deadlines, timetable, exams and makeup classes</li>
            <li>Glass and Classic themes, dark mode, customizable navbar</li>
          </ul>
        </Section>
        <Section title="Beta">
          <p>
            Some students get new features first on the beta version and send feedback before everyone else gets
            them. If something feels wrong, that feedback is exactly how it gets fixed.
          </p>
          <button type="button" onClick={onWhatsNew} className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#16336d] hover:bg-[#eef2fa]">
            See what's new
          </button>
        </Section>
        <Section title="Open source">
          <p>
            StudentHub is open source. Anyone can visit the GitHub repository, inspect how it works, learn from
            it, or suggest improvements. If it helps you, a star on the repo is a friendly way to say thanks —
            it genuinely encourages keeping this going.
          </p>
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Icon name="star" className="h-4 w-4" />
            View on GitHub — star if you like it
          </a>
        </Section>
        <Section title="Questions or problems?">
          <p>Use Contact for feedback, bugs, or anything confusing.</p>
          <div className="flex flex-wrap gap-1">
            <button type="button" onClick={onContact} className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#16336d] hover:bg-[#eef2fa]">Contact</button>
            <button type="button" onClick={onTerms} className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#16336d] hover:bg-[#eef2fa]">Terms &amp; Conditions</button>
            <button type="button" onClick={onPrivacy} className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#16336d] hover:bg-[#eef2fa]">Privacy Policy</button>
          </div>
        </Section>
      </Card>
    </main>
  );
}
