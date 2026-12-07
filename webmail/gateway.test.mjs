import { afterEach, describe, expect, it, vi } from 'vitest';
import gateway, {messageFramePolicy} from './worker.ts';

const publicOrigin = 'https://mail.veyro.dk';
const backendOrigin = 'https://post.veyro.dk';
const originToken = 'fixture-edge-credential';
const sessionValue = '0123456789abcdef'.repeat(4);
const csrfToken = 'fedcba9876543210'.repeat(4);
const shell = '<title>Veyro Mail</title><script src="/inbox.js" defer></script>';
const bookmarks = ['/forhaandsvisning', '/forhaandsvisning/', '/SOGo', '/SOGo/', '/SOGo/so', '/SOGo/so/'];

function setup(env = {}) {
  const assets = vi.fn(async (input, init) => {
    const req = new Request(input, init);
    const body = new URL(req.url).pathname === '/inbox.html' ? shell : 'static content';
    return new Response(req.method === 'HEAD' ? null : body);
  });
  const config = { WEBMAIL_ENABLED: '1', VEYRO_MAIL_ORIGIN_TOKEN: originToken, ASSETS: { fetch: assets }, ...env };
  const fetch = (path, init = {}) => gateway.fetch(new Request(new URL(path, publicOrigin), init), config);
  return { fetch, assets };
}

function mockBackend(response) {
  const upstream = vi.fn(async () => response);
  vi.stubGlobal('fetch', upstream);
  return upstream;
}

afterEach(() => vi.unstubAllGlobals());

describe('Veyro Mail gateway', () => {
  it('reports the deployed API revision on the session probe', async () => {
    const {fetch} = setup();
    const revision = 'ab'.repeat(20);
    const response = value => Response.json({error:'Log ind igen.'}, {status:401, headers:{'X-Veyro-Mail-Revision':value}});
    mockBackend(response(revision));
    const session = await fetch('/api/session');
    expect(session.status).toBe(401);
    expect(session.headers.get('X-Veyro-Mail-Revision')).toBe(revision);
    mockBackend(response('unknown'));
    expect((await fetch('/api/session')).headers.has('X-Veyro-Mail-Revision')).toBe(false);
  });
  it('requires mailbox authentication for labels, schedules and subscriptions', async () => {
    const { fetch } = setup();
    const upstream = vi.fn(async () => Response.json({ok:true}));
    vi.stubGlobal('fetch', upstream);
    const headers = {Cookie:'__Host-veyro_session=' + sessionValue, Origin:publicOrigin,
      'Content-Type':'application/json', 'X-CSRF-Token':csrfToken, 'Idempotency-Key':'repeatable-operation-1'};
    const cancel = '/api/scheduled/01234567-0123-4567-89ab-0123456789ab/cancel';
    for (const path of ['/api/labels', '/api/scheduled', '/api/subscriptions']) {
      expect((await fetch(path)).status).toBe(401);
      expect((await fetch(path, {headers})).status).toBe(200);
    }
    for (const path of ['/api/labels', '/api/scheduled', cancel]) {
      const post = {method:'POST', body:'{}', headers};
      for (const [invalid, status] of [[{Cookie:''}, 401], [{Origin:'https://other.invalid'}, 403], [{'X-CSRF-Token':''}, 403]]) {
        expect((await fetch(path, {...post, headers:{...headers, ...invalid}})).status).toBe(status);
      }
      expect((await fetch(path + '?account=someone-else', post)).status).toBe(200);
      expect(upstream.mock.lastCall[0]).toBe(backendOrigin + '/webmail-api' + path);
      expect(upstream.mock.lastCall[1].headers.get('Idempotency-Key')).toBe(path === '/api/scheduled' ? 'repeatable-operation-1' : null);
    }
    expect((await fetch(cancel, {headers})).status).toBe(405);
    expect((await fetch('/api/scheduled/bad/cancel', {headers})).status).toBe(404);
    expect((await fetch('/organizer.js')).status).toBe(200);
  });
  it('isolates the original mail layout with a separate CSP and per-message image choice', async () => {
    const {fetch, assets} = setup();
    const parent = await fetch('/');
    expect(parent.headers.get('Content-Security-Policy')).toContain("frame-src 'self'");
    expect(parent.headers.get('Content-Security-Policy')).not.toContain("'unsafe-inline'");
    const frame = await fetch('/message-frame');
    expect(frame.status).toBe(200);
    expect(frame.headers.get('Content-Security-Policy')).toBe(messageFramePolicy(false));
    expect(frame.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(frame.headers.get('Cache-Control')).toBe('no-store');
    expect(frame.headers.get('Content-Security-Policy')).toContain("img-src data:;");
    expect(frame.headers.get('Content-Security-Policy')).not.toContain('allow-same-origin');
    expect(frame.headers.get('Content-Security-Policy')).not.toContain('allow-forms');
    for (const path of ['/message-frame?v=1', '/message-frame?v=1&images=1', '/message-frame.js?v=1']) {
      const response = await fetch(path);
      expect(response.headers.get('Cache-Control')).toBe('private, max-age=300');
      if (!path.includes('.js')) expect(response.headers.get('Content-Security-Policy')).toBe(messageFramePolicy(path.includes('images=1')));
    }
    const unavailable = setup({ASSETS:{fetch:async () => new Response('', {status:404})}});
    expect((await unavailable.fetch('/message-frame?v=1')).headers.get('Cache-Control')).toBe('no-store');
    const images = await fetch('/message-frame?images=1');
    expect(images.headers.get('Content-Security-Policy')).toBe(messageFramePolicy(true));
    expect((await fetch('/message-frame?images=true')).headers.get('Content-Security-Policy')).toBe(messageFramePolicy(false));
    expect((await fetch('/message-frame.html')).status).toBe(404);
    expect((await fetch('/message-frame.js')).status).toBe(200);
    expect((await fetch('/message-frame', {method:'POST'})).status).toBe(405);
    expect(assets.mock.calls.some(([req]) => new URL(req.url).pathname === '/message-frame.html')).toBe(true);
  });
  it('serves the operator page only after the origin grants the browser session access', async () => {
    const {fetch, assets} = setup();
    const cookie = '__Host-veyro_session=' + sessionValue;
    const upstream = vi.fn()
      .mockResolvedValueOnce(Response.json({error:'Log ind igen.'}, {status:401}))
      .mockResolvedValueOnce(Response.json({email:'marcus@veyro.dk', canManageOrganizations:false}))
      .mockResolvedValueOnce(Response.json({email:'marcus@veyro.dk', canManageOrganizations:true}));
    vi.stubGlobal('fetch', upstream);
    expect((await fetch('/administration')).status).toBe(401);
    expect((await fetch('/administration?canManageOrganizations=true', {headers:{Cookie:cookie}})).status).toBe(403);
    expect(assets).not.toHaveBeenCalled();
    const page = await fetch('/administration', {headers:{Cookie:cookie}});
    expect(page.status).toBe(200);
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect(upstream.mock.calls[2][0]).toBe(backendOrigin + '/webmail-api/api/session');
    expect(upstream.mock.calls[2][1].headers.get('Cookie')).toBe(cookie);
    expect(new URL(assets.mock.calls[0][0].url).pathname).toBe('/administration.html');
    expect((await fetch('/administration.html')).status).toBe(404);
    expect((await setup({WEBMAIL_ENABLED:'0'}).fetch('/administration')).status).toBe(503);
  });

  it('limits the administration API to specific paths, methods and signed-in same-origin writes', async () => {
    const {fetch} = setup();
    const upstream = vi.fn(async () => Response.json({ok:true}));
    vi.stubGlobal('fetch', upstream);
    const headers = {Cookie:'__Host-veyro_session=' + sessionValue, Origin:publicOrigin, 'Content-Type':'application/json', 'X-CSRF-Token':csrfToken};
    const get = {headers};
    const post = {headers, method:'POST', body:'{}'};
    for (const path of ['/api/admin/organizations', '/api/admin/mailboxes', '/api/admin/dns']) {
      expect((await fetch(path)).status).toBe(401);
      expect((await fetch(path, {method:'DELETE'})).status).toBe(405);
    }
    const writes = ['/api/admin/mailboxes/status', '/api/admin/mailboxes/password', '/api/admin/mailboxes/role'];
    for (const path of ['/api/admin/organizations', '/api/admin/mailboxes', ...writes]) {
      for (const [invalid, code] of [[{Cookie:''},401], [{'X-CSRF-Token':''},403], [{Origin:'https://elsewhere.invalid'},403]]) {
        expect((await fetch(path, {...post, headers:{...headers,...invalid}})).status).toBe(code);
      }
      expect((await fetch(path + '/anything', post)).status).toBe(405);
    }
    expect((await fetch('/api/admin/mailboxes?domain=a.dk&domain=b.dk', get)).status).toBe(400);
    for (const path of writes) expect((await fetch(path, get)).status).toBe(405);
    expect((await fetch('/api/admin/dns?domain=example.dk', post)).status).toBe(405);
    expect((await fetch('/api/admin/dns', get)).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    expect((await fetch('/api/admin/mailboxes?domain=customer.dk&unused=sensitive', get)).status).toBe(200);
    expect(upstream.mock.calls[0][0]).toBe(backendOrigin + '/webmail-api/api/admin/mailboxes?domain=customer.dk');
    expect((await fetch('/api/admin/organizations?unused=sensitive', get)).status).toBe(200);
    expect(upstream.mock.calls[1][0]).toBe(backendOrigin + '/webmail-api/api/admin/organizations');
    expect((await fetch('/api/admin/mailboxes/status', post)).status).toBe(200);
    expect(upstream.mock.calls[2][1].headers.get('X-CSRF-Token')).toBe(csrfToken);
    expect((await fetch('/api/admin/dns?domain=customer.dk&extra=x', get)).status).toBe(200);
    expect(upstream.mock.calls[3][0]).toBe(backendOrigin + '/webmail-api/api/admin/dns?domain=customer.dk');
    for (const path of writes.slice(1)) {
      expect((await fetch(path, {...post, headers:{...headers,'X-Veyro-Actor':'marcus@veyro.dk'}})).status).toBe(200);
      const [url, init] = upstream.mock.lastCall;
      expect(url).toBe(backendOrigin + '/webmail-api' + path);
      expect(init.headers.has('X-Veyro-Actor')).toBe(false);
    }
  });

  it.each(['action', 'snooze'])('binds %s to a message, a folder and a signed-in browser', async action => {
    const { fetch } = setup();
    const upstream = mockBackend(Response.json({ ok: true }));
    const path = '/api/messages/12.34/' + action;
    const headers = {
      Origin: publicOrigin, 'Content-Type': 'application/json', Cookie: '__Host-veyro_session=' + sessionValue,
      'X-CSRF-Token': csrfToken,
    };
    const post = { method: 'POST', body: '{}', headers };
    expect((await fetch(path)).status).toBe(405);
    expect((await fetch(path + '?folder=SU5CT1g', { ...post, headers: { ...headers, Cookie: '' } })).status).toBe(401);
    expect((await fetch(path + '?folder=SU5CT1g', { ...post, headers: { ...headers, 'X-CSRF-Token': '' } })).status).toBe(403);
    expect((await fetch(path + '?folder=SU5CT1g', { ...post, headers: { ...headers, Origin: 'https://elsewhere.invalid' } })).status).toBe(403);
    for (const query of ['', '?folder=one&folder=two', '?folder=%2F']) {
      expect((await fetch(path + query, post)).status).toBe(400);
    }
    expect(upstream).not.toHaveBeenCalled();
    expect((await fetch(path + '?folder=SU5CT1g&unused=secret', post)).status).toBe(200);
    expect(upstream.mock.calls[0][0]).toBe(backendOrigin + '/webmail-api' + path + '?folder=SU5CT1g');
  });

  it('serves the mailbox on its own origin and keeps visitor data out of static asset requests', async () => {
    const { fetch, assets } = setup();
    const upstream = mockBackend();
    const init = { headers: { Cookie: 'private=visitor', Authorization: 'Bearer example' } };
    const result = await fetch('/?search=private', init);
    expect(result.status).toBe(200);
    expect(await result.text()).toBe(shell);
    expect(result.headers.get('Cache-Control')).toContain('no-store');
    expect(result.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(result.headers.get('Content-Security-Policy')).toContain("worker-src 'self'");
    expect(result.headers.get('X-DNS-Prefetch-Control')).toBe('off');
    expect(result.headers.get('Strict-Transport-Security')).toMatch(/^max-age=[1-9]\d*(?:;|$)/i);
    expect(result.headers.has('Location')).toBe(false);
    for (const file of ['theme.js', 'theme.css', 'inbox.js', 'inbox.css', 'webmail.css', 'favicon.svg', 'manrope.woff2', 'mail-notifications.js', 'notification-worker.js']) {
      expect((await fetch('/' + file + '?irrelevant=1', init)).status).toBe(200);
    }
    const requests = assets.mock.calls.map(call => new Request(...call));
    expect(requests.map(req => new URL(req.url).pathname)).toEqual(['/inbox.html', '/theme.js', '/theme.css', '/inbox.js', '/inbox.css', '/inbox.css', '/favicon.svg', '/manrope.woff2', '/mail-notifications.js', '/notification-worker.js']);
    for (const req of requests) {
      expect(new URL(req.url).search).toBe('');
      expect(req.headers.has('Cookie')).toBe(false);
      expect(req.headers.has('Authorization')).toBe(false);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each(['GET', 'HEAD'])('upgrades HTTP %s bookmarks on the mail host and preserves their path and query', async method => {
    const { fetch, assets } = setup();
    const upstream = mockBackend();
    for (const path of ['/', '/administration?folder=a%2Fb&tag=1&tag=2', '//outside.invalid/?q=test']) {
      const result = await fetch('http://mail.veyro.dk' + path, { method });
      expect(result.status).toBe(308);
      expect(result.headers.get('Location')).toBe(publicOrigin + path);
    }
    expect(assets).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses plaintext writes and alternate origins without redirecting or contacting the backend', async () => {
    const { fetch, assets } = setup();
    const upstream = mockBackend();
    for (const [origin, method] of [
      ['http://mail.veyro.dk', 'POST'], ['http://mail.veyro.dk', 'PUT'],
      ['http://mail.veyro.dk:8080', 'GET'], ['https://mail.veyro.dk:8443', 'HEAD'],
      ['http://mail.veyro.dk.example.invalid', 'GET'],
    ]) {
      const result = await fetch(origin + '/api/login', { method });
      expect(result.status).toBeGreaterThanOrEqual(400);
      expect(result.status).toBeLessThan(500);
      expect(result.headers.has('Location')).toBe(false);
    }
    expect(assets).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });

  it('canonicalizes old bookmarks without following visitor-provided destinations', async () => {
    const { fetch } = setup();
    for (const origin of [publicOrigin, 'http://localhost:8787', 'http://127.0.0.1:8787']) {
      for (const path of bookmarks) {
        const result = await fetch(origin + path + '?next=https://outside.invalid/', { method: 'HEAD' });
        expect(result.status).toBe(308);
        expect(new URL(result.headers.get('Location'), origin).href).toBe(publicOrigin + '/');
      }
    }
  });

  it('keeps disabled mailboxes, unpublished paths and other hosts off the backend', async () => {
    const { fetch } = setup();
    const upstream = mockBackend();
    const disabled = setup({ WEBMAIL_ENABLED: '0' });
    expect((await disabled.fetch('/', { headers: { Accept: 'text/html' } })).status).toBe(503);
    expect((await disabled.fetch('/api/session')).status).toBe(503);
    for (const path of ['/admin', '/api/v1', '/sogo-auth.php', '/SOGo/so/example/Mail', '/forhaandsvisning.css', '/forhaandsvisning.js', 'https://other.veyro.dk/api/session']) {
      expect((await fetch(path)).status).toBe(404);
    }
    expect((await setup({ VEYRO_MAIL_ORIGIN_TOKEN: undefined }).fetch('/api/session')).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('passes the trusted origin credential and just the webmail cookie to the fixed API', async () => {
    const { fetch } = setup();
    const upstream = mockBackend(Response.json({ error: 'Login kræves' }, { status: 401 }));
    const result = await fetch('/api/session', { headers: {
      Cookie: `MCSESSID=other; __Host-veyro_session=${sessionValue}; SOGoLogin=other`,
      Authorization: 'Bearer another-account', 'CF-Connecting-IP': '192.0.2.7',
      'X-Veyro-Origin-Token': 'browser-value', 'X-Veyro-Client-IP': '192.0.2.99',
    } });
    expect(result.status).toBe(401);
    expect(await result.json()).toEqual({ error: 'Login kræves' });
    expect(result.headers.get('Cache-Control')).toContain('no-store');
    expect(upstream).toHaveBeenCalledOnce();
    const [url, init] = upstream.mock.calls[0];
    const sent = new Request(url, { ...init, duplex: 'half' });
    expect(sent.url).toBe(backendOrigin + '/webmail-api/api/session');
    expect(sent.redirect).toBe('manual');
    expect(sent.headers.get('Cookie')).toBe('__Host-veyro_session=' + sessionValue);
    expect(sent.headers.get('X-Veyro-Origin-Token')).toBe(originToken);
    expect(sent.headers.get('X-Veyro-Client-IP')).toBe('192.0.2.7');
    expect(sent.headers.has('Authorization')).toBe(false);
    expect(result.headers.has('X-Veyro-Origin-Token')).toBe(false);
  });

  it('rejects off-origin writes before contacting the API', async () => {
    const { fetch } = setup();
    const upstream = mockBackend();
    for (const origin of ['https://outside.invalid', 'null']) {
      const result = await fetch('/api/send', { method: 'POST', headers: {
        Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken,
      }, body: '{}' });
      expect(result.status).toBe(403);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it('returns a local error for an unexpected upstream redirect or HTML login page', async () => {
    const { fetch } = setup();
    for (const reply of [
      new Response(null, { status: 302, headers: { Location: 'https://elsewhere.invalid/auth' } }),
      new Response('<html>Other login</html>', { headers: { 'Content-Type': 'text/html' } }),
    ]) {
      mockBackend(reply);
      const res = await fetch('/api/session');
      expect(res.status).toBe(502);
      expect(res.headers.has('Location')).toBe(false);
      expect((await res.json()).error).toBeTypeOf('string');
    }
  });

  it('passes same-origin mutations and a valid host-only session cookie', async () => {
    const { fetch } = setup();
    const cookie = `__Host-veyro_session=${sessionValue}; Path=/; HttpOnly; Secure; SameSite=Strict`;
    const upstream = mockBackend(Response.json({ ok: true }, { headers: { 'Set-Cookie': cookie } }));
    const result = await fetch('/api/login', { method: 'POST', headers: {
      Origin: publicOrigin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken,
    }, body: JSON.stringify({ email: 'user@example.test', password: 'fixture' }) });
    expect(result.status).toBe(200);
    const [url, init] = upstream.mock.calls[0];
    const sent = new Request(url, { ...init, duplex: 'half' });
    expect(sent.url).toBe(backendOrigin + '/webmail-api/api/login');
    expect(sent.headers.get('Origin')).toBe(publicOrigin);
    expect(await sent.json()).toEqual({ email: 'user@example.test', password: 'fixture' });
    expect(result.headers.get('Set-Cookie')).toContain('__Host-veyro_session=' + sessionValue);
  });

  it.each(['/api/send', '/api/scheduled'])('accepts a signed-in attachment upload and checks the declared limit at %s', async path => {
    const { fetch } = setup();
    const upstream = mockBackend(Response.json({ok:true}));
    const headers = {Origin:publicOrigin, 'Content-Type':'application/json', 'X-CSRF-Token':csrfToken};
    const body = JSON.stringify({attachments:[{filename:'note.txt', content:'YWJj'.repeat(70000)}]});
    expect((await fetch(path, {method:'POST', headers, body})).status).toBe(401);
    const signed = {...headers, Cookie:`__Host-veyro_session=${sessionValue}`};
    expect((await fetch(path, {method:'POST', headers:{...signed, 'Content-Length':String(24*1024*1024+1)}, body})).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
    const response = await fetch(path, {method:'POST', headers:{...signed, 'Content-Length':String(body.length)}, body});
    expect(response.status).toBe(200);
    expect(await new Response(upstream.mock.calls[0][1].body).text()).toBe(body);
  });

  it('requires a CSRF header on signed-in mutations and forwards it only to the mail API', async () => {
    const { fetch } = setup();
    const upstream = mockBackend(Response.json({ ok: true }));
    const headers = { Origin: publicOrigin, 'Content-Type': 'application/json' };
    headers.Cookie = `__Host-veyro_session=${sessionValue}`;
    const missing = await fetch('/api/send', { method: 'POST', headers, body: '{}' });
    expect(missing.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
    const signedHeaders = { ...headers, 'X-CSRF-Token': csrfToken };
    const invalid = await fetch('/api/send', { method: 'POST', headers: { ...signedHeaders, 'Idempotency-Key': 'short' }, body: '{}' });
    expect(invalid.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    const key = '16bd9113-d1e6-46b6-8149-0338ce118c87';
    const sent = await fetch('/api/send', { method: 'POST', headers: { ...signedHeaders, 'Idempotency-Key': key }, body: '{}' });
    expect(sent.status).toBe(200);
    expect(upstream.mock.calls[0][1].headers.get('X-CSRF-Token')).toBe(csrfToken);
    expect(upstream.mock.calls[0][1].headers.get('Idempotency-Key')).toBe(key);
  });

  it('preserves an opted-in persistent cookie and its deletion through the gateway', async () => {
    const {fetch} = setup();
    const cookie = `__Host-veyro_session=${sessionValue}; Expires=Sun, 27 Dec 2026 12:00:00 GMT; Max-Age=2592000; Secure; HttpOnly; Path=/; SameSite=Lax`;
    const upstream = mockBackend(Response.json({email:'user@example.test', csrfToken}, {headers:{'Set-Cookie':cookie}}));
    const body = {email:'user@example.test', password:'fixture', rememberMe:true};
    const headers = {Origin:publicOrigin, 'Content-Type':'application/json'};
    const result = await fetch('/api/login', {method:'POST', headers, body:JSON.stringify(body)});
    expect(result.headers.get('Set-Cookie')).toBe(cookie);
    expect(result.headers.get('Cache-Control')).toContain('no-store');
    const [url, init] = upstream.mock.calls[0];
    expect(await new Request(url, {...init, duplex:'half'}).json()).toEqual(body);
    const expired = '__Host-veyro_session=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Secure; HttpOnly; Path=/; SameSite=Lax';
    mockBackend(Response.json({ok:true}, {headers:{'Set-Cookie':expired}}));
    const logout = await fetch('/api/logout', {method:'POST', headers:{...headers, Cookie:'__Host-veyro_session=' + sessionValue, 'X-CSRF-Token':csrfToken}, body:'{}'});
    expect(logout.headers.get('Set-Cookie')).toBe(expired);
  });

  it('changes passwords only through a same-origin authenticated POST and clears the session cookie', async () => {
    const { fetch } = setup();
    const expired = '__Host-veyro_session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax';
    const upstream = mockBackend(Response.json({ ok: true }, { headers: { 'Set-Cookie': expired } }));
    const headers = { Origin: publicOrigin, 'Content-Type': 'application/json', Cookie: `__Host-veyro_session=${sessionValue}` };
    const body = JSON.stringify({ currentPassword: 'old-fixture', newPassword: 'new-fixture' });
    expect((await fetch('/api/password')).status).toBe(405);
    expect((await fetch('/api/password', { method: 'POST', headers, body })).status).toBe(403);
    const signed = { ...headers, 'X-CSRF-Token': csrfToken };
    expect((await fetch('/api/password', { method: 'POST', headers: { ...signed, Cookie: '' }, body })).status).toBe(401);
    expect((await fetch('/api/password', { method: 'POST', headers: { ...signed, Origin: 'https://elsewhere.invalid' }, body })).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
    const result = await fetch('/api/password?unused=1', { method: 'POST', headers: signed, body });
    expect(result.status).toBe(200);
    expect(result.headers.get('Set-Cookie')).toBe(expired);
    expect(result.headers.get('Cache-Control')).toContain('no-store');
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe(backendOrigin + '/webmail-api/api/password');
    const sent = new Request(url, { ...init, duplex: 'half' });
    expect(sent.headers.get('Cookie')).toBe(`__Host-veyro_session=${sessionValue}`);
    expect(sent.headers.get('X-CSRF-Token')).toBe(csrfToken);
    expect(await sent.text()).toBe(body);
  });

  it('accepts anonymous recovery requests from the login site without forwarding session details', async () => {
    const { fetch } = setup();
    const upstream = mockBackend(Response.json({ ok: true }, { status: 202, headers: {
      'Set-Cookie': '__Host-veyro_session=unexpected; Path=/; Secure',
    } }));
    const path = '/api/recovery/request';
    const headers = { Origin: publicOrigin, 'Content-Type': 'application/json' };
    const body = JSON.stringify({ email: 'user@example.test' });
    expect((await fetch(path)).status).toBe(405);
    for (const invalid of [{ ...headers, Origin: 'https://other.invalid' }, { ...headers, 'Content-Type': 'text/plain' }]) {
      expect((await fetch(path, { method: 'POST', headers: invalid, body })).status).toBe(invalid.Origin === publicOrigin ? 415 : 403);
    }
    expect(upstream).not.toHaveBeenCalled();
    const result = await fetch(path + '?unused=yes', { method: 'POST', headers: {
      ...headers, Cookie: '__Host-veyro_session=' + sessionValue, 'X-CSRF-Token': csrfToken,
    }, body });
    expect(result.status).toBe(202);
    expect(await result.json()).toEqual({ ok: true });
    expect(result.headers.has('Set-Cookie')).toBe(false);
    expect(result.headers.get('Cache-Control')).toContain('no-store');
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe(backendOrigin + '/webmail-api' + path);
    expect(init.headers.has('Cookie')).toBe(false);
    expect(init.headers.has('X-CSRF-Token')).toBe(false);
    expect(init.headers.get('X-Veyro-Origin-Token')).toBe(originToken);
    expect(await new Response(init.body).text()).toBe(body);
  });

  it.each(['start', 'confirm'])('protects recovery address enrollment (%s) with a signed-in session and CSRF', async step => {
    const { fetch } = setup();
    const upstream = mockBackend(Response.json({ ok: true }));
    const path = '/api/recovery/enroll/' + step;
    const headers = { Origin: publicOrigin, 'Content-Type': 'application/json' };
    const post = extra => fetch(path, { method: 'POST', headers: { ...headers, ...extra }, body: '{}' });
    const cookie = { Cookie: '__Host-veyro_session=' + sessionValue };
    expect((await fetch(path)).status).toBe(405);
    expect((await post({ 'X-CSRF-Token': csrfToken })).status).toBe(401);
    expect((await post(cookie)).status).toBe(403);
    expect((await post({ ...cookie, Origin: 'https://other.invalid', 'X-CSRF-Token': csrfToken })).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
    expect((await post({ ...cookie, 'X-CSRF-Token': csrfToken })).status).toBe(200);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe(backendOrigin + '/webmail-api' + path);
    expect(init.headers.get('Cookie')).toBe(cookie.Cookie);
    expect(init.headers.get('X-CSRF-Token')).toBe(csrfToken);
  });

  it('limits reads to message and MIME part identifiers and serves attachments as downloads', async () => {
    const { fetch } = setup();
    const data = new Uint8Array([31, 139, 8]);
    const upstream = mockBackend(new Response(data, { headers: { 'Content-Type': 'text/html' } }));
    for (const path of ['/api/messages/abc', '/api/messages/420.9/attachments/image.png', '/api/messages/420.9/attachments/1.']) {
      expect((await fetch(path)).status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
    const path = '/api/messages/420.9/attachments/2.1?folder=inbox';
    const res = await fetch(path);
    expect(upstream.mock.calls[0][0]).toBe(backendOrigin + '/webmail-api' + path);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(res.headers.get('Content-Disposition')).toBe('attachment');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(data);
  });
});

describe('Browser mailbox sessions', () => {
  const name = '__Host-veyro_session';
  const slot = 'ad'.repeat(16);
  const other = 'bc'.repeat(16);
  const prefix = '/u/' + slot;
  const accountCookie = name + '_' + slot;
  const cookies = [name + '_' + other + '=third-token', name + '=primary-token', accountCookie + '=secondary-token'].join('; ');

  it('lists only public slots for present valid cookies without an origin call', async () => {
    const { fetch } = setup();
    const backend = mockBackend();
    const path = '/api/browser-accounts';
    const extra = ['unrelated=secret', name + '_unknown=no', name + '_' + '1'.repeat(32) + '=',
      name + '_' + 'F'.repeat(32) + '=ignored', name + '_' + '5'.repeat(32) + '=a+b'];
    const response = await fetch(path, {headers:{Cookie:[cookies, ...extra].join('; ')}});
    expect(await response.json()).toEqual({slots:['default', slot, other]});
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.has('Set-Cookie')).toBe(false);
    expect(await (await fetch(path)).json()).toEqual({slots:[]});
    expect(await (await fetch(path, {headers:{Cookie:accountCookie + '=secondary'}})).json()).toEqual({slots:[slot]});
    expect((await fetch(path, {method:'POST'})).status).toBe(405);
    expect((await setup({WEBMAIL_ENABLED:'0'}).fetch(path)).status).toBe(503);
    expect(backend).not.toHaveBeenCalled();
  });

  it('uses only the selected account for session probes, downloads, team and administration', async () => {
    const {fetch, assets} = setup();
    const backend = vi.fn(async (url, init) => {
      const session = init.headers.get('Cookie');
      if (!session) return Response.json({error:'login'}, {status:401});
      if (url.includes('/attachments/') || url.endsWith('/download')) return new Response('file', {headers:{'Content-Disposition':'attachment; filename="fixture"'}});
      return Response.json({canManageOrganizations:session === name + '=primary-token'});
    });
    vi.stubGlobal('fetch', backend);
    const headers = {Cookie:cookies, 'CF-Connecting-IP':'192.0.2.9'};
    for (const path of ['/api/session', '/api/messages', '/api/team/bootstrap', '/api/admin/organizations',
      '/api/messages/1.2/attachments/1', '/api/team/files/12345678-1234-1234-1234-123456789abc/download']) {
      const response = await fetch(prefix + path, {headers});
      expect(response.status).toBe(200);
      expect(backend.mock.lastCall[0]).toBe(backendOrigin + '/webmail-api' + path);
      expect(backend.mock.lastCall[1].headers.get('Cookie')).toBe(name + '=secondary-token');
      expect(backend.mock.lastCall[1].headers.get('X-Veyro-Client-IP')).toBe('192.0.2.9');
      if (path.includes('/attachments/') || path.endsWith('/download')) expect(response.headers.get('Content-Disposition')).toContain('attachment;');
    }
    const denied = await fetch(prefix + '/administration', {headers});
    expect(denied.status).toBe(403);
    expect(await denied.text()).toContain('href="' + prefix + '/"');
    expect(backend.mock.lastCall[1].headers.get('Cookie')).toBe(name + '=secondary-token');
    expect((await fetch('/administration', {headers})).status).toBe(200);
    expect(backend.mock.lastCall[1].headers.get('Cookie')).toBe(name + '=primary-token');
    for (const [view, cookie] of [[prefix, name + '=primary-token; ' + name + '_' + other + '=third-token'], ['', accountCookie + '=secondary-token']]) {
      expect((await fetch(view + '/api/session', {headers:{Cookie:cookie}})).status).toBe(401);
      expect(backend.mock.lastCall[1].headers.has('Cookie')).toBe(false);
    }
    for (const [path, file] of [['/', '/inbox.html'], ['/team','/team.html'], ['/ai','/ai.html'], ['/ai/authorize?state=xyz','/ai.html'], ['/ai/om','/ai-about.html']]) {
      expect((await fetch(prefix + path, {headers})).status).toBe(200);
      const req = assets.mock.lastCall[0];
      expect(new URL(req.url).pathname).toBe(file);
      expect(req.headers.has('Cookie')).toBe(false);
    }
  });

  it('creates, rotates and expires only the current cookie and preserves login throttling', async () => {
    const {fetch} = setup();
    const attrs = '; Expires=Sun, 27 Dec 2026 12:00:00 GMT; Max-Age=2592000; Secure; HttpOnly; Path=/; SameSite=Lax';
    const expired = '; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Secure; HttpOnly; Path=/; SameSite=Lax';
    const headers = {Cookie:cookies, Origin:publicOrigin, 'Content-Type':'application/json', 'X-CSRF-Token':csrfToken, 'CF-Connecting-IP':'198.51.100.17'};
    for (const [path, value] of [['/api/login','rotated-token'+attrs], ['/api/logout', expired], ['/api/password', expired]]) {
      const reply = new Headers();
      reply.append('Set-Cookie', name + '_' + other + '=unexpected' + attrs);
      reply.append('Set-Cookie', name + '=' + value);
      reply.append('Set-Cookie', 'unrelated=ignored; Secure; Path=/');
      const backend = mockBackend(Response.json({ok:true}, {headers:reply}));
      const result = await fetch(prefix + path, {method:'POST', headers, body:'{}'});
      expect(result.headers.getSetCookie()).toEqual([accountCookie + '=' + value]);
      expect(backend.mock.lastCall[0]).toBe(backendOrigin + '/webmail-api' + path);
      expect(backend.mock.lastCall[1].headers.get('Cookie')).toBe(name + '=secondary-token');
      expect(backend.mock.lastCall[1].headers.get('X-Veyro-Client-IP')).toBe('198.51.100.17');
    }
    const limited = mockBackend(Response.json({error:'wait'}, {status:429, headers:{'Retry-After':'60', 'Set-Cookie':name + '=bad; Domain=veyro.dk; Path=/; Secure'}}));
    const result = await fetch(prefix + '/api/login', {method:'POST', headers:{...headers,Cookie:name + '=primary-token'}, body:'{}'});
    expect(limited.mock.lastCall[1].headers.has('Cookie')).toBe(false);
    expect(result.status).toBe(429);
    expect(result.headers.get('Retry-After')).toBe('60');
    expect(result.headers.has('Set-Cookie')).toBe(false);
  });

  it('keeps protocols, shared assets and unknown paths out of account scopes', async () => {
    const {fetch, assets} = setup();
    const backend = mockBackend();
    for (const path of ['/mcp','/ai/register','/ai/token','/ai/revoke-token','/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource/mcp','/api/browser-accounts','/download','/message-frame','/inbox.js','/ai.js','/api/unknown','/SOGo/']) {
      for (const method of ['GET','POST']) expect((await fetch(prefix + path, {method})).status).toBe(404);
    }
    for (const id of [slot.toUpperCase(), slot.slice(1), slot+'1', 'default', slot+'%2fother']) {
      expect((await fetch('/u/' + id + '/api/session')).status).toBe(404);
    }
    for (const path of ['/', '/team','/administration','/api/session','/api/ai/connections','/ai/authorize']) {
      expect((await setup({WEBMAIL_ENABLED:'0'}).fetch(prefix + path)).status).toBe(503);
    }
    expect(backend).not.toHaveBeenCalled();
    expect(assets).not.toHaveBeenCalled();
  });
});
