import { EPISODE, episodeUrl, expect, newPerson, signUp, test } from '../fixtures.ts';

test('rating an episode by keyboard puts it in the diary and turns its card over', async ({ page, context }) => {
  const person = newPerson('Logger');
  await signUp(context, person);
  await page.goto(episodeUrl());
  await expect(page.getByRole('heading', { name: /face down/ })).toBeVisible();

  const rating = page.getByRole('slider', { name: /Your rating/ });
  await rating.focus();
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await expect(rating).toHaveAttribute('aria-valuetext', '4.5 stars');
  await page.getByRole('button', { name: 'Like this episode' }).click();
  await page.getByText('Add a review or change the date').click();
  await page.getByRole('textbox', { name: 'Review' }).fill('I forgot to breathe.');
  await page.getByRole('button', { name: 'Log it' }).click();

  await expect(page.getByRole('heading', { name: `You watched ${EPISODE.code}` })).toBeVisible();
  await expect(page.locator('[data-post]').first()).toBeVisible();

  await page.goto(`/u/${person.handle}`);
  await expect(page.getByRole('link', { name: new RegExp(EPISODE.code) })).toBeVisible();
  await expect(page.getByText('I forgot to breathe.')).toBeVisible();

  await page.goto(episodeUrl());
  await page.getByRole('button', { name: 'Remove this log' }).click();
  await expect(page.getByRole('heading', { name: `How was ${EPISODE.code}?` })).toBeVisible();
});

test('a click on the stars picks that half star', async ({ page, context }) => {
  await signUp(context, newPerson('Stars'));
  await page.goto(episodeUrl());
  const rating = page.getByRole('slider', { name: /Your rating/ });
  const box = (await rating.boundingBox())!;
  const top = await page.evaluate(() => scrollY);
  await rating.click({ position: { x: box.width * 0.65, y: box.height / 2 } });
  await expect(rating).toHaveAttribute('aria-valuetext', '3.5 stars');
  expect(await page.evaluate(() => scrollY)).toBe(top);
});

test('the overview cites real posts and opens them', async ({ page }) => {
  await page.goto(`${episodeUrl()}?reveal=1`);
  const overview = page.locator('section.overview').first();
  await expect(overview.getByText(/^(Preview overview, picked from posts without AI|Written by Claude)/)).toBeVisible({ timeout: 30_000 });
  await expect(overview.getByText(/Based on \d+ of \d+ posts/)).toBeVisible();

  // Claims rest on posts and reviews. Look through them until one is a post, then follow it.
  const sources = page.getByRole('dialog', { name: 'What this is based on' });
  const post = sources.getByRole('link', { name: 'Go to this post' }).first();
  for (const button of await overview.getByRole('button', { name: /^\d+ sources?/ }).all()) {
    await button.click();
    await expect(sources.locator('blockquote').first()).toBeVisible();
    if ((await post.count()) > 0) break;
    await sources.getByRole('button', { name: 'Close' }).click();
  }
  await post.click();
  await expect(sources).toBeHidden();
  await expect(page).toHaveURL(/#post-/);
});

test('search finds a show from the keyboard, typo and all', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(500);
  await page.keyboard.press('ControlOrMeta+k');
  const box = page.getByRole('combobox', { name: 'Search for a show' });
  await expect(box).toBeFocused();
  await box.fill('braking bad');
  await expect(page.getByRole('option', { name: /Breaking Bad/ }).first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/shows/breaking-bad');
});

test('following someone puts their watching in your feed', async ({ page, context }) => {
  await signUp(context, newPerson('Follower'));
  await page.goto('/u/marisol_v');
  await page.getByRole('button', { name: /^Follow/ }).click();
  await expect(page.getByRole('button', { name: 'Following Marisol Vega' })).toBeVisible();
  await page.goto('/friends');
  await expect(page.getByRole('link', { name: /Marisol/ }).first()).toBeVisible();
});
