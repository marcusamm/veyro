import {readFileSync} from 'node:fs';
import {generateKeyPairSync, sign} from 'node:crypto';
import {afterEach, expect, it, vi} from 'vitest';
import gateway from './worker.ts';
import * as releases from './desktop_downloads.ts';

const origin = 'https://post.veyro.dk/webmail-downloads/';
const html = readFileSync(new URL('./assets/download.html', import.meta.url), 'utf8');
const builds = [
  ['/download/mac-apple', 'darwin-arm64', 'mac-arm64.dmg'],
  ['/download/mac-intel', 'darwin-x64', 'mac-x64.dmg'],
  ['/download/windows', 'win32-x64', 'win-x64.exe'],
];
const {privateKey, publicKey} = generateKeyPairSync('ed25519');
const fixtureKey = publicKey.export({type:'spki', format:'der'}).toString('base64');
const verifyRelease = releases.desktopRelease;

function manifest(version) {
  const files = Object.fromEntries(builds.map(([, platform, suffix]) => [
    platform, {name:'Veyro-Mail-' + version + '-' + suffix, size:421, sha256:'b'.repeat(64)}
  ]));
  return {schema:1, version, files};
}
function signed(manifest) {
  const bytes = Buffer.from(JSON.stringify(manifest));
  return {payload:bytes.toString('base64'), signature:sign(null, bytes, privateKey).toString('base64')};
}
function trustTestPublisher() {
  vi.spyOn(releases, 'desktopRelease').mockImplementation(() => verifyRelease(fixtureKey));
}
function serve(path, method = 'GET') {
  return gateway.fetch(new Request('https://mail.veyro.dk' + path, {method}), {
    WEBMAIL_ENABLED:'1', ASSETS:{fetch:async () => new Response(html)}
  });
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('serves the version and three complete installer targets from each newly published release', async () => {
  trustTestPublisher();
  let current;
  const fetchFeed = vi.fn(async () => Response.json(current));
  vi.stubGlobal('fetch', fetchFeed);
  for (const version of ['0.1.0-beta.6', '0.1.0-beta.7', '0.1.0']) {
    current = signed(manifest(version));
    for (const path of ['/download', '/download/']) {
      const page = await serve(path);
      expect(page.status).toBe(200);
      expect(page.headers.get('Cache-Control')).toBe('no-store');
      const body = await page.text();
      expect(body).toContain('Vælg din computer · ' + version + '</h2>');
      expect([...body.matchAll(/href="(\/download\/[^"]+)"/g)].map(m => m[1]).sort()).toEqual(builds.map(b => b[0]));
      const head = await serve(path, 'HEAD');
      expect(head.status).toBe(200);
      expect(await head.text()).toBe('');
    }
    for (const [path,,suffix] of builds) {
      for (const method of ['GET', 'HEAD']) {
        const response = await serve(path, method);
        expect(response.status).toBe(302);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Location')).toBe(origin + 'Veyro-Mail-' + version + '-' + suffix);
      }
    }
  }
  for (const [url, options] of fetchFeed.mock.calls) {
    expect(url).toBe(origin + 'update.json');
    expect(options).toMatchObject({redirect:'manual', cache:'no-store'});
  }
});

it('withdraws every link when a signed release has a missing or invalid installer', async () => {
  trustTestPublisher();
  for (const change of [
    doc => { delete doc.files['darwin-x64']; },
    doc => { doc.files['darwin-x64'].name = 'https://example.invalid/build'; },
    doc => { doc.files['darwin-x64'].size = 0; },
    doc => { doc.files['darwin-x64'].sha256 = 'invalid'; },
    doc => { doc.version = '0.1.0-beta.6<script>'; },
  ]) {
    const doc = manifest('0.1.0-beta.6');
    change(doc);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(signed(doc))));
    for (const path of ['/download', ...builds.map(b => b[0])]) {
      const response = await serve(path);
      expect(response.status).toBe(503);
      expect(response.headers.get('Location')).toBeNull();
      expect(await response.text()).toContain('Den aktuelle appversion kunne ikke hentes');
    }
  }
});

it('does not offer an older release when the manifest is unavailable, oversized, malformed or untrusted', async () => {
  for (const reply of [
    () => new Response(null, {status:404}),
    () => Response.redirect('https://example.invalid/update.json', 302),
    () => new Response(' '.repeat(20 * 1024)),
    () => new Response('broken'),
    () => Response.json(signed(manifest('0.1.0-beta.7'))), // Production does not trust the fixture key.
  ]) {
    vi.stubGlobal('fetch', vi.fn(async () => reply()));
    const page = await serve('/download');
    expect(page.status).toBe(503);
    expect(await page.text()).not.toContain('/download/windows');
    const head = await serve('/download/windows', 'HEAD');
    expect(head.status).toBe(503);
    expect(head.headers.get('Location')).toBeNull();
    expect(await head.text()).toBe('');
  }
});

it('rejects unknown routes and unsupported methods before contacting the publisher', async () => {
  const fetchFeed = vi.fn();
  vi.stubGlobal('fetch', fetchFeed);
  expect((await serve('/download/unknown')).status).toBe(404);
  expect((await serve('/download', 'POST')).status).toBe(405);
  expect((await serve('/download/windows', 'POST')).status).toBe(405);
  expect(fetchFeed).not.toHaveBeenCalled();
});
