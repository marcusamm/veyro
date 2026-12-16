// node aj-demo/verify.mjs
// AJ_DEMO_URL=https://aj.veyro.dk node aj-demo/verify.mjs
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';

const origin = (process.env.AJ_DEMO_URL ?? 'http://127.0.0.1:8798').replace(/\/$/, '');
assert.ok(['http://127.0.0.1:8798', 'https://aj.veyro.dk'].includes(origin), 'Only the AJ demo is allowed');
const plate = 'ZZ12345';

function weekday(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

async function submit(form) {
  await form.locator('[name=name]').fill('Demotester');
  await form.locator('[name=phone]').fill('12345678');
  await form.locator('button[type=submit], button:not([type])').last().click();
}

async function checkWidth(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'Only the car rail should scroll horizontally');
}

async function checkWorkshop(page) {
  const price = page.locator('#price-form');
  await page.locator('#hero-plate').fill(plate);
  await page.locator('#hero-form button').click();
  await price.waitFor();
  assert.equal((await price.locator('[name=plate]').inputValue()).replaceAll(' ', ''), plate);
  const shortcuts = page.locator('button[data-job]');
  assert.equal(await shortcuts.count(), 5);
  for (const button of await shortcuts.all()) {
    await page.locator('#trade-tab').click();
    await page.locator('#trade-form').waitFor();
    await button.click();
    await price.waitFor();
    assert.equal(await price.locator('[name=job]').inputValue(), await button.getAttribute('data-job'));
  }
  await submit(price);
  await page.locator('#price-status').filter({ hasText: /demo/i }).waitFor();
  await page.locator('#trade-tab').click();
  const trade = page.locator('#trade-form');
  await trade.locator('[name=plate]').fill(plate);
  await trade.locator('[name=km]').fill('95000');
  const condition = trade.locator('[name=condition]');
  for (const label of ['Meget pæn', 'Almindelig brug', 'Trænger til lidt']) {
    await condition.selectOption({ label });
  }
  await submit(trade);
  await page.locator('#trade-status').filter({ hasText: /demo/i }).waitFor();
  await checkWidth(page);
}

async function swipe(page, rail) {
  await rail.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const { x, y, width, height } = await rail.boundingBox();
  const session = await page.context().newCDPSession(page);
  try {
    for (let step = 0; step <= 12; step++) {
      await session.send('Input.dispatchTouchEvent', {
        type: step ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: x + width * (0.82 - 0.055 * step), y: y + height * 0.4 }],
      });
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => document.querySelector('#stock-rail').scrollLeft > 40);
  } finally {
    await session.detach();
  }
}

async function checkCars(page, engine, mobile) {
  const rail = page.locator('#stock-rail');
  const cards = rail.locator('article[data-car-id]:visible');
  await cards.first().waitFor();
  const stock = await cards.evaluateAll(nodes => nodes.map(n => ({ id: n.dataset.carId, text: n.querySelector('.facts').innerText })));
  assert.equal(new Set(stock.map(car => car.id)).size, stock.length);
  assert.equal(parseInt(await page.locator('.stock-count').innerText(), 10), stock.length);
  for (const [filter, match] of [['petrol', /benzin/i], ['green', /hybrid|\bel(?:bil)?\b/i], ['auto', /automat/i], ['all', /.*/]]) {
    await page.locator(`button[data-filter="${filter}"]`).click();
    const visible = await cards.evaluateAll(nodes => nodes.map(n => n.dataset.carId));
    assert.deepEqual(visible, stock.filter(car => match.test(car.text)).map(car => car.id), filter);
    assert.equal(await page.locator('#no-matches').isVisible(), !visible.length);
  }
  const canScroll = await rail.evaluate(el => el.scrollWidth > el.clientWidth + 1);
  if (mobile && stock.length > 1) assert.ok(canScroll, 'Mobile stock rail must be scrollable');
  if (canScroll) {
    if (mobile && engine === chromium) {
      await swipe(page, rail);
    } else if (!mobile) {
      await page.locator('#stock-next').click();
      await page.waitForFunction(() => document.querySelector('#stock-rail').scrollLeft > 40);
      await page.locator('#stock-prev').click();
      await page.waitForFunction(() => document.querySelector('#stock-rail').scrollLeft < 2);
    }
  }
  const card = cards.nth(stock.length > 1 ? 1 : 0);
  const id = await card.getAttribute('data-car-id');
  const title = (await card.locator('h3').innerText()).trim();
  await card.getByRole('button', { name: /Se bil$/i }).click();
  const dialog = page.locator('dialog#car-dialog');
  await dialog.waitFor();
  assert.equal(await dialog.getAttribute('data-car-id'), id);
  assert.ok((await dialog.locator('h2').first().innerText()).includes(title));
  if (await card.locator('img').count()) {
    const image = dialog.locator('#car-image');
    assert.ok((await image.getAttribute('src')).startsWith('/biler-til-salg/' + id + '/billeder/'));
    assert.ok(await image.evaluate(async el => { await el.decode(); return el.naturalWidth > 0; }));
  }
  await dialog.locator('#try-car').click();
  const drive = dialog.locator('#drive-form');
  await drive.locator('[name=date]').fill(weekday(4));
  const time = drive.locator('select[name=time]');
  const value = await time.evaluate(el => Array.from(el.options).find(o => o.value && !o.disabled)?.value);
  assert.ok(value, 'No time available for the test drive');
  await time.selectOption(value);
  await submit(drive);
  const receipt = page.locator('#drive-status').filter({ hasText: /demo/i });
  await receipt.waitFor();
  assert.ok((await receipt.innerText()).includes(title));
  await checkWidth(page);
  return { cars: stock.length, testDrive: id };
}

async function checkBooking(page) {
  await page.goto('/booking');
  await page.locator('.demo-booking .booking-preview').filter({ hasText: /demo/i }).waitFor();
  const root = page.locator('#booking-root');
  const first = root.locator('[data-service]').first();
  const service = await first.locator('strong').innerText();
  await first.click();
  const slots = root.locator('[data-slot]');
  for (const day of [weekday(4), weekday(9), weekday(14)]) {
    await root.locator('#booking-date').fill(day);
    await root.locator('#slot-results [data-slot], #slot-results .form-status').first().waitFor();
    if (await slots.count()) break;
  }
  await slots.first().click();
  await root.locator('#next-details').click();
  const details = root.locator('#details-form');
  await details.locator('[name=email]').fill('demo@example.test');
  await details.locator('[name=registration]').fill(plate);
  await submit(details);
  const summary = await root.locator('.booking-summary').innerText();
  assert.ok(summary.includes(service) && summary.includes(plate));
  await root.locator('#confirm-booking').filter({ hasText: /demo/i }).click();
  await root.locator('.booking-done').filter({ hasText: /ikke reserveret/i }).waitFor();
  await checkWidth(page);
}

for (const [engine, width, height] of [[chromium, 1440, 950], [chromium, 360, 800], [webkit, 390, 844]]) {
  const mobile = width < 600;
  const browser = await engine.launch();
  const errors = [];
  try {
    const context = await browser.newContext({
      baseURL: origin, viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
      locale: 'da-DK', timezoneId: 'Europe/Copenhagen', reducedMotion: 'reduce', serviceWorkers: 'block',
    });
    context.setDefaultTimeout(10000);
    await context.routeWebSocket('**/*', socket => { errors.push('WebSocket'); return socket.close(); });
    await context.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      const readSlots = url.pathname === '/demo/api/slots' && /^\?serviceId=\d+&date=\d{4}-\d{2}-\d{2}&staffId=\d*$/.test(url.search);
      if (request.method() !== 'GET' || url.origin !== origin || (url.search && !readSlots)) {
        errors.push('Blocked ' + request.method() + ' ' + url.origin + url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.on('pageerror', err => errors.push(err.message));
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('body').getAttribute('data-aj-demo'), 'true');
    assert.match((await page.locator('h1').innerText()).replace(/\s+/g,' '), /Autoværksted og gennemgåede biler i Slagelse\./i);
    assert.doesNotMatch(await page.locator('body').textContent(), /alle (?:bil)?mærker|fabriksgaranti bevares|vi servicerer efter fabrikkens forskrifter|godkendte dele|stempel i servicebogen|gmail\.com|syntjek/i);
    assert.ok(await page.locator('a[href="mailto:kontakt@ajauto-slagelse.dk"]').count());
    assert.ok(await page.locator('a[href="/booking"]').count());
    assert.ok(await page.locator('a[href="tel:+4560644143"]').count());
    assert.equal(await page.locator('a[href^="tel:"]:not([href="tel:+4560644143"])').count(), 0);
    await checkWidth(page);
    if (mobile) {
      const toggle = page.locator('#nav-toggle');
      await toggle.tap();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      await toggle.tap();
    }
    await checkWorkshop(page);
    const result = await checkCars(page, engine, mobile);
    await checkBooking(page);
    console.log(engine.name(), width, result, 'Workshop, trade-in and demo booking completed');
  } finally {
    await browser.close();
    assert.deepEqual(errors, [], 'Client errors or unexpected traffic');
  }
}
