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

for (const [engine,width] of [[chromium,1280],[webkit,360]]) {
  test('Kalender i ' + engine.name() + ' ved ' + width + ' px', async t => {
    const browser = await engine.launch(engine === chromium && process.env.WEBMAIL_BROWSER ? {channel:process.env.WEBMAIL_BROWSER} : {});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height:850}, timezoneId:'Europe/Copenhagen'});
    page.setDefaultTimeout(7500);
    page.on('dialog', dialog => dialog.accept());
    const errors = [], writes = [], reads = [];
    let signedIn = true, conflict = false;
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
        if (conflict) { conflict = false; return route.fulfill({status:409,json:{error:'Aftalen er ændret.'}}); }
        const index = events.findIndex(event => event.id === body.id);
        if (path.endsWith('/delete')) events.splice(events.findIndex(event => path.endsWith('/' + event.id + '/delete')), 1);
        else if (index < 0) events.push({...body, source:'personal', version:1});
        else events[index] = {...body, source:'personal', version:events[index].version + 1};
        return route.fulfill({json:{ok:true}});
      }
      if (path.startsWith(slot + 'api/')) return route.fulfill({json:{folders:[],labels:[],slots:[],messages:[]}});
      const name = path === slot + 'calendar' ? 'calendar.html' : path === slot ? 'inbox.html' : path.slice(1);
      if (!assets.has(name)) return route.fulfill({status:404,body:''});
      const body = await readFile(new URL('./assets/' + name, import.meta.url)).catch(() => null);
      return route.fulfill(body ? {body, contentType:types[name.split('.').at(-1)]} : {status:404,body:''});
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
    conflict = true;
    await page.getByRole('button',{name:'Gem aftale'}).click();
    await page.getByText(/Tjek den nyeste udgave/).waitFor();
    await page.getByRole('button',{name:'Rediger Afhent nøgler'}).click();
    await page.getByRole('button',{name:'Slet aftale'}).click();
    await page.getByRole('heading',{name:'Afhent nøgler'}).waitFor({state:'detached'});
    assert.equal(events.length,1);
    assert.equal(writes[3].version,2);
    assert.ok(reads.some(([from,to]) => from === time('2027-02-28T23:00:00Z') && to === time('2027-03-31T22:00:00Z')));

    signedIn = false;
    await page.evaluate(root => { const chan = new BroadcastChannel('veyro-mail' + root); chan.postMessage('changed'); chan.close(); },slot);
    await page.getByRole('link',{name:'Log ind i Veyro Mail'}).waitFor();
    assert.equal(await page.locator('#events').textContent(),'');
    assert.equal(await page.locator('#identity').textContent(),'');
    assert.equal(await page.locator('#new').isVisible(),false);
    assert.deepEqual(errors,[]);
  });
}
