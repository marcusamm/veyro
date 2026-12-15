'use strict';
// Exercise the documents served from the app. No live accounts or network.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {chromium} = require('playwright');
const {installCompanyAssets} = require('../company-assets.cjs');

const origin = 'https://mailbox.example.test';
const email = 'ida@example.test';
const session = {email,csrfToken:'test-only',capabilities:{sendAttachments:true}};
const item = {id:'1.2',folder:'inbox',subject:'Møde på torsdag',from:'Liva <liva@example.test>',to:email,
  labels:[],unread:false,attachments:[],snippet:'Passer kl. 10 stadig?',text:'Hej Ida, passer kl. 10 stadig?'};
async function setup(t, {remember = true, signIn = true, extraMessage = false} = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:'Electron VeyroMailDesktop/0.1.0-beta.9', viewport:{width:1250,height:800},colorScheme:'dark'});
  const errors = [], sent = [], state = {online:true, authorized:false, badGateway:false};
  const messages = [item];
  if (extraMessage) messages.push({...item,id:'1.3',subject:'Ikke åbnet',text:undefined,snippet:'Hentes senere'});
  page.on('pageerror', e => errors.push(String(e)));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(10000);
  let local;
  await installCompanyAssets({protocol:{handle(_, handler) { local=handler; }},fetch(){throw Error('Unexpected non-local asset');}}, origin, {});
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (/^\/u\/[0-9a-f]{32}\/api\//.test(url.pathname)) return route.fulfill({status:401, json:{}});
    if (!url.pathname.startsWith('/api/')) {
      const result = await local(new Request(url));
      return route.fulfill({headers:Object.fromEntries(result.headers),body:Buffer.from(await result.arrayBuffer())});
    }
    const json = (body,status=200) => route.fulfill({status,json:body});
    if (!state.online) return route.abort();
    if (state.badGateway) return json({error:'Mailserveren er midlertidigt utilgængelig.'},502);
    if (url.pathname === '/api/login' && req.postDataJSON().password === 'fixture') {
      state.authorized = true;
      return json({...session, ...(req.postDataJSON().devicePublicKey ? {deviceId:'a'.repeat(64)} : {})});
    }
    if (!state.authorized) return json({},401);
    switch (url.pathname) {
      case '/api/session':return json(session);
      case '/api/folders':return json({folders:[{id:'inbox',name:'INBOX',role:'inbox',unread:0},{id:'out',name:'Sent',role:'sent',unread:0}]});
      case '/api/labels':return json({labels:[],pending:[],hidden:[]});
      case '/api/messages':return json({messages,nextCursor:null});
      case '/api/messages/1.2':return json(item);
      case '/api/browser-accounts':return json({slots:['default']});
      case '/api/send':
        sent.push({body:req.postDataJSON(),csrf:req.headers()['x-csrf-token']});
        return json({sent:true,savedCopy:true});
      case '/api/logout':state.authorized=false;return json({ok:true});
      default:return json({},404);
    }
  });
  await page.goto(origin);
  if (!signIn) return {page,state,sent};
  await page.locator('#email').fill(email);
  await page.locator('#password').fill('fixture');
  await page.locator('#remember-me').setChecked(remember);
  await page.locator('#login-submit').click();
  await page.locator('.message-row').first().click();
  await page.locator('#paper').getByText(item.text).waitFor();
  return {page,state,sent};
}

test('remembered account reads local mail and writes a draft offline, sends only after reconnection and explicit submit', async t => {
  const {page,state,sent} = await setup(t);
  await page.locator('#compose').click();
  await page.locator('#recipient').fill('liva@example.test');
  await page.locator('#subject').fill('Møde på torsdag');
  await page.locator('#body').fill('Ja, vi ses!');
  await page.getByText('Gemt på computeren').waitFor();
  await page.locator('#close-compose').click();
  state.online = false;
  await page.reload();
  await page.locator('.desktop-sync.offline').waitFor();
  await page.locator('.message-row').click();
  await page.locator('#paper').getByText(item.text).waitFor();
  if (process.env.VEYRO_DESKTOP_SCREENSHOT) await page.screenshot({path:process.env.VEYRO_DESKTOP_SCREENSHOT});
  await page.locator('.desktop-resume').click();
  assert.equal(await page.locator('#body').inputValue(), 'Ja, vi ses!');
  assert.ok(await page.locator('#send').isDisabled());
  await page.locator('#body').fill('Ja, vi ses torsdag!');
  await page.getByText('Gemt på computeren').waitFor();
  await page.locator('#close-compose').click();
  state.online = true;
  await page.getByRole('button',{name:'Synkroniser'}).click();
  await page.locator('.desktop-sync:not(.offline)').waitFor();
  await page.locator('.desktop-resume').click();
  assert.equal(sent.length,0);
  await page.locator('#send').click();
  await page.getByText('Mailen er sendt.').waitFor();
  assert.equal(sent.length,1);
  assert.equal(sent[0].csrf,session.csrfToken);
  assert.equal(sent[0].body.text,'Ja, vi ses torsdag!');
  await page.reload();
  await page.locator('.message-row').waitFor();
  assert.ok(await page.locator('.desktop-resume').isHidden());
  await page.locator('#account-toggle').click();
  await page.locator('#sign-out').click();
  await page.locator('#login-submit').waitFor();
  assert.equal(await page.evaluate(()=>window.createCompanyStore('/').get('profile')),null);
  state.online = false;
  await page.reload();
  await page.locator('#connect-again').waitFor();
  assert.ok(await page.locator('#workspace').isHidden());
});
test('a session-only sign-in leaves no offline mailbox', async t => {
  const {page,state} = await setup(t,{remember:false});
  state.online=false;
  await page.reload();
  await page.locator('#connect-again').waitFor();
  assert.ok(await page.locator('#workspace').isHidden());
});
test('switching mailboxes keeps the saved draft in the original slot', async t => {
  const {page,sent} = await setup(t);
  await page.locator('#compose').click();
  await page.locator('#body').fill('Min private kladde');
  await page.getByText('Gemt på computeren').waitFor();
  await page.locator('#close-compose').click();
  await page.locator('#account-toggle').click();
  await page.locator('#add-mailbox').click();
  await page.locator('a[data-add-kind="u"]').click();
  await page.locator('#login-submit').waitFor();
  assert.match(new URL(page.url()).pathname,/^\/u\/[0-9a-f]{32}\/$/);
  assert.equal(await page.locator('#body').inputValue(), '');
  await page.goto(origin);
  await page.locator('.desktop-resume').click();
  assert.equal(await page.locator('#body').inputValue(), 'Min private kladde');
  assert.equal(sent.length,0);
});
test('server denial clears the snapshot instead of showing private mail', async t => {
  const {page,state}=await setup(t);
  state.authorized=false;
  await page.reload();
  await page.locator('#login-submit').waitFor();
  assert.ok(await page.locator('#workspace').isHidden());
  assert.equal(await page.evaluate(()=>window.createCompanyStore('/').get('profile')),null);
});

test('the desktop New Mail command cannot open a draft before login', async t => {
  const {page} = await setup(t,{signIn:false});
  await page.locator('#login-submit').waitFor();
  assert.ok(await page.locator('#compose').isHidden());
  await page.evaluate(() => document.getElementById('compose').click());
  assert.ok(await page.locator('#composer').isHidden());
  assert.ok(await page.locator('#login-submit').isVisible());
});

test('opening the account menu when connectivity returns preserves a draft started during an offline launch', async t => {
  const {page,state,sent} = await setup(t);
  state.online = false;
  await page.reload();
  await page.locator('.desktop-sync.offline').waitFor();
  await page.locator('#compose').click();
  await page.locator('#recipient').fill('liva@example.test');
  await page.locator('#body').fill('Skrevet uden forbindelse');
  await page.getByText('Gemt på computeren').waitFor();
  await page.locator('#close-compose').click();
  state.online = true;
  const links = page.waitForResponse(origin + '/api/browser-accounts');
  await page.locator('#account-toggle').click();
  await links;
  await page.locator('#account-slots-status').waitFor({state:'hidden'});
  assert.ok(await page.locator('#account-slots .current-slot').getByText(email).isVisible());
  await page.locator('.desktop-sync:not(.offline)').waitFor();
  await page.locator('#account-toggle').click();
  await page.locator('.desktop-resume').click();
  assert.equal(await page.locator('#body').inputValue(), 'Skrevet uden forbindelse');
  assert.equal(await page.locator('#recipient').inputValue(), 'liva@example.test');
  assert.ok(await page.locator('#send').isEnabled());
  assert.equal(sent.length,0);
});

test('removing the final attachment clears the reminder to reattach on restart', async t => {
  const {page} = await setup(t);
  await page.locator('#compose').click();
  await page.locator('#body').fill('Kun tekst');
  await page.locator('#attachment-input').setInputFiles({name:'bilag.txt',mimeType:'text/plain',buffer:Buffer.from('test')});
  await page.locator('.desktop-save').filter({hasText:/Vedhæft igen/}).waitFor();
  await page.getByRole('button',{name:'Fjern bilag.txt'}).click();
  await page.getByText('Gemt på computeren').waitFor();
  const draft = await page.evaluate(() => createCompanyStore('/').get('draft'));
  assert.equal(draft.files,false);
  assert.equal(draft.text,'Kun tekst');
});

test('a 502 preserves local messages and clearly flags a message that was never downloaded', async t => {
  const {page,state} = await setup(t,{extraMessage:true});
  // Wait for earlier cache writes before discarding the online document.
  await page.evaluate(() => createCompanyStore('/').get('profile'));
  state.badGateway = true;
  await page.reload();
  await page.locator('.desktop-sync.offline').waitFor();
  await page.locator('.message-row').filter({hasText:item.subject}).click();
  await page.locator('#paper').getByText(item.text).waitFor();
  await page.locator('.message-row').filter({hasText:'Ikke åbnet'}).click();
  await page.locator('#paper .reader-error').filter({hasText:/ikke gemt på computeren/}).waitFor();
  assert.ok(await page.locator('#paper').getByText(item.text).isHidden());
  assert.ok(await page.locator('#workspace').isVisible());
});
