import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { ADMIN_EMAIL, login, seedCustomer, startStack } from './harness.mjs';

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

it.each([1280, 390])('viser kundepanelets menuskuffer og mørke tema ved %i px', async width => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 600, hasTouch: width < 600 });
  try {
    const page = await context.newPage();
    const nav = page.getByRole('navigation', { name: 'Hovedmenu', exact: true });
    const adminLinks = page.locator('a[href="/admin"]');
    await page.goto(stack.base + '/konto');
    expect(new URL(page.url()).pathname).toBe('/login');
    expect(await nav.count()).toBe(0);
    expect(await adminLinks.count()).toBe(0);
    const background = () => page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);
    const screenBackground = await background();
    expect(await page.locator('html').evaluate(html => getComputedStyle(html).colorScheme)).toBe('dark');
    await context.addCookies(cookies);
    await page.goto(stack.base + '/konto');
    const summaries = nav.locator('summary');
    const tools = summaries.filter({ hasText: 'Værktøjer' });
    const closedHeight = (await nav.boundingBox()).height;
    await tools.click();
    expect((await nav.boundingBox()).height).toBe(closedHeight);
    // Both rows of controls stay usable when the first row is open on mobile.
    const panel = await nav.locator('details[open] ul').boundingBox();
    const last = await summaries.last().boundingBox();
    expect(panel.y).toBeGreaterThanOrEqual(last.y + last.height - 1);
    await summaries.last().click();
    expect(await nav.locator('details[open] summary').allTextContents()).toEqual(['Support']);
    await tools.click();
    const saved = nav.getByRole('link', { name: 'Mine beregninger', exact: true });
    expect(await saved.getAttribute('href')).toBe('/logistik/mine/');
    await saved.press('Escape');
    expect(await nav.locator('details[open]').count()).toBe(0);
    expect(await tools.evaluate(el => document.activeElement === el)).toBe(true);
    await tools.click();
    await page.mouse.click(4, 4);
    expect(await nav.locator('details[open]').count()).toBe(0);

    for (const [path, area, name] of [
      ['/logistik/', 'Værktøjer', 'Logistikberegner'],
      ['/konto', 'Konto', 'Overblik'],
      ['/konto/plan', 'Økonomi', 'Skift plan'],
      ['/konto/fakturaer', 'Økonomi', 'Fakturaer og betaling'],
      ['/konto/henvendelser', 'Support', 'Ændringsønsker og support'],
    ]) {
      await summaries.filter({ hasText: area }).click();
      const box = await nav.locator('details[open] ul').boundingBox();
      expect(box).toBeTruthy();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await nav.getByRole('link', { name, exact: true }).click();
      expect(new URL(page.url()).pathname).toBe(path);
      expect((await nav.locator('summary[aria-current="location"]').textContent()).trim()).toBe(area);
      expect((await summaries.allTextContents()).map(text => text.trim())).toEqual(['Konto', 'Værktøjer', 'Økonomi', 'Support']);
      expect(await nav.locator('a[aria-current="page"]').getAttribute('href')).toBe(path);
      expect(await adminLinks.count()).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(await page.locator('html').evaluate(html => getComputedStyle(html).colorScheme)).toBe('dark');
      expect(await background()).toBe(screenBackground);
      if (path === '/logistik/') continue;
      expect(await page.locator('main .card, main .plan').first().evaluate(card => getComputedStyle(card).backgroundColor)).toBe(screenBackground);
    }
    await page.emulateMedia({ media: 'print' });
    expect(await background()).not.toBe(screenBackground);
    expect((await page.goto(stack.base + '/admin')).status()).toBe(403);
  } finally {
    await context.close();
  }
});

it('skifter mellem kunde- og adminskufferne for en bruger med begge roller', async () => {
  await seedCustomer(stack, { email: ADMIN_EMAIL, name: 'Testadmin', cus: 'cus_both', sub: 'sub_both', price: 'price_business_test' });
  const { client } = await login(stack, ADMIN_EMAIL);
  const customer = await client.get('/konto');
  expect(customer.html).toContain('href="/admin">Admin</a>');
  expect(customer.html).not.toContain('aria-label="Adminområder"');
  for (const path of ['/admin', '/admin/logistik', '/admin/bogfoering', '/admin/kasse']) {
    const page = await client.get(path);
    expect(page.status, path).toBe(200);
    expect(page.html, path).toContain('aria-label="Adminområder"');
    expect(page.html, path).toContain('href="/konto">Kundepanel</a>');
    expect(page.html, path).not.toContain('aria-label="Hovedmenu"');
  }
});
