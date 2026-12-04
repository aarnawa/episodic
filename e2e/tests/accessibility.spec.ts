import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { EPISODE, episodeUrl, expect, newPerson, signUp, test, watchedUpTo } from '../fixtures.ts';

const PAGES: [name: string, path: string][] = [
  ['home', '/'],
  ['all shows', '/shows'],
  ['show', `/shows/${EPISODE.show}?season=${EPISODE.season}`],
  ['episode, face down', episodeUrl()],
  ['episode, face up', `${episodeUrl()}?reveal=1`],
  ['profile', '/u/marisol_v'],
  ['sign in', '/signin'],
  ['sign up', '/signup'],
  ['search', '/search?q=severance'],
  ['missing page', '/nothing-here'],
];

/** WCAG 2.2 A and AA. Nothing is excluded and no rule is turned off. */
async function violations(page: Page, only?: string) {
  const axe = new AxeBuilder({ page });
  if (only) axe.include(only);
  const { violations: found } = await axe.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  return found.map((v) => `${v.impact}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme, contextOptions: { reducedMotion: 'reduce' } });
    for (const [name, path] of PAGES) {
      test(`${name} has no accessibility violations`, async ({ page }) => {
        await page.goto(path);
        await expect(page.getByRole('heading').first()).toBeVisible();
        await page.waitForLoadState('networkidle').catch(() => undefined);
        expect(await violations(page)).toEqual([]);
      });
    }

    test('signed-in pages and open menus have none either', async ({ page, context }) => {
      await signUp(context, newPerson('Access'));
      await watchedUpTo(context, EPISODE.number);
      await page.goto(episodeUrl());
      await expect(page.locator('[data-post]').first()).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await page.locator('[data-post]').first().getByRole('button', { name: 'More for this post' }).click();
      // Only the menu: it covers part of the page, so what is under it can't be measured.
      expect(await violations(page, '[popover]:popover-open')).toEqual([]);
      await page.keyboard.press('Escape');
      await page.locator('[data-post]').first().getByRole('button', { name: 'Reply' }).click();
      expect(await violations(page)).toEqual([]);
      await page.keyboard.press('ControlOrMeta+k');
      await page.getByRole('combobox', { name: 'Search for a show' }).fill('break');
      await expect(page.getByRole('option').first()).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });
  });
}
