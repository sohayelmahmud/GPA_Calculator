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
        <section>
          <h2 className="font-semibold text-[#172235]">About StudentHub</h2>
          <p className="mt-1">
            StudentHub is an independent educational tool and is not affiliated with or endorsed by COMSATS University Islamabad or CUOnline. Do not use your university portal password here.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Information we store</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Guest GPA, course, and marks data is stored in this browser.</li>
            <li>
              Account data can include your name, email, optional roll number, password hash, Google account identifier, and academic records.
            </li>
            <li>Contact submissions include the name, email, and message you provide.</li>
          </ul>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Security and providers</h2>
          <p className="mt-1">
            Passwords are salted and hashed; verification codes are hashed and expire. Sessions use HTTP-only cookies, marked secure over HTTPS. Cloudflare provides hosting and database services, Google supports optional sign-in, and Brevo may deliver email verification codes.
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-[#172235]">Your choices</h2>
          <p className="mt-1">
            You can export or delete account data from your profile. Contact us with privacy questions.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onProfile}
              className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#16336d] hover:bg-[#eef2fa]"
            >
              Open profile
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
