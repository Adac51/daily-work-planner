import { Camera, RefreshCw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getCameraErrorMessage } from '../utils/camera';

interface CameraCaptureModalProps {
  open: boolean;
  initialStream: MediaStream | null;
  onClose: () => void;
  onCapture: (file: File) => void;
}

export function CameraCaptureModal({
  open,
  initialStream,
  onClose,
  onCapture,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const stopActiveStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!open || !initialStream) {
      stopActiveStream();
      setReady(false);
      setCameraError(null);
      return;
    }

    streamRef.current = initialStream;
    setFacingMode('environment');
    setCameraError(null);

    const video = videoRef.current;
    if (video) {
      video.srcObject = initialStream;
      video
        .play()
        .then(() => {
          if (video.videoWidth > 0) setReady(true);
        })
        .catch(() => {
          // autoplay may resolve on loadedmetadata
        });
    }

    return () => {
      stopActiveStream();
    };
  }, [open, initialStream]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        stopActiveStream();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleFlipCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return;
    const nextMode: 'environment' | 'user' = facingMode === 'environment' ? 'user' : 'environment';
    setCameraError(null);
    setReady(false);
    stopActiveStream();

    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextMode } },
        audio: false,
      });
      streamRef.current = nextStream;
      setFacingMode(nextMode);
      if (videoRef.current) {
        videoRef.current.srcObject = nextStream;
        await videoRef.current.play().catch(() => {});
        if (videoRef.current.videoWidth > 0) setReady(true);
      }
    } catch (err) {
      setCameraError(getCameraErrorMessage(err));
    }
  };

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || capturing) return;

    const sourceWidth = video.videoWidth || 640;
    const sourceHeight = video.videoHeight || 480;
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));

    setCapturing(true);
    setCameraError(null);

    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not capture photo from camera.');
      }

      ctx.drawImage(video, 0, 0, width, height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.88)
      );
      if (!blob) {
        throw new Error('Could not create photo image from camera.');
      }

      const file = new File([blob], `camera-photo-${Date.now()}.jpg`, {
        type: 'image/jpeg',
      });

      stopActiveStream();
      onCapture(file);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Failed to capture photo.');
      setCapturing(false);
    }
  };

  const handleCancel = () => {
    stopActiveStream();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Take a photo"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/80 p-0 sm:items-center sm:p-4"
    >
      <div className="w-full overflow-hidden rounded-t-2xl border border-[#E5E7EB] bg-white dark:border-[#2E333B] dark:bg-[#1C1F24] sm:max-w-lg sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4 dark:border-[#2E333B]">
          <h3 className="text-lg font-bold text-[#1F2937] dark:text-[#F3F4F6]">Camera</h3>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close camera"
            className="flex h-11 w-11 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F4F5F7] hover:text-[#1F2937] dark:text-[#9CA3AF] dark:hover:bg-[#262A31] dark:hover:text-white"
          >
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {cameraError && (
            <div
              role="alert"
              className="rounded-lg border border-[#DC2626]/40 bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#991B1B] dark:border-[#DC2626]/50 dark:bg-[#26181A] dark:text-[#FECACA]"
            >
              {cameraError}
            </div>
          )}

          <div className="relative overflow-hidden rounded-xl bg-[#121417]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedData={() => setReady(true)}
              onPlaying={() => setReady(true)}
              onCanPlay={() => setReady(true)}
              className={`aspect-[4/3] w-full object-cover ${
                facingMode === 'user' ? '-scale-x-100' : ''
              }`}
            />
            {!ready && !cameraError && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#121417]/75 text-sm font-medium text-white">
                Starting camera...
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={handleCancel}
              className="min-h-[48px] rounded-lg border border-[#E5E7EB] bg-white px-4 py-2.5 text-base font-semibold text-[#1F2937] hover:bg-[#F4F5F7] dark:border-[#2E333B] dark:bg-[#121417] dark:text-[#E5E7EB] dark:hover:bg-[#262A31]"
            >
              Cancel
            </button>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleFlipCamera}
                aria-label="Flip camera"
                className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-4 py-2.5 text-base font-semibold text-[#1F2937] hover:bg-[#F4F5F7] dark:border-[#2E333B] dark:bg-[#121417] dark:text-[#E5E7EB] dark:hover:bg-[#262A31]"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Flip</span>
              </button>

              <button
                type="button"
                onClick={handleCapture}
                disabled={!ready || capturing || Boolean(cameraError)}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#0F2A44] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#173A5C] disabled:opacity-60 dark:border dark:border-[#2B4C6E] dark:bg-[#163A5C] dark:hover:bg-[#1D4A75]"
              >
                <Camera className="h-5 w-5" aria-hidden="true" />
                <span>{capturing ? 'Capturing...' : 'Capture Photo'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
