import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { ADMIN_EMAIL, login, startStack } from './harness.mjs';

const categories = {
  Hjemmeside: ['Redigér hjemmeside', 'Besøgende', 'Statistik for besøg og salg'],
  'Salg og kunder': ['Kundeemner', 'Forespørgsler', 'Tilbud', 'Kunder', 'Henvendelser', 'Aftaler'],
  Økonomi: ['Fakturaer', 'Abonnementer'],
  Testmappe: ['Bogføring', 'Kasse', 'Logistik'],
};
let stack;
let browser;
let cookies;

beforeAll(async () => {
  stack = await startStack();
  const { client } = await login(stack, ADMIN_EMAIL);
  cookies = [...client.cookies].map(([name, value]) => ({ name, value, url: stack.base }));
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await stack?.stop();
});

async function checkNav(page, activeCategory) {
  const nav = page.getByRole('navigation', { name: 'Adminområder', exact: true });
  const controls = nav.locator('summary');
  expect((await controls.allTextContents()).map(text => text.trim())).toEqual(Object.keys(categories));
  expect((await nav.locator('summary[aria-current="location"]').textContent()).trim()).toBe(activeCategory);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width + 1);
  for (const control of await controls.all()) {
    const box = await control.boundingBox();
    expect(box).toBeTruthy();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width + 1);
  }
  return nav;
}

async function navigate(nav, category, label) {
  await nav.locator('summary').filter({ hasText: category }).click();
  await nav.getByRole('link', { name: label, exact: true }).click();
}

it.each([1280, 390])('skifter adminområde direkte mellem arbejdssider ved %i px', async width => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 600, hasTouch: width < 600 });
  try {
    await context.addCookies(cookies);
    const page = await context.newPage();
    const response = await page.goto(stack.base + '/admin/kundeemner');
    expect(response.status()).toBe(200);
    const nav = await checkNav(page, 'Salg og kunder');
    await navigate(nav, 'Testmappe', 'Kasse');
    expect(new URL(page.url()).pathname).toBe('/admin/kasse');
    expect(await page.locator('[data-pos]').isVisible()).toBe(true);
    await checkNav(page, 'Testmappe');
    await navigate(nav, 'Økonomi', 'Fakturaer');
    expect(new URL(page.url()).pathname).toBe('/admin/fakturaer');
    await checkNav(page, 'Økonomi');
    await navigate(nav, 'Salg og kunder', 'Aftaler');
    expect(new URL(page.url()).pathname).toBe('/admin/aftaler');
    await checkNav(page, 'Salg og kunder');
    await page.locator('header a[href="/admin"]').first().click();
    expect(new URL(page.url()).pathname).toBe('/admin');
    const overview = page.getByRole('navigation', { name: 'Arbejdsområder', exact: true });
    expect(await overview.getByRole('heading').allTextContents()).toEqual(Object.keys(categories));
    for (const [area, destinations] of Object.entries(categories)) {
      const group = overview.locator('section').filter({ has: page.getByRole('heading', { name: area, exact: true }) });
      expect(await group.getByRole('link').allTextContents()).toEqual(destinations);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  } finally {
    await context.close();
  }
});

it('bevarer det aktive område på en redigeringsside og en manglende detaljeside', async () => {
  const context = await browser.newContext();
  try {
    await context.addCookies(cookies);
    const page = await context.newPage();
    for (const [path, status, area] of [
      ['/admin/hjemmeside/sider/ny', 200, 'Hjemmeside'],
      ['/admin/tilbud/999999', 404, 'Salg og kunder'],
    ]) {
      expect((await page.goto(stack.base + path)).status()).toBe(status);
      await checkNav(page, area);
    }
  } finally {
    await context.close();
  }
});
