'use client';
import type { Position } from '@episodic/contracts';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import { messageOf, send } from '@/lib/client';
import { code } from '@/lib/format';

/** Where you are in a show. Everything after this point lies face down. */
export function ProgressPicker({ showId, episodes, progress }: { showId: string; episodes: Array<{ season: number; number: number; aired: boolean }>; progress: Position | null }) {
  const router = useRouter();
  const id = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const aired = episodes.filter((e) => e.aired && e.season > 0);
  const value = progress && progress.season > 0 ? `${progress.season}.${progress.episode}` : '';

  async function change(next: string) {
    if (!next) return;
    const [season, episode] = next.split('.').map(Number) as [number, number];
    setError(null);
    try {
      await send('PUT', `/v1/progress/${showId}`, { season, episode });
      start(() => router.refresh());
    } catch (err) {
      setError(messageOf(err));
    }
  }
  return (
    <section className="panel p-5">
      <label htmlFor={id} className="text-xl font-extrabold" style={{ fontStretch: '76%' }}>Where are you?</label>
      <p className="mt-1 text-sm text-soft">Everything after this stays face down.</p>
      <select id={id} className="field mt-3" value={value} disabled={pending} onChange={(e) => void change(e.target.value)}>
        <option value="" disabled>Pick the last episode you saw</option>
        {aired.map((e) => <option key={`${e.season}.${e.number}`} value={`${e.season}.${e.number}`}>{code(e.season, e.number)}</option>)}
      </select>
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-red">{error}</p>}
    </section>
  );
}
