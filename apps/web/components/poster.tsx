import { PosterImage } from './poster-image';

/** TVmaze serves a small version of each poster; the original can be several megabytes. */
export const smallPoster = (url: string) => url.replace('/original_untouched/', '/medium_portrait/');

export function Poster({
  url,
  name,
  width,
  className = '',
  eager = false,
}: {
  url: string | null;
  name: string;
  width: number;
  className?: string;
  eager?: boolean;
}) {
  const height = Math.round(width * 1.405);
  const card = (
    <span
      className={`code inline-grid shrink-0 place-items-center overflow-hidden rounded-[4px] bg-tint p-2 text-center text-soft ${className}`}
      style={{ width, height, fontSize: Math.max(12, width / 6) }}
      aria-hidden="true"
    >
      {name}
    </span>
  );
  if (!url) return card;
  return (
    // Hotlinked from TVmaze on purpose: the web pods have no internet access of their own.
    <PosterImage
      fallback={card}
      src={smallPoster(url)}
      width={width}
      height={height}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : undefined}
      decoding="async"
      className={`shrink-0 rounded-[4px] bg-tint object-cover ${className}`}
      style={{ width, height }}
    />
  );
}
