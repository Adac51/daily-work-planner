import type {
  Category,
  DoneFilter,
  PlannerView,
  Priority,
  SidebarCounts,
  SortBy,
  Task,
  TaskInput,
} from '../types/task';
import { buildPhotoUrl } from '../utils/camera';
import { formatDatabaseWriteError, SAVE_ERROR_MESSAGE } from '../utils/syncErrors';
import { ALL_TASKS_PAGE_SIZE } from '../utils/taskQuery';
import { getLocalDateString } from '../utils/tasks';
import { clearSessionToken, getAuthHeaders } from './authApi';

export class UnauthorizedError extends Error {
  status = 401;
  constructor(message = 'Please sign in to continue.') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export interface FetchTasksParams {
  view: PlannerView;
  page?: number;
  limit?: number;
  sortBy?: SortBy;
  category?: 'All' | Category;
  priority?: 'All' | Priority;
  doneFilter?: DoneFilter;
  search?: string;
  startDate?: string;
  endDate?: string;
  exportBackup?: boolean;
  signal?: AbortSignal;
}

export interface PaginatedTasksResponse {
  tasks: Task[];
  totalCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  counts?: SidebarCounts;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore JSON parse failure
  }
  return fallback;
}

async function ensureOk(res: Response, fallback: string): Promise<void> {
  if (res.ok) return;
  const message = await parseErrorMessage(res, fallback);
  if (res.status === 401) {
    clearSessionToken();
    throw new UnauthorizedError(message);
  }
  throw new Error(message);
}

export async function fetchTasks(
  params: FetchTasksParams = { view: 'today' }
): Promise<PaginatedTasksResponse> {
  const qs = new URLSearchParams();
  qs.set('view', params.view);
  qs.set('clientDate', getLocalDateString());

  if (params.view === 'all' || params.view === 'inbox' || params.view === 'completed') {
    qs.set('page', String(params.page ?? 1));
    qs.set('limit', String(params.limit ?? ALL_TASKS_PAGE_SIZE));
    if (params.exportBackup) qs.set('export', 'backup');
    if (params.sortBy) qs.set('sortBy', params.sortBy);
    if (params.category && params.category !== 'All') qs.set('category', params.category);
    if (params.priority && params.priority !== 'All') qs.set('priority', params.priority);
    if (params.doneFilter && params.doneFilter !== 'all') qs.set('doneFilter', params.doneFilter);
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
  } else if (params.view === 'calendar' && params.startDate && params.endDate) {
    qs.set('startDate', params.startDate);
    qs.set('endDate', params.endDate);
  }

  const res = await fetch(`/api/tasks?${qs.toString()}`, {
    cache: 'no-store',
    credentials: 'include',
    headers: getAuthHeaders({ Accept: 'application/json' }),
    signal: params.signal,
  });
  await ensureOk(res, 'Could not load tasks from Netlify Database.');
  const data = (await res.json()) as {
    tasks: Task[];
    totalCount?: number;
    page?: number;
    pageSize?: number;
    hasMore?: boolean;
    counts?: SidebarCounts;
  };
  return {
    tasks: data.tasks,
    totalCount: data.totalCount ?? data.tasks.length,
    page: data.page ?? 1,
    pageSize: data.pageSize ?? data.tasks.length,
    hasMore: Boolean(data.hasMore),
    counts: data.counts,
  };
}

export interface CreateTaskResult {
  task: Task;
  counts?: SidebarCounts;
}

export async function createTask(input: TaskInput): Promise<CreateTaskResult> {
  try {
    const clientDate = encodeURIComponent(getLocalDateString());
    const res = await fetch(`/api/tasks?clientDate=${clientDate}`, {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify(input),
    });
    await ensureOk(res, SAVE_ERROR_MESSAGE);
    const data = (await res.json()) as { task: Task; counts?: SidebarCounts };
    return { task: data.task, counts: data.counts };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    throw new Error(formatDatabaseWriteError(err));
  }
}

export interface UpdateTaskResult {
  task: Task;
  createdRecurringTask: Task | null;
  counts?: SidebarCounts;
}

export async function updateTask(
  id: string,
  patch: Partial<TaskInput>
): Promise<UpdateTaskResult> {
  try {
    const clientDate = encodeURIComponent(getLocalDateString());
    const res = await fetch(`/api/tasks/${encodeURIComponent(id)}?clientDate=${clientDate}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: getAuthHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify(patch),
    });
    await ensureOk(res, SAVE_ERROR_MESSAGE);
    const data = (await res.json()) as {
      task: Task;
      createdRecurringTask?: Task | null;
      counts?: SidebarCounts;
    };
    return {
      task: data.task,
      createdRecurringTask: data.createdRecurringTask ?? null,
      counts: data.counts,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    throw new Error(formatDatabaseWriteError(err));
  }
}

export async function deleteTask(id: string): Promise<{ counts?: SidebarCounts }> {
  try {
    const clientDate = encodeURIComponent(getLocalDateString());
    const res = await fetch(`/api/tasks/${encodeURIComponent(id)}?clientDate=${clientDate}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: getAuthHeaders({ Accept: 'application/json' }),
    });
    await ensureOk(res, SAVE_ERROR_MESSAGE);
    const data = (await res.json()) as { counts?: SidebarCounts };
    return { counts: data.counts };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    throw new Error(formatDatabaseWriteError(err));
  }
}

export async function fetchAllTasksForBackup(): Promise<Task[]> {
  const res = await fetchTasks({
    view: 'all',
    page: 1,
    limit: 2000,
    exportBackup: true,
    sortBy: 'dueDate',
  });
  return res.tasks;
}

async function renderResizedJpeg(
  img: HTMLImageElement,
  maxDim: number,
  quality: number,
  filename: string
): Promise<File | null> {
  const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round((img.width || 1) * scale));
  const height = Math.max(1, Math.round((img.height || 1) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality)
  );
  if (!blob) return null;
  return new File([blob], filename, { type: 'image/jpeg' });
}

export async function preparePhotoFiles(
  file: File
): Promise<{ fullFile: File; thumbnailFile: File | null }> {
  if (file.size === 0) {
    throw new Error('Selected photo is empty. Please choose another image.');
  }

  const directTypes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
  const mime = file.type.toLowerCase();
  const hasImageExt = /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i.test(file.name);

  if (mime && mime !== 'application/octet-stream' && !mime.startsWith('image/') && !hasImageExt) {
    throw new Error('Please choose a JPG, PNG, WebP, or GIF photo.');
  }

  const baseName = file.name ? file.name.replace(/\.[^.]+$/, '') : 'camera-photo';

  try {
    const objectUrl = URL.createObjectURL(file);
    let img: HTMLImageElement;
    try {
      img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('Could not read selected image.'));
        element.src = objectUrl;
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }

    const thumbnailFile = await renderResizedJpeg(img, 320, 0.68, `${baseName}-thumb.jpg`);

    if (mime === 'image/gif' && file.size <= 4 * 1024 * 1024) {
      return { fullFile: file, thumbnailFile };
    }

    const shouldKeepOriginal =
      directTypes.has(mime) &&
      Math.max(img.width, img.height) <= 1280 &&
      file.size <= 150 * 1024;

    if (shouldKeepOriginal) {
      return { fullFile: file, thumbnailFile };
    }

    const compressed = await renderResizedJpeg(img, 1280, 0.78, `${baseName}.jpg`);
    if (compressed) {
      return { fullFile: compressed, thumbnailFile };
    }

    if (directTypes.has(mime)) {
      return { fullFile: file, thumbnailFile };
    }
    throw new Error('Could not process selected photo.');
  } catch (err) {
    if (directTypes.has(mime)) {
      return { fullFile: file, thumbnailFile: null };
    }
    throw err instanceof Error
      ? err
      : new Error('Could not process this image format. Please try a JPG, PNG, or WebP photo.');
  }
}

export async function uploadTaskPhoto(
  file: File
): Promise<{ photoKey: string; photoMime: string; photoUrl: string }> {
  const { fullFile, thumbnailFile } = await preparePhotoFiles(file);
  const formData = new FormData();
  formData.append('file', fullFile);
  if (thumbnailFile) {
    formData.append('thumbnail', thumbnailFile);
  }

  const res = await fetch('/api/photos', {
    method: 'POST',
    credentials: 'include',
    headers: getAuthHeaders(),
    body: formData,
  });
  await ensureOk(res, 'Could not upload photo.');
  const data = (await res.json()) as { photoKey: string; photoMime: string; photoUrl?: string };
  return {
    photoKey: data.photoKey,
    photoMime: data.photoMime,
    photoUrl: data.photoUrl || `/api/photos/${encodeURIComponent(data.photoKey)}`,
  };
}

export async function deleteTaskPhoto(photoKey: string): Promise<void> {
  const res = await fetch(`/api/photos/${encodeURIComponent(photoKey)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: getAuthHeaders({ Accept: 'application/json' }),
  });
  await ensureOk(res, 'Could not delete photo.');
}

export function getPhotoUrl(
  photoKey: string,
  photoUrl?: string | null,
  variant: 'thumb' | 'full' = 'full'
): string {
  const base = buildPhotoUrl(photoKey, photoUrl) ?? `/api/photos/${encodeURIComponent(photoKey)}`;
  if (variant === 'thumb') {
    return base.includes('?') ? `${base}&variant=thumb` : `${base}?variant=thumb`;
  }
  return base;
}

export async function fetchAuthorizedPhotoObjectUrl(
  photoKey: string,
  photoUrl?: string | null,
  signal?: AbortSignal,
  variant: 'thumb' | 'full' = 'full'
): Promise<string> {
  const targetUrl = getPhotoUrl(photoKey, photoUrl, variant);
  const res = await fetch(targetUrl, {
    cache: 'no-store',
    credentials: 'include',
    headers: getAuthHeaders(),
    signal,
  });
  await ensureOk(res, 'Photo unavailable.');
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
