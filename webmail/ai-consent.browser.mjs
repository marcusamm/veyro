import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';

const origin = 'https://webmail.test';
const callback = 'https://client.test/connected';
const owner = 'owner@example.test';
const csrf = 'fixture-csrf';
const second = 'a1'.repeat(16);
const secondaryOwner = 'second@example.test';
const assets = new Map([
  ['/ai', ['ai.html', 'text/html']], ['/ai/authorize', ['ai.html', 'text/html']],
  ['/theme.js', ['theme.js', 'text/javascript']], ['/theme.css', ['theme.css', 'text/css']],
  ['/ai.js', ['ai.js', 'text/javascript']], ['/ai.css', ['ai.css', 'text/css']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']], ['/manrope.woff2', ['manrope.woff2', 'font/woff2']],
]);
let browser;
before(async () => { browser = await chromium.launch({channel:process.env.WEBMAIL_BROWSER || undefined}); });
after(async () => { await browser?.close(); });

async function aiPage(t, {review, connections = [], multiple = false}) {
  const page = await browser.newPage({locale:'da-DK', timezoneId:'UTC'});
  const writes = [], origins = [], errors = [];
  t.after(async () => { await page.context().close(); assert.deepEqual(errors, []); });
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.href === callback) return route.fulfill({contentType:'text/html', body:'<p>Connected</p>'});
    assert.equal(url.origin, origin);
    const secondary = url.pathname.startsWith('/u/' + second + '/');
    const path = secondary ? url.pathname.slice(('/u/' + second).length) : url.pathname;
    const ownerEmail = secondary ? secondaryOwner : owner;
    const csrfToken = secondary ? 'other-csrf' : csrf;
    if (path === '/api/browser-accounts') return route.fulfill({json:{slots: multiple ? ['default', second] : ['default']}});
    const asset = assets.get(path);
    if (asset) {
      assert.equal(req.method(), 'GET');
      return route.fulfill({contentType:asset[1], body:await readFile(new URL('./assets/' + asset[0], import.meta.url))});
    }
    if (path === '/api/session') return route.fulfill({json:{email:ownerEmail, csrfToken}});
    if (path === '/api/ai/connections') return route.fulfill({json:{connections}});
    assert.equal(req.method(), 'POST');
    assert.equal(req.headers()['x-csrf-token'], csrfToken);
    const body = req.postDataJSON();
    if (path === '/api/ai/authorize') {
      if (body.action === 'review') return route.fulfill({json:{email:ownerEmail, provider:'Klient', callback, ...review}});
      origins.push(ownerEmail); writes.push(body);
      return route.fulfill({json:{redirect:callback}});
    }
    assert.equal(url.pathname, '/api/ai/revoke');
    writes.push(body);
    connections = connections.filter(item => item.id !== body.id);
    return route.fulfill({json:{ok:true}});
  });
  const path = review ? '/ai/authorize?' + new URLSearchParams({client_id:'fixture', scope:review.scopes.join(' ')}) : '/ai';
  await page.goto(origin + path);
  await page.locator(review ? '#consent' : '#links').waitFor();
  return {page, writes, origins};
}

test('renewable consent explains renewal and sends only the selected mail permission', async t => {
  const {page, writes} = await aiPage(t, {review:{renewable:true, scopes:['mail.read','mail.draft','offline_access']}});
  assert.match(await page.locator('#consent-duration').innerText(), /forny adgangen automatisk/i);
  assert.match(await page.locator('#consent-duration').innerText(), /afbryde forbindelsen/i);
  assert.equal(await page.getByRole('checkbox').count(), 2);
  assert.equal(await page.locator('#consent').getByText('offline_access').count(), 0);
  assert.ok(await page.locator('#mail-read').isChecked());
  assert.equal(await page.locator('#mail-draft').isChecked(), false);
  await page.locator('#mail-read').uncheck();
  await page.locator('#mail-draft').check();
  await page.getByRole('button', {name:'Tillad adgang'}).click();
  await page.waitForURL(callback);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].action, 'allow');
  assert.equal(writes[0].persistent, true);
  assert.deepEqual(writes[0].scopes, ['mail.draft']);
});

for (const [label, fields] of [['old origin', {hours:8}], ['code-only client', {renewable:false}]]) {
  test(label + ' discloses eight-hour access without authorizing renewal', async t => {
    const {page, writes} = await aiPage(t, {review:{scopes:['mail.read'], ...fields}});
    assert.match(await page.locator('#consent-duration').innerText(), /udløber efter otte timer/i);
    assert.equal(await page.getByRole('checkbox').count(), 1);
    await page.getByRole('button', {name:'Tillad adgang'}).click();
    await page.waitForURL(callback);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].persistent, false);
    assert.deepEqual(writes[0].scopes, ['mail.read']);
  });
}

test('connections distinguish expiry from renewal and disconnect only the chosen service', async t => {
  const expires = Date.UTC(2026, 11, 2, 17, 45) / 1000;
  const {page, writes} = await aiPage(t, {connections:[
    {id:'renewing', provider:'Udkastklient', scopes:['mail.draft','offline_access'], expires:null},
    {id:'temporary', provider:'Læseklient', scopes:['mail.read'], expires},
  ]});
  const recurring = page.locator('.connected').filter({hasText:'Udkastklient'});
  const temporary = page.locator('.connected').filter({hasText:'Læseklient'});
  assert.equal(await recurring.locator('small').innerText(), 'gem kladder · Fornyes automatisk');
  const date = await page.evaluate(ts => new Date(ts * 1000).toLocaleString('da-DK', {
    day:'numeric', month:'short', hour:'2-digit', minute:'2-digit',
  }), expires);
  assert.equal(await temporary.locator('small').innerText(), 'læs indbakken · Udløber ' + date);
  await recurring.getByRole('button', {name:'Afbryd'}).click();
  await recurring.waitFor({state:'detached'});
  assert.deepEqual(writes, [{id:'renewing'}]);
  assert.ok(await temporary.isVisible());
});

test('consent follows the chosen mailbox and retains the original authorization request', async t => {
  const {page, writes, origins} = await aiPage(t, {multiple:true, review:{renewable:true, scopes:['mail.read']}});
  const initialQuery = new URL(page.url()).search;
  await page.getByText('Vælg en anden postkasse').click();
  await page.getByRole('link', {name:secondaryOwner}).click();
  await page.getByText('Klient anmoder om adgang til ' + secondaryOwner + '.').waitFor();
  assert.equal(new URL(page.url()).pathname, '/u/' + second + '/ai/authorize');
  assert.equal(new URL(page.url()).search, initialQuery);
  assert.equal(await page.getByRole('link', {name:'Til indbakken'}).getAttribute('href'), origin + '/u/' + second + '/');
  await page.getByRole('button', {name:'Tillad adgang'}).click();
  await page.waitForURL(callback);
  assert.deepEqual(origins,[secondaryOwner]);
  assert.equal(writes[0].params.client_id,'fixture');
});
