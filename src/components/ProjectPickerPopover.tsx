import { Check, Hash, Inbox, Search, X } from 'lucide-react';
import { useState } from 'react';
import type { Category } from '../types/task';

export const PROJECT_LIST: Array<{ name: Category; color: string }> = [
  { name: 'Inbox', color: '#2563EB' },
  { name: 'Getting Started', color: '#EA5332' },
  { name: 'Work', color: '#D97706' },
  { name: 'School', color: '#7C3AED' },
  { name: 'Personal', color: '#16A34A' },
  { name: 'Errand', color: '#0D9488' },
];

interface ProjectPickerPopoverProps {
  open: boolean;
  value: Category;
  onSelect: (category: Category) => void;
  onClose: () => void;
}

export function ProjectPickerPopover({
  open,
  value,
  onSelect,
  onClose,
}: ProjectPickerPopoverProps) {
  const [query, setQuery] = useState('');

  if (!open) return null;

  const filtered = PROJECT_LIST.filter((proj) =>
    proj.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/35 sm:bg-transparent"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-label="Select project"
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[75dvh] flex-col rounded-t-2xl border border-[#E6E1DA] bg-white shadow-xl dark:border-[#343434] dark:bg-[#242424] sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-0 sm:top-full sm:mt-1.5 sm:max-h-none sm:w-[240px] sm:rounded-xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[#EFECE6] px-3.5 py-2.5 dark:border-[#2C2C2C] sm:hidden">
          <span className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
            Select project
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close project picker"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#999999] dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pt-2.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:p-2">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#9CA3AF]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type a project name"
              className="min-h-[34px] w-full rounded-lg border border-[#E6E1DA] bg-[#FEFDFC] pl-8 pr-2.5 text-xs text-[#1F1F1F] outline-none focus:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
            />
          </div>

          <div className="space-y-0.5">
            {filtered.map((proj) => {
              const isSelected = value === proj.name;
              return (
                <button
                  key={proj.name}
                  type="button"
                  onClick={() => {
                    onSelect(proj.name);
                    onClose();
                  }}
                  className={`flex min-h-[38px] w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-sm transition-colors ${
                    isSelected
                      ? 'bg-[var(--dwp-accent-wash)] font-semibold text-[var(--dwp-accent)]'
                      : 'text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2F2F2F]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    {proj.name === 'Inbox' ? (
                      <Inbox className="h-4 w-4" style={{ color: proj.color }} />
                    ) : (
                      <Hash className="h-4 w-4" style={{ color: proj.color }} />
                    )}
                    <span>{proj.name}</span>
                  </span>
                  {isSelected && <Check className="h-4 w-4 text-[var(--dwp-accent)]" />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
