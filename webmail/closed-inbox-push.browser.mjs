import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {chromium} from 'playwright';

test('a browser push displays a private notification with all mailbox windows closed', {timeout:20_000}, async t => {
  const script = await readFile(new URL('./assets/notification-worker.js', import.meta.url));
  const icon = await readFile(new URL('./assets/mail-icon-192.png', import.meta.url));
  const server = createServer((req, res) => {
    if (req.url === '/notification-worker.js') return res.writeHead(200, {'Content-Type':'text/javascript'}).end(script);
    if (req.url === '/mail-icon-192.png') return res.writeHead(200, {'Content-Type':'image/png'}).end(icon);
    res.writeHead(200, {'Content-Type':'text/html'}).end('<title>Postkasse til test</title>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({channel:process.env.WEBMAIL_BROWSER || 'chromium'});
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.grantPermissions(['notifications'], {origin});
  const mailboxPage = await context.newPage();
  const cdp = await context.newCDPSession(mailboxPage);
  const registration = new Promise(resolve => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({registrations}) => {
      const match = registrations.find(r => r.scopeURL === origin + '/' && !r.isDeleted);
      if (match) resolve(match.registrationId);
    });
  });
  await cdp.send('ServiceWorker.enable');
  await mailboxPage.goto(origin);
  await mailboxPage.evaluate(async () => {
    await navigator.serviceWorker.register('/notification-worker.js');
    await navigator.serviceWorker.ready;
  });
  const registrationId = await registration;
  // A separate blank tab drives DevTools. No tab under the app origin receives the event.
  const blank = await context.newPage();
  const driver = await context.newCDPSession(blank);
  await driver.send('ServiceWorker.enable');
  await mailboxPage.close();
  const worker = context.serviceWorkers()[0];
  assert.equal(await worker.evaluate(async () => (await clients.matchAll({type:'window', includeUncontrolled:true})).length), 0);
  const mailbox = '/u/' + 'a'.repeat(32) + '/';
  const tag = 'veyro-mail-notifications-' + 'b'.repeat(64);
  await driver.send('ServiceWorker.deliverPushMessage', {origin, registrationId, data:JSON.stringify({mailbox,tag})});
  const notifications = await worker.evaluate(async tag => {
    for (let i = 0; i < 80; i++) {
      const found = await self.registration.getNotifications({tag});
      if (found.length) return found.map(({title,body,data}) => ({title,body,data}));
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return [];
  }, tag);
  assert.deepEqual(notifications, [{title:'Ny mail i Veyro Mail', body:'Åbn postkassen for at læse din mail.', data:{mailbox}}]);
});
