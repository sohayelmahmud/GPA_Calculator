import { Icon } from '../shared';

export default function FloatingInstallToast({
  onInstall,
  onDismiss,
}: {
  onInstall: () => void;
  onDismiss: () => void;
}) {
  return (
    <aside className="studenthub-install-toast picker-overlay flex items-center gap-2 rounded-lg border border-[#e7e8e3] px-3 py-2.5 pr-12 shadow-[0_8px_26px_rgba(31,41,55,0.14)]" aria-label="Install StudentHub">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#eef2fa] text-[#16336d]">
        <Icon name="download" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Take StudentHub with you</p>
        <p className="mt-0.5 text-xs text-[#737b86]">Install the app for easy access.</p>
      </div>
      <button type="button" onClick={onInstall} className="shrink-0 rounded-full bg-[#16336d] px-3 py-2 text-xs font-semibold text-white">Install</button>
      <button type="button" onClick={onDismiss} aria-label="Dismiss install prompt" style={{ minHeight: 0, minWidth: 0 }} className="absolute right-2 top-2 rounded-md p-1.5 text-[#667085] hover:bg-[#f3f4f1]">
        <span aria-hidden="true">×</span>
      </button>
    </aside>
  );
}
