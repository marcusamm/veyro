'use strict';
const {readFile} = require('node:fs/promises');
const path = require('node:path');

// electron-builder copies this explicit subset of webmail/assets into app.asar.
const webRoot = path.basename(__dirname) === 'app.asar'
  ? path.join(__dirname, 'company-web')
  : path.join(__dirname, '..', 'assets');
const files = [
  'theme.css', 'theme.js', 'device-login.js', 'mail-notifications.js', 'organizer.js',
  'inbox.css', 'inbox.js', 'calendar.css', 'calendar.js', 'team.css', 'team.js',
  'message-frame.js', 'favicon.svg', 'manrope.woff2', 'Manrope-OFL.txt',
  'mail.webmanifest', 'mail-icon-192.png', 'mail-icon-512.png',
];
const staticFiles = new Map(files.map(file => ['/' + file, path.join(webRoot, file)]));
for (const file of ['company-store.js', 'company-desktop.js', 'company-desktop.css'])
  staticFiles.set('/' + file, path.join(__dirname, file));
staticFiles.set('/message-frame', path.join(webRoot, 'message-frame.html'));
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

function localFile(route) {
  if (/^\/(?:[ue]\/[0-9a-f]{32}\/)?$/.test(route)) return path.join(webRoot, 'inbox.html');
  const page = /^\/(?:u\/[0-9a-f]{32}\/)?(team|calendar)$/.exec(route);
  if (page) return path.join(webRoot, page[1] + '.html');
  return staticFiles.get(route);
}

function inboxDocument(content) {
  return content.toString('utf8')
    .replace('<link rel="stylesheet" href="/inbox.css">', '$&\n  <link rel="stylesheet" href="/company-desktop.css">')
    .replace('<script src="/inbox.js" defer></script>',
      '<script src="/company-store.js" defer></script>\n  <script src="/company-desktop.js" defer></script>\n  $&');
}

// Match the Worker document and isolated message policies. The desktop version
// does not install a notification service worker in the account partition.
function headersFor(file, url) {
  const frame = url.pathname === '/message-frame';
  return {
    'Content-Type': types[path.extname(file)],
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-DNS-Prefetch-Control': 'off',
    'X-Frame-Options': frame ? 'SAMEORIGIN' : 'DENY',
    'Content-Security-Policy': frame
      ? `default-src 'none'; script-src ${url.origin}/message-frame.js; style-src 'unsafe-inline'; img-src data:${url.searchParams.get('images') === '1' ? ' https:' : ''}; font-src 'none'; connect-src 'none'; frame-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox`
      : "default-src 'none'; script-src 'self'; worker-src 'none'; style-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; frame-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  };
}

const installerSuffix = new Map([
  ['/download/windows', 'win-x64.exe'], ['/download/mac-apple', 'mac-arm64.dmg'], ['/download/mac-intel', 'mac-x64.dmg'],
]);
const bookmarks = new Set(['/forhaandsvisning', '/forhaandsvisning/', '/SOGo', '/SOGo/', '/SOGo/so', '/SOGo/so/']);

// ses.fetch({redirect:'manual'}) rejects a redirect without exposing Location.
// Inspect just the first hop with Electron's ClientRequest instead. Never follow
// a redirect inside the handler and return its HTML under the mailbox origin.
async function workerRedirect(ses, request, url, suffix, net) {
  const target = await new Promise((resolve, reject) => {
    const probe = net.request({
      session: ses, url: request.url, method: request.method, cache: 'no-store',
      credentials: suffix ? 'omit' : 'include', redirect: 'manual', bypassCustomProtocolHandlers: true,
    });
    probe.once('redirect', (status, method, location) => {
      resolve(status === (suffix ? 302 : 303) ? location : null);
      // Leaving followRedirect uncalled cancels the request.
    });
    probe.once('response', response => { response.resume(); resolve(null); });
    probe.once('error', reject);
    probe.end();
  });
  const rejected = () => new Response('Uventet svar fra mailserveren.', {status:502});
  if (!target) return rejected();
  if (!suffix) {
    const slot = /^([0-9a-f]{32})\.[A-Za-z0-9_-]{43}$/.exec(url.searchParams.get('state'))?.[1];
    const home = url.origin + '/e/' + slot + '/';
    if (!slot || (target !== home && target !== home + '?error=oauth')) return rejected();
    return Response.redirect(target, 303);
  }
  const file = /^https:\/\/post\.veyro\.dk\/webmail-downloads\/(Veyro-Mail-\d+\.\d+\.\d+(?:-beta\.\d+)?-([a-z0-9-]+\.[a-z]+))$/.exec(target);
  if (!file || file[2] !== suffix) return rejected();
  const download = await ses.fetch(target, {
    method: request.method, redirect: 'error', credentials: 'omit', bypassCustomProtocolHandlers: true,
    signal: request.signal,
  });
  if (download.status !== 200 || download.redirected) return rejected();
  return new Response(download.body, {headers: {
    'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="' + file[1] + '"',
    'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff',
  }});
}

const installed = new WeakSet();
async function installCompanyAssets(ses, origin, net = require('electron').net) {
  if (installed.has(ses)) return;
  const scheme = new URL(origin).protocol.slice(0, -1);
  ses.protocol.handle(scheme, async request => {
    const url = new URL(request.url);
    const sameOrigin = url.origin === origin && !url.username && !url.password;
    const read = request.method === 'GET' || request.method === 'HEAD';
    if (sameOrigin && read) {
      if (bookmarks.has(url.pathname)) return Response.redirect(origin + '/', 308);
      const suffix = installerSuffix.get(url.pathname);
      if (suffix || (request.method === 'GET' && /^\/external\/callback\/(google|microsoft)$/.test(url.pathname)))
        return workerRedirect(ses, request, url, suffix, net);
    }
    const file = sameOrigin && read && localFile(url.pathname);
    if (!file) {
      // Electron's intercepted Request omits Chromium's Origin, credentials mode
      // and redirect mode. Recreate the web client's policy for API requests.
      const options = {bypassCustomProtocolHandlers: true, redirect: 'error'};
      const api = sameOrigin && /^\/(?:[ue]\/[0-9a-f]{32}\/)?api\//.test(url.pathname);
      if (api) {
        options.credentials = request.initiatorOrigin === origin && !url.pathname.endsWith('/api/recovery/request')
          ? 'include' : 'omit';
        if (request.method === 'POST' && request.initiatorOrigin === origin && !request.headers.has('Origin')) {
          options.headers = new Headers(request.headers);
          options.headers.set('Origin', origin);
        }
      } else if (!sameOrigin) options.credentials = 'omit';
      return ses.fetch(request, options);
    }
    let body = null;
    if (request.method === 'GET') {
      try {
        body = await readFile(file);
      } catch {
        return new Response('Filen kunne ikke åbnes.', {status: 503});
      }
      if (path.basename(file) === 'inbox.html') body = inboxDocument(body);
    }
    return new Response(body, {headers: headersFor(file, url)});
  });
  installed.add(ses);
}

module.exports = {installCompanyAssets};
