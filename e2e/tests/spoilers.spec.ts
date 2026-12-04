import { EPISODE, episodeData, episodeUrl, expect, newPerson, signUp, test, watchedUpTo } from '../fixtures.ts';

test('a signed-out visitor sees the thread face down, and its posts are not in the page at all', async ({ page, context }) => {
  const { thread } = await episodeData(context);
  const posts = (await (await context.request.get(`/api/v1/threads/${thread.id}/posts?sort=top`)).json()) as { items: { body: string }[] };
  const line = posts.items[0]!.body.slice(0, 40);

  const html = await (await context.request.get(episodeUrl())).text();
  expect(html).not.toContain(line);
  await page.goto(episodeUrl());
  await expect(page.getByRole('heading', { name: `The ${EPISODE.code} thread is face down` })).toBeVisible();
  await expect(page.locator('[data-post]')).toHaveCount(0);

  await page.getByRole('link', { name: 'Turn it over' }).click();
  await expect(page.getByRole('heading', { name: `${EPISODE.code} thread` })).toBeVisible();
  await expect(page.locator('[data-post]').first()).toBeVisible();
  await expect(page).toHaveURL(/reveal=1/);
});

test('someone one episode behind gets no title, posts or overview, until they say they have seen it', async ({ page, context }) => {
  await signUp(context, newPerson('Behind'));
  await watchedUpTo(context, EPISODE.before.number);
  const { episode } = (await (await context.request.get(`/api/v1/pages/episode/${EPISODE.show}/${EPISODE.season}/${EPISODE.number}`)).json()) as { episode: { name: string } };

  await page.goto(episodeUrl());
  await expect(page.getByText(`You’re on ${EPISODE.before.code}, and this is ${EPISODE.code}`, { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).not.toContainText(episode.name);
  expect(await page.content()).not.toContain(episode.name);
  await expect(page.locator('section.overview')).toHaveCount(0);

  await page.getByRole('button', { name: `I’ve seen ${EPISODE.code}` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(episode.name);
  await expect(page.locator('[data-post]').first()).toBeVisible();
});

test('someone who has watched it sees everything straight away', async ({ page, context }) => {
  await signUp(context, newPerson('Current'));
  await watchedUpTo(context, EPISODE.number);
  await page.goto(episodeUrl());
  await expect(page.locator('[data-post]').first()).toBeVisible();
  await expect(page.locator('section.overview').first()).toBeVisible();
});

test('the season board leaves later titles out', async ({ page, context }) => {
  await signUp(context, newPerson('Board'));
  await watchedUpTo(context, EPISODE.before.number);
  const { episode } = (await (await context.request.get(`/api/v1/pages/episode/${EPISODE.show}/${EPISODE.season}/${EPISODE.number}`)).json()) as { episode: { name: string } };
  await page.goto(`/shows/${EPISODE.show}?season=${EPISODE.season}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await page.locator('main').innerText()).not.toContain(episode.name);
});
