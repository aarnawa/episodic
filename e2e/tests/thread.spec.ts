import { EPISODE, another, episodeUrl, expect, newPerson, signUp, test, watchedUpTo } from '../fixtures.ts';

test('a post reaches someone else’s open page, without moving what they are reading', async ({ page, context, browser }) => {
  const writer = newPerson('Writer');
  await signUp(context, writer);
  await watchedUpTo(context, EPISODE.number);
  const reader = await another(browser, 'Reader');
  await watchedUpTo(reader.page.context(), EPISODE.number);
  await Promise.all([page.goto(episodeUrl()), reader.page.goto(episodeUrl())]);
  await expect(reader.page.locator('[data-post]').first()).toBeVisible();
  await reader.page.waitForTimeout(1500); // the live stream opens after the page does
  const before = await reader.page.evaluate(() => scrollY);

  const words = `Live check ${writer.handle}: the phone call is the whole season in one scene.`;
  await page.getByRole('textbox', { name: 'Write a post' }).fill(words);
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(page.locator('[data-post]').filter({ hasText: words })).toBeVisible();

  const pill = reader.page.getByRole('button', { name: /Show \d+ new post/ });
  await expect(pill).toBeVisible();
  expect(await reader.page.evaluate(() => scrollY)).toBe(before);
  await expect(reader.page.getByText(words)).toHaveCount(0);
  await reader.page.goto(`${episodeUrl()}?sort=new#thread`);
  const arrived = reader.page.locator('[data-post]').filter({ hasText: words });
  await expect(arrived).toBeVisible();

  // Votes move on the writer's page as the reader makes them.
  await arrived.getByRole('button', { name: 'Agree', exact: true }).click();
  await expect(arrived.getByRole('button', { name: 'Agree', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-post]').filter({ hasText: words }).getByLabel('Score 1')).toBeVisible();

  await arrived.getByRole('button', { name: 'Reply' }).click();
  const reply = reader.page.locator('form', { has: reader.page.getByRole('textbox', { name: `Reply to ${writer.displayName}` }) });
  const answer = `Exactly, ${writer.displayName}, and nobody says it out loud.`;
  await reply.getByRole('textbox').fill(answer);
  await reply.getByRole('button', { name: 'Reply' }).click();
  await expect(reader.page.locator('[data-post]').getByText(answer).and(reader.page.locator('p'))).toBeVisible();
  await expect(reply).toHaveCount(0);
  await reader.close();
});

test('a draft survives a reload, and the writer can delete their post', async ({ page, context }) => {
  const person = newPerson('Draft');
  await signUp(context, person);
  await watchedUpTo(context, EPISODE.number);
  await page.goto(`${episodeUrl()}?sort=new`);
  const words = `A draft by ${person.handle} with a ||hidden detail|| in it.`;
  await page.getByRole('textbox', { name: 'Write a post' }).fill(words);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Write a post' })).toHaveValue(words);

  await page.getByRole('button', { name: 'Post', exact: true }).click();
  const post = page.locator('[data-post]').filter({ hasText: `A draft by ${person.handle}` });
  await expect(post.locator('.spoiler')).toContainText('hidden detail');
  await expect(page.getByRole('textbox', { name: 'Write a post' })).toHaveValue('');

  await post.getByRole('button', { name: 'More for this post' }).click();
  await page.getByRole('button', { name: 'Delete this post' }).click();
  await expect(page.getByText('Deleted by its author').first()).toBeVisible();
});

test('posts can never run code', async ({ page, context }) => {
  const person = newPerson('Script');
  await signUp(context, person);
  await watchedUpTo(context, EPISODE.number);
  await page.goto(`${episodeUrl()}?sort=new`);
  const marker = `code check ${person.handle}`;
  await page.getByRole('textbox', { name: 'Write a post' }).fill(`${marker} <img src=x onerror="window.hacked=1"><script>window.hacked=1</script> [x](javascript:window.hacked=1)`);
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(page.locator('[data-post]').filter({ hasText: marker })).toBeVisible();
  await page.reload();
  const post = page.locator('[data-post]').filter({ hasText: marker });
  await expect(post).toBeVisible();
  expect(await page.evaluate(() => (window as { hacked?: number }).hacked)).toBeUndefined();
  await expect(post.locator('img[src="x"], script, a[href^="javascript"]')).toHaveCount(0);
});

test('the keyboard moves between posts and starts a reply', async ({ page, context }) => {
  await signUp(context, newPerson('Keys'));
  await watchedUpTo(context, EPISODE.number);
  await page.goto(episodeUrl());
  await expect(page.locator('[data-post]').nth(1)).toBeVisible();
  await page.waitForTimeout(500);
  const ids = await page.locator('[data-post]').evaluateAll((els) => els.slice(0, 2).map((el) => el.id));
  await page.keyboard.press('j');
  await expect(page.locator(`#${ids[0]}`)).toBeFocused();
  await page.keyboard.press('j');
  await expect(page.locator(`#${ids[1]}`)).toBeFocused();
  await page.keyboard.press('k');
  await expect(page.locator(`#${ids[0]}`)).toBeFocused();
  await page.keyboard.press('r');
  const reply = page.getByRole('textbox', { name: /^Reply to/ });
  await expect(reply).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(reply).toHaveCount(0);
});
