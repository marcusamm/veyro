'use strict';
// node --test webmail/desktop/fixtures/company-store.browser.cjs
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {chromium} = require('playwright');
const path = require('node:path');

async function fixture(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://company.example.test') return route.abort();
    if (url.pathname === '/company-store.js') return route.fulfill({
      path:path.resolve(__dirname, '../company-store.js'), contentType:'text/javascript',
    });
    return route.fulfill({contentType:'text/html', body:'<!doctype html><script src="/company-store.js"></script>'});
  });
  const page = await context.newPage();
  await page.goto('https://company.example.test/');
  return page;
}

async function inspectStore(page) {
  return page.evaluate(async () => {
    const [info] = await indexedDB.databases();
    const request = indexedDB.open(info.name);
    const db = await new Promise(resolve => { request.onsuccess = () => resolve(request.result); });
    try {
      const tx = db.transaction('records');
      const store = tx.objectStore('records');
      const keys = store.getAllKeys(), records = store.getAll();
      await new Promise(resolve => { tx.oncomplete = resolve; });
      const key = records.result.find(row => row.key)?.key;
      const raw = JSON.stringify([info, keys.result, records.result], (_, item) =>
        item instanceof ArrayBuffer ? new TextDecoder().decode(item) : item);
      return {raw, count:keys.result.length, algorithm:key?.algorithm.name, extractable:key?.extractable,
        otherStorage:localStorage.length + sessionStorage.length};
    } finally { db.close(); }
  });
}

test('only encrypted values and opaque record names persist through an offline reload', async t => {
  const page = await fixture(t);
  assert.equal(await page.evaluate(async () => {
    const store = createCompanyStore('/');
    await store.identify('owner@example.test');
    await store.put('profile', {email:'owner@example.test', csrfToken:'fake-csrf', auth:{password:'fake-password'}});
    return store.put('list:secret-query', [{subject:'Confidential plans'}]);
  }), true);
  const snapshot = await inspectStore(page);
  assert.equal(snapshot.algorithm, 'AES-GCM');
  assert.equal(snapshot.extractable, false);
  assert.equal(snapshot.otherStorage, 0);
  assert.doesNotMatch(snapshot.raw, /owner@example|secret-query|Confidential plans|fake-csrf|fake-password/);
  await page.context().setOffline(true);
  await page.reload();
  assert.deepEqual(await page.evaluate(async () => {
    const store = createCompanyStore('/');
    return [await store.get('profile'), await store.get('list:secret-query')];
  }), [{email:'owner@example.test', auth:{}}, [{subject:'Confidential plans'}]]);
  await page.evaluate(() => createCompanyStore('/').clear());
  assert.equal((await inspectStore(page)).count, 0);
  await page.reload();
  assert.equal(await page.evaluate(() => createCompanyStore('/').get('profile')), null);
});

test('mailbox slots isolate data and an account change invalidates older windows', async t => {
  const page = await fixture(t);
  const other = await page.context().newPage();
  await other.goto(page.url());
  assert.equal(await page.evaluate(async () => {
    for (const bad of ['/u/invalid/', '/e/' + 'a'.repeat(32) + '/', '/team', '']) {
      if (createCompanyStore(bad)) return false;
    }
    window.primary = createCompanyStore('/');
    window.slot = createCompanyStore('/u/' + 'a'.repeat(32) + '/');
    await primary.identify('one@example.test');
    await slot.identify('two@example.test');
    await primary.put('draft', 'first');
    await slot.put('draft', 'second');
    await primary.identify(' ONE@example.test ');
    return await primary.get('draft') === 'first' && await slot.get('draft') === 'second';
  }), true);
  assert.deepEqual(await other.evaluate(async () => {
    window.stale = createCompanyStore('/');
    return stale.get('draft');
  }), 'first');
  assert.deepEqual(await page.evaluate(async () => {
    await primary.identify('different@example.test');
    return [await primary.get('draft'), await primary.put('draft', 'new')];
  }), [null, true]);
  assert.deepEqual(await other.evaluate(async () => [
    await stale.get('draft'), await stale.put('draft', 'wrong'), await stale.clear(),
  ]), [null, false, false]);
  assert.deepEqual(await page.evaluate(async () => {
    const before = await primary.get('draft');
    await Promise.all([primary.put('draft', 'queued'), primary.clear(), primary.put('draft', 'late')]);
    return [before, await createCompanyStore('/').get('draft'), await slot.get('draft')];
  }), ['new', null, 'second']);
});

test('bounded message and list histories preserve profile, folders, labels and draft', async t => {
  const page = await fixture(t);
  const values = await page.evaluate(async () => {
    const store = createCompanyStore('/');
    await store.identify('person@example.test');
    const pinned = ['profile','folders','labels','draft'];
    const names = [...pinned, ...Array.from({length:51}, (_,i) => 'message:' + i),
      ...Array.from({length:13}, (_,i) => 'list:' + i)];
    await Promise.all(names.map(name => store.put(name, {name})));
    const result = await Promise.all([...pinned,'message:0','message:1','message:50','list:0','list:1','list:12']
      .map(async name => (await store.get(name))?.name ?? null));
    result.push(await store.put('message:large', 'ø'.repeat(300 * 1024)), await store.put('session', {token:'test'}));
    await store.put('draft', null);
    result.push(await store.get('draft'));
    return result;
  });
  assert.deepEqual(values, ['profile','folders','labels','draft',null,'message:1','message:50',null,'list:1','list:12',false,false,null]);
  assert.equal((await inspectStore(page)).count, 1 + 3 + 50 + 12);
});
