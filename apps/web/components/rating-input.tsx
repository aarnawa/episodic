'use client';
import { useState } from 'react';
import { Star } from './icons';

/**
 * Half-star rating. It is a real range input laid over drawn stars, so touch, mouse, arrow keys
 * and screen readers all work the way people already know.
 */
export function RatingInput({
  value,
  onChange,
  size = 34,
  label = 'Your rating',
}: {
  value: number;
  onChange: (rating: number) => void;
  size?: number;
  label?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value;
  const at = (e: React.PointerEvent<HTMLInputElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.max(1, Math.min(10, Math.ceil(((e.clientX - box.left) / box.width) * 10)));
  };
  return (
    <span className="inline-flex items-center gap-3">
      <span className="relative inline-flex text-blue">
        {[0, 1, 2, 3, 4].map((i) => (
          <Star key={i} fill={Math.max(0, Math.min(1, shown / 2 - i))} size={size} />
        ))}
        <input
          type="range"
          min={0}
          max={10}
          step={1}
          value={value}
          aria-label={label}
          aria-valuetext={value === 0 ? 'Not rated' : `${value / 2} stars`}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerMove={(e) => e.pointerType === 'mouse' && setHover(at(e))}
          onPointerLeave={() => setHover(null)}
          onPointerDown={(e) => {
            // A tap picks exactly the half star under the finger.
            e.preventDefault();
            e.currentTarget.focus({ preventScroll: true });
            onChange(at(e));
          }}
          className="absolute inset-0 m-0 h-full w-full cursor-pointer appearance-none bg-transparent opacity-0 focus-visible:opacity-100 [&::-moz-range-thumb]:opacity-0 [&::-webkit-slider-thumb]:opacity-0"
        />
      </span>
      <output className="code min-w-[2.5ch] text-xl" aria-hidden="true">
        {shown === 0 ? '–' : shown / 2}
      </output>
    </span>
  );
}
