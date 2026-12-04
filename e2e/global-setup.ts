import { EPISODE } from './fixtures.ts';
import { BASE_URL } from './playwright.config.ts';

/** Says what to do when the app or its demo data is missing, instead of failing in every test. */
export default async function globalSetup(): Promise<void> {
  const url = `${BASE_URL}/api/v1/pages/episode/${EPISODE.show}/${EPISODE.season}/${EPISODE.number}`;
  const res = await fetch(url).catch((err: Error) => {
    throw new Error(`Episodic isn't answering at ${BASE_URL} (${err.message}). Start it first.`);
  });
  if (!res.ok) throw new Error(`${url} → ${res.status}. Is the demo data there? Run: pnpm seed`);
  const page = (await res.json()) as { thread: { postCount: number } | null };
  if (!page.thread?.postCount) throw new Error('The demo discussion is missing. Run: pnpm seed');
}
