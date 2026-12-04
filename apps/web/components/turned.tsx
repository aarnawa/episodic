'use client';
import { useLayoutEffect, useState, type ReactNode } from 'react';

let armedAt = -Infinity;

/** Call just before something that brings a face-down card face up. */
export const armTurn = () => {
  armedAt = performance.now();
};

/** The front of a card. It turns in only when the reader has just turned it, never on a plain page load. */
export function Turned({ children }: { children: ReactNode }) {
  const [turning, setTurning] = useState(false);
  useLayoutEffect(() => {
    if (performance.now() - armedAt < 4000) setTurning(true);
  }, []);
  return <div className={turning ? 'turned' : undefined}>{children}</div>;
}
