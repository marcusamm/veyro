import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {chromium} from 'playwright';

test('inbox notifications require a remembered per-mailbox choice and only announce new unread arrivals', async t => {
  const box = {email:'one@example.test', validity:1, uids:[10]};
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path.startsWith('/api/')) {
      const session = {email:box.email, csrfToken:'fixture-' + box.email};
      const data = {
        session, folders:{folders:[{id:'SU5CT1g', name:'INBOX', role:'inbox'}]}, labels:{labels:[]},
        messages:{messages:box.uids.map(uid => ({id:box.validity + '.' + uid, folder:'SU5CT1g',
          from:'private@example.test', subject:'Secret subject', unread:uid !== 13}))},
      };
      res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(data[path.slice(5)] || {}));
      return;
    }
    const file = path === '/' ? 'inbox.html' : path.slice(1);
    if (!/^[\w-]+\.(?:html|js|css|woff2|svg|png)$/.test(file)) return res.writeHead(404).end();
    const mime = {html:'text/html', js:'text/javascript', css:'text/css', woff2:'font/woff2', svg:'image/svg+xml', png:'image/png'};
    try { res.writeHead(200, {'Content-Type':mime[file.split('.').pop()]}).end(await readFile(new URL('./assets/' + file, import.meta.url))); }
    catch { res.end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await chromium.launch({channel:process.env.WEBMAIL_BROWSER});
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  // Exercise an actual service-worker registration without displaying alerts on the test machine.
  await page.addInitScript(() => {
    let permission = 'default';
    window.permissionCalls = 0;
    window.alerts = [];
    Object.defineProperty(Notification, 'permission', {get:() => permission});
    Notification.requestPermission = async () => {
      if (!navigator.userActivation.isActive) throw Error('missing user gesture');
      window.permissionCalls++;
      return permission = window.rejectPermission ? 'denied' : 'granted';
    };
    ServiceWorkerRegistration.prototype.showNotification = async function (title, options) {
      window.alerts.push({title, options, worker:this.active?.scriptURL});
    };
  });

  await page.goto('http://127.0.0.1:' + server.address().port);
  const offer = page.locator('#notification-offer');
  await offer.waitFor();
  assert.equal(await page.evaluate(() => permissionCalls), 0);
  await page.getByRole('button', {name:'Nej tak'}).click();
  await page.reload();
  await page.locator('.message-row').waitFor();
  await page.waitForFunction(() => !document.getElementById('notification-toggle').disabled);
  assert.equal(await offer.isVisible(), false);
  await page.locator('#account-toggle').click();
  await page.locator('#workspace [data-mail-settings], #account [data-mail-settings]').first().click();
  await page.locator('#notification-toggle').click();
  await page.waitForFunction(() => permissionCalls === 1);
  await page.locator('#mail-settings').getByRole('button', {name:'Luk',exact:true}).click();
  await page.evaluate(() => navigator.serviceWorker.ready);
  const refresh = async expectedCount => {
    const response = page.waitForResponse(resp => new URL(resp.url()).pathname === '/api/messages');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await response;
    await page.waitForFunction(n => document.querySelectorAll('.message-row').length === n, expectedCount);
  };
  await refresh(1);
  assert.equal(await page.evaluate(() => alerts.length), 0, 'pre-existing unread mail is baseline only');
  box.uids = [11,10];
  await refresh(2);
  await page.waitForFunction(() => alerts.length === 1);
  const [delivery] = await page.evaluate(() => alerts);
  assert.match(delivery.worker, /\/notification-worker\.js$/);
  assert.equal(delivery.options.data.mailbox, '/');
  assert.doesNotMatch(JSON.stringify(delivery), /private@|one@|Secret subject/);
  box.uids = [13,11,10]; // Already read in another client.
  await refresh(3);
  assert.equal(await page.evaluate(() => alerts.length), 1);
  box.validity = 2;
  box.uids = [24,23,22,21];
  await refresh(4);
  assert.equal(await page.evaluate(() => alerts.length), 1, 'a rebuilt IMAP folder is a fresh baseline');
  box.email = 'two@example.test'; // Account switch while this old tab is still polling.
  box.uids.unshift(25);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.locator('#gate').waitFor();
  assert.equal(await page.evaluate(() => alerts.length), 1);
  await page.reload();
  await offer.waitFor();
  assert.equal(await page.evaluate(() => permissionCalls), 0);
  await page.evaluate(() => {window.rejectPermission = true;});
  await page.locator('#notification-enable').click();
  await page.locator('#account-toggle').click();
  await page.locator('#account [data-mail-settings]').click();
  await page.getByText('Notifikationer er blokeret.', {exact:false}).waitFor();
  assert.equal(await page.locator('#notification-toggle').isVisible(), false);
  await page.reload();
  await page.waitForFunction(() => !document.getElementById('notification-toggle').disabled);
  assert.equal(await offer.isVisible(), false);
  assert.equal(await page.evaluate(() => permissionCalls), 0);
  assert.deepEqual(errors, []);
});

test('a notification click targets only its same-origin mailbox', async () => {
  const source = await readFile(new URL('./assets/notification-worker.js', import.meta.url), 'utf8');
  let clicked;
  const opened = [], focused = [], origin = 'https://mail.example.test', box = '/u/' + 'a'.repeat(32) + '/';
  const self = {location:{origin}, addEventListener:(name, fn) => {if (name === 'notificationclick') clicked = fn;},
    clients:{matchAll:async () => [{url:origin + box + '?from=app', focus:() => focused.push(box)}],
      openWindow:url => opened.push(url)}};
  const email = 'one@example.test';
  const visited = [];
  runInNewContext(source, {self, URL, crypto:webcrypto, TextEncoder, fetch:async url => {
    visited.push(url.href);
    return Response.json({email});
  }});
  async function click(mailbox, owner = email) {
    let completion;
    const tag = 'veyro-mail-notifications-' + createHash('sha256').update(mailbox + '\n' + owner).digest('hex');
    clicked({notification:{close() {}, data:{mailbox}, tag}, waitUntil:promise => {completion = promise;}});
    await completion;
  }
  await click(box);
  await click('/e/' + 'b'.repeat(32) + '/');
  await click('https://outside.example/');
  await click('//outside.example/');
  await click('/', 'someone-else@example.test');
  assert.deepEqual(focused, [box]);
  assert.deepEqual(opened, [origin + '/e/' + 'b'.repeat(32) + '/']);
  assert.deepEqual(visited, [origin + box + 'api/session', opened[0] + 'api/session', origin + '/api/session']);
});
