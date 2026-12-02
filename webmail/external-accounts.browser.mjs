import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {chromium, devices, webkit} from 'playwright';

const origin = 'https://mailbox.example.test';
const internal = 'employee@example.test', external = 'gmail-user@example.test';
const assets = {html:'text/html', js:'text/javascript', css:'text/css', svg:'image/svg+xml', woff2:'font/woff2'};
const item = {id:'7.3', folder:'inbox', from:'sender@example.test', to:external,
  subject:'Ekstern besked', unread:true, date:'2026-03-10T10:00:00Z'};

async function fixture(t, engine = chromium) {
  const browser = await engine.launch(engine === chromium ? {channel:process.env.WEBMAIL_BROWSER} : {});
  t.after(() => browser.close());
  const context = await browser.newContext(engine === webkit ? devices['iPhone 13'] : {});
  const page = await context.newPage(), requests = [], errors = [], providers = [];
  const state = {externalPath:'', internal:false, oauthURL:'', signedIn:false, providerFlags:{google:true,microsoft:true}};
  const pub = ext => ({email:ext ? external : internal, csrfToken:ext ? 'external-csrf' : 'internal-csrf',
    external:ext, canManageLabels:true, canManageOrganizations:true, canManageRecovery:true, capabilities:{sendAttachments:true}});
  page.on('pageerror', e => errors.push(e.message));
  context.setDefaultTimeout(4500);
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) {
      providers.push({origin:url.origin, path:url.pathname, method:req.method(), body:req.postData()});
      return route.fulfill({contentType:'text/html', body:'<p>Fiktiv udbyder</p>'});
    }
    const match = /^(\/e\/[0-9a-f]{32}\/|\/)(.*)$/.exec(url.pathname);
    if (!match) return route.fulfill({status:404});
    const [, root, resource] = match, ext = root !== '/';
    if (!resource || !resource.startsWith('api/')) {
      const file = resource || 'inbox.html';
      if (!/^[\w.-]+$/.test(file)) return route.fulfill({status:404});
      return route.fulfill({contentType:assets[file.split('.').pop()], body:await readFile(new URL('./assets/'+file,import.meta.url))});
    }
    const path = resource.slice(4), body = req.postDataJSON();
    requests.push({root, path, body, csrf:req.headers()['x-csrf-token']});
    const json = (value, status=200) => route.fulfill({status,json:value});
    if (path === 'browser-accounts' && !ext)
      return json({slots:state.internal ? ['default'] : [], externalSlots:state.signedIn ? [state.externalPath.split('/')[2]] : []});
    if (path === 'session') return (ext ? state.signedIn && state.externalPath === root : state.internal) ? json(pub(ext)) : json({},401);
    if (path === 'providers' && ext) return state.providerFlags ? json(state.providerFlags) : json({},503);
    if (path === 'oauth/start' && ext) return state.oauthURL ? json({url:state.oauthURL}) : json({error:'Udbyderlogin er ikke konfigureret.'},503);
    if (path === 'login' && ext) {
      state.signedIn = true; state.externalPath = root;
      return json(pub(true));
    }
    if (path === 'logout' && ext) { state.signedIn = false; return json({ok:true}); }
    if (path === 'folders') return json({folders:ext ? [
      {id:'inbox',name:'INBOX',role:'inbox',unread:1,gmailArchive:true,canMove:false},
      {id:'all',name:'[Gmail]/Alle mails',role:'all',canMove:false},
      {id:'sent',name:'[Gmail]/Sendte mails',role:'sent',canMove:false},
    ] : [{id:'inbox',name:'INBOX',role:'inbox',unread:1},{id:'archive',name:'Archive',role:'archive'}]});
    if (path === 'messages') {
      const sent = url.searchParams.get('folder') === 'sent';
      return json({messages:[sent ? {...item, folder:'sent',from:external,to:'Modtager <recipient@example.test>'} : item], nextCursor:null});
    }
    if (path === 'messages/7.3') return json({...item,text:'Ekstern læsevisning',attachments:[{id:'2',name:'bilag.txt',size:3}]});
    if (path === 'messages/7.3/action') return json({ok:true});
    if (path === 'send') return json({sent:true,savedCopy:true});
    if (!ext && path === 'labels') return json({labels:[],pending:[],hidden:[]});
    errors.push('Unexpected request: '+url.pathname);
    return json({},404);
  });
  t.after(() => assert.deepEqual(errors,[]));
  await page.goto(origin);
  return {page, context, state, requests, providers};
}

test('Gmail fallback from a signed-out browser opens an isolated mailbox with scoped reads, actions and file sending', async t => {
  const {page, state, requests, providers} = await fixture(t);
  await page.locator('#choose-provider').click();
  await page.getByRole('link',{name:'Gmail / Google Workspace'}).click();
  await page.locator('#external-login').waitFor();
  const root = new URL(page.url()).pathname;
  assert.match(root,/^\/e\/[0-9a-f]{32}\/$/);
  assert.equal(await page.locator('#provider').inputValue(),'google');
  await page.getByRole('button',{name:'Log ind med Google'}).click();
  await page.getByText(/Google-login er ikke tilgængeligt lige nu/).waitFor();
  assert.deepEqual(requests.find(x=>x.path === 'oauth/start').body,{provider:'google',remember:false});
  assert.equal(await page.locator('#external-password').isVisible(),false);
  await page.getByRole('button',{name:'Brug en appadgangskode'}).click();
  await page.getByLabel('E-mailadresse hos udbyderen').fill(external);
  await page.getByLabel('Appadgangskode',{exact:true}).fill('fixture-only-password');
  await page.getByRole('checkbox',{name:'Forbliv logget ind'}).check();
  await page.getByRole('button',{name:'Forbind postkasse'}).click();
  await page.locator('.message-row').waitFor();
  assert.deepEqual(requests.find(x=>x.path === 'login'),{root,path:'login',body:{provider:'google',address:external,password:'fixture-only-password',remember:true},csrf:undefined});
  assert.equal(await page.locator('#external-password').inputValue(),'');
  assert.equal(await page.locator('#sidebar-labels').isVisible(),false);
  assert.equal(await page.locator('#folder-view').isVisible(),false);
  await page.locator('#account-toggle').click();
  for (const selector of ['#open-recovery-settings','#open-password','#open-administration','a[data-mailbox-page]'])
    assert.equal(await page.locator(selector+':visible').count(),0);
  await page.locator('#account-toggle').click();
  await page.locator('.more-actions').first().click();
  assert.equal(await page.getByRole('menuitem',{name:'Udsæt'}).count(),0);
  assert.equal(await page.getByRole('menuitem',{name:'Etiketter',exact:true}).count(),0);
  assert.ok(await page.getByRole('menuitem',{name:'Arkivér',exact:true}).isVisible());
  assert.equal(await page.getByRole('menuitem',{name:'Flyt til mappe',exact:true}).count(),0);
  assert.ok(await page.getByRole('button',{name:'Sendt',exact:true}).isVisible());
  await page.getByRole('menuitem',{name:'Stjernemarkér'}).click();
  await page.locator('.message-row').click();
  await page.getByText('Ekstern læsevisning',{exact:true}).waitFor();
  assert.match(await page.locator('.attachments a').getAttribute('href'),new RegExp('^'+root+'api/messages/7.3/attachments/2'));
  await page.locator('#compose').click();
  assert.equal(await page.locator('#schedule-toggle').isVisible(),false);
  await page.locator('#recipient').fill('recipient@example.test');
  await page.locator('#attachment-input').setInputFiles({name:'hej.txt',mimeType:'text/plain',buffer:Buffer.from('hej')});
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state:'hidden'});
  const send = requests.find(x=>x.path === 'send');
  assert.deepEqual(send.body.attachmentSubmission.attachments,[{filename:'hej.txt',content:'aGVq'}]);
  assert.equal(send.csrf,'external-csrf');
  assert.ok(requests.filter(x=>['send','messages','folders','messages/7.3/action','messages/7.3'].includes(x.path)).every(x=>x.root===root));
  assert.deepEqual(providers,[]);
  assert.deepEqual(await page.evaluate(()=>[Object.keys(localStorage),Object.keys(sessionStorage)]),[[],[]]);
  state.internal = true;
  await page.locator('#account-toggle').click();
  await page.locator('#account-slots').getByRole('link',{name:internal,exact:true}).click();
  await page.locator('#workspace:not([hidden])').waitFor();
  assert.equal(await page.locator('#address').textContent(), internal);
  assert.equal(new URL(page.url()).pathname,'/');
  await page.locator('#account-toggle').click();
  assert.equal(await page.locator('#account-slots').getByRole('link',{name:external,exact:true}).getAttribute('href'),root);
});

test('a localized provider Sent folder shows the recipient in the external slot', async t => {
  const {page, state, requests} = await fixture(t);
  state.externalPath = '/e/' + 'a'.repeat(32) + '/';
  state.signedIn = true;
  await page.goto(origin+state.externalPath);
  await page.getByRole('button',{name:'Sendt',exact:true}).click();
  await page.getByText('Til Modtager',{exact:true}).waitFor();
  assert.equal(requests.filter(r=>r.path === 'messages').at(-1).root,state.externalPath);
});

test('Google OAuth starts at the selected external slot and sends the browser directly to Google', async t => {
  const {page,state,requests,providers} = await fixture(t);
  const scope = '/e/' + 'a'.repeat(32) + '/';
  await page.goto(origin+scope+'?provider=google');
  state.oauthURL = 'https://accounts.google.com/o/oauth2/v2/auth?state=synthetic';
  await page.getByRole('button',{name:'Log ind med Google'}).click();
  await page.waitForURL(state.oauthURL);
  assert.deepEqual(requests.find(x=>x.path==='oauth/start'),{root:scope,path:'oauth/start',body:{provider:'google',remember:false},csrf:undefined});
  assert.deepEqual(providers,[{origin:'https://accounts.google.com',path:'/o/oauth2/v2/auth',method:'GET',body:null}]);
});

test('Microsoft validates the address, rejects an unexpected redirect and sends a clean navigation to the approved provider on mobile', async t => {
  const {page,state,requests,providers} = await fixture(t,webkit);
  await page.locator('#choose-provider').click();
  await page.getByRole('link',{name:'Outlook / Microsoft 365'}).click();
  await page.getByRole('button',{name:'Log ind med Microsoft'}).click();
  assert.equal(requests.filter(x=>x.path==='oauth/start').length,0);
  await page.getByLabel('E-mailadresse hos udbyderen').fill('outlook-user@example.test');
  state.oauthURL='https://invalid.example.test/oauth2/v2.0/authorize';
  await page.locator('#provider-oauth').click();
  await page.getByText('Udbyderens loginadresse kunne ikke bekræftes.').waitFor();
  assert.deepEqual(providers,[]);
  await page.getByRole('checkbox',{name:'Forbliv logget ind'}).check();
  state.oauthURL='https://login.microsoftonline.com/common/oauth2/v2.0/authorize?state=synthetic';
  await page.locator('#provider-oauth').click();
  await page.waitForURL(state.oauthURL);
  assert.deepEqual(requests.filter(x=>x.path==='oauth/start').at(-1).body,{provider:'microsoft',address:'outlook-user@example.test',remember:true});
  assert.deepEqual(providers,[{origin:'https://login.microsoftonline.com',path:'/common/oauth2/v2.0/authorize',method:'GET',body:null}]);
});

test('callback failure gives a retry, and changing password providers clears credentials', async t => {
  const {page} = await fixture(t);
  await page.goto(origin+'/e/'+'1'.repeat(32)+'/?error=oauth');
  await page.getByText(/Login hos udbyderen blev ikke fuldført/).waitFor();
  const select = page.getByLabel('Mailudbyder',{exact:true});
  for (const provider of ['icloud','yahoo','fastmail','onecom']) {
    await select.selectOption(provider);
    assert.equal(await page.locator('#external-password').inputValue(),'');
    assert.equal(await page.locator('#external-email').inputValue(),'');
    await page.locator('#external-password').fill('simulated-password');
    await page.locator('#external-email').fill('fixture@example.test');
    assert.equal(await page.locator('#provider-oauth').isVisible(),false);
    assert.equal(await page.locator('#external-submit').isVisible(),true);
  }
  await select.selectOption('google');
  assert.equal(await page.locator('#external-password').inputValue(),'');
  assert.equal(await page.locator('#external-password').isVisible(),false);
});

test('custom IMAP and SMTP configuration stays in the external slot and uses the selected TLS port', async t => {
  const {page,requests} = await fixture(t);
  await page.locator('#choose-provider').click();
  await page.getByRole('link',{name:'Andre mailudbydere',exact:true}).click();
  await page.getByLabel('Mailudbyder',{exact:true}).selectOption('custom');
  await page.getByLabel('E-mailadresse hos udbyderen').fill('custom@example.test');
  await page.getByLabel('Adgangskode eller appadgangskode').fill('synthetic-custom');
  await page.getByLabel('IMAP-server (TLS, port 993)').fill('127.0.0.1');
  await page.getByLabel('SMTP-server',{exact:true}).fill('smtp.example.test');
  await page.getByLabel('SMTP-port',{exact:true}).selectOption('587');
  await page.locator('#external-submit').click();
  await page.getByText(/Indtast et offentligt servernavn/).waitFor();
  assert.equal(requests.filter(x=>x.path === 'login').length,0);
  await page.getByLabel('IMAP-server (TLS, port 993)').fill('imap.example.test');
  await page.locator('#external-submit').click();
  await page.locator('#workspace:not([hidden])').waitFor();
  const login = requests.find(x=>x.path === 'login');
  assert.match(login.root,/^\/e\/[0-9a-f]{32}\/$/);
  assert.deepEqual(login.body,{provider:'custom',address:'custom@example.test',password:'synthetic-custom',remember:false,
    servers:{imap:'imap.example.test',smtp:'smtp.example.test',smtpPort:587}});
});

test('provider availability opens Gmail fallback directly and hides unavailable Microsoft login', async t => {
  const {page,state,requests} = await fixture(t);
  state.providerFlags = {google:false,microsoft:false};
  await page.goto(origin+'/e/'+'b'.repeat(32)+'/?provider=google');
  await page.getByText('Google-login er ikke tilgængeligt. Du kan forbinde Gmail med en appadgangskode.').waitFor();
  assert.ok(await page.getByLabel('Appadgangskode',{exact:true}).isVisible());
  assert.equal(await page.locator('#provider-oauth').isVisible(),false);
  await page.locator('#provider').selectOption('microsoft');
  await page.getByText(/Microsoft-login afventer registrering/).waitFor();
  assert.equal(await page.locator('#external-submit').isVisible(),false);
  assert.equal(await page.locator('#provider-oauth').isVisible(),false);
  assert.equal(requests.filter(x=>x.path === 'oauth/start').length,0);
  state.providerFlags = null;
  await page.reload();
  await page.getByRole('button',{name:'Log ind med Google'}).click();
  await page.getByText(/Google-login er ikke tilgængeligt lige nu/).waitFor();
  assert.equal(requests.filter(x=>x.path === 'oauth/start').length,1);
});

test('logging out of an external slot clears its other open tab and keeps a separate Veyro inbox active', async t => {
  const {page,context,state,requests} = await fixture(t);
  state.internal = state.signedIn = true;
  state.externalPath = '/e/' + 'c'.repeat(32) + '/';
  await page.goto(origin+state.externalPath);
  const same = await context.newPage(), other = await context.newPage();
  await same.goto(origin+state.externalPath);
  await other.goto(origin);
  for (const tab of [page,same,other]) await tab.locator('.message-row').waitFor();
  await page.locator('#account-toggle').click();
  await page.locator('#sign-out').click();
  await same.locator('#external-login:not([hidden])').waitFor();
  assert.equal(await same.locator('#messages').textContent(),'');
  assert.equal(await other.locator('#address').textContent(), internal);
  assert.equal(await other.locator('#workspace').isVisible(), true);
  assert.equal(requests.filter(x => x.path === 'logout').at(-1).root, state.externalPath);
});
