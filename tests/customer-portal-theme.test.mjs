import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { login, seedCustomer, startStack } from './harness.mjs';

let stack;
let browser;
let cookies;

beforeAll(async () => {
  stack = await startStack();
  const email = 'portal-test@example.test';
  await seedCustomer(stack, { email, name: 'Testkunde', cus: 'cus_portal', sub: 'sub_portal', price: 'price_business_test' });
  const { client } = await login(stack, email);
  cookies = [...client.cookies].map(([name, value]) => ({ name, value, url: stack.base }));
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await stack?.stop();
});

it.each([1280, 390])('viser samme mørke kundepanel fra login til support ved %i px', async width => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 600, hasTouch: width < 600 });
  try {
    const page = await context.newPage();
    await page.goto(stack.base + '/konto');
    expect(new URL(page.url()).pathname).toBe('/login');
    const background = () => page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);
    const screenBackground = await background();
    expect(await page.locator('html').evaluate(html => getComputedStyle(html).colorScheme)).toBe('dark');
    await context.addCookies(cookies);
    await page.goto(stack.base + '/konto');
    const nav = page.getByRole('navigation', { name: 'Hovedmenu' });
    for (const [path, name] of [
      ['/konto', 'Overblik'],
      ['/konto/plan', 'Skift plan'],
      ['/konto/fakturaer', 'Fakturaer og betaling'],
      ['/konto/henvendelser', 'Ændringsønsker og support'],
    ]) {
      await nav.getByRole('link', { name, exact: true }).click();
      expect(new URL(page.url()).pathname).toBe(path);
      expect(await nav.locator('[aria-current="page"]').getAttribute('href')).toBe(path);
      expect(await page.locator('html').evaluate(html => getComputedStyle(html).colorScheme)).toBe('dark');
      expect(await background()).toBe(screenBackground);
      expect(await page.locator('main .card, main .plan').first().evaluate(card => getComputedStyle(card).backgroundColor)).toBe(screenBackground);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    expect(await nav.getByRole('link', { name: 'Admin', exact: true }).count()).toBe(0);
    await page.emulateMedia({ media: 'print' });
    expect(await background()).not.toBe(screenBackground);
    expect((await page.goto(stack.base + '/admin')).status()).toBe(403);
  } finally {
    await context.close();
  }
});
