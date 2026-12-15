'use strict';
const {EventEmitter} = require('node:events');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {installCompanyAssets} = require('../company-assets.cjs');
const {MAIL_ORIGIN} = require('../security.cjs');
const {build} = require('../package.json');

async function partition(origin = MAIL_ORIGIN, net) {
  let handler;
  const remote = [];
  const ses = {
    protocol: {handle(scheme, fn) {
      assert.equal(scheme, new URL(origin).protocol.slice(0, -1));
      assert.equal(handler, undefined, 'only one handler per account partition');
      handler = fn;
    }},
    async fetch(request, options) {
      assert.equal(options.bypassCustomProtocolHandlers, true);
      remote.push({request, options});
      if (typeof request === 'string') return new Response('installer bytes', {headers:{'Content-Type':'text/html'}});
      return new Response('remote', {status:404});
    },
  };
  await installCompanyAssets(ses, origin, net);
  await installCompanyAssets(ses, origin, net);
  return {
    remote,
    load(route, init, initiatorOrigin = origin) {
      const request = new Request(new URL(route, origin), init);
      return handler(Object.assign(request, {initiatorOrigin}));
    },
  };
}

const slot = 'ab012345'.repeat(4);
for (const origin of [MAIL_ORIGIN, 'http://127.0.0.1:43011']) {
  test('company inbox keeps account URLs and loads desktop scripts in order on ' + origin, async () => {
    const {load, remote} = await partition(origin);
    for (const route of ['/', '/?mail=1', '/u/' + slot + '/', '/e/' + slot + '/']) {
      const response = await load(route);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('Content-Type'), /^text\/html/);
      assert.match(response.headers.get('Content-Security-Policy'), /worker-src 'none'/);
      assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
      const html = await response.text();
      assert.match(html, /href="\/inbox\.css">\s*<link rel="stylesheet" href="\/company-desktop\.css">/);
      assert.match(html, /src="\/company-store\.js" defer><\/script>\s*<script src="\/company-desktop\.js" defer><\/script>\s*<script src="\/inbox\.js" defer>/);
    }
    for (const route of ['/calendar', '/team', '/u/' + slot + '/team', '/u/' + slot + '/calendar']) {
      const html = await (await load(route)).text();
      assert.ok(html.includes('src="/' + route.split('/').pop() + '.js"'));
      assert.doesNotMatch(html, /company-desktop/);
    }
    const head = await load('/inbox.js', {method:'HEAD'});
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    assert.equal(remote.length, 0);
  });

  test('isolated message renderer keeps the sandbox and requires opt-in for remote images on ' + origin, async () => {
    const {load, remote} = await partition(origin);
    for (const query of ['?v=1', '?v=1&images=1']) {
      const result = await load('/message-frame' + query);
      const csp = result.headers.get('Content-Security-Policy');
      assert.ok(csp.includes('script-src ' + origin + '/message-frame.js;'));
      assert.ok(csp.includes(query.endsWith('images=1') ? 'img-src data: https:;' : 'img-src data:;'));
      assert.match(csp, /connect-src 'none'/);
      assert.match(csp, /sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox$/);
      assert.equal(result.headers.get('X-Frame-Options'), 'SAMEORIGIN');
      assert.doesNotMatch(await result.text(), /company-desktop/);
    }
    assert.equal((await load('/message-frame.js?v=1', {}, 'null')).status, 200);
    assert.equal(remote.length, 0);
  });
}

test('packaged web assets and desktop scripts are served from explicit files', async () => {
  const {load, remote} = await partition();
  const mapping = build.files.find(item => item.from === '../assets');
  assert.equal(mapping.to, 'company-web');
  const pages = {'inbox.html':'/', 'calendar.html':'/calendar', 'team.html':'/team', 'message-frame.html':'/message-frame'};
  for (const file of mapping.filter) {
    const result = await load(pages[file] || '/' + file);
    assert.equal(result.status, 200, file);
    assert.ok(result.headers.get('Content-Type'));
    assert.equal(result.headers.get('X-Content-Type-Options'), 'nosniff');
    if (file !== 'inbox.html') assert.deepEqual(Buffer.from(await result.arrayBuffer()),
      await readFile(path.join(__dirname, '..', mapping.from, file)));
  }
  for (const file of ['company-store.js', 'company-desktop.js', 'company-desktop.css']) {
    const response = await load('/' + file);
    assert.equal(response.status, 200, file);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(path.join(__dirname, '..', file)));
  }
  assert.equal(remote.length, 0);
});

test('server keeps authority for protected pages, unknown routes, other origins and non-reads', async () => {
  const {load, remote} = await partition();
  for (const route of ['/administration', '/ai', '/ai/authorize', '/api/session', '/u/' + slot + '/administration',
    '/e/' + slot + '/calendar', '/e/' + slot + '/team', '/u/' + slot, '/u/invalid/', '/team/other', '/calendar/',
    '/inbox.html', '/message-frame.html', '/main.cjs', '/package.json', '/assets/icon.ico', '/company-unknown.js',
    '/notification-worker.js', 'https://other.example.test/company-store.js', 'https://mail.veyro.dk.other.test/']) {
    assert.equal(await (await load(route)).text(), 'remote', route);
  }
  assert.equal(await (await load('/', {method:'POST'})).text(), 'remote');
  for (const {options} of remote) assert.equal(options.redirect, 'error');
});

test('API writes keep body, account cookies and request headers, restoring only a trusted Origin', async () => {
  const {load, remote} = await partition();
  const init = {method:'POST', body:'{"hello":true}', headers:{'X-CSRF-Token':'test', 'Content-Type':'application/json'}};
  const route = '/u/' + slot + '/api/send';
  await load(route, init);
  const {request, options} = remote[0];
  assert.equal(request.url, MAIL_ORIGIN + route);
  assert.equal(await request.text(), init.body);
  assert.equal(options.credentials, 'include');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.get('Origin'), MAIL_ORIGIN);
  assert.equal(options.headers.get('X-CSRF-Token'), 'test');
  await load('/api/recovery/request', init);
  await load(route, init, 'null');
  await load('https://other.example.test/api/send', init);
  for (const {options:other} of remote.slice(1)) assert.equal(other.credentials, 'omit');
  assert.equal(remote[2].options.headers?.get('Origin'), undefined);
  assert.equal(remote[3].options.headers?.get('Origin'), undefined);
});

function redirect(status, location, credentials) {
  return {
    request(options) {
      assert.equal(options.bypassCustomProtocolHandlers, true);
      assert.equal(options.credentials, credentials);
      assert.equal(options.redirect, 'manual');
      const req = new EventEmitter();
      req.end = () => req.emit('redirect', status, 'GET', location);
      return req;
    },
  };
}

test('OAuth redirects the browser only to the same external mailbox slot', async () => {
  const callback = '/external/callback/google?state=' + slot + '.' + 'b'.repeat(43) + '&code=example';
  const home = MAIL_ORIGIN + '/e/' + slot + '/';
  for (const dest of [home, home + '?error=oauth', home + '?other', MAIL_ORIGIN + '/e/' + '1'.repeat(32) + '/',
    MAIL_ORIGIN + '/administration', 'https://other.example.test/']) {
    const {load, remote} = await partition(MAIL_ORIGIN, redirect(303, dest, 'include'));
    const result = await load(callback);
    if (dest === home || dest === home + '?error=oauth') {
      assert.equal(result.status, 303);
      assert.equal(result.headers.get('Location'), dest);
    } else assert.equal(result.status, 502);
    assert.equal(remote.length, 0);
  }
});

test('only signed release server paths for the requested platform can yield inert downloads', async () => {
  const base = 'https://post.veyro.dk/webmail-downloads/Veyro-Mail-0.1.0-beta.9-';
  for (const [platform, suffix] of [['windows','win-x64.exe'], ['mac-apple','mac-arm64.dmg'], ['mac-intel','mac-x64.dmg']]) {
    const {load, remote} = await partition(MAIL_ORIGIN, redirect(302, base + suffix, 'omit'));
    const result = await load('/download/' + platform);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('Content-Type'), 'application/octet-stream');
    assert.match(result.headers.get('Content-Disposition'), /^attachment;/);
    assert.equal(await result.text(), 'installer bytes');
    assert.equal(remote.length, 1);
    assert.equal(remote[0].request, base + suffix);
    assert.equal(remote[0].options.redirect, 'error');
    assert.equal(remote[0].options.credentials, 'omit');
  }
  for (const dest of [base + 'mac-arm64.dmg', base + 'win-x64.exe?next', base + 'win-x64.exe.html',
    base.replace('post.veyro.dk','post.veyro.dk.other.test') + 'win-x64.exe']) {
    const {load, remote} = await partition(MAIL_ORIGIN, redirect(302, dest, 'omit'));
    assert.equal((await load('/download/windows')).status, 502);
    assert.equal(remote.length, 0);
  }
});
