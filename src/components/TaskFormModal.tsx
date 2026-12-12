import { Bell, Camera, Flag, Hash, Plus, Repeat, Star, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { deleteTaskPhoto, uploadTaskPhoto } from '../api/plannerApi';
import type {
  Category,
  Priority,
  RepeatRule,
  Subtask,
  Task,
  TaskInput,
  TaskStatus,
} from '../types/task';
import { getCameraErrorMessage } from '../utils/camera';
import { unlockReminderAudio } from '../utils/sound';
import { getLocalDateString } from '../utils/tasks';
import { AuthenticatedImage } from './AuthenticatedImage';
import { CameraCaptureModal } from './CameraCaptureModal';
import { SegmentedDateInput, SegmentedTimeInput } from './SegmentedDateTimeInputs';

interface TaskFormModalProps {
  open: boolean;
  editingTask: Task | null;
  initialDueDate?: string | null;
  initialCategory?: Category;
  initialFocusSection?: 'title' | 'notes';
  onClose: () => void;
  onSave: (input: TaskInput, editingTaskId: string | null) => Promise<void>;
  onDeleteTask?: (task: Task) => Promise<void>;
  onViewPhoto?: (task: Task) => void;
}

const PRIORITIES: Array<{ value: Priority; label: string; color: string }> = [
  { value: 'High', label: 'P1', color: '#EA5332' },
  { value: 'Medium', label: 'P2', color: '#F59E0B' },
  { value: 'Low', label: 'P3', color: '#2563EB' },
  { value: 'None', label: 'P4', color: '#9CA3AF' },
];

const CATEGORIES: Category[] = [
  'Inbox',
  'Getting Started',
  'Work',
  'School',
  'Personal',
  'Errand',
];

const REPEATS: Array<{ value: RepeatRule; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
];

export function TaskFormModal({
  open,
  editingTask,
  initialDueDate,
  initialCategory = 'Inbox',
  initialFocusSection = 'title',
  onClose,
  onSave,
  onDeleteTask,
  onViewPhoto,
}: TaskFormModalProps) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [reminderTime, setReminderTime] = useState('');
  const [repeat, setRepeat] = useState<RepeatRule>('none');
  const [isFocus, setIsFocus] = useState(false);
  const [priority, setPriority] = useState<Priority>('None');
  const [category, setCategory] = useState<Category>('Inbox');
  const [label, setLabel] = useState('');
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [newStepText, setNewStepText] = useState('');

  const [photoKey, setPhotoKey] = useState<string | null>(null);
  const [photoMime, setPhotoMime] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [removedOriginalPhotoKey, setRemovedOriginalPhotoKey] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const [openingCamera, setOpeningCamera] = useState(false);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [dueTimeError, setDueTimeError] = useState<string | null>(null);
  const [reminderTimeError, setReminderTimeError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const cameraFallbackInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const notesTextareaRef = useRef<HTMLTextAreaElement>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    activeStreamRef.current = cameraStream;
  }, [cameraStream]);

  useEffect(() => {
    return () => {
      if (activeStreamRef.current) {
        activeStreamRef.current.getTracks().forEach((t) => t.stop());
        activeStreamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      if (cameraStream) {
        cameraStream.getTracks().forEach((t) => t.stop());
        setCameraStream(null);
      }
      setCameraModalOpen(false);
      return;
    }

    if (editingTask) {
      setTitle(editingTask.title);
      setNotes(editingTask.notes);
      setDueDate(editingTask.dueDate ?? '');
      setDueTime(editingTask.dueTime ?? '');
      setReminderTime(editingTask.reminderTime ?? '');
      setRepeat(editingTask.repeat ?? 'none');
      setIsFocus(Boolean(editingTask.isFocus));
      setPriority(editingTask.priority);
      setCategory(editingTask.category);
      setLabel(editingTask.label ?? '');
      setStatus(editingTask.status);
      setSubtasks(editingTask.subtasks.map((st) => ({ ...st })));
      setPhotoKey(editingTask.photoKey);
      setPhotoMime(editingTask.photoMime);
      setPhotoUrl(editingTask.photoUrl);
    } else {
      setTitle('');
      setNotes('');
      setDueDate(initialDueDate !== undefined ? (initialDueDate ?? '') : getLocalDateString());
      setDueTime('');
      setReminderTime('');
      setRepeat('none');
      setIsFocus(false);
      setPriority('None');
      setCategory(initialCategory);
      setLabel('');
      setStatus('todo');
      setSubtasks([]);
      setPhotoKey(null);
      setPhotoMime(null);
      setPhotoUrl(null);
    }

    setNewStepText('');
    setRemovedOriginalPhotoKey(null);
    setConfirmDelete(false);
    setDeleting(false);
    setDueTimeError(null);
    setReminderTimeError(null);
    setErrorMessage(null);
    setPhotoError(null);
    setSaving(false);
    setUploadingPhoto(false);
    setOpeningCamera(false);
    setCameraModalOpen(false);

    if (initialFocusSection === 'notes') {
      notesTextareaRef.current?.focus();
      notesTextareaRef.current?.scrollIntoView({ block: 'center' });
    } else {
      titleInputRef.current?.focus();
    }
  }, [open, editingTask, initialDueDate, initialCategory, initialFocusSection]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const doneSubtasksCount = subtasks.filter((s) => s.done).length;

  const handleAddSubtask = () => {
    const trimmed = newStepText.trim();
    if (!trimmed) return;
    const id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `step-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setSubtasks((prev) => [...prev, { id, title: trimmed, done: false }]);
    setNewStepText('');
  };

  const handlePhotoSelected = async (file: File | undefined) => {
    if (!file) return;
    setErrorMessage(null);
    setPhotoError(null);
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadTaskPhoto(file);
      if (photoKey && photoKey !== editingTask?.photoKey) {
        deleteTaskPhoto(photoKey).catch(() => {});
      } else if (photoKey && photoKey === editingTask?.photoKey) {
        setRemovedOriginalPhotoKey(photoKey);
      }
      setPhotoKey(uploaded.photoKey);
      setPhotoMime(uploaded.photoMime);
      setPhotoUrl(uploaded.photoUrl);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Failed to upload photo.');
    } finally {
      setUploadingPhoto(false);
      if (cameraFallbackInputRef.current) cameraFallbackInputRef.current.value = '';
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    }
  };

  const handleOpenCamera = async () => {
    if (uploadingPhoto || openingCamera) return;
    setErrorMessage(null);
    setPhotoError(null);

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      if (cameraFallbackInputRef.current) {
        cameraFallbackInputRef.current.click();
      } else {
        setPhotoError('Camera is not supported in this browser. Use Upload Photo instead.');
      }
      return;
    }

    setOpeningCamera(true);
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch (constraintErr) {
        const errName =
          constraintErr && typeof constraintErr === 'object'
            ? (constraintErr as { name?: string }).name
            : '';
        if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        } else {
          throw constraintErr;
        }
      }

      setCameraStream(stream);
      setCameraModalOpen(true);
    } catch (err) {
      setPhotoError(getCameraErrorMessage(err));
    } finally {
      setOpeningCamera(false);
    }
  };

  const handleCloseCamera = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      setCameraStream(null);
    }
    setCameraModalOpen(false);
  };

  const handleCameraCaptured = async (file: File) => {
    handleCloseCamera();
    await handlePhotoSelected(file);
  };

  const handleRemovePhoto = () => {
    if (!photoKey) return;
    if (photoKey === editingTask?.photoKey) {
      setRemovedOriginalPhotoKey(photoKey);
    } else {
      deleteTaskPhoto(photoKey).catch(() => {});
    }
    setPhotoKey(null);
    setPhotoMime(null);
    setPhotoUrl(null);
    setPhotoError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dueTimeError || reminderTimeError) {
      setErrorMessage(dueTimeError || reminderTimeError);
      return;
    }
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMessage('Please enter a task title.');
      titleInputRef.current?.focus();
      return;
    }

    unlockReminderAudio();
    setErrorMessage(null);
    setSaving(true);
    try {
      await onSave(
        {
          title: trimmedTitle,
          notes: notes.trim(),
          dueDate: dueDate.trim() || null,
          dueTime: dueTime.trim() || null,
          reminderTime: reminderTime.trim() || null,
          repeat,
          isFocus,
          priority,
          category,
          label: label.trim() || null,
          status,
          subtasks,
          photoKey,
          photoMime,
          photoUrl,
        },
        editingTask?.id ?? null
      );

      if (removedOriginalPhotoKey) {
        deleteTaskPhoto(removedOriginalPhotoKey).catch(() => {});
      }
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not save task.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!editingTask || !onDeleteTask || deleting) return;
    setDeleting(true);
    try {
      await onDeleteTask(editingTask);
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not delete task.');
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-modal-heading"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
    >
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-[#E6E1DA] bg-white dark:border-[#343434] dark:bg-[#202020] sm:max-w-2xl sm:rounded-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#EFECE6] bg-white px-5 py-3.5 dark:border-[#2C2C2C] dark:bg-[#202020] sm:px-6">
          <h2 id="task-modal-heading" className="text-base font-bold text-[#1F1F1F] dark:text-white">
            {editingTask ? 'Task details' : 'New task'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close task form"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FBF6F0] hover:text-[#1F1F1F] dark:text-[#999999] dark:hover:bg-[#303030] dark:hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4 p-5 sm:p-6">
          {errorMessage && (
            <div
              role="alert"
              className="rounded-lg border border-[#EA5332]/40 bg-[#FEF2F2] px-4 py-2.5 text-sm font-medium text-[#B91C1C] dark:bg-[#3A1E1E] dark:text-[#FECACA]"
            >
              {errorMessage}
            </div>
          )}

          <div>
            <label
              htmlFor="task-title"
              className="mb-1 block text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
            >
              Title
            </label>
            <input
              ref={titleInputRef}
              id="task-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Finish Q3 budget"
              className="min-h-[42px] w-full rounded-lg border border-[#E6E1DA] bg-[#FEFDFC] px-3.5 py-2 text-base font-medium text-[#1F1F1F] outline-none focus:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
            />
          </div>

          <div>
            <label
              htmlFor="task-notes"
              className="mb-1 block text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
            >
              Notes
            </label>
            <textarea
              ref={notesTextareaRef}
              id="task-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add description or helpful context..."
              className="w-full rounded-lg border border-[#E6E1DA] bg-[#FEFDFC] px-3.5 py-2 text-sm text-[#1F1F1F] outline-none focus:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
            />
          </div>

          {/* Segment-typeable Date, Due Time, Reminder Time */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="task-due-date"
                className="mb-1 block text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
              >
                Date (MM/DD/YYYY)
              </label>
              <SegmentedDateInput
                id="task-due-date"
                value={dueDate}
                onChange={setDueDate}
                ariaLabel="Due date"
                className="w-full"
              />
            </div>

            <div>
              <label
                htmlFor="task-due-time"
                className="mb-1 block text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
              >
                Due time
              </label>
              <SegmentedTimeInput
                id="task-due-time"
                value={dueTime}
                onChange={setDueTime}
                onErrorChange={setDueTimeError}
                ariaLabel="Due time"
                className="w-full"
              />
            </div>

            <div>
              <label
                htmlFor="task-reminder-time"
                className="mb-1 flex items-center gap-1 text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
              >
                <Bell className="h-3.5 w-3.5 text-[#EA5332]" aria-hidden="true" />
                <span>Reminder</span>
              </label>
              <SegmentedTimeInput
                id="task-reminder-time"
                value={reminderTime}
                onChange={setReminderTime}
                onErrorChange={setReminderTimeError}
                ariaLabel="Reminder time"
                className="w-full"
              />
            </div>
          </div>

          {/* Project, Label & Priority */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="task-project"
                className="mb-1 flex items-center gap-1 text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
              >
                <Hash className="h-3.5 w-3.5" />
                <span>Project</span>
              </label>
              <select
                id="task-project"
                value={category}
                onChange={(e) => setCategory(e.target.value as Category)}
                className="min-h-[42px] w-full rounded-lg border border-[#E6E1DA] bg-white px-3 text-sm font-medium text-[#1F1F1F] outline-none focus:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="task-label"
                className="mb-1 block text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
              >
                Label (optional)
              </label>
              <input
                id="task-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Finance, Deep Work"
                className="min-h-[42px] w-full rounded-lg border border-[#E6E1DA] bg-[#FEFDFC] px-3 text-sm text-[#1F1F1F] outline-none focus:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
              />
            </div>

            <div>
              <span className="mb-1 flex items-center gap-1 text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                <Flag className="h-3.5 w-3.5" />
                <span>Priority</span>
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {PRIORITIES.map((item) => {
                  const isSelected = priority === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setPriority(item.value)}
                      className={`min-h-[42px] rounded-lg border text-xs font-semibold transition-colors ${
                        isSelected
                          ? 'border-[var(--dwp-accent)] bg-[var(--dwp-accent-wash)] text-[#1F1F1F] dark:text-white'
                          : 'border-[#E6E1DA] bg-white text-[#6B7280] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-[#CCCCCC]'
                      }`}
                    >
                      <span style={{ color: item.color }}>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Repeat, Focus, Status */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <span className="mb-1 flex items-center gap-1 text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                <Repeat className="h-3.5 w-3.5" />
                <span>Repeat</span>
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {REPEATS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={repeat === option.value}
                    onClick={() => setRepeat(option.value)}
                    className={`min-h-[38px] rounded-lg border text-xs font-medium transition-colors ${
                      repeat === option.value
                        ? 'border-[var(--dwp-accent)] bg-[var(--dwp-accent)] text-white'
                        : 'border-[#E6E1DA] bg-white text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col justify-end">
              <button
                type="button"
                aria-pressed={isFocus}
                onClick={() => setIsFocus((prev) => !prev)}
                className={`inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                  isFocus
                    ? 'border-[#F59E0B] bg-[#FFFBEB] text-[#B45309] dark:bg-[#422D10] dark:text-[#FBBF24]'
                    : 'border-[#E6E1DA] bg-white text-[#6B7280] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-[#CCCCCC]'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${isFocus ? 'fill-current' : ''}`} />
                <span>{isFocus ? 'Pinned to Top 3 Focus' : 'Pin to Top 3 Focus'}</span>
              </button>
            </div>
          </div>

          {editingTask && (
            <div>
              <span className="mb-1 block text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                Board status
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(['todo', 'doing', 'done'] as TaskStatus[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={status === st}
                    onClick={() => setStatus(st)}
                    className={`min-h-[38px] rounded-lg border text-xs font-semibold transition-colors ${
                      status === st
                        ? 'border-[var(--dwp-accent)] bg-[var(--dwp-accent)] text-white'
                        : 'border-[#E6E1DA] bg-white text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white'
                    }`}
                  >
                    {st === 'todo' ? 'To Do' : st === 'doing' ? 'Doing' : 'Done'}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Subtasks */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="new-subtask-input"
                className="text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
              >
                Subtasks
              </label>
              {subtasks.length > 0 && (
                <span className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]">
                  Steps {doneSubtasksCount} of {subtasks.length} done
                </span>
              )}
            </div>

            <div className="flex gap-2">
              <input
                id="new-subtask-input"
                type="text"
                value={newStepText}
                onChange={(e) => setNewStepText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddSubtask();
                  }
                }}
                placeholder="Add a step..."
                className="min-h-[38px] flex-1 rounded-lg border border-[#E6E1DA] bg-[#FEFDFC] px-3 text-sm text-[#1F1F1F] outline-none focus:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
              />
              <button
                type="button"
                onClick={handleAddSubtask}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[#E6E1DA] bg-[#FBF6F0] px-3 text-xs font-semibold text-[#1F1F1F] hover:bg-[#EFECE6] dark:border-[#343434] dark:bg-[#2A2A2A] dark:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Add step
              </button>
            </div>

            {subtasks.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {subtasks.map((st) => (
                  <li
                    key={st.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#EFECE6] bg-[#FAF7F3] px-3 py-1.5 dark:border-[#2C2C2C] dark:bg-[#191919]"
                  >
                    <label className="flex flex-1 cursor-pointer items-center gap-2 text-sm text-[#1F1F1F] dark:text-white">
                      <input
                        type="checkbox"
                        checked={st.done}
                        onChange={() =>
                          setSubtasks((prev) =>
                            prev.map((item) =>
                              item.id === st.id ? { ...item, done: !item.done } : item
                            )
                          )
                        }
                        className="h-4 w-4 accent-[var(--dwp-accent)]"
                      />
                      <span className={st.done ? 'text-[#9CA3AF] line-through' : ''}>
                        {st.title}
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setSubtasks((prev) => prev.filter((item) => item.id !== st.id))}
                      aria-label={`Remove step ${st.title}`}
                      className="flex h-7 w-7 items-center justify-center rounded text-[#6B7280] hover:text-[#EA5332]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Photo Attachment */}
          <div>
            <span className="mb-1.5 block text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
              Photo attachment
            </span>
            {photoError && (
              <div
                role="alert"
                className="mb-2 rounded-lg bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]"
              >
                {photoError}
              </div>
            )}
            <input
              ref={cameraFallbackInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => handlePhotoSelected(e.target.files?.[0])}
              className="hidden"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleOpenCamera}
                disabled={uploadingPhoto || openingCamera}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#E6E1DA] bg-white px-3 text-xs font-semibold text-[#1F1F1F] hover:bg-[#FBF6F0] disabled:opacity-60 dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
              >
                <Camera className="h-4 w-4 text-[var(--dwp-accent)]" />
                <span>{openingCamera ? 'Opening camera...' : 'Take Photo'}</span>
              </button>

              <label
                className={`relative inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 overflow-hidden rounded-lg border border-[#E6E1DA] bg-white px-3 text-xs font-semibold text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white ${
                  uploadingPhoto || openingCamera ? 'pointer-events-none opacity-60' : ''
                }`}
              >
                <input
                  ref={uploadInputRef}
                  type="file"
                  accept="image/*"
                  disabled={uploadingPhoto || openingCamera}
                  aria-label="Upload Photo"
                  onChange={(e) => handlePhotoSelected(e.target.files?.[0])}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
                <Upload className="h-4 w-4 text-[var(--dwp-accent)]" />
                <span>{uploadingPhoto ? 'Uploading...' : 'Upload Photo'}</span>
              </label>
            </div>

            {photoKey && (
              <div className="mt-2.5 flex items-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    if (editingTask && onViewPhoto) {
                      onViewPhoto({ ...editingTask, photoKey, photoMime, photoUrl });
                    }
                  }}
                  className="overflow-hidden rounded-lg border border-[#E6E1DA] dark:border-[#343434]"
                >
                  <AuthenticatedImage
                    photoKey={photoKey}
                    photoUrl={photoUrl}
                    variant="thumb"
                    alt="Task attachment preview"
                    className="h-24 w-32 object-cover"
                  />
                </button>
                <button
                  type="button"
                  onClick={handleRemovePhoto}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#EA5332]/30 bg-[#FEF2F2] px-3 text-xs font-semibold text-[#EA5332] hover:bg-[#FEE2E2]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete photo
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EFECE6] pt-4 dark:border-[#2C2C2C]">
            <div>
              {editingTask && onDeleteTask && (
                confirmDelete ? (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-[#EA5332]">Delete this task?</span>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={handleDeleteConfirm}
                      className="rounded-md bg-[#EA5332] px-2.5 py-1.5 font-semibold text-white hover:bg-[#D44626]"
                    >
                      {deleting ? 'Deleting...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-md px-2 py-1.5 font-medium text-[#6B7280] hover:bg-[#F3F0EC]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-[#EA5332] hover:bg-[#FEF2F2] dark:hover:bg-[#3A1E1E]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete task
                  </button>
                )
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-lg border border-[#E6E1DA] bg-white px-4 text-sm font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || uploadingPhoto || Boolean(dueTimeError) || Boolean(reminderTimeError)}
                className={`min-h-[40px] rounded-lg px-5 text-sm font-semibold transition-colors ${
                  dueTimeError || reminderTimeError
                    ? 'cursor-not-allowed bg-[#E5E7EB] text-[#9CA3AF] dark:bg-[#333333] dark:text-[#666666]'
                    : 'bg-[var(--dwp-accent)] text-white hover:bg-[var(--dwp-accent-hover)] disabled:opacity-60'
                }`}
              >
                {saving ? 'Saving...' : editingTask ? 'Save changes' : 'Add task'}
              </button>
            </div>
          </div>
        </form>
      </div>

      <CameraCaptureModal
        open={cameraModalOpen}
        initialStream={cameraStream}
        onClose={handleCloseCamera}
        onCapture={handleCameraCaptured}
      />
    </div>
  );
}
