import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {chromium, webkit} from 'playwright';

const origin = 'https://composer.example.test';
const files = [
  {name:'Årsrapport.pdf', mimeType:'application/pdf', buffer:Buffer.from([0, 128, 255, 7])},
  {name:'tom.txt', mimeType:'text/plain', buffer:Buffer.alloc(0)}
];
const record = {
  id:'1.4', folder:'inbox', from:'Eva <eva@example.test>', to:'you@example.test', subject:'Rapport', text:'Originaltekst',
  replyAddresses:['eva@example.test'], replyAllTo:['eva@example.test'], labels:[], hasAttachments:true,
  attachments:[{id:'2', name:'original.pdf', size:12}]
};
async function mailbox(t, engine = chromium, supportsAttachments = true) {
  const browser = await engine.launch(engine === chromium ? {channel:process.env.WEBMAIL_BROWSER} : {});
  t.after(() => browser.close());
  const context = await browser.newContext({viewport:{width:engine === webkit ? 375 : 1150,height:800}});
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const apiCalls = [], errors = [];
  page.on('pageerror', err => errors.push(String(err)));
  const state = {nextStatus:200, sessionStatus:200, supportsAttachments, legacyPost:false};
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    if (!path.startsWith('/api/')) {
      const file = path === '/' ? 'inbox.html' : path.slice(1);
      const contentType = {html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',woff2:'font/woff2'}[file.split('.').pop()];
      if (!/^[\w-]+\.(js|css|html|woff2|svg)$/.test(file)) return route.abort();
      return route.fulfill({contentType, body:await readFile(new URL('./assets/' + file, import.meta.url))});
    }
    const session = {email:path === '/api/login' ? req.postDataJSON().email : 'you@example.test', csrfToken:'synthetic-csrf'};
    if (state.supportsAttachments) session.capabilities = {sendAttachments:true};
    if (path === '/api/session' && state.sessionStatus !== 200)
      return route.fulfill({status:state.sessionStatus,json:{error:'Prøv igen.'}});
    const data = {
      '/api/session':session, '/api/login':session, '/api/labels':{labels:[],pending:[],hidden:[]},
      '/api/folders':{folders:[{id:'inbox',name:'INBOX',role:'inbox',unread:0}]},
      '/api/messages':{messages:[record]}, '/api/messages/1.4':record,
    };
    if (path === '/api/send' || path === '/api/scheduled') {
      const wire = req.postDataJSON();
      apiCalls.push({path, body:wire.attachmentSubmission ?? wire, wire, key:req.headers()['idempotency-key']});
      if (state.legacyPost && !(path === '/api/send' ? wire.to : wire.message?.to && wire.at))
        return route.fulfill({status:400, json:{error:'Kontrollér modtager, besked og længde.'}});
      const status = state.nextStatus;
      state.nextStatus = 200;
      return route.fulfill({status, json:status === 200 ? (path.endsWith('scheduled') ? {id:'plan',status:'pending'} : {sent:true}) : {error:'Midlertidig fejl'}});
    }
    return route.fulfill({status:Object.hasOwn(data,path) ? 200 : 404, json:data[path] || {}});
  });
  await page.goto(origin);
  await page.locator('.message-row').waitFor();
  t.after(() => assert.deepEqual(errors, []));
  return {page, state, apiCalls};
}

test('selected files survive closing and retries, preserve binary bytes, and clear after send', async t => {
  const {page, state, apiCalls} = await mailbox(t);
  await page.locator('#compose').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Arkiver', exact:true}).press('Enter');
  await (await chooser).setFiles(files);
  await page.locator('#recipient').fill('recipient@example.test');
  await page.locator('#close-compose').click();
  await page.locator('#compose').click();
  assert.equal(await page.locator('#draft-files li').count(), 2);
  assert.equal(await page.locator('#body').evaluate(el => el.required), false);
  state.nextStatus = 503;
  await page.locator('#send').click();
  await page.locator('#send-error').waitFor();
  assert.equal(await page.locator('#draft-files li').count(), 2);
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state:'hidden'});
  assert.equal(apiCalls.length, 2);
  assert.ok(apiCalls[0].key);
  assert.deepEqual(apiCalls[0], apiCalls[1]);
  assert.deepEqual(apiCalls[0].body.attachments, files.map(({name,buffer}) => ({filename:name, content:buffer.toString('base64')})));
  await page.locator('#compose').click();
  assert.equal(await page.locator('#draft-files li').count(), 0);
  assert.equal(await page.locator('#body').evaluate(el => el.required), true);
});

test('attachment changes renew retry key; invalid batch, keyboard removal, discard and session expiry', async t => {
  const {page, state, apiCalls} = await mailbox(t);
  await page.locator('#compose').click();
  await page.locator('#recipient').fill('recipient@example.test');
  const picker = page.locator('#attachment-input');
  await picker.setInputFiles(files);
  await picker.setInputFiles(Array.from({length:29}, (_, i) => ({...files[1],name:i + '.txt'})));
  await page.getByText('Du kan vedhæfte højst 30 filer.', {exact:false}).waitFor();
  assert.equal(await page.locator('#draft-files li').count(), 2);
  await picker.evaluate(el => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(16 * 1024 * 1024)], 'for-stor.bin'));
    el.files = dt.files;
    el.dispatchEvent(new Event('change'));
  });
  await page.getByText('De vedhæftede filer må højst fylde 16 MiB i alt.', {exact:false}).waitFor();
  state.nextStatus = 503;
  await page.locator('#send').click();
  await page.locator('#send-error').waitFor();
  const first = page.getByRole('button',{name:'Fjern Årsrapport.pdf'});
  await first.press('Enter');
  assert.equal(await page.locator(':focus').getAttribute('aria-label'), 'Fjern tom.txt');
  assert.equal(await page.locator('#draft-files li').count(), 1);
  state.nextStatus = 401;
  await page.locator('#send').click();
  await page.locator('#login').waitFor();
  assert.notEqual(apiCalls[0].key, apiCalls[1].key);
  assert.equal(await page.locator('#draft-files li').count(), 0);
  await page.locator('#email').fill('other@example.test');
  await page.locator('#password').fill('fixture-only');
  await page.locator('#login-submit').click();
  await page.locator('#compose').click();
  assert.equal(await page.locator('#address').textContent(), 'other@example.test');
  await picker.setInputFiles(files[1]);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#discard').click();
  await page.locator('#compose').click();
  assert.equal(await page.locator('#draft-files li').count(), 0);
});

test('the mobile composer combines selected photos and documents in one message', async t => {
  const {page, apiCalls} = await mailbox(t, webkit);
  const photo = {name:'kvittering.jpg', mimeType:'image/jpeg', buffer:Buffer.from([255,216,255,217])};
  await page.locator('#compose').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', {name:'Billeder', exact:true}).click();
  const picker = await chooser;
  assert.equal(picker.isMultiple(), true);
  assert.equal(await picker.element().getAttribute('accept'), 'image/*');
  assert.equal(await picker.element().getAttribute('capture'), null);
  await picker.setFiles(photo);
  await page.locator('#attachment-input').setInputFiles(files[0]);
  await page.locator('#recipient').fill('recipient@example.test');
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state:'hidden'});
  assert.deepEqual(apiCalls[0].body.attachments, [photo, files[0]].map(file => ({
    filename:file.name, content:file.buffer.toString('base64'),
  })));
});

test('unreadable files identify the failed selection and keep the draft available for retry or removal', async t => {
  const {page, apiCalls} = await mailbox(t);
  await page.locator('#compose').click();
  await page.locator('#recipient').fill('recipient@example.test');
  const picker = page.locator('#attachment-input');
  await picker.setInputFiles(files[0]);
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function () {
      FileReader.prototype.readAsDataURL = read;
      this.dispatchEvent(new Event('error'));
    };
  });
  await page.locator('#send').click();
  await page.getByText('Kunne ikke læse Årsrapport.pdf.',{exact:false}).waitFor();
  assert.equal(apiCalls.length, 0);
  assert.equal(await page.locator('#draft-files li').count(), 1);
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state:'hidden'});
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].body.attachments[0].content, files[0].buffer.toString('base64'));
});

test('reply and scheduled forward carry uploaded files alongside original message references', async t => {
  const {page, apiCalls} = await mailbox(t, webkit);
  const more = page.locator('#messages .more-actions').first();
  await more.click();
  await page.getByRole('menuitem',{name:'Svar',exact:true}).click();
  await page.locator('#attachment-input').setInputFiles(files[0]);
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state:'hidden'});
  assert.equal(apiCalls[0].body.replyToId, record.id);
  assert.equal(apiCalls[0].body.replyToFolder, 'inbox');
  assert.equal(apiCalls[0].body.attachments[0].content, files[0].buffer.toString('base64'));
  await more.click();
  await page.getByRole('menuitem',{name:'Videresend',exact:true}).click();
  await page.locator('#recipient').fill('recipient@example.test');
  await page.locator('#attachment-input').setInputFiles(files[1]);
  await page.locator('#schedule-toggle').click();
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state:'hidden'});
  assert.equal(apiCalls[1].path, '/api/scheduled');
  assert.ok(apiCalls[1].body.at > Date.now() / 1000);
  assert.deepEqual(apiCalls[1].body.message.forwardFiles, {id:record.id,folder:'inbox'});
  assert.deepEqual(apiCalls[1].body.message.attachments, [{filename:'tom.txt',content:''}]);
});


test('an old origin keeps uploads unavailable and still accepts ordinary text mail', async t => {
  const {page, state, apiCalls} = await mailbox(t, chromium, false);
  state.legacyPost = true;
  await page.locator('#compose').click();
  assert.equal(await page.locator('#attach-files').isDisabled(), true);
  assert.equal(await page.locator('#attachment-input').isDisabled(), true);
  assert.equal(await page.locator('#attach-photos').isDisabled(), true);
  assert.equal(await page.locator('#photo-input').isDisabled(), true);
  await page.getByText('Vedhæftninger er midlertidigt utilgængelige.').waitFor();
  await page.locator('#recipient').fill('recipient@example.test');
  await page.locator('#body').fill('Almindelig mail');
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state:'hidden'});
  assert.equal(apiCalls[0].wire.to,'recipient@example.test');
  assert.equal(apiCalls[0].wire.attachmentSubmission,undefined);
  state.supportsAttachments = true;
  await page.locator('#compose').click();
  await page.locator('#attach-files:enabled').waitFor();
});

test('capability loss and an origin rollback preserve selected files without a text-only delivery', async t => {
  const {page, state, apiCalls} = await mailbox(t);
  await page.locator('#compose').click();
  await page.locator('#recipient').fill('recipient@example.test');
  await page.locator('#body').fill('Se filen');
  await page.locator('#attachment-input').setInputFiles(files[0]);
  state.sessionStatus = 503;
  await page.locator('#send').click();
  await page.getByText(/Dine filer ligger stadig i kladden/).waitFor();
  assert.equal(apiCalls.length, 0);
  state.sessionStatus = 200;
  state.supportsAttachments = false;
  await page.locator('#send').click();
  await page.locator('#send:enabled').waitFor();
  assert.equal(apiCalls.length, 0);
  assert.equal(await page.locator('#draft-files li').count(),1);
  state.supportsAttachments = true;
  state.legacyPost = true; // GET succeeded just before the handling origin was rolled back.
  for (const scheduled of [false,true]) {
    if (scheduled) await page.locator('#schedule-toggle').click();
    await page.locator('#send').click();
    await page.getByText('Kontrollér modtager, besked og længde.').waitFor();
    const wire = apiCalls.at(-1).wire;
    assert.deepEqual(Object.keys(wire), ['attachmentSubmission']);
    const original = scheduled ? wire.attachmentSubmission.message : wire.attachmentSubmission;
    assert.equal(original.to, 'recipient@example.test');
    assert.equal(original.attachments[0].filename, files[0].name);
    assert.equal(await page.locator('#draft-files li').count(),1);
  }
  state.legacyPost = false;
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state:'hidden'});
  assert.equal(apiCalls.at(-1).key,apiCalls.at(-2).key);
  assert.equal(apiCalls.at(-1).body.message.attachments[0].content,files[0].buffer.toString('base64'));
});
