'use client';
import { useEffect, useRef, useState } from 'react';

/** An image that gives way to `fallback` if it can't load, instead of a broken-image icon. */
export function PosterImage({ fallback, ...img }: React.ImgHTMLAttributes<HTMLImageElement> & { fallback: React.ReactNode }) {
  const ref = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  // It may have failed before this code was running to hear about it.
  useEffect(() => {
    if (ref.current?.complete && ref.current.naturalWidth === 0) setFailed(true);
  }, []);
  if (failed) return fallback;
  return <img ref={ref} alt="" {...img} onError={() => setFailed(true)} />;
}
