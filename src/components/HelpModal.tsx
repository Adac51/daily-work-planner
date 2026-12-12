import { HelpCircle, Keyboard, Sparkles, X } from 'lucide-react';

interface HelpModalProps {
  open: boolean;
  onClose: () => void;
}

export function HelpModal({ open, onClose }: HelpModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Help and resources"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#E6E1DA] bg-white p-6 shadow-2xl dark:border-[#343434] dark:bg-[#202020]">
        <div className="flex items-center justify-between border-b border-[#EFECE6] pb-3 dark:border-[#2C2C2C]">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-[var(--dwp-accent)]" />
            <h2 className="text-base font-bold text-[#1F1F1F] dark:text-white">
              Help &amp; resources
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FBF6F0] dark:text-[#999999]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-sm text-[#4B5563] dark:text-[#CCCCCC]">
          <div className="rounded-xl bg-[#FAF7F3] p-4 dark:bg-[#191919]">
            <p className="flex items-center gap-1.5 font-semibold text-[#1F1F1F] dark:text-white">
              <Sparkles className="h-4 w-4 text-[var(--dwp-accent)]" />
              <span>Natural-Language Quick Add</span>
            </p>
            <ul className="mt-2 space-y-1.5 text-xs">
              <li>
                <code className="font-mono text-[#EA5332]">Buy milk tomorrow 9am</code> — schedules
                for tomorrow at 9:00 AM with automatic reminder.
              </li>
              <li>
                <code className="font-mono text-[#EA5332]">Read book in 30 min</code> — schedules
                30 minutes from now with a matching reminder.
              </li>
              <li>
                <code className="font-mono text-[#EA5332]">Learn 5 phrases daily at 8pm</code> —
                sets daily recurrence at 8:00 PM.
              </li>
              <li>
                <code className="font-mono text-[#EA5332]">Finish report #Work p1</code> — assigns
                to Work project with Priority 1.
              </li>
            </ul>
          </div>

          <div className="rounded-xl bg-[#FAF7F3] p-4 dark:bg-[#191919]">
            <p className="flex items-center gap-1.5 font-semibold text-[#1F1F1F] dark:text-white">
              <Keyboard className="h-4 w-4 text-[var(--dwp-accent)]" />
              <span>Cross-Device Sync</span>
            </p>
            <p className="mt-1.5 text-xs leading-relaxed">
              Your tasks, projects, subtasks, and settings sync directly with your Netlify Database
              account every 3 seconds when active and immediately after every edit.
            </p>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[var(--dwp-accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--dwp-accent-hover)]"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
