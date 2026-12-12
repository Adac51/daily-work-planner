const PERMISSION_DENIED_MESSAGE =
  'Camera permission denied. Allow camera or use Upload Photo instead.';
const NO_CAMERA_MESSAGE = 'No camera found on this device. Use Upload Photo instead.';
const CAMERA_IN_USE_MESSAGE =
  'Camera is currently busy or unavailable. Use Upload Photo instead.';

export function isCameraPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: unknown; message?: unknown };
  const name = typeof err.name === 'string' ? err.name : '';
  const message = typeof err.message === 'string' ? err.message.toLowerCase() : '';

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError'
  ) {
    return true;
  }

  return (
    message.includes('permission denied') ||
    message.includes('permission dismissed') ||
    message.includes('not allowed') ||
    message.includes('denied by system')
  );
}

export function getCameraErrorMessage(error: unknown): string {
  if (isCameraPermissionDeniedError(error)) {
    return PERMISSION_DENIED_MESSAGE;
  }

  if (error && typeof error === 'object') {
    const err = error as { name?: unknown };
    const name = typeof err.name === 'string' ? err.name : '';

    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return NO_CAMERA_MESSAGE;
    }

    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
      return CAMERA_IN_USE_MESSAGE;
    }
  }

  return 'Could not open camera. Please allow camera access or use Upload Photo instead.';
}

export function buildPhotoUrl(
  photoKey: string | null | undefined,
  photoUrl?: string | null
): string | null {
  if (photoUrl && photoUrl.trim()) {
    return photoUrl.trim();
  }
  if (photoKey && photoKey.trim()) {
    return `/api/photos/${encodeURIComponent(photoKey.trim())}`;
  }
  return null;
}
