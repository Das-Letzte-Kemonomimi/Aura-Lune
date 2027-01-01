import React, { useState } from 'react';

interface CoverImageProps extends Omit<React.ComponentProps<'img'>, 'src' | 'onError'> {
  src: string | null | undefined;
  /** Shown without an address, and when the image cannot load. */
  fallback?: React.ReactNode;
}

/** An image that shows a fallback, never the broken-image glyph. Another `src` is tried afresh. */
export function CoverImage({ src, fallback = null, ...props }: CoverImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || src === failedSrc) return fallback;
  return <img alt="" decoding="async" {...props} src={src} onError={() => setFailedSrc(src)} />;
}
