import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, webcrypto } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { chromium, devices, webkit } from 'playwright';

const account = {email:'employee@example.test', password:'fixture-password'};
const assets = new Map(await Promise.all(Object.entries({
  '/': ['inbox.html', 'text/html; charset=utf-8'],
  '/theme.css': ['theme.css', 'text/css'],
  '/theme.js': ['theme.js', 'text/javascript'],
  '/mail-notifications.js': ['mail-notifications.js', 'text/javascript'],
  '/organizer.js': ['organizer.js', 'text/javascript'],
  '/device-login.js': ['device-login.js', 'text/javascript'],
  '/inbox.js': ['inbox.js', 'text/javascript'],
  '/inbox.css': ['inbox.css', 'text/css'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  '/manrope.woff2': ['manrope.woff2', 'font/woff2'],
}).map(async ([path, [file, mime]]) =>
  [path, {mime, body:await readFile(new URL('./assets/' + file, import.meta.url))}])));

async function listen(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

for (const [engine, device] of [[chromium, 'Pixel 7'], [webkit, 'iPhone 13']]) {
  test('mobile login supplies its own Origin and never follows an external redirect in ' + engine.name(), async t => {
    const browser = await engine.launch(engine === chromium ? {channel:process.env.WEBMAIL_BROWSER} : {});
    t.after(() => browser.close());
    const context = await browser.newContext(devices[device]);
    const page = await context.newPage();
    const forwarded = [], logins = [], sessionReads = [];
    const otherOrigin = await listen(t, (req, res) => {
      forwarded.push(req.url);
      res.writeHead(200).end();
    });

    let redirect = false;
    const origin = await listen(t, async (req, res) => {
      const path = req.url.split('?')[0];
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cache-Control', 'no-store');
      if (assets.has(path)) {
        const {mime, body} = assets.get(path);
        res.writeHead(200, {'Content-Type':mime}).end(body);
        return;
      }
      const json = (status, value) => res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(value));
      if (path === '/api/session') {
        sessionReads.push(req.headers.referer);
        return json(401, {error:'Log ind for at fortsætte.'});
      }
      if (path === '/api/login' && req.method === 'POST') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        logins.push({headers:req.headers, body:JSON.parse(Buffer.concat(chunks).toString())});
        // Like the Worker, compare the on-the-wire Origin to the exact site origin.
        if (req.headers.origin !== origin) return json(403, {error:'Ugyldig oprindelse.'});
        if (redirect) return res.writeHead(307, {Location:otherOrigin + '/unexpected'}).end();
        return json(200, {email:account.email, csrfToken:'fixture-csrf'});
      }
      if (path === '/api/folders') return json(200, {folders:[]});
      if (path === '/api/logout') return json(200, {ok:true});
      return json(404, {});
    });

    async function submitLogin(remember = false) {
      await page.goto(origin + '/?private-test-query=1');
      await page.getByLabel('E-mailadresse', {exact:true}).fill(account.email);
      await page.getByLabel('Adgangskode', {exact:true}).fill(account.password);
      const choice = page.getByRole('checkbox', {name:'Forbliv logget ind'});
      assert.equal(await choice.isChecked(), false, 'remembering the browser requires an explicit choice');
      if (remember) {
        await choice.focus();
        await page.keyboard.press('Space');
        assert.equal(await choice.isChecked(), true, 'the option works with the keyboard');
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'login fits the mobile viewport');
      await page.getByRole('button', {name:'Log ind', exact:true}).click();
    }
    await submitLogin();
    await page.locator('#workspace:not([hidden]), #login-error:not([hidden])').waitFor();
    assert.equal(logins.length, 1);
    const [{headers, body}] = logins;
    assert.equal(headers.origin, origin, 'Origin received from ' + engine.name());
    assert.deepEqual(body, {...account, rememberMe:false});
    assert.ok([undefined, origin, origin + '/'].includes(headers.referer), 'the page query stays private');
    assert.deepEqual(sessionReads, [undefined], 'GET uses the document’s no-referrer policy');
    assert.ok(await page.locator('#workspace').isVisible());

    await submitLogin(true);
    await page.locator('#workspace:not([hidden])').waitFor();
    assert.deepEqual(logins[1].body, {...account, rememberMe:true});
    assert.equal(await page.locator('#password').inputValue(), '', 'the password is cleared after login');
    assert.deepEqual(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)]), [[],[]], 'credentials are not stored in browser storage');
    await page.locator('#account-toggle').click();
    await page.getByRole('button', {name:'Log ud', exact:true}).click();
    await page.locator('#login:not([hidden])').waitFor();
    assert.equal(await page.getByRole('checkbox', {name:'Forbliv logget ind'}).isChecked(), false, 'logout resets the option for the next person');

    redirect = true;
    await submitLogin();
    await page.locator('#login-error').waitFor();
    assert.equal(logins.length, 3);
    assert.equal(await page.locator('#workspace').isVisible(), false);
    assert.deepEqual(forwarded, [], 'the second origin received no request');
  });
}

test('installed desktop login restores its mailbox across browser processes and forgets it on logout', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'veyro-test-desktop-login-'));
  let context, key, challenge, connected = false, logins = 0, proofs = 0;
  t.after(async () => { await context?.close(); await rm(directory, {force:true, recursive:true}); });
  const grant = 'a'.repeat(64), info = {email:account.email, csrfToken:'device-test-csrf'};
  const origin = await listen(t, async (req, res) => {
    const path = req.url.split('?')[0];
    const asset = assets.get(path);
    if (asset) return res.writeHead(200, {'Content-Type':asset.mime}).end(asset.body);
    const json = (status, data) => res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(data));
    if (path === '/api/session') return json(connected ? 200 : 401, connected ? info : {});
    if (path === '/api/logout') { connected = false; key = null; return json(200, {ok:true}); }
    if (path === '/api/folders') return json(200, {folders:[]});
    if (path !== '/api/login') return json(404, {});
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body.password === account.password && body.email === account.email) {
      key = await webcrypto.subtle.importKey('raw', Buffer.from(body.devicePublicKey, 'base64url'),
        {name:'ECDSA',namedCurve:'P-256'}, false, ['verify']);
      logins++; connected = true;
      return json(200, {...info, deviceId:grant});
    }
    if (!key || body.deviceId !== grant) return json(401, {});
    if (!body.signature) { challenge = randomBytes(32).toString('base64url'); return json(200, {challenge}); }
    const verified = challenge === body.challenge && await webcrypto.subtle.verify({name:'ECDSA', hash:'SHA-256'},
      key, Buffer.from(body.signature, 'base64url'), Buffer.from('Veyro Mail device login v1:' + challenge));
    challenge = null;
    if (!verified) return json(401, {});
    proofs++; connected = true;
    return json(200, info);
  });
  async function launch() {
    context = await chromium.launchPersistentContext(directory, {channel:process.env.WEBMAIL_BROWSER, userAgent:'VeyroMailDesktop/0.1.0'});
    const page = await context.newPage();
    await page.goto(origin);
    return page;
  }
  let page = await launch();
  await page.locator('#login:not([hidden])').waitFor();
  assert.ok(await page.locator('#remember-me').isChecked());
  assert.match(await page.locator('#remember-hint').textContent(), /indtil du logger ud/);
  await page.locator('#email').fill(account.email);
  await page.locator('#password').fill(account.password);
  await page.locator('#login-submit').click();
  await page.locator('#workspace:not([hidden])').waitFor();
  await context.close(); context = null; connected = false;
  page = await launch();
  await page.locator('#workspace:not([hidden])').waitFor();
  assert.equal(logins, 1); assert.equal(proofs, 1);
  assert.equal(await page.evaluate(() => window.createDesktopMailLogin('/u/' + 'a'.repeat(32) + '/').restore()), null);
  await page.locator('#account-toggle').click();
  await page.locator('#sign-out').click();
  await page.locator('#login:not([hidden])').waitFor();
  await page.reload();
  await page.locator('#login:not([hidden])').waitFor();
  assert.equal(await page.evaluate(() => window.createDesktopMailLogin('/').restore()), null);
  assert.equal(logins, 1); assert.equal(proofs, 1);
});

test('locked desktop key storage allows an ordinary sign-in without retaining credentials', async t => {
  const browser = await chromium.launch({channel:process.env.WEBMAIL_BROWSER});
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:'VeyroMailDesktop/0.1.0'});
  await page.addInitScript(() => { indexedDB.open = () => { throw new DOMException('Locked', 'SecurityError'); }; });
  const logins = [];
  const origin = await listen(t, async (req, res) => {
    const path = req.url.split('?')[0];
    const asset = assets.get(path);
    if (asset) return res.writeHead(200, {'Content-Type':asset.mime}).end(asset.body);
    if (path === '/api/login') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      logins.push(JSON.parse(Buffer.concat(chunks).toString()));
      return res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({email:account.email,csrfToken:'test'}));
    }
    if (path === '/api/folders') return res.writeHead(200, {'Content-Type':'application/json'}).end('{"folders":[]}');
    res.writeHead(401, {'Content-Type':'application/json'}).end('{}');
  });
  await page.goto(origin);
  await page.locator('#login:not([hidden])').waitFor();
  await page.locator('#email').fill(account.email);
  await page.locator('#password').fill(account.password);
  await page.locator('#login-submit').click();
  await page.locator('#login-error:not([hidden])').waitFor();
  assert.match(await page.locator('#login-error').textContent(), /Fjern markeringen/);
  await page.locator('#remember-me').uncheck();
  await page.locator('#login-submit').click();
  await page.locator('#workspace:not([hidden])').waitFor();
  assert.deepEqual(logins, [account]);
  assert.equal(await page.evaluate(() => localStorage.getItem('veyro-mail-device-disabled:/')), '1');
});
