'use client';
import type { LiveMessage } from '@episodic/contracts';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Reloads the page's data when a newer overview for this episode is ready. */
export function LiveOverview({ showId, season, episode }: { showId: string; season: number; episode: number }) {
  const router = useRouter();
  useEffect(() => {
    const source = new EventSource(`/api/v1/live?shows=${showId}`);
    source.addEventListener('overview.updated', (e) => {
      const m = JSON.parse((e as MessageEvent<string>).data) as LiveMessage;
      if (m.kind === 'overview.updated' && m.scope === 'episode' && m.season === season && m.episode === episode) router.refresh();
    });
    return () => source.close();
  }, [showId, season, episode, router]);
  return null;
}
