import { useEffect, useRef, useState } from 'react';
import { fetchAuthorizedPhotoObjectUrl } from '../api/plannerApi';

interface AuthenticatedImageProps {
  photoKey: string;
  photoUrl?: string | null;
  variant?: 'thumb' | 'full';
  alt: string;
  className?: string;
  onError?: () => void;
  onClick?: (e: React.MouseEvent<HTMLImageElement>) => void;
}

export function AuthenticatedImage({
  photoKey,
  photoUrl,
  variant = 'thumb',
  alt,
  className,
  onError,
  onClick,
}: AuthenticatedImageProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    const controller = new AbortController();

    setFailed(false);
    setObjectUrl(null);

    fetchAuthorizedPhotoObjectUrl(photoKey, photoUrl, controller.signal, variant)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setObjectUrl(url);
      })
      .catch((err) => {
        if (!active || (err instanceof Error && err.name === 'AbortError')) return;
        setFailed(true);
        onErrorRef.current?.();
      });

    return () => {
      active = false;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [photoKey, photoUrl, variant]);

  if (failed || !objectUrl) {
    return (
      <div
        aria-hidden="true"
        className={`${className || ''} animate-pulse bg-[#E5E7EB]/60 dark:bg-[#2E333B]/60`}
      />
    );
  }

  return (
    <img
      src={objectUrl}
      alt={alt}
      loading={variant === 'thumb' ? 'lazy' : 'eager'}
      decoding="async"
      onClick={onClick}
      onError={() => {
        setFailed(true);
        onErrorRef.current?.();
      }}
      className={className}
    />
  );
}
