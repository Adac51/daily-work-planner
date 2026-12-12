import { Plus } from 'lucide-react';

interface EmptyZeroStateProps {
  title: string;
  subtitle: string;
  onAddTask?: () => void;
}

export function EmptyZeroState({ title, subtitle, onAddTask }: EmptyZeroStateProps) {
  return (
    <div
      data-testid="empty-zero-state"
      className="flex flex-col items-center justify-center py-14 text-center"
    >
      {/* Celebratory #TodoistZero warm illustration */}
      <svg
        width="160"
        height="128"
        viewBox="0 0 160 128"
        fill="none"
        aria-hidden="true"
        className="mb-4"
      >
        <circle cx="80" cy="64" r="46" fill="#FDECE6" className="dark:opacity-20" />
        <circle cx="80" cy="64" r="30" fill="#FEFDFC" stroke="#EA5332" strokeWidth="2.5" />
        <path
          d="M68 64.5L76.5 73L93 56"
          stroke="#EA5332"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="34" cy="40" r="4" fill="#F59E0B" opacity="0.65" />
        <circle cx="128" cy="44" r="3.5" fill="#16A34A" opacity="0.65" />
        <circle cx="122" cy="94" r="4.5" fill="#6366F1" opacity="0.5" />
        <path
          d="M42 94L45 88M116 28L120 22"
          stroke="#EA5332"
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.55"
        />
      </svg>

      <h3 className="text-base font-semibold text-[#1F1F1F] dark:text-white">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-[#6B7280] dark:text-[#999999]">{subtitle}</p>

      {onAddTask && (
        <button
          type="button"
          onClick={onAddTask}
          className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--dwp-accent)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--dwp-accent-hover)]"
        >
          <Plus className="h-4 w-4" />
          <span>Add task</span>
        </button>
      )}
    </div>
  );
}
