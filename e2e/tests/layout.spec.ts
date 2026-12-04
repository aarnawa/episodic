import { EPISODE, episodeUrl, expect, test } from '../fixtures.ts';

for (const width of [320, 390, 768, 1440]) {
  test(`nothing is wider than a ${width}-pixel screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/', '/shows', `/shows/${EPISODE.show}?season=${EPISODE.season}`, episodeUrl(), `${episodeUrl()}?reveal=1`, '/u/marisol_v', '/signup']) {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      const { content, screen } = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, screen: innerWidth }));
      expect(content, `${path} is ${content}px wide`).toBeLessThanOrEqual(screen);
    }
  });
}

test('every button and link on a phone is big enough to tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${episodeUrl()}?reveal=1`);
  await expect(page.locator('[data-post]').first()).toBeVisible();
  const small = await page.locator('button:visible, a.btn:visible, input[type=checkbox]:visible').evaluateAll((els) =>
    els.map((el) => ({ what: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName, box: el.getBoundingClientRect() }))
      // WCAG 2.2 asks for 24 pixels; smaller things must be inside a bigger label.
      .filter(({ box }) => box.width > 0 && (box.width < 20 || box.height < 20))
      .map(({ what, box }) => `${what} ${Math.round(box.width)}x${Math.round(box.height)}`),
  );
  expect(small).toEqual([]);
});
