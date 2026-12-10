import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {chromium, webkit} from 'playwright';

const slot = '/u/' + 'a'.repeat(32) + '/';
const base = 'http://localhost:27819';
const time = date => Date.parse(date) / 1000;
const workshop = {id:'aj-booking', source:'aj', title:'Hjulskift', location:'AJ Auto', notes:'Anas',
  start:time('2027-03-28T07:00:00Z'), end:time('2027-03-28T08:00:00Z'), version:1};
const assets = new Set(['calendar.html','calendar.js','calendar.css','theme.css','theme.js','manrope.woff2','favicon.svg','mail.webmanifest','inbox.html','inbox.js','inbox.css','organizer.js','mail-notifications.js','device-login.js']);
const types = {js:'application/javascript',css:'text/css',html:'text/html',woff2:'font/woff2',svg:'image/svg+xml',webmanifest:'application/manifest+json'};

async function serveAsset(route, name) {
  if (!assets.has(name)) return route.fulfill({status:404,body:''});
  const body = await readFile(new URL('./assets/' + name, import.meta.url)).catch(() => null);
  return route.fulfill(body ? {body, contentType:types[name.split('.').at(-1)]} : {status:404,body:''});
}

for (const [engine,width] of [[chromium,1280],[webkit,360]]) {
  test('Kalender i ' + engine.name() + ' ved ' + width + ' px', async t => {
    const browser = await engine.launch(engine === chromium && process.env.WEBMAIL_BROWSER ? {channel:process.env.WEBMAIL_BROWSER} : {});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height:850}, timezoneId:'Europe/Copenhagen'});
    page.setDefaultTimeout(7500);
    page.on('dialog', dialog => dialog.accept());
    const errors = [], writes = [], reads = [];
    let signedIn = true, conflict;
    const events = [workshop];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2027-03-28T06:00:00Z'));
    await page.route(base + '/**', async route => {
      const url = new URL(route.request().url()), path = url.pathname;
      if (path === slot + 'api/session') return route.fulfill(signedIn
        ? {json:{email:'anas@ajauto-slagelse.dk', csrfToken:'test-session'}} : {status:401, json:{error:'Log ind igen.'}});
      if (path === slot + 'api/calendar') {
        const from = Number(url.searchParams.get('from')), to = Number(url.searchParams.get('to'));
        reads.push([from,to]);
        return route.fulfill({json:{events:events.filter(event => event.start < to && event.end > from),workshop:true,truncated:false}});
      }
      if (path.startsWith(slot + 'api/calendar/events')) {
        const req = route.request(), body = req.postDataJSON();
        assert.equal(req.method(), 'POST');
        assert.equal(req.headers()['x-csrf-token'], 'test-session');
        writes.push(body);
        if (conflict) {
          const json = conflict;
          conflict = null;
          return route.fulfill({status:409,json});
        }
        const index = events.findIndex(event => event.id === body.id);
        if (path.endsWith('/delete')) events.splice(events.findIndex(event => path.endsWith('/' + event.id + '/delete')), 1);
        else if (index < 0) events.push({...body, source:'personal', version:1});
        else events[index] = {...body, source:'personal', version:events[index].version + 1};
        return route.fulfill({json:{ok:true}});
      }
      if (path.startsWith(slot + 'api/')) return route.fulfill({json:{folders:[],labels:[],slots:[],messages:[]}});
      const name = path === slot + 'calendar' ? 'calendar.html' : path === slot ? 'inbox.html' : path.slice(1);
      return serveAsset(route, name);
    });

    await page.goto(base + slot);
    const link = page.getByRole('link', {name:'Kalender',exact:true});
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), slot + 'calendar');
    await link.click();
    await page.getByRole('heading', {name:'Hjulskift',exact:true}).waitFor();
    assert.ok(await page.getByText('09.00 – 10.00').isVisible(), 'Copenhagen daylight saving time');
    assert.equal(await page.locator('#events button').count(), 0, 'workshop bookings are read-only');
    assert.ok(await page.getByRole('link',{name:/Åbn værkstedets/}).isVisible());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.getByRole('button', {name:'Næste måned'}).click();
    await page.getByText('Ingen aftaler denne dag.').waitFor();
    assert.ok(await page.getByRole('heading', {name:'april 2027',exact:true}).isVisible());
    await page.getByRole('button', {name:'I dag',exact:true}).click();
    await page.getByRole('heading', {name:'Hjulskift',exact:true}).waitFor();

    await page.getByRole('button', {name:'Ny aftale'}).click();
    await page.getByLabel('Titel', {exact:true}).fill('Afhent bilen <img>');
    await page.getByLabel('Fra', {exact:true}).fill('2027-03-28T02:15');
    await page.getByLabel('Til', {exact:true}).fill('2027-03-28T12:00');
    await page.getByRole('button', {name:'Gem aftale'}).click();
    await page.getByText('Vælg et gyldigt tidspunkt i din tidszone.').waitFor();
    await page.getByLabel('Fra', {exact:true}).fill('2027-03-28T12:15');
    await page.getByRole('button', {name:'Gem aftale'}).click();
    await page.getByText('Sluttidspunktet skal ligge efter starttidspunktet.').waitFor();
    assert.equal(writes.length,0);
    await page.getByLabel('Til', {exact:true}).fill('2027-03-28T12:45');
    await page.getByRole('button',{name:'Gem aftale'}).click();
    await page.getByRole('heading',{name:'Afhent bilen <img>'}).waitFor();
    assert.equal(await page.locator('#events img').count(),0);
    assert.equal(writes[0].start,time('2027-03-28T10:15:00Z'));
    await page.getByRole('button',{name:'Rediger Afhent bilen <img>'}).click();
    await page.getByLabel('Titel',{exact:true}).fill('Afhent nøgler');
    await page.getByRole('button',{name:'Gem aftale'}).click();
    await page.getByRole('heading',{name:'Afhent nøgler'}).waitFor();
    assert.equal(writes[1].version,1);
    assert.equal(writes[0].id,writes[1].id);
    await page.getByRole('button',{name:'Rediger Afhent nøgler'}).click();
    const privateNote = 'Noter til min private aftale';
    await page.getByLabel('Titel',{exact:true}).fill('Privat kladde');
    await page.getByLabel('Noter').fill(privateNote);
    conflict = {code:'workshop_conflict',error:'Der er en værkstedsaftale på dette tidspunkt.'};
    await page.getByRole('button',{name:'Gem aftale'}).click();
    await page.getByText('Der er en værkstedsaftale på dette tidspunkt.',{exact:true}).waitFor();
    assert.ok(await page.getByRole('dialog').isVisible());
    assert.equal(await page.getByLabel('Titel',{exact:true}).inputValue(),'Privat kladde');
    assert.equal(await page.getByLabel('Noter').inputValue(),privateNote);
    assert.equal(await page.getByLabel('Fra',{exact:true}).inputValue(),'2027-03-28T12:15');
    conflict = {error:'Aftalen er ændret.'};
    await page.getByRole('button',{name:'Gem aftale'}).click();
    await page.getByText(/Tjek den nyeste udgave/).waitFor();
    await page.getByRole('button',{name:'Rediger Afhent nøgler'}).click();
    await page.getByRole('button',{name:'Slet aftale'}).click();
    await page.getByRole('heading',{name:'Afhent nøgler'}).waitFor({state:'detached'});
    assert.equal(events.length,1);
    assert.equal(writes.at(-1).version,2);
    assert.ok(reads.some(([from,to]) => from === time('2027-02-28T23:00:00Z') && to === time('2027-03-31T22:00:00Z')));

    signedIn = false;
    await page.evaluate(root => { const chan = new BroadcastChannel('veyro-mail' + root); chan.postMessage('changed'); chan.close(); },slot);
    await page.getByRole('link',{name:'Log ind i Veyro Mail'}).waitFor();
    assert.equal(await page.locator('#events').textContent(),'');
    assert.equal(await page.locator('#identity').textContent(),'');
    assert.equal(await page.locator('#new').isVisible(),false);
    assert.deepEqual(errors,[]);
  });

  test('Arbejdskalenderens samtykke og kontoskift i ' + engine.name(), async t => {
    const browser = await engine.launch(engine === chromium && process.env.WEBMAIL_BROWSER ? {channel:process.env.WEBMAIL_BROWSER} : {});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height:850}});
    page.setDefaultTimeout(7500);
    const wrong = 'privat@example.test', work = 'arbejde@example.test';
    const sessions = new Map([['/',wrong],[slot,work]]);
    const connections = new Map();
    const csrf = email => email + '-csrf';
    const session = email => ({email,csrfToken:csrf(email)});
    const pair = 'P'.repeat(43), feed = 'https://ajauto-slagelse.dk/api/calendar.ics?token=' + 'S'.repeat(43);
    const writes = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(base + '/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      if (path === '/api/browser-accounts') {
        return route.fulfill({json:{slots:[...sessions.keys()].map(root => root === '/' ? 'default' : root.split('/')[2])}});
      }
      const root = path.match(/^\/u\/[0-9a-f]{32}\//)?.[0] || '/';
      const local = path.slice(root.length);
      const email = sessions.get(root);
      if (local === 'api/session') return route.fulfill(email ? {json:session(email)} : {status:401,json:{error:'Log ind igen.'}});
      if (local === 'api/login') {
        const account = req.postDataJSON().email;
        sessions.set(root,account);
        return route.fulfill({json:session(account)});
      }
      if (local === 'api/calendar') return route.fulfill({json:{events:[],workshop:false,truncated:false,connections:connections.get(email) || []}});
      if (local.startsWith('api/calendar/connections/')) {
        const action = local.split('/').at(-1);
        const body = req.postDataJSON();
        assert.equal(req.method(),'POST');
        assert.equal(req.headers()['x-csrf-token'],csrf(email));
        writes.push({action,email,body});
        if (action === 'pair' && email !== work) return route.fulfill({status:403,json:{error:'Åbn invitationen i den valgte postkasse, eller opret en ny invitation i værkstedet.'}});
        const kind = action === 'pair' ? 'pairing' : 'subscription';
        connections.set(email,[{name:'Anas',staffId:1,kind}]);
        return route.fulfill({json:{ok:true}});
      }
      if (local.startsWith('api/')) return route.fulfill({json:{folders:[],labels:[],slots:[],messages:[]}});
      return serveAsset(route, local === 'calendar' ? 'calendar.html' : local === '' ? 'inbox.html' : local);
    });

    const confirm = page.getByRole('button',{name:'Bekræft',exact:true});
    const handoff = (key,value) => base + '/calendar#' + key + '=' + encodeURIComponent(value);
    const open = async (key,value) => {
      // Start a real page navigation even if only the handoff fragment would change.
      await page.goto('about:blank');
      await page.goto(handoff(key,value));
    };
    await open('subscribe',feed);
    await confirm.waitFor();
    assert.equal(new URL(page.url()).hash,'');
    assert.deepEqual(writes,[]);
    await page.getByRole('button',{name:'Annuller',exact:true}).click();
    assert.deepEqual(writes,[]);
    await page.reload();
    await page.getByRole('button',{name:'Ny aftale'}).waitFor();
    assert.equal(await confirm.isVisible(),false);
    await open('subscribe',feed);
    await confirm.click();
    await page.getByText('Kalenderabonnementet er tilføjet.',{exact:true}).waitFor();
    assert.deepEqual(writes,[{action:'subscribe',email:wrong,body:{url:feed}}]);

    await open('pair',pair);
    await confirm.waitFor();
    assert.equal(writes.length,1);
    await confirm.click();
    await page.getByText(/Åbn invitationen i den valgte postkasse/).waitFor();
    await page.getByRole('link',{name:'Brug ' + work}).click();
    await confirm.waitFor();
    assert.equal(new URL(page.url()).pathname,slot + 'calendar');
    assert.equal(writes.length,2,'switching accounts must not confirm on behalf of the user');
    await confirm.click();
    await page.getByText('Arbejdsmailen er koblet til bookingsystemet.',{exact:true}).waitFor();
    assert.deepEqual(writes.slice(1),[wrong,work].map(email => ({action:'pair',email,body:{token:pair}})));

    sessions.delete('/');
    await open('pair',pair);
    await page.getByRole('link',{name:'Log ind i Veyro Mail'}).waitFor();
    assert.equal(await confirm.isVisible(),false);
    const knownAccount = page.getByRole('link',{name:'Brug ' + work});
    await knownAccount.click();
    await confirm.waitFor();
    assert.equal(new URL(page.url()).pathname,slot + 'calendar');
    assert.equal(writes.length,3);
    await page.getByRole('button',{name:'Annuller',exact:true}).click();

    await open('pair',pair);
    await page.getByRole('link',{name:'Log ind i Veyro Mail'}).click();
    await page.getByRole('link',{name:work,exact:true}).click();
    await confirm.waitFor();
    assert.equal(new URL(page.url()).pathname,slot + 'calendar');
    assert.equal(writes.length,3,'using an existing account at the login screen preserves the pending invitation');
    await page.getByRole('button',{name:'Annuller',exact:true}).click();

    sessions.clear();
    await open('pair',pair);
    await page.getByRole('link',{name:'Log ind i Veyro Mail'}).click();
    await page.locator('#email').fill(work);
    await page.locator('#password').fill('lokal-test');
    await page.locator('#login-submit').click();
    await confirm.waitFor();
    assert.equal(new URL(page.url()).pathname,'/calendar');
    assert.equal(writes.length,3);
    await confirm.click();
    await page.getByText('Arbejdsmailen er koblet til bookingsystemet.',{exact:true}).waitFor();
    assert.deepEqual(writes.at(-1),{action:'pair',email:work,body:{token:pair}});
    assert.deepEqual(errors,[]);
  });

  test('Fælles bookingkalender med postkassens eget filter i ' + engine.name(), async t => {
    const browser = await engine.launch(engine === chromium && process.env.WEBMAIL_BROWSER ? {channel:process.env.WEBMAIL_BROWSER} : {});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height:850},timezoneId:'Europe/Copenhagen'});
    page.setDefaultTimeout(7500);
    await page.clock.install({time:new Date('2027-03-28T06:00:00Z')});
    let mailbox = 'milad@ajauto-slagelse.dk';
    let colleagueTitle = 'Synstjek';
    const queries = [];
    await page.route(base + '/**', async route => {
      const url = new URL(route.request().url()), path = url.pathname;
      if (path === slot + 'api/session') return route.fulfill({json:{email:mailbox,csrfToken:'session-' + mailbox}});
      if (path === slot + 'api/calendar') {
        const linked = mailbox.endsWith('@ajauto-slagelse.dk');
        const scope = url.searchParams.get('scope') || 'all';
        const from = Number(url.searchParams.get('from')), to = Number(url.searchParams.get('to'));
        const month = to - from > 2 * 86400;
        queries.push({mailbox,scope,month});
        const ownName = mailbox.startsWith('milad@') ? 'Milad' : 'Anas';
        const bookings = ['Milad','Anas'].filter(name => scope === 'all' || name === ownName)
          .map(staffName => ({...workshop,id:'aj:' + staffName,staffName,notes:staffName,title:staffName === 'Anas' ? colleagueTitle : 'Milads booking'}));
        const personal = {...workshop,id:'egen',source:'personal',notes:'',location:'',title:mailbox + ' privat'};
        const events = (linked ? [personal,...bookings] : [personal]).filter(e => e.start < to && e.end > from);
        return route.fulfill({json:{companyCalendar:linked ? {name:'AJ Auto',domain:'ajauto-slagelse.dk',scope} : null,
          workshop:linked,connections:[],truncated:month,events}});
      }
      return serveAsset(route,path === slot + 'calendar' ? 'calendar.html' : path.slice(1));
    });
    const changeMailbox = async email => {
      mailbox = email;
      await page.evaluate(root => { const chan = new BroadcastChannel('veyro-mail' + root); chan.postMessage('changed'); chan.close(); },slot);
      await page.getByRole('heading',{name:email + ' privat',exact:true}).waitFor();
    };
    const mine = page.getByRole('button',{name:'Mine tider',exact:true});
    const all = page.getByRole('button',{name:'Alles tider',exact:true});
    await page.goto(base + slot + 'calendar');
    await page.getByRole('heading',{name:colleagueTitle}).waitFor();
    assert.ok(await page.getByText('AJ Auto · Anas',{exact:true}).isVisible());
    assert.equal(await all.getAttribute('aria-pressed'),'true');
    const selectedDay = page.locator('#days [aria-pressed="true"]');
    await selectedDay.focus();
    colleagueTitle = 'Årligt service';
    await page.clock.fastForward(61_000);
    await page.getByRole('heading',{name:colleagueTitle}).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id),await selectedDay.getAttribute('id'));
    await page.locator('#new').click();
    const before = queries.length;
    await page.clock.fastForward(61_000);
    assert.equal(queries.length,before);
    assert.equal(await page.locator('#editor').isVisible(),true);
    await page.locator('#cancel').click();
    await mine.click();
    await page.getByRole('heading',{name:'Milads booking'}).waitFor();
    assert.equal(await page.getByRole('heading',{name:colleagueTitle}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Rediger Milads booking'}).count(),0);
    assert.ok(await page.getByRole('button',{name:'Rediger ' + mailbox + ' privat'}).isVisible());
    assert.deepEqual(queries.slice(-2).map(q => [q.scope,q.month]),[['mine',true],['mine',false]]);
    await page.reload();
    await page.getByRole('heading',{name:'Milads booking'}).waitFor();
    assert.equal(await mine.getAttribute('aria-pressed'),'true');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false);
    await changeMailbox('anas@ajauto-slagelse.dk');
    assert.equal(await all.getAttribute('aria-pressed'),'true');
    await page.getByRole('heading',{name:'Milads booking'}).waitFor();
    assert.equal(await page.getByRole('heading',{name:'milad@ajauto-slagelse.dk privat'}).count(),0);
    await changeMailbox('privat@example.test');
    assert.equal(await all.isVisible(),false);
    assert.equal(await page.getByRole('heading',{name:'Milads booking'}).count(),0);
  });
}
