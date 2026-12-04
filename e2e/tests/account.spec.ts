import { expect, newPerson, signUp, test } from '../fixtures.ts';

test('someone new signs up, signs out and signs back in', async ({ page }) => {
  const person = newPerson('New');
  await page.goto('/signup?next=%2Fshows');
  await page.getByLabel('Name', { exact: true }).fill(person.displayName);
  await page.getByLabel('Username').fill(person.handle);
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password').fill(person.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/shows');

  await page.getByRole('button', { name: 'Your account' }).click();
  await expect(page.getByText(`@${person.handle}`)).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in', exact: true }).first()).toBeVisible();

  await page.goto('/signin');
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password').fill(person.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Your account' })).toBeVisible();
});

test('a wrong password says so and stays put', async ({ page, context }) => {
  const person = newPerson('Wrong');
  await signUp(context, person);
  await context.clearCookies();
  await page.goto('/signin');
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password').fill(`${person.password}x`);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /\w/ })).toBeVisible();
  await expect(page).toHaveURL(/\/signin/);
});

test('a problem with one field is shown beside that field', async ({ page }) => {
  const person = newPerson('Field');
  await page.goto('/signup');
  await page.getByLabel('Name', { exact: true }).fill(person.displayName);
  await page.getByLabel('Username').fill('a!');
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password').fill(person.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('Username')).toHaveAttribute('aria-invalid', 'true');
});

for (const next of ['//evil.example', 'https://evil.example', '/\t/evil.example', '/\\evil.example']) {
  test(`a crafted sign-in link can't send people off the site (${JSON.stringify(next)})`, async ({ page, context, baseURL }) => {
    await signUp(context, newPerson('Redirect'));
    await page.goto(`/signin?next=${encodeURIComponent(next)}`);
    await page.waitForLoadState('load');
    expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin);
  });
}
