import { expect, test as base, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { randomBytes, randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

/** An episode the demo data discusses, with an episode before it to stop at. */
export const EPISODE = { show: 'breaking-bad', season: 5, number: 14, code: 'S5E14', before: { number: 13, code: 'S5E13' } };
export const episodeUrl = (number = EPISODE.number) => `/shows/${EPISODE.show}/${EPISODE.season}/${number}`;

export interface Person {
  handle: string;
  displayName: string;
  email: string;
  password: string;
}
/** A made-up person with a throwaway password, different every run. */
export function newPerson(name: string): Person {
  const id = randomBytes(5).toString('hex');
  return {
    handle: `e2e_${id}`,
    displayName: `${name} ${id.slice(0, 4)}`,
    email: `e2e-${id}@e2e.episodic.test`,
    password: randomBytes(15).toString('base64url'),
  };
}

/** Creates the account through the API, so only the sign-up test spends time on the form. */
export async function signUp(context: BrowserContext, person: Person): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const res = await context.request.post('/api/v1/auth/register', {
      data: person,
      // Sign-ups are limited per address. From a private network, as here, the app believes this
      // header (a real visitor's is overridden by the proxy), so each person gets their own.
      headers: { 'x-forwarded-for': `198.18.${randomInt(256)}.${randomInt(1, 255)}` },
    });
    if (res.ok()) return;
    if (res.status() !== 429 || attempt > 3) throw new Error(`register → ${res.status()} ${await res.text()}`);
    await sleep((Number(res.headers()['retry-after']) || 10) * 1000 + 250);
  }
}

/** A second person, in their own browser window. */
export async function another(browser: Browser, name: string): Promise<{ page: Page; person: Person; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const person = newPerson(name);
  await signUp(context, person);
  const page = await context.newPage();
  watch(page);
  return { page, person, close: () => context.close() };
}

interface EpisodeData {
  show: { id: string };
  episode: { id: string };
  thread: { id: string; postCount: number };
}
export async function episodeData(context: BrowserContext, number = EPISODE.number): Promise<EpisodeData> {
  const res = await context.request.get(`/api/v1/pages/episode/${EPISODE.show}/${EPISODE.season}/${number}`);
  return (await res.json()) as EpisodeData;
}

/** Puts the reader at an episode of the show, as if they had watched up to it. */
export async function watchedUpTo(context: BrowserContext, number: number): Promise<void> {
  const { show } = await episodeData(context);
  const res = await context.request.put(`/api/v1/progress/${show.id}`, { data: { season: EPISODE.season, episode: number } });
  expect(res.ok(), await res.text()).toBe(true);
}

const problems = new WeakMap<Page, string[]>();
function watch(page: Page): string[] {
  const found: string[] = [];
  problems.set(page, found);
  page.on('pageerror', (err) => found.push(`script error: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    // A refused request is the point of some tests; the browser logs it as an error.
    if (/Failed to load resource: the server responded with a status of 4\d\d/.test(msg.text())) return;
    found.push(`console: ${msg.text()}`);
  });
  return found;
}

/** Every test also fails if the page logs an error, throws, or breaks its content security policy. */
export const test = base.extend<{ noErrors: void }>({
  noErrors: [
    async ({ page }, use) => {
      const found = watch(page);
      await use();
      expect(found, 'errors in the browser console').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
