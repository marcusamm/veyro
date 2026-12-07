import assert from 'node:assert/strict';
import {randomBytes, webcrypto} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {Script} from 'node:vm';
import {build} from 'esbuild';
import {chromium, devices, webkit} from 'playwright';

// Run the checked-in routing and cookie translation code. Both browser traffic
// and the Worker's upstream fetch are intercepted; no external mail is used.
const workerOrigin = 'https://mail.veyro.dk';
const apiOrigin = 'https://post.veyro.dk';
const bundle = await build({entryPoints:[fileURLToPath(new URL('./worker.ts', import.meta.url))],
  bundle:true, write:false, format:'iife', globalName:'mailWorker'});
const router = new Script(bundle.outputFiles[0].text + '\nmailWorker.default');
const primary = 'alex@example.test', secondary = 'ida@example.test';
const cookieName = '__Host-veyro_session';
const messageID = '61.17', folderID = 'SU5CT1g'; // Deliberately identical in both mailboxes.
const loggedInCookie = '; Path=/; Secure; HttpOnly; SameSite=Lax';
const json = (value, status = 200, headers) => Response.json(value, {status, headers});
const contentTypes = {html:'text/html; charset=utf-8', js:'text/javascript', css:'text/css', svg:'image/svg+xml', woff2:'font/woff2'};

function originFixture() {
  const sessions = new Map(), events = [];
  const csrf = email => 'csrf-' + email.split('@')[0];
  const publicSession = email => ({email, csrfToken:csrf(email), capabilities:{sendAttachments:true}});
  async function fetchOrigin(input, options) {
    const url = new URL(input);
    assert.equal(url.origin, apiOrigin);
    assert.ok(url.pathname.startsWith('/webmail-api/api/'));
    const path = url.pathname.substring('/webmail-api/api/'.length);
    const headers = new Headers(options.headers);
    const token = (headers.get('Cookie') || '').match(/^__Host-veyro_session=([\w-]+)$/)?.[1];
    const owner = sessions.get(token);
    const body = options.body ? await new Response(options.body).json() : undefined;
    events.push({path, owner, body});
    if (path === 'login') {
      if (![primary,secondary].includes(body.email) || body.password !== 'fixture-password') return json({error:'Forkert login.'},401);
      const next = randomBytes(32).toString('base64url');
      sessions.set(next,body.email);
      const cookie = `${cookieName}=${next}${loggedInCookie}${body.rememberMe ? '; Max-Age=2592000' : ''}`;
      return json(publicSession(body.email),200,{'Set-Cookie':cookie});
    }
    if (!owner) return json({error:'Log ind igen.'},401);
    if (options.method === 'POST' && headers.get('X-CSRF-Token') !== csrf(owner)) return json({error:'Forkert postkasse.'},403);
    if (path === 'logout') {
      sessions.delete(token);
      return json({ok:true},200,{'Set-Cookie':`${cookieName}=${loggedInCookie}; Max-Age=0`});
    }
    if (path === 'session') return json(publicSession(owner));
    if (path === 'folders') return json({folders:[{id:folderID, name:'INBOX', role:'inbox', unread:1}]});
    const summary = {id:messageID, folder:folderID, from:'sender@example.test', to:owner,
      subject:`Besked til ${owner}`, date:'2026-11-25T12:00:00Z', unread:true, labels:[], hasAttachments:true};
    if (path === 'messages') return json({messages:[summary], nextCursor:null, availableLabels:[]});
    if (path === `messages/${messageID}`) return json({...summary, text:`Privat tekst til ${owner}`, attachments:[{id:'2',name:'rapport.txt',size:128}]});
    if (path === `messages/${messageID}/attachments/2`) return new Response(`Dokument for ${owner}`, {headers:{'Content-Disposition':'attachment; filename="rapport.txt"'}});
    if (path === 'send') return json({sent:true, savedCopy:true});
    throw new Error(`Unexpected fixture request: ${options.method} ${path}`);
  }
  return {sessions, events, fetchOrigin};
}

async function openBrowser(t, engine = chromium, options = {}) {
  const browser = await engine.launch(engine === chromium ? {channel:process.env.WEBMAIL_BROWSER} : {});
  t.after(() => browser.close());
  const device = engine === webkit ? devices['iPhone 13'] : {viewport:{width:1200,height:800}};
  const context = await browser.newContext({...device, ...options, ignoreHTTPSErrors:true, serviceWorkers:'block'});
  const fixture = originFixture();
  const errors = [];
  const worker = router.runInNewContext({Request,Response,Headers,URL,URLSearchParams,TextEncoder,TextDecoder,Uint8Array,
    crypto:webcrypto, atob,btoa, fetch:fixture.fetchOrigin});
  const env = {WEBMAIL_ENABLED:'1', VEYRO_MAIL_ORIGIN_TOKEN:'fixture-only', ASSETS:{
    async fetch(request) {
      const path = new URL(request.url).pathname;
      assert.match(path, /^\/[\w.-]+$/);
      const body = await readFile(new URL('./assets' + path, import.meta.url));
      return new Response(body, {headers:{'Content-Type':contentTypes[path.split('.').pop()] || 'application/octet-stream'}});
    }
  }};
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  // Playwright's WebKit interception omits HttpOnly cookies from request headers.
  // Use loopback HTTPS so both engines exercise their actual Set-Cookie and Cookie handling.
  const tls = await mkdtemp(join(tmpdir(),'veyro-browser-accounts-'));
  t.after(() => rm(tls,{recursive:true,force:true}));
  const cert = join(tls,'cert.pem'), key = join(tls,'key.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-keyout',key,'-out',cert],{stdio:'ignore'});
  const server = createServer({cert:await readFile(cert),key:await readFile(key)},async (incoming,outgoing) => {
    try {
      const headers = new Headers();
      for (let i=0;i<incoming.rawHeaders.length;i+=2) headers.append(incoming.rawHeaders[i],incoming.rawHeaders[i+1]);
      if (headers.get('Origin') === origin) headers.set('Origin',workerOrigin);
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const request = new Request(workerOrigin + incoming.url,{method:incoming.method,headers,
        body:chunks.length ? Buffer.concat(chunks) : undefined});
      const response = await worker.fetch(request,env);
      const resultHeaders = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) resultHeaders['set-cookie'] = cookies;
      outgoing.writeHead(response.status,resultHeaders).end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      errors.push(error.message);
      outgoing.writeHead(500).end();
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'https://127.0.0.1:' + server.address().port;
  t.after(()=>new Promise(resolve=>{ server.close(resolve); server.closeAllConnections(); }));
  await context.route(url=>url.origin !== origin, route=>route.abort());
  t.after(() => assert.deepEqual(errors, []));
  const page = await context.newPage();
  context.setDefaultTimeout(6000);
  await page.goto(origin);
  return {origin, page, context, ...fixture};
}

async function login(page, email, remember = false) {
  const gate = page.locator('#login');
  await gate.waitFor();
  await gate.locator('#email').fill(email);
  await gate.locator('#password').fill('fixture-password');
  const checkbox = gate.locator('#remember-me');
  assert.equal(await checkbox.isChecked(), false);
  if (remember) await checkbox.check();
  await gate.locator('#login-submit').click();
  await expectMailbox(page,email);
}
async function expectMailbox(page, email) {
  await page.locator('#messages').getByText(`Besked til ${email}`,{exact:true}).waitFor();
  assert.equal(await page.locator('#address').textContent(), email);
  assert.equal(await page.locator('.message-row').count(),1);
}
async function openMenu(page) {
  if (await page.locator('#account').getAttribute('open') === null) await page.locator('#account-toggle').click();
}
async function addMailbox(page) {
  await openMenu(page);
  await page.locator('#add-mailbox').click();
  await page.locator('#add-account-dialog').getByRole('link',{name:'Veyro-postkasse',exact:true}).click();
  await page.waitForURL(/\/u\/[a-f0-9]{32}\/$/);
  await page.locator('#login').waitFor();
  return new URL(page.url()).pathname;
}
async function send(page, subject) {
  await page.locator('#compose').click();
  await page.locator('#recipient').fill('recipient@example.test');
  await page.locator('#subject').fill(subject);
  await page.locator('#body').fill('Syntetisk mail');
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state:'hidden'});
}

// Login, listing, sending, document downloads and deep links must use one and
// the same upstream mailbox even when both browser cookies exist in every tab.
test('two open tabs keep their mailbox for sends, switches, message links and attachments', async t => {
  const {origin,page,context,sessions,events} = await openBrowser(t);
  await login(page,primary,true);
  const firstTab = await context.newPage();
  await firstTab.goto(origin);
  await expectMailbox(firstTab,primary);
  const prefix = await addMailbox(page);
  await login(page,secondary);
  const inventory = await page.evaluate(async () => (await fetch('/api/browser-accounts')).json());
  assert.deepEqual(inventory.slots.sort(),['default',prefix.split('/')[2]].sort());
  const cookies = (await context.cookies()).filter(cookie => sessions.has(cookie.value));
  assert.equal(cookies.length,2);
  assert.ok(cookies.every(cookie => cookie.httpOnly && cookie.secure && cookie.path === '/'));
  assert.ok(cookies.find(cookie => sessions.get(cookie.value) === primary).expires > Date.now()/1000 + 29*86400);
  assert.equal(cookies.find(cookie => sessions.get(cookie.value) === secondary).expires,-1);
  // The tabs have different remembered choices and different CSRF proofs.
  assert.deepEqual(events.filter(e=>e.path === 'login').map(e=>[e.body.email,e.body.rememberMe]),[[primary,true],[secondary,false]]);
  await send(firstTab,'Fra den første fane');
  await send(page,'Fra den anden fane');
  assert.deepEqual(events.filter(e=>e.path === 'send').map(e=>[e.owner,e.body.subject]),[[primary,'Fra den første fane'],[secondary,'Fra den anden fane']]);
  await page.locator('#messages .more-actions').click();
  const opened = context.waitForEvent('page');
  await page.getByRole('menuitem',{name:'Åbn i et nyt vindue'}).click();
  const detail = await opened;
  await detail.locator('#paper').getByText(`Privat tekst til ${secondary}`,{exact:true}).waitFor();
  assert.equal(new URL(detail.url()).pathname,prefix);
  const hash = new URLSearchParams(new URL(detail.url()).hash.slice(1));
  assert.equal(hash.get('account'),secondary);
  assert.equal(hash.get('folder'),folderID);
  assert.equal(hash.get('mail'),messageID);
  const file = detail.locator('.attachments a');
  assert.equal(new URL(await file.getAttribute('href'),origin).pathname,`${prefix}api/messages/${messageID}/attachments/2`);
  const downloaded = detail.waitForEvent('download');
  await file.click();
  const download = await downloaded;
  assert.equal(download.suggestedFilename(),'rapport.txt');
  assert.equal(await readFile(await download.path(),'utf8'),`Dokument for ${secondary}`);
  assert.equal(events.filter(e=>e.path.endsWith('/attachments/2')).at(-1).owner,secondary);
  // Opening the same message identifier with a foreign address in the hash must
  // not open (and implicitly mark as read) an unrelated mailbox's message.
  const before = events.filter(e=>e.path === `messages/${messageID}`).length;
  const wrongTab = await context.newPage();
  await wrongTab.goto(origin + '/#'+hash.toString());
  await expectMailbox(wrongTab,primary);
  assert.equal(events.filter(e=>e.path === `messages/${messageID}`).length,before);
  await openMenu(page);
  await page.locator('#account-slots').getByRole('link',{name:primary,exact:true}).click();
  await expectMailbox(page,primary);
  assert.equal(new URL(page.url()).pathname,'/');
  await detail.reload();
  await expectMailbox(detail,secondary);
});

test('mobile account switch protects the active draft; logout clears only the selected mailbox', async t => {
  const {origin,page,context,events} = await openBrowser(t,webkit);
  await login(page,primary);
  const prefix = await addMailbox(page);
  await login(page,secondary,true);
  const otherTab = await context.newPage();
  await otherTab.goto(origin+prefix);
  await expectMailbox(otherTab,secondary);
  await page.locator('#compose').click();
  await page.locator('#recipient').fill('recipient@example.test');
  await page.locator('#body').fill('Bevar denne kladde');
  await page.locator('#attachment-input').setInputFiles({name:'kladde.txt',mimeType:'text/plain',buffer:Buffer.from('fixture')});
  await page.locator('#close-compose').click();
  await openMenu(page);
  const accountLink = page.locator('#account-slots').getByRole('link',{name:primary,exact:true});
  await accountLink.waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
  let confirmed = false;
  page.once('dialog',async dialog => { confirmed = dialog.type() === 'confirm'; await dialog.dismiss(); });
  await accountLink.click();
  assert.ok(confirmed,'switch requires an explicit draft decision');
  assert.equal(new URL(page.url()).pathname,prefix);
  if (await page.locator('#account').getAttribute('open') !== null) await page.locator('#account-toggle').click();
  await page.locator('#compose').click();
  assert.equal(await page.locator('#body').inputValue(),'Bevar denne kladde');
  assert.equal(await page.locator('#draft-files li').count(),1);
  await page.locator('#close-compose').click();
  await openMenu(page);
  page.once('dialog',dialog=>dialog.accept());
  await accountLink.click();
  await expectMailbox(page,primary);
  await page.locator('#compose').click();
  assert.equal(await page.locator('#body').inputValue(),'');
  assert.equal(await page.locator('#draft-files li').count(),0);
  await page.locator('#close-compose').click();
  await openMenu(otherTab);
  await otherTab.locator('#sign-out').click();
  await otherTab.locator('#login').waitFor();
  assert.equal(events.filter(e=>e.path === 'logout').at(-1).owner,secondary);
  await otherTab.reload();
  assert.deepEqual(await otherTab.evaluate(async () => (await fetch('/api/browser-accounts')).json()),{slots:['default']});
  await otherTab.locator('#login-accounts').getByRole('link',{name:primary,exact:true}).waitFor();
  assert.equal(await otherTab.locator('#workspace').isVisible(),false);
  assert.equal(await otherTab.locator('#remember-me').isChecked(),false);
  await page.reload();
  await expectMailbox(page,primary);
  await openMenu(page);
  assert.equal(await page.locator('#account-slots').getByRole('link',{name:secondary,exact:true}).count(),0);
});

test('browser theme follows saved settings across mailboxes, tabs, reloads and OS changes', async t => {
  const {origin, page, context} = await openBrowser(t, chromium, {colorScheme:'light'});
  const background = target => target.locator('html').evaluate(el => getComputedStyle(el).backgroundColor);
  const dark = 'rgb(32, 33, 31)';
  assert.equal(await background(page), dark, 'dark is the default even on a light OS');
  await login(page, primary);
  await openMenu(page);
  await page.getByRole('button', {name:'Indstillinger'}).click();
  const select = page.getByLabel('Tema', {exact:true});
  await select.selectOption('light');
  assert.equal(await background(page), 'rgb(255, 255, 255)');
  await page.getByRole('button', {name:'Luk',exact:true}).click();
  const other = await context.newPage();
  await other.goto(origin + '/u/' + 'a'.repeat(32) + '/');
  assert.equal(await other.locator('html').getAttribute('data-mail-theme'), 'light');
  await other.reload();
  await other.locator('#gate [data-mail-settings]').click();
  await other.getByLabel('Tema', {exact:true}).selectOption('system');
  await page.waitForFunction(() => localStorage.getItem('veyro-mail-theme') === 'system');
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(() => document.documentElement.dataset.mailTheme === 'dark');
  await page.locator('.message-row').click();
  await page.getByText('Privat tekst til ' + primary, {exact:true}).waitFor();
  await page.emulateMedia({media:'print'});
  assert.equal(await page.locator('.mailbox').isVisible(), false);
  assert.equal(await page.locator('.reader').isVisible(), true);
  assert.equal(await page.locator('.letter-body').evaluate(el => getComputedStyle(el).color), 'rgb(21, 21, 21)');
  await page.emulateMedia({media:'screen'});
  for (const path of ['/team','/administration','/ai/om']) {
    await page.goto(origin + path);
    assert.equal(await background(page), dark, path);
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#20211f');
  }
  await page.emulateMedia({media:'print'});
  assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme), 'light');
  assert.notEqual(await background(page), dark);
});

test('hosted desktop mail follows the native appearance even when the browser has a saved theme', async t => {
  const {page} = await openBrowser(t, chromium, {userAgent:'Electron VeyroMailDesktop/7',colorScheme:'light'});
  await page.evaluate(() => localStorage.setItem('veyro-mail-theme','dark'));
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-mail-theme'), 'light');
  assert.equal(await page.getByRole('button',{name:'Indstillinger'}).count(), 0);
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(() => document.documentElement.dataset.mailTheme === 'dark');
});
