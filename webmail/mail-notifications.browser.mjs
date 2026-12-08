import assert from 'node:assert/strict';
import {createECDH, createHash} from 'node:crypto';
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
    delete window.PushManager; // Browser supports foreground alerts only.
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

test('a background push wakes a worker without windows and a click opens its mailbox on the tap', async () => {
  const source = await readFile(new URL('./assets/notification-worker.js', import.meta.url), 'utf8');
  const handlers = {}, alerts = [], opened = [], origin = 'https://mail.example.test';
  const self = {location:{origin}, addEventListener:(name, fn) => {handlers[name] = fn;},
    registration:{showNotification:async (title, options) => alerts.push({title, ...options})},
    clients:{openWindow:url => {opened.push(url); return Promise.resolve(null);}}};
  runInNewContext(source, {self, URL});
  const mailbox = '/u/' + 'a'.repeat(32) + '/';
  const tag = 'veyro-mail-notifications-' + createHash('sha256').update(mailbox + '\none@example.test').digest('hex');
  let done;
  for (const data of [{mailbox,tag,subject:'Private subject',from:'private@example.test'}, {mailbox:'//outside.example',tag}, {}]) {
    handlers.push({data:{json:() => data}, waitUntil:promise => { done = promise; }});
    await done;
    const alert = alerts.at(-1);
    handlers.notificationclick({notification:{...alert,close() {}}, waitUntil:promise => {done = promise;}});
    assert.equal(opened.length, 1, 'a valid click opens synchronously; malformed payloads cannot navigate');
  }
  assert.equal(alerts.length, 3, 'every push is user-visible on the lock screen');
  assert.equal(alerts[0].tag, tag);
  assert.doesNotMatch(JSON.stringify(alerts), /Private subject|private@|one@|outside/);
  assert.deepEqual(opened, [origin + mailbox + '?open=inbox#notification=' + tag]);
});

test('background alerts are enabled on a tap, disabled per mailbox, and opened only for their recipient', async t => {
  const key = createECDH('prime256v1').generateKeys().toString('base64url');
  const endpoint = 'https://push.example.test/device';
  const second = '/e/' + 'b'.repeat(32) + '/';
  let email = 'one@example.test', subscriptionWrites = 0, rejectSubscribe = true, rejectRemoval = false, uid = 1;
  const enrolled = new Set(), apiErrors = [];
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const match = /^(\/(?:[ue]\/[0-9a-f]{32}\/)?)(?:api\/(.+))?$/.exec(path);
    const mailbox = match?.[1], api = match?.[2];
    if (api) {
      const csrf = 'csrf-' + mailbox;
      let status = 200, json = {};
      if (api === 'session') json = {email:mailbox === '/' ? email : 'two@example.test', csrfToken:csrf, external:mailbox === second};
      if (api === 'folders') json = {folders:[{id:'a',name:'INBOX',role:'inbox'}]};
      if (api === 'messages') json = {messages:[{id:'1.' + uid,from:'Fixture',unread:true,subject:'fixture'}]};
      if (api === 'push') json = {publicKey:key};
      if (api.startsWith('push/')) {
        const parts = [];
        for await (const part of req) parts.push(part);
        const body = JSON.parse(Buffer.concat(parts));
        if (req.method !== 'POST' || req.headers['x-csrf-token'] !== csrf || body.mailbox !== mailbox) apiErrors.push(api);
        if (api === 'push/subscribe') {
          if (body.subscription.endpoint !== endpoint) apiErrors.push('endpoint');
          if (rejectSubscribe) status = 503;
          else { enrolled.add(mailbox); subscriptionWrites++; }
        } else {
          if (body.endpoint !== endpoint) apiErrors.push('endpoint');
          if (api === 'push/unsubscribe') {
            if (rejectRemoval) status = 503; else enrolled.delete(mailbox);
          }
        }
        json = {subscribed:enrolled.has(mailbox)};
      }
      return res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(json));
    }
    const file = mailbox ? 'inbox.html' : path.slice(1);
    if (!/^[\w-]+\.(?:html|js|css|woff2|svg|png)$/.test(file)) return res.writeHead(404).end();
    const mime = {html:'text/html', js:'text/javascript', css:'text/css', woff2:'font/woff2', svg:'image/svg+xml', png:'image/png'};
    try {const contents = await readFile(new URL('./assets/' + file, import.meta.url)); res.writeHead(200, {'Content-Type':mime[file.split('.').pop()]}).end(contents);}
    catch { res.writeHead(404).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await chromium.launch({channel:process.env.WEBMAIL_BROWSER});
  t.after(() => browser.close());
  const context = await browser.newContext();
  const origin = 'http://127.0.0.1:' + server.address().port;
  const tag = 'veyro-mail-notifications-' + createHash('sha256').update('/\none@example.test').digest('hex');
  await context.addInitScript(({endpoint,tag}) => {
    // Migrate the original foreground-only opt-in for the first mailbox.
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem(tag,'on');
      sessionStorage.setItem('seeded','1');
    }
    window.localAlerts = [];
    Object.defineProperty(Notification,'permission',{get:() => window.blocked ? 'denied' : 'granted'});
    Object.defineProperty(ServiceWorkerRegistration.prototype,'pushManager',{get() {
      const json = {endpoint,keys:{auth:'a',p256dh:'b'}};
      const subscription = {...json, toJSON:() => json};
      return {getSubscription:async () => localStorage.getItem('fixture-device') ? subscription : null,
        subscribe:async options => {
          if (!navigator.userActivation.isActive || options.applicationServerKey?.length !== 65 || !options.userVisibleOnly)
            throw Error('Subscribe must run during a tap with the VAPID public key.');
          if (window.denyPrompt) {window.blocked = true; throw Error('Not allowed');}
          localStorage.setItem('fixture-device','yes');
          return subscription;
        }};
    }});
    ServiceWorkerRegistration.prototype.showNotification = async (...args) => {window.localAlerts.push(args);};
  }, {endpoint,tag});
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  async function settings() {
    await page.locator('#account-toggle').click();
    await page.locator('#account [data-mail-settings]').click();
  }
  await page.goto(origin);
  await settings();
  await page.getByText('Du får besked om nye mails, mens denne postkasse er åben.').waitFor();
  assert.equal(enrolled.size,0);
  const toggle = page.locator('#notification-toggle');
  await toggle.click();
  await page.getByText('Notifikationer blev ikke aktiveret.',{exact:false}).waitFor();
  rejectSubscribe = false;
  await toggle.click();
  await page.getByText('Du får besked om nye mails, også når appen er lukket',{exact:false}).waitFor();
  assert.deepEqual([...enrolled],['/']);
  await page.locator('#mail-settings').getByRole('button', {name:'Luk',exact:true}).click();
  uid++;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.locator('.message-row[data-id="1.2"]').waitFor();
  assert.equal(await page.evaluate(() => localAlerts.length),0, 'push replaces foreground alerts for new mail');
  enrolled.delete('/'); // Server session renewed, browser still remembers this device consent.
  await page.reload();
  await settings();
  await page.getByText('Du får besked om nye mails, også når appen er lukket',{exact:false}).waitFor();
  await page.goto(origin + second);
  await page.locator('#notification-enable').click();
  await toggle.click();
  await page.getByText('Du får besked om nye mails, også når appen er lukket',{exact:false}).waitFor();
  assert.deepEqual([...enrolled], ['/',second]);
  rejectRemoval = true;
  await toggle.click();
  await page.getByText('Afmeldingen kunne ikke bekræftes.',{exact:false}).waitFor();
  rejectRemoval = false;
  await page.reload(); // A pending removal must be retried, never rebound.
  await settings();
  await page.getByText('Få besked på denne enhed, også når Veyro Mail er lukket.',{exact:false}).waitFor();
  assert.deepEqual([...enrolled],['/']);
  assert.equal(subscriptionWrites,3);
  assert.deepEqual(apiErrors,[]);
  await page.goto(origin + '/?open=inbox#notification=' + tag);
  await page.locator('.message-row').waitFor();
  assert.equal(page.url(),origin + '/');
  email = 'replacement@example.test';
  await page.goto(origin + '/?open=inbox#notification=' + tag);
  await page.getByText('Denne notifikation tilhører en anden postkasse.',{exact:false}).waitFor();
  assert.equal(await page.locator('#workspace').isVisible(),false);
  await page.goto(origin);
  await page.evaluate(() => {window.denyPrompt = true; localStorage.removeItem('fixture-device');});
  await page.locator('#notification-enable').click();
  await toggle.click();
  await page.getByText('Notifikationer er blokeret.',{exact:false}).waitFor();
  assert.equal(await toggle.isVisible(),false);
  assert.equal(subscriptionWrites,3);
  assert.deepEqual(errors,[]);
});
