import { Trash2, X } from 'lucide-react';
import { useEffect } from 'react';
import type { Task } from '../types/task';
import { AuthenticatedImage } from './AuthenticatedImage';

interface PhotoLightboxModalProps {
  task: Task | null;
  onClose: () => void;
  onDeletePhoto: (task: Task) => Promise<void>;
}

export function PhotoLightboxModal({ task, onClose, onDeletePhoto }: PhotoLightboxModalProps) {
  useEffect(() => {
    if (!task) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [task, onClose]);

  if (!task || !task.photoKey) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Full screen photo for ${task.title}`}
      className="fixed inset-0 z-50 flex flex-col bg-[#121417] text-white"
    >
      <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-3 sm:px-6">
        <p className="truncate text-base font-semibold sm:text-lg">{task.title}</p>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              await onDeletePhoto(task);
              onClose();
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#DC2626] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#B91C1C] focus-visible:outline-2 focus-visible:outline-white"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>Delete photo</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close full screen photo"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold text-white hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
            <span className="ml-1 hidden sm:inline">Close</span>
          </button>
        </div>
      </div>

      <div
        className="flex flex-1 items-center justify-center overflow-auto p-4 sm:p-8"
        onClick={onClose}
      >
        <AuthenticatedImage
          photoKey={task.photoKey}
          photoUrl={task.photoUrl}
          variant="full"
          alt={`Full size attachment for ${task.title}`}
          onClick={(e) => e.stopPropagation()}
          className="max-h-[82vh] max-w-[92vw] min-h-[160px] min-w-[160px] rounded-xl border border-white/15 bg-[#1C1F24] object-contain"
        />
      </div>
    </div>
  );
}
