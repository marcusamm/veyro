import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';

// Browser regression for native right-click, touch controls, and the actual compose flow.
// Every API call stays in this fixture. An opt-in check fetches only the public static assets.
let browser;
before(async () => { browser = await chromium.launch({ channel: process.env.WEBMAIL_BROWSER || undefined }); });
after(async () => { await browser?.close(); });

const liveAssets = process.env.WEBMAIL_LIVE_ASSETS === '1';
const origin = liveAssets ? 'https://mail.veyro.dk' : 'https://webmail.test';
const csrf = 'fixture-token';
const mail = {
  id: '1.1', from: 'Anne <anne@example.test>', to: 'you@example.test', subject: 'Projekt',
  senderAddress: 'anne@example.test', replyAddresses: ['anne@example.test'],
  replyAllTo: ['anne@example.test'], replyAllCc: ['cc@example.test'], unread: true,
  labels: [], text: 'Original mailtekst', hasAttachments: true,
  attachments: [{id: '2', name: 'projekt.pdf', size: 100}], date: '2026-11-25T12:00:00Z',
};
const folders = ['inbox', 'sent', 'drafts', 'archive', 'junk', 'trash'].map(role => ({ id: role, name: role, role, unread: 0 }));
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };

async function mailbox(t, options = {}, extraMails = [], canManageRecovery, canManageOrganizations = false) {
  const {fixtureClock, ...contextOptions} = options;
  const context = await browser.newContext(contextOptions);
  t.after(() => context.close());
  const writes = [], lists = [], errors = [];
  const fixtures = structuredClone([mail, ...extraMails]).map(item => ({folder:'inbox', ...item}));
  const catalog = new Set(fixtures.flatMap(item => item.labels));
  context.on('page', page => page.on('pageerror', error => errors.push(String(error))));
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    assert.equal(url.origin, origin);
    const path = url.pathname;
    if (!path.startsWith('/api/')) {
      const name = path === '/' ? 'inbox.html' : path === '/message-frame' ? 'message-frame.html' : path.slice(1);
      assert.equal(request.method(), 'GET');
      assert.ok(['theme.css', 'theme.js', 'device-login.js', 'inbox.html', 'inbox.css', 'inbox.js', 'organizer.js', 'mail-notifications.js', 'favicon.svg', 'manrope.woff2', 'message-frame.html', 'message-frame.js'].includes(name));
      if (liveAssets) {
        const response = await route.fetch({maxRedirects: 0});
        assert.equal(response.status(), 200);
        return route.fulfill({response});
      }
      const data = await readFile(new URL('./assets/' + name, import.meta.url));
      return route.fulfill({body: data, contentType: mime[name.split('.').pop()], headers: {
        'Content-Security-Policy': path === '/message-frame'
          ? `default-src 'none'; script-src ${origin}/message-frame.js; style-src 'unsafe-inline'; img-src data:${url.searchParams.get('images') === '1' ? ' https:' : ''}; font-src 'none'; connect-src 'none'; frame-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox`
          : "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
        'X-Frame-Options': path === '/message-frame' ? 'SAMEORIGIN' : 'DENY',
      }});
    }
    let json;
    if (request.method() === 'POST') {
      assert.equal(request.headers()['x-csrf-token'], csrf);
      const body = request.postDataJSON();
      writes.push({path, folder: url.searchParams.get('folder'), body});
      const fixture = fixtures.find(item => item.folder === url.searchParams.get('folder') && path.split('/')[3] === item.id);
      if (body.action === 'label') { fixture.labels = [...new Set([...fixture.labels,body.label])]; catalog.add(body.label); }
      if (body.action === 'unlabel') fixture.labels = fixture.labels.filter(label => label !== body.label);
      if (body.action === 'read' || body.action === 'unread') fixture.unread = body.action === 'unread';
      if (body.action === 'star' || body.action === 'unstar') fixture.starred = body.action === 'star';
      if (body.action === 'important' || body.action === 'unimportant') fixture.important = body.action === 'important';
      if (path === '/api/labels') {
        if (body.operation === 'create') catalog.add(body.name);
        if (body.operation === 'rename' || body.operation === 'delete') {
          catalog.delete(body.name);
          if (body.operation === 'rename') catalog.add(body.newName);
          for (const item of fixtures) item.labels = item.labels.flatMap(name =>
            name !== body.name ? [name] : body.operation === 'rename' ? [body.newName] : []);
        }
        json = {labels:[...catalog], hidden:[], pending:[]};
      } else json = path === '/api/send' ? {sent:true} : {ok:true};
    } else if (path === '/api/browser-accounts') json = {slots:['default']};
    else if (path === '/api/session') json = {email: 'you@example.test', csrfToken: csrf, canManageRecovery, canManageOrganizations, canManageLabels:true};
    else if (path === '/api/folders') json = {folders:folders.map(folder => ({...folder,
      unread:fixtures.filter(item => item.folder === folder.id && item.unread).length}))};
    else if (path === '/api/labels') json = {labels:[...catalog], hidden:[], pending:[]};
    else if (path === '/api/scheduled' || path === '/api/subscriptions') json = {items:[],next:null};
    else if (path === '/api/messages') {
      lists.push(url.searchParams);
      const view = url.searchParams.get('view'), label = url.searchParams.get('label');
      let matched = fixtures;
      if (view === 'starred' || view === 'important') matched = matched.filter(item => item[view]);
      else if (view !== 'all' && view !== 'labels') matched = matched.filter(item => item.folder === url.searchParams.get('folder'));
      if (label) matched = matched.filter(item => item.labels.includes(label));
      const after = url.searchParams.get('cursor');
      const offset = after ? matched.findIndex(item => JSON.stringify([item.folder,item.id]) === after) + 1 : 0;
      json = {messages: matched.slice(offset, offset + 30).map(({text, html, security, attachments, ...summary}) => summary),
        nextCursor: offset + 30 < matched.length ? JSON.stringify([matched[offset + 29].folder, matched[offset + 29].id]) : null, availableLabels: [...catalog]};
    } else if (path.startsWith('/api/messages/')) {
      const fixture = fixtures.find(item => item.id === path.split('/')[3] && item.folder === url.searchParams.get('folder'));
      assert.ok(fixture, 'Mail detail must use the original folder');
      fixture.unread = false; json = fixture;
    }
    else throw Error('Unexpected route ' + path);
    return route.fulfill({json});
  });
  const page = await context.newPage();
  if (fixtureClock) await page.clock.install();
  await page.goto(origin);
  await page.locator('.message-row').first().waitFor();
  t.after(() => assert.deepEqual(errors, []));
  return {page, writes, lists, fixtures};
}

test('mail received after Back appears on the timer without replacing the focused row', async t => {
  const {page, fixtures} = await mailbox(t, {fixtureClock:true,viewport:{width:375,height:700},isMobile:true,hasTouch:true});
  const original = page.locator('.message-row[data-id="1.1"]');
  await original.click();
  await page.locator('#paper h2').waitFor();
  await page.locator('#back').click();
  assert.ok(await original.evaluate(el => el === document.activeElement));
  await original.evaluate(el => { window.focusedBeforeSync = el; });
  fixtures.unshift({...fixtures[0], id:'1.2', subject:'Ny ankomst', unread:true});
  await page.clock.fastForward(60000);
  await page.getByText('Ny ankomst', {exact:true}).waitFor();
  assert.ok(await original.evaluate(el => el === document.activeElement && el === window.focusedBeforeSync));
  await page.locator('#folders [data-id="inbox"][aria-label="Indbakke, 1 ulæste"]').waitFor({state:'attached'});
  assert.equal(await page.locator('.message-row').count(), 2);
});

test('All mail refresh preserves loaded pages and resumes after new arrivals without gaps or duplicates', async t => {
  const extra = Array.from({length:64}, (_, i) => ({...mail, id:'1.' + (i + 2), subject:'Besked ' + (i + 2)}));
  const {page, fixtures, lists} = await mailbox(t, {}, extra);
  await page.locator('#folders [data-id="view:all"]').click();
  const rows = page.locator('.message-row');
  await page.locator('#older').click();
  const oldest = page.locator('.message-row[data-id="1.60"]');
  await oldest.waitFor();
  await oldest.focus();
  fixtures.unshift({...fixtures[0], id:'1.66', subject:'Ny i alle mails'});
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByText('Ny i alle mails', {exact:true}).waitFor();
  assert.equal(await rows.count(), 61);
  assert.ok(await oldest.evaluate(el => el === document.activeElement));
  const previous = lists.length;
  await page.locator('#older').click();
  await page.locator('.message-row[data-id="1.65"]').waitFor();
  assert.equal(lists.length - previous, 1, 'a connected head keeps the already loaded tail cursor');
  assert.deepEqual(await rows.evaluateAll(items => items.map(el => el.dataset.id)), fixtures.map(item => item.id));
  assert.ok(await page.locator('#older').isHidden());
});

test('a failed refresh keeps visible mail and offers retry; an open composer pauses automatic requests', async t => {
  const {page, fixtures} = await mailbox(t, {fixtureClock:true});
  await page.route('**/api/messages?*', route => route.fulfill({status:503, json:{error:'Prøv igen.'}}), {times:1});
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('#retry-list').waitFor();
  assert.match(await page.locator('#list-state').textContent(), /Mailoversigten kunne ikke opdateres/);
  assert.equal(await page.locator('.message-row').count(), 1);
  fixtures.unshift({...fixtures[0], id:'1.2', subject:'Efter genforbindelse'});
  await page.locator('#retry-list').click();
  await page.getByText('Efter genforbindelse', {exact:true}).waitFor();
  assert.ok(await page.locator('#retry-list').isHidden());
  await page.locator('#compose').click();
  await page.locator('#body').fill('Min kladde');
  const requests = [];
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  await page.clock.fastForward(60000);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  assert.deepEqual(requests.filter(path => ['/api/messages', '/api/folders'].includes(path)), []);
  assert.equal(await page.locator('#body').inputValue(), 'Min kladde');
});

test('a full new first page retains older rows while missing pages are fetched in order', async t => {
  const extra = Array.from({length:64}, (_, i) => ({...mail, id:'1.' + (i + 2)}));
  const {page, fixtures} = await mailbox(t, {}, extra);
  await page.locator('#older').click();
  await page.locator('.message-row[data-id="1.60"]').waitFor();
  fixtures.unshift(...Array.from({length:35}, (_, i) => ({...fixtures[0], id:'2.' + (i + 1)})));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.locator('.message-row[data-id="2.1"]').waitFor();
  assert.equal(await page.locator('.message-row').count(), 90);
  await page.locator('#older').click();
  await page.locator('.message-row[data-id="1.65"]').waitFor();
  assert.deepEqual(await page.locator('.message-row').evaluateAll(items => items.map(el => el.dataset.id)), fixtures.map(item => item.id));
});

test('an expired All mail cursor rebuilds the range and reaches the next older page', async t => {
  const extra = Array.from({length:94}, (_, i) => ({...mail, id:'1.' + (i + 2)}));
  const {page, fixtures} = await mailbox(t, {}, extra);
  await page.locator('#folders [data-id="view:all"]').click();
  await page.locator('#older').click();
  await page.locator('.message-row[data-id="1.60"]').waitFor();
  await page.route('**/api/messages?*cursor=*', route => route.fulfill({status:409, json:{error:'Visningen er ændret.'}}), {times:1});
  await page.locator('#older').click();
  await page.locator('.message-row[data-id="1.90"]').waitFor();
  assert.deepEqual(await page.locator('.message-row').evaluateAll(items => items.map(el => el.dataset.id)), fixtures.slice(0,90).map(item => item.id));
});

test('opens mail links safely with formatted text, the real destination and no fetched mail resources', async t => {
  const sample = {
    ...mail, id: '1.2', security: {status: 'clean', reasons: []}, text: 'Tekstversion',
    html: '<div id="from-message" style="color:red"><p><strong>Hjælp</strong> ' +
      '<a href="https://docs.example.test/start" target="_self" id="remote-link" ping="/unexpected">andet.example.test</a></p>' +
      '<a href="mailto:team@example.test">Skriv til os</a> ' +
      '<a href="data:,Eksempel">Datatekst</a> <a href="javascript:">Anden protokol</a> ' +
      '<a href="/intern">Relativ sti</a> <a href="https://person@docs.example.test/">Ugyldig adresse</a>' +
      '<img src="/favicon.svg?message-test" alt="Billede"><iframe src="https://media.example.test/frame"></iframe>' +
      '<script type="application/json">{"fixture":true}</script><p>https://docs.example.test/tekst</p></div>',
  };
  const {page} = await mailbox(t, {}, [sample]);
  const fetched = [];
  page.context().on('request', request => fetched.push(request.url()));
  await page.locator('li[data-mail="1.2"] .message-row').click();
  const body = page.frameLocator('.mail-frame').locator('body');
  await body.getByText('Hjælp', {exact:true}).waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(fetched.some(url => /message-test|media\.example\.test|unexpected/.test(url)), false);
  assert.equal(await body.locator('strong').textContent(), 'Hjælp');
  assert.equal(await body.locator('a[href]').count(), 3);
  assert.equal(await body.locator('iframe,[ping],[onclick]').count(), 0);
  assert.equal(await body.locator('strong').evaluate(el => getComputedStyle(el).color), 'rgb(255, 0, 0)');
  assert.equal(await body.getByText('Datatekst', {exact: false}).first().isVisible(), true);
  const external = body.getByRole('link', {name: 'andet.example.test'});
  assert.equal(await external.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(await external.getAttribute('referrerpolicy'), 'no-referrer');
  assert.match(await external.getAttribute('title'), /docs\.example\.test/);
  assert.equal(await body.getByRole('link', {name: 'Skriv til os'}).getAttribute('href'), 'mailto:team@example.test');
  let referer;
  await page.context().route('https://docs.example.test/start', route => {
    referer = route.request().headers().referer;
    return route.fulfill({contentType: 'text/html', body: 'Testside'});
  });
  const opened = page.context().waitForEvent('page');
  await external.click();
  const destination = await opened;
  await destination.waitForLoadState();
  assert.equal(destination.url(), 'https://docs.example.test/start');
  assert.equal(await destination.locator('body').textContent(), 'Testside');
  assert.equal(await destination.evaluate(() => window.opener === null), true);
  assert.equal(referer, undefined);
});

test('right-click and keyboard actions inside a rich mail target that mail while links retain their native menu', async t => {
  const rich = {...mail, id: '1.2', subject: 'HTML-mail',
    html: '<p id="context-text">Mailens originale tekst</p><a href="https://docs.example.test/">Åbn dokumentet</a>'};
  const {page, writes} = await mailbox(t, {viewport: {width: 1440, height: 1000}}, [rich]);
  await page.locator('li[data-mail="1.2"] .message-row').click();
  const content = page.frameLocator('.mail-frame');
  const paragraph = content.locator('#context-text');
  await paragraph.waitFor();
  await page.locator('.mail-frame:not([aria-busy])').waitFor();
  const textBox = await paragraph.boundingBox();
  await paragraph.click({button: 'right', position: {x: 12, y: 10}});
  await page.getByRole('menu').waitFor();
  const menuBox = await page.getByRole('menu').boundingBox();
  assert.ok(Math.abs(menuBox.x - Math.max(6, Math.min(textBox.x + 12, 1440 - menuBox.width - 6))) < 2);
  assert.ok(Math.abs(menuBox.y - Math.max(6, Math.min(textBox.y + 10, 1000 - menuBox.height - 6))) < 2);
  await page.keyboard.press('Escape');
  const nativeAllowed = await content.getByRole('link', {name: 'Åbn dokumentet'}).evaluate(link =>
    link.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 10, clientY: 10})));
  assert.equal(nativeAllowed, true, 'Link context menus must not be prevented');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.getByRole('menu').isVisible(), false);
  await paragraph.click();
  await page.keyboard.press('Shift+F10');
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/messages/1.2/action?folder=inbox') && response.request().method() === 'POST'),
    page.getByRole('menuitem', {name: 'Føj til huskeliste', exact: true}).click(),
  ]);
  assert.deepEqual(writes, [{path: '/api/messages/1.2/action', folder: 'inbox', body: {action: 'task'}}]);
});

test('shows legacy status, preserves punctuation and keeps suspect HTML links usable on mobile', async t => {
  const legacy = {...mail, id: '1.2', text: 'Se (https://docs.example.test/kursus_(A)).\n' +
    'Svar på mailto:anne@example.test eller åbn http://docs.example.test/a.'};
  const suspect = {...mail, id: '1.3', text: 'Tekst', html: '<p><a href="https://portal.example.test">Åbn demoen</a></p>',
    security: {status:'suspicious', reasons:['Linkteksten kan være vildledende.']}};
  const oldHtml = {...suspect, id:'1.4', security: undefined, text: '',
    html: '<p>Aftale</p><dl><dt>Booking</dt><dd><a href="https://portal.example.test">Åbn demoen</a></dd></dl>'};
  const dangerous = {...legacy, id:'1.5', html: '<p>Skjult HTML</p>', security: {status:'dangerous', reasons:[]}};
  const {page} = await mailbox(t, {viewport:{width:375,height:700}, isMobile:true, hasTouch:true},
    [legacy, suspect, oldHtml, dangerous]);
  async function open(id) {
    if (await page.locator('#back').isVisible()) await page.locator('#back').tap();
    await page.locator('li[data-mail="' + id + '"] .message-row').tap();
    await page.locator('.letter .mail-scan').waitFor();
  }
  await open(legacy.id);
  assert.equal(await page.locator('.mail-scan.unknown').isVisible(), true);
  assert.equal(await page.locator('.letter-body').textContent(), legacy.text);
  assert.deepEqual(await page.locator('.body-link').evaluateAll(links => links.map(link => link.href)),
    ['https://docs.example.test/kursus_(A)', 'mailto:anne@example.test', 'http://docs.example.test/a']);
  await open(suspect.id);
  assert.match(await page.locator('.mail-scan.suspicious').textContent(), /Linkteksten/);
  assert.equal(await page.frameLocator('.mail-frame').getByRole('link', {name:'Åbn demoen'}).getAttribute('href'), 'https://portal.example.test/');
  assert.match(await page.frameLocator('.mail-frame').getByRole('link', {name:'Åbn demoen'}).getAttribute('title'), /portal\.example\.test/);
  assert.equal(await page.locator('.attachments a').count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await open(oldHtml.id);
  assert.equal(await page.locator('.mail-scan.unknown').isVisible(), true);
  assert.equal(await page.frameLocator('.mail-frame').locator('dd').getByRole('link', {name:'Åbn demoen'}).getAttribute('href'), 'https://portal.example.test/');
  await open(dangerous.id);
  assert.equal(await page.locator('.mail-scan.dangerous').isVisible(), true);
  assert.equal(await page.locator('.letter-body a').count(), 0);
  assert.doesNotMatch(await page.locator('.letter-body').textContent(), /Skjult HTML/);
});

test('customer account menu only offers the actions available for its mailbox', async t => {
  const {page} = await mailbox(t, {}, [], false);
  await page.locator('#account-toggle').click();
  assert.equal(await page.locator('#open-recovery-settings').isVisible(), false);
  assert.equal(await page.locator('#open-administration').isVisible(), false);
  assert.equal(await page.getByRole('link', {name: 'AI-forbindelser'}).isVisible(), true);
});

test('the operator can open the organization window from the account menu', async t => {
  const {page} = await mailbox(t, {}, [], true, true);
  await page.locator('#account-toggle').click();
  const link = page.getByRole('link', {name:'Mailadministration'});
  assert.equal(await link.isVisible(), true);
  assert.equal(await link.getAttribute('href'), '/administration');
});

test('uses the targeted row with native contextmenu, keyboard navigation, and safe reply-all recipients', async t => {
  const {page, writes} = await mailbox(t);
  const row = page.locator('.message-row');
  await row.click({button: 'right'});
  await page.getByRole('menu').waitFor();
  const box = await page.getByRole('menu').boundingBox();
  assert.ok(box.x > 0 && box.y > 0 && box.x + box.width <= page.viewportSize().width);
  assert.equal(await row.getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('menu').isVisible(), false);
  await row.focus();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator(':focus').textContent(), 'Svar alle');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#recipient').inputValue(), 'anne@example.test');
  assert.equal(await page.locator('#cc').inputValue(), 'cc@example.test');
  await page.locator('#body').fill('Tak for mailen.');
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state: 'hidden'});
  assert.deepEqual(writes[0].body, {to: 'anne@example.test', cc: 'cc@example.test', subject: 'Re: Projekt',
    text: 'Tak for mailen.', replyToFolder: 'inbox', replyToId: '1.1'});
});

test('right-clicking an unopened second row acts on that mail and keeps the first mail open', async t => {
  const other = {...mail, id: '1.2', subject: 'Anden mail', unread: true, from: 'Bob <bob@example.test>'};
  const {page, writes} = await mailbox(t, {}, [other]);
  const first = page.locator('li[data-mail="1.1"] .message-row');
  const second = page.locator('li[data-mail="1.2"] .message-row');
  await first.click();
  await page.locator('.letter h2').waitFor();
  assert.equal(await page.locator('.letter h2').textContent(), 'Projekt');
  assert.equal(await first.getAttribute('aria-pressed'), 'true');
  await second.click({button: 'right'});
  assert.equal(await second.getAttribute('aria-pressed'), 'false');
  assert.ok((await second.getAttribute('class')).includes('unread'));
  await page.getByRole('menuitem', {name: 'Markér som læst', exact: true}).click();
  await page.locator('li[data-mail="1.2"] .message-row:not(.unread)').waitFor();
  assert.equal(await page.locator('.letter h2').textContent(), 'Projekt');
  assert.equal(await first.getAttribute('aria-pressed'), 'true');
  assert.equal(await second.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(writes, [{path: '/api/messages/1.2/action', folder: 'inbox', body: {action: 'read'}}]);
});

test('opens the same message in another window and forwards the original as an EML without a comment', async t => {
  const {page, writes} = await mailbox(t);
  const more = page.locator('.message-list .more-actions');
  await more.click();
  const nextWindow = page.context().waitForEvent('page');
  await page.getByRole('menuitem', {name: 'Åbn i et nyt vindue'}).click();
  const popup = await nextWindow;
  await popup.locator('.letter h2').waitFor();
  assert.equal(await popup.locator('.letter h2').textContent(), 'Projekt');
  await popup.close();
  await more.click();
  await page.getByRole('menuitem', {name: 'Videresend som vedhæftet fil'}).click();
  assert.equal(await page.locator('#forward-files').isVisible(), true);
  await page.locator('#recipient').fill('team@example.test');
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state: 'hidden'});
  assert.deepEqual(writes[0].body.forwardAttachment, {folder: 'inbox', id: '1.1'});
  assert.equal(writes[0].body.replyToId, undefined);
});

test('normal forwarding copies the message text and includes the original files', async t => {
  const {page, writes} = await mailbox(t);
  await page.locator('.message-row').click({button: 'right'});
  await page.getByRole('menuitem', {name: 'Videresend', exact: true}).click();
  await page.locator('#composer').waitFor();
  assert.ok((await page.locator('#body').inputValue()).includes('Original mailtekst'));
  await page.locator('#recipient').fill('team@example.test');
  await page.locator('#send').click();
  await page.locator('#composer').waitFor({state: 'hidden'});
  assert.deepEqual(writes[0].body.forwardFiles, {folder: 'inbox', id: '1.1'});
  assert.equal(writes[0].body.forwardAttachment, undefined);
  assert.equal(writes[0].body.replyToId, undefined);
});

test('shows the reader and organizer on a touch viewport, persists labels and sets a future snooze', async t => {
  const {page, writes, lists} = await mailbox(t, {viewport: {width: 375, height: 700}, isMobile: true, hasTouch: true});
  await page.locator('.message-row').tap();
  await page.locator('.letter .more-actions').tap();
  await page.getByRole('menuitem', {name: 'Etiketter'}).tap();
  await page.getByRole('menuitem', {name: 'Ny etiket'}).tap();
  await page.locator('#new-label').fill('Kunder');
  await page.locator('#save-label').tap();
  await page.locator('#label-dialog').waitFor({state: 'hidden'});
  await page.locator('#back').tap();
  await page.locator('#label-filter').selectOption('Kunder');
  await page.locator('.mail-label').waitFor();
  assert.equal(lists.at(-1).get('label'), 'Kunder');
  assert.deepEqual(writes[0], {path: '/api/messages/1.1/action', folder: 'inbox', body: {action: 'label', label: 'Kunder'}});
  await page.locator('.message-list .more-actions').tap();
  await page.getByRole('menuitem', {name: 'Udsæt', exact: true}).tap();
  await page.locator('#save-snooze').tap();
  await page.locator('#snooze-dialog').waitFor({state: 'hidden'});
  assert.equal(writes[1].path, '/api/messages/1.1/snooze');
  assert.ok(Date.parse(writes[1].body.until) > Date.now());
  await page.locator('#folder-view').selectOption('snoozed');
  await page.locator('.message-list .more-actions').tap();
  await Promise.all([
    page.waitForResponse(response => response.url().includes('/snooze?')),
    page.getByRole('menuitem', {name: 'Flyt tilbage til indbakken nu'}).tap(),
  ]);
  assert.equal(writes[2].body.until, null);
});

test('company views open and update the exact mail when an archive and inbox mail share a UID', async t => {
  const archived = {...mail, folder:'archive', subject:'Projekt i arkivet', labels:['Projektleder']};
  const {page, writes} = await mailbox(t, {}, [archived]);
  const nav = id => page.locator('#folders button[data-id="view:' + id + '"]');
  await nav('all').click();
  const row = page.locator('.message-row[data-folder="archive"]');
  await row.waitFor();
  assert.equal(await page.locator('.message-row').count(), 2);
  await row.click();
  await page.getByRole('heading', {name:archived.subject}).waitFor();
  assert.match(await page.locator('.attachments a').getAttribute('href'), /folder=archive$/);
  const menu = page.locator('.letter .more-actions');
  await menu.click();
  await page.getByRole('menuitem', {name:'Stjernemarkér',exact:true}).click();
  await row.getByRole('img',{name:'Stjernemarkeret'}).waitFor();
  assert.equal(writes.at(-1).folder, 'archive');
  await nav('starred').click();
  await page.locator('li[data-mail] .message-row').waitFor();
  assert.equal(await page.locator('.message-row').count(), 1);
  assert.equal(await row.textContent().then(value => value.includes(archived.subject)), true);
  await row.click({button:'right'});
  await page.getByRole('menuitem', {name:'Markér som vigtig',exact:true}).click();
  await row.getByRole('img',{name:'Vigtig'}).waitFor();
  await nav('important').click();
  await row.click({button:'right'});
  await page.getByRole('menuitem', {name:'Fjern vigtigmarkering',exact:true}).click();
  await page.locator('#list-state').getByText('Ingen mails i denne visning.').waitFor();
  assert.deepEqual(writes.map(write => [write.folder,write.body.action]), [['archive','star'],['archive','important'],['archive','unimportant']]);
});

test('mobile company folders reach all five categories, scheduled mail, subscriptions and physical mailboxes', async t => {
  const {page,lists} = await mailbox(t, {viewport:{width:375,height:700},isMobile:true,hasTouch:true});
  const chooser = page.locator('#choose-mail-view'), nav = page.locator('#folders');
  for (const [id,title] of [['purchases','Køb'],['social','Sociale medier'],['updates','Opdateringer'],['forums','Fora'],['promotions','Promoveringer']]) {
    await chooser.tap();
    await nav.locator('[data-id="view:'+id+'"]').tap();
    await page.locator('#folder-title').getByText(title,{exact:true}).waitFor();
    await page.locator('.message-row').first().waitFor();
    assert.equal(lists.at(-1).get('category'), id);
    assert.equal(lists.at(-1).get('folder'), 'inbox');
    assert.equal(await chooser.getAttribute('aria-expanded'), 'false');
  }
  await chooser.tap();
  await nav.locator('[data-id="view:scheduled"]').tap();
  await page.getByText(/^Ingen planlagte mails/).waitFor();
  assert.equal(await page.locator('#search').isVisible(), false);
  await chooser.tap();
  await nav.locator('[data-id="view:subscriptions"]').tap();
  await page.getByText(/^Ingen mails i indbakken har angivet/).waitFor();
  await chooser.tap();
  await nav.locator('[data-id="trash"]').tap();
  await page.getByText('Mappen er tom.',{exact:true}).waitFor();
  assert.equal(lists.at(-1).get('folder'), 'trash');
  assert.equal(await page.locator('#search').isVisible(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('company mailbox applies several labels, filters across folders and manages catalog entries', async t => {
  const sent = {...mail, folder:'sent', id:'1.1', subject:'Opfølgning', labels:['Kunder','Fælles']};
  const {page, writes} = await mailbox(t, {}, [sent]);
  const shelf = page.locator('#sidebar-labels');
  const exact = name => ({name, exact:true});
  await shelf.getByRole('button', exact('Opret ny etiket')).click();
  await page.locator('#catalog-name').fill('Projekt A');
  await page.locator('#save-catalog').click();
  await shelf.getByRole('button', exact('Projekt A')).waitFor();
  await page.locator('.message-row').first().click();
  await page.getByRole('button', exact('Etiketter')).click();
  await page.getByRole('checkbox', exact('Projekt A')).check();
  await page.getByRole('checkbox', exact('Kunder')).check();
  await page.locator('#new-label').fill('Haster');
  await page.locator('#save-label').click();
  await page.locator('#paper .mail-label', {hasText:'Haster'}).waitFor();
  assert.deepEqual(writes.filter(write => write.body.action === 'label').map(write => write.body.label).sort(), ['Haster','Kunder','Projekt A'].sort());
  await shelf.getByRole('button', exact('Kunder')).click();
  await page.locator('.message-row[data-folder="sent"]').click();
  await page.getByRole('button', exact('Etiketter')).click();
  await page.getByRole('checkbox', exact('Kunder')).uncheck();
  await page.locator('#save-label').click();
  await page.locator('.message-row[data-folder="sent"]').waitFor({state:'detached'});
  assert.ok(writes.some(w => w.folder === 'sent' && w.body.action === 'unlabel'));
  await shelf.getByRole('button', exact('Administrer etiketter')).click();
  await page.getByRole('button', exact('Omdøb Projekt A')).click();
  await page.locator('#catalog-name').fill('Arkiveret');
  await page.locator('#save-catalog').click();
  await page.getByRole('button', exact('Fjern Arkiveret')).click();
  await page.locator('#save-catalog').click();
  await page.getByRole('button', exact('Fjern Arkiveret')).waitFor({state:'detached'});
  await page.locator('#close-catalog').click();
  await page.reload();
  await shelf.getByRole('button', exact('Haster')).click();
  await page.locator('.message-row[data-folder="inbox"]').waitFor();
  assert.equal(await shelf.getByRole('button', exact('Arkiveret')).count(), 0);
});

test('company mailbox schedules, cancels and opens a subscription cancellation draft', async t => {
  const {page, writes} = await mailbox(t);
  const id = '1c674c07-e351-49f0-b1c2-f2f0ca409d8e';
  let scheduled = [];
  await page.route('**/api/scheduled**', route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (request.method() === 'POST') {
      assert.equal(request.headers()['x-csrf-token'], csrf);
      if (path.endsWith('/cancel')) {
        assert.equal(path, '/api/scheduled/' + id + '/cancel');
        scheduled = [];
        return route.fulfill({json:{ok:true}});
      }
      const {at,message} = request.postDataJSON();
      assert.match(request.headers()['idempotency-key'], /^[a-f0-9-]{36}$/);
      assert.ok(at > Date.now() / 1000);
      assert.deepEqual(message, {to:'anna@example.test',subject:'I morgen',text:'Vi ses.'});
      scheduled = [{id,at,to:message.to,subject:message.subject,status:'pending'}];
      return route.fulfill({json:{id,status:'pending'}});
    }
    return route.fulfill({json:{items:scheduled}});
  });
  await page.route('**/api/subscriptions**', route => route.fulfill({json:{items:[
    {id:'weekly', name:'Ugebrev', sender:'uge@example.test', target:{kind:'web',value:'https://brev.example.test/afmeld'}},
    {id:'daily', name:'Dagbrev', sender:'dag@example.test', target:{kind:'mail',value:'afmeld@example.test',subject:'Afmelding',body:'Afmeld mig.'}}
  ],next:null}}));
  await page.locator('#compose').click();
  await page.locator('#recipient').fill('anna@example.test');
  await page.locator('#subject').fill('I morgen');
  await page.locator('#body').fill('Vi ses.');
  await page.locator('#schedule-toggle').click();
  await page.getByRole('button',{name:'Planlæg afsendelse'}).click();
  await page.locator('#composer').waitFor({state:'hidden'});
  await page.locator('#folders [data-id="view:scheduled"]').click();
  await page.locator('#messages').getByText('I morgen',{exact:true}).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button',{name:'Annuller afsendelse'}).click();
  await page.getByText('Ingen planlagte mails.',{exact:false}).waitFor();
  assert.equal(scheduled.length,0);
  await page.locator('#folders [data-id="view:subscriptions"]').click();
  const link = page.getByRole('link',{name:'Afmeld hos brev.example.test'});
  assert.equal(await link.getAttribute('href'),'https://brev.example.test/afmeld');
  assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
  await page.getByRole('button',{name:'Skriv afmelding'}).click();
  assert.equal(await page.locator('#recipient').inputValue(),'afmeld@example.test');
  assert.equal(await page.locator('#subject').inputValue(),'Afmelding');
  assert.equal(await page.locator('#body').inputValue(),'Afmeld mig.');
  assert.ok(writes.every(write => write.path !== '/api/send'));
});
