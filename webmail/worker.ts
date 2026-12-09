import { calendarListPath, calendarSavePath, calendarDeletePath, calendarConnectionWrites } from './calendar/routes';
import { desktopRelease, installerPlatforms } from './desktop_downloads';
import { unavailablePage } from './view';
import { aiRoute } from './ai_gateway';

const webOrigin = 'https://mail.veyro.dk';
const apiOrigin = 'https://post.veyro.dk/webmail-api';
const bookmarks = new Set(['/forhaandsvisning', '/forhaandsvisning/', '/SOGo', '/SOGo/', '/SOGo/so', '/SOGo/so/']);
const staticFiles = new Map([
  ['/mail-icon-192.png', '/mail-icon-192.png'], ['/mail-icon-512.png', '/mail-icon-512.png'],
  ['/theme.js', '/theme.js'], ['/theme.css', '/theme.css'],
  ['/device-login.js', '/device-login.js'],
  ['/mail-notifications.js', '/mail-notifications.js'], ['/notification-worker.js', '/notification-worker.js'],
  ['/inbox.css', '/inbox.css'], ['/webmail.css', '/inbox.css'], ['/inbox.js', '/inbox.js'],
  ['/favicon.svg', '/favicon.svg'], ['/manrope.woff2', '/manrope.woff2'], ['/Manrope-OFL.txt', '/Manrope-OFL.txt'],
  ['/administration.css', '/administration.css'], ['/administration.js', '/administration.js'],
  ['/message-frame.js', '/message-frame.js'], ['/organizer.js', '/organizer.js'],
  ['/calendar.css', '/calendar.css'], ['/calendar.js', '/calendar.js'],
  ['/team.css', '/team.css'], ['/team.js', '/team.js'],
]);
const policy = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; frame-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";
export function messageFramePolicy(images = false, origin = webOrigin) {
  return `default-src 'none'; script-src ${origin}/message-frame.js; style-src 'unsafe-inline'; img-src data:${images ? ' https:' : ''}; font-src 'none'; connect-src 'none'; frame-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox`;
}
const readApi = /^\/api\/(?:session|folders|messages(?:\/[0-9]{1,10}\.[0-9]{1,10}(?:\/attachments\/[1-9][0-9]*(?:\.[1-9][0-9]*)*)?)?)$/;
const recoveryRequest = '/api/recovery/request';
const adminReads = new Set(['/api/admin/organizations', '/api/admin/mailboxes', '/api/admin/dns']);
const accountWrites = new Set(['/api/password', '/api/recovery/enroll/start', '/api/recovery/enroll/confirm',
  '/api/admin/organizations', '/api/admin/mailboxes', '/api/admin/mailboxes/status',
  '/api/admin/mailboxes/password', '/api/admin/mailboxes/role']);
const writeApi = new Set(['/api/login', '/api/logout', '/api/send', recoveryRequest, ...accountWrites]);
const messageWrite = /^\/api\/messages\/[0-9]{1,10}\.[0-9]{1,10}\/(?:action|snooze)$/;
const teamId = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const organizerReads = new Set(['/api/labels', '/api/scheduled', '/api/subscriptions']);
const organizerWrites = new Set(['/api/labels', '/api/scheduled']);
const cancelScheduled = new RegExp('^/api/scheduled/' + teamId + '/cancel$');
const teamDownload = new RegExp('^/api/team/files/' + teamId + '(?:/download)?$');
const teamRead = new RegExp('^/api/team/(?:bootstrap|messages|posts|files|files/' + teamId + '(?:/download)?)$');
const teamWrite = new RegExp('^/api/team/(?:channels|messages|read|posts|files|messages/' + teamId + '/delete|posts/' + teamId + '/(?:update|delete)|files/' + teamId + '/delete)$');
const sessionName = '__Host-veyro_session';
const externalName = '__Host-veyro_external';
const verifierName = '__Host-veyro_oauth';
const sessionCookie = /^__Host-veyro_session(?:_([0-9a-f]{32}))?=([A-Za-z0-9_-]{1,256})$/;
const externalCookie = /^__Host-veyro_external_([0-9a-f]{32})=([A-Za-z0-9_-]{48})$/;
const verifierCookie = /^__Host-veyro_oauth_([0-9a-f]{32})=([A-Za-z0-9_-]{43})$/;
const accountPath = /^\/(u|e)\/([0-9a-f]{32})(\/.*)$/;
const externalCallback = /^\/external\/callback\/(google|microsoft)$/;
const oauthStart = '/api/oauth/start';
const externalWrites = new Set(['/api/login', '/api/logout', '/api/send', oauthStart]);
const browserPages = new Set(['/', '/team', '/administration', '/calendar']);
const maxBody = 256 * 1024;
const submissionPaths = new Set(['/api/send', '/api/scheduled']);
const uploadLimits = new Map([
  ['/api/team/files', 7 * 1024 * 1024],
  ['/api/send', 24 * 1024 * 1024],
  ['/api/scheduled', 24 * 1024 * 1024],
]);

interface Env {
  WEBMAIL_ENABLED?: string;
  VEYRO_MAIL_ORIGIN_TOKEN?: string;
  VEYRO_GOOGLE_WEB_OAUTH?: string;
  VEYRO_MICROSOFT_WEB_OAUTH?: string;
  ASSETS: Fetcher;
  MAIL_CALENDAR?: Fetcher;
}

function browserSessions(req: Request, pattern = sessionCookie) {
  const sessions = new Map<string, string>();
  for (const pair of (req.headers.get('Cookie') || '').split(';')) {
    const match = pattern.exec(pair.trim());
    if (match) sessions.set(match[1] || 'default', match[2]!);
  }
  return sessions;
}

function copyHostCookie(source: Headers, target: Headers, canonical: string, slot?: string, operation?: 'issue' | 'clear') {
  let selected: string | undefined;
  for (const value of source.getSetCookie()) {
    if (!value.startsWith(canonical + '=') || /;\s*domain\s*=|,\s*[^\s,;=]+\s*=/i.test(value)) continue;
    const [pair, ...attributes] = value.split(';');
    const token = pair!.slice(canonical.length + 1);
    if ((operation === 'issue' && !token) || (operation === 'clear' && token)) continue;
    if (token && !/^[A-Za-z0-9_-]{1,256}$/.test(token)) continue;
    if (canonical !== sessionName) {
      const flags = attributes.map(s => s.trim().toLowerCase());
      if (!flags.includes('secure') || !flags.includes('httponly') || !flags.includes('path=/')) continue;
      if (token && token.length !== (canonical === verifierName ? 43 : 48)) continue;
    }
    const scopedName = slot ? canonical + '_' + slot : canonical;
    selected = scopedName + value.slice(canonical.length);
  }
  if (selected) target.append('Set-Cookie', selected);
}

function browserAccount(slot: string | undefined, sessions: Map<string, string>, external = false) {
  const canonical = external ? externalName : sessionName;
  const token = sessions.get(slot || 'default');
  return {
    prefix: slot ? (external ? '/e/' : '/u/') + slot : '',
    slot, external,
    cookie: token ? canonical + '=' + token : null,
    copyCookie(source: Headers, target: Headers) {
      copyHostCookie(source, target, canonical, slot);
    },
  };
}
export type BrowserAccount = ReturnType<typeof browserAccount>;

function responseHeaders(type = 'text/plain; charset=utf-8') {
  return new Headers({
    'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': policy, 'X-Frame-Options': 'DENY', 'X-DNS-Prefetch-Control': 'off',
  });
}

function localResponse(req: Request, body: string, status: number, type?: string) {
  return new Response(req.method === 'HEAD' ? null : body, { status, headers: responseHeaders(type) });
}

function apiError(req: Request, message: string, status: number) {
  return localResponse(req, JSON.stringify({ error: message }), status, 'application/json; charset=utf-8');
}

function methodNotAllowed(req: Request, allowed: string) {
  const response = localResponse(req, 'Metoden er ikke tilladt.', 405);
  response.headers.set('Allow', allowed);
  return response;
}

function redirect(to: string) {
  const headers = responseHeaders();
  headers.set('Location', to);
  return new Response(null, { status: 308, headers });
}

async function asset(req: Request, env: Env, path: string, isPage = false) {
  const bundled = await env.ASSETS.fetch(new Request(webOrigin + path, { method: req.method, redirect: 'manual' }));
  if (!bundled.ok) return localResponse(req, 'Webmail er midlertidigt utilgængelig.', 503);
  const headers = responseHeaders(bundled.headers.get('Content-Type') || 'application/octet-stream');
  if (isPage) headers.set('Content-Type', 'text/html; charset=utf-8');
  else headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  if (!isPage && bundled.headers.has('ETag')) headers.set('ETag', bundled.headers.get('ETag')!);
  return new Response(req.method === 'HEAD' ? null : bundled.body, { status: 200, headers });
}

function oauthRegistration(value?: string) {
  if (!value || value.length > 8192) return null;
  try {
    const config = JSON.parse(value);
    if (!config || Object.keys(config).length !== 2 ||
        ![config.clientId, config.clientSecret].every(field => typeof field === 'string' && /^[\x21-\x7e]{1,2048}$/.test(field))) return null;
    const encoded = base64url(JSON.stringify({clientId:config.clientId, clientSecret:config.clientSecret}));
    return encoded.length <= 6500 ? encoded : null;
  } catch {
    return null;
  }
}

function base64url(ascii: string) {
  return btoa(ascii).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function originCookies(headers: Headers, env: Env, auth: string | null, provider?: string, callback?: string) {
  const cookies = auth ? [auth] : [];
  if (provider === 'google' || provider === 'both') {
    const google = oauthRegistration(env.VEYRO_GOOGLE_WEB_OAUTH);
    if (google) cookies.push('veyro_reg_google=' + google);
  }
  if (provider === 'microsoft' || provider === 'both') {
    const microsoft = oauthRegistration(env.VEYRO_MICROSOFT_WEB_OAUTH);
    if (microsoft) cookies.push('veyro_reg_microsoft=' + microsoft);
  }
  if (callback) {
    const encoded = base64url(callback);
    if (encoded.length > 7600) return false;
    cookies.push('veyro_callback=' + encoded);
  }
  // Caddy redacts Cookie even in reverse-proxy failure logs. Keep its complete
  // value below Gunicorn's default 8190-byte limit for a single header field.
  const value = cookies.join('; ');
  if (value.length > 8000) return false;
  if (value) headers.set('Cookie', value);
  return true;
}

function originHeaders(req: Request, env: Env, externalSlot?: string) {
  const headers = new Headers({'X-Veyro-Origin-Token':env.VEYRO_MAIL_ORIGIN_TOKEN!, 'Accept-Encoding':'identity'});
  const ip = req.headers.get('CF-Connecting-IP');
  if (ip && /^[0-9a-f:.]{2,45}$/i.test(ip)) headers.set('X-Veyro-Client-IP', ip);
  if (externalSlot) headers.set('X-Veyro-Mail-Slot', externalSlot);
  return headers;
}

async function oauthCallback(req: Request, env: Env, url: URL, provider: string) {
  const fail = (status: number) => localResponse(req, 'Forbindelsen til mailkontoen kunne ikke oprettes. Åbn Veyro Mail og prøv igen.', status);
  if (env.WEBMAIL_ENABLED !== '1' || !env.VEYRO_MAIL_ORIGIN_TOKEN) return fail(503);
  if (req.method !== 'GET') return methodNotAllowed(req, 'GET');
  const states = url.searchParams.getAll('state');
  const parts = states.length === 1 && /^([a-f0-9]{32})\.[A-Za-z0-9_-]{43}$/.exec(states[0]!);
  const codes = url.searchParams.getAll('code');
  const errors = url.searchParams.getAll('error');
  if (!parts || codes.length + errors.length !== 1) return fail(400);
  const slot = parts[1]!;
  const query = new URLSearchParams({state:states[0]!});
  if (codes.length && /^[\x21-\x7e]{1,8192}$/.test(codes[0]!)) query.set('code', codes[0]!);
  else if (errors.length && /^[a-zA-Z0-9_-]{1,128}$/.test(errors[0]!)) query.set('error', errors[0]!);
  else return fail(400);
  const verifier = browserSessions(req, verifierCookie).get(slot);
  if (!verifier) return fail(400);
  const headers = originHeaders(req, env, slot);
  const callback = JSON.stringify(Object.fromEntries(query));
  if (!originCookies(headers, env, verifierName + '=' + verifier, provider, callback)) return fail(400);
  try {
    const reply = await fetch(apiOrigin + '/api/external/oauth/callback/' + provider, {
      method:'GET', headers, redirect:'manual', cache:'no-store',
    });
    const home = '/e/' + slot + '/';
    const to = reply.headers.get('Location');
    if (![302, 303].includes(reply.status) || (to !== home && to !== home + '?error=oauth') || (errors.length && to === home)) {
      return fail(reply.status >= 400 && reply.status < 500 ? reply.status : 502);
    }
    const out = responseHeaders();
    out.set('Location', to);
    if (to === home) {
      copyHostCookie(reply.headers, out, externalName, slot, 'issue');
      if (!out.has('Set-Cookie')) return fail(502);
    }
    copyHostCookie(reply.headers, out, verifierName, slot, 'clear');
    return new Response(null, {status:303, headers:out});
  } catch {
    return fail(502);
  }
}

async function boundedBody(req: Request, limit: number) {
  const reader = req.body?.getReader();
  const buffer = new Uint8Array(limit);
  let length = 0;
  if (reader) {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (length + value.byteLength > buffer.length) {
        await reader.cancel();
        return null;
      }
      buffer.set(value, length);
      length += value.byteLength;
    }
  }
  return new TextDecoder().decode(buffer.subarray(0, length));
}

async function proxy(req: Request, env: Env, url: URL, write: boolean, account: BrowserAccount) {
  if (!env.VEYRO_MAIL_ORIGIN_TOKEN) return apiError(req, 'Webmail er midlertidigt utilgængelig.', 503);
  const headers = originHeaders(req, env, account.external ? account.slot : undefined);
  const start = account.external && url.pathname === oauthStart;
  if (account.external && req.headers.has('Origin') && req.headers.get('Origin') !== webOrigin) return apiError(req, 'Ugyldig oprindelse.', 403);
  const session = url.pathname !== recoveryRequest && url.pathname !== '/api/providers' ? account.cookie : null;
  if ((url.pathname.startsWith('/api/admin/') || url.pathname.startsWith('/api/team/') || organizerReads.has(url.pathname) || cancelScheduled.test(url.pathname)) && !session) return apiError(req, 'Log ind igen.', 401);

  if (write) {
    if (req.headers.get('Origin') !== webOrigin) return apiError(req, 'Ugyldig oprindelse.', 403);
    if (req.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return apiError(req, 'Send data som JSON.', 415);
    const bodyLimit = uploadLimits.get(url.pathname) ?? maxBody;
    if (Number(req.headers.get('Content-Length')) > bodyLimit) return apiError(req, 'Beskeden er for stor.', 413);
    if ((accountWrites.has(url.pathname) || messageWrite.test(url.pathname) || submissionPaths.has(url.pathname)) && !session) return apiError(req, 'Log ind igen.', 401);
    if (url.pathname !== '/api/login' && url.pathname !== recoveryRequest && !start) {
      const csrf = req.headers.get('X-CSRF-Token');
      if (!csrf || csrf.length > 256) return apiError(req, 'Log ind igen.', 403);
      headers.set('X-CSRF-Token', csrf);
    }
    if (submissionPaths.has(url.pathname)) {
      const operationId = req.headers.get('Idempotency-Key');
      if (operationId !== null) {
        if (!/^[A-Za-z0-9_-]{16,100}$/.test(operationId)) return apiError(req, 'Ugyldig afsendelsesnøgle.', 400);
        headers.set('Idempotency-Key', operationId);
      }
    }
    headers.set('Origin', webOrigin);
    headers.set('Content-Type', 'application/json');
  }

  try {
    let search = write || url.pathname.startsWith('/api/admin/') ? '' : url.search;
    if (!write && (url.pathname === '/api/admin/mailboxes' || url.pathname === '/api/admin/dns')) {
      const domains = url.searchParams.getAll('domain');
      if (domains.length !== 1 || !domains[0] || domains[0].length > 253) return apiError(req, 'Vælg en organisation.', 400);
      search = '?' + new URLSearchParams({domain: domains[0]});
    }
    if (messageWrite.test(url.pathname)) {
      const folders = url.searchParams.getAll('folder');
      if (folders.length !== 1 || !folders[0] || !/^[A-Za-z0-9_-]{1,1600}$/.test(folders[0])) return apiError(req, 'Ugyldig mappe.', 400);
      search = '?folder=' + folders[0];
    }
    let path = url.pathname;
    let body: BodyInit | null = write ? req.body : null;
    let provider: 'google' | 'microsoft' | 'both' | undefined;
    if (account.external) {
      if (start) {
        body = await boundedBody(req, 4096);
        if (body === null) return apiError(req, 'Beskeden er for stor.', 413);
        try {
          const chosen = JSON.parse(body)?.provider;
          if (chosen === 'google' || chosen === 'microsoft') provider = chosen;
        } catch {
          return apiError(req, 'Ugyldige data.', 400);
        }
      } else if (path === '/api/providers' || (session && !['/api/session','/api/login','/api/logout'].includes(path))) {
        provider = 'both';
      }
      if (path === '/api/send') headers.set('X-Veyro-Mail-External', '1');
      else path = '/api/external' + path.slice('/api'.length);
    }
    if (!originCookies(headers, env, session, provider)) return apiError(req, 'Loginoplysningerne kunne ikke overføres.', 503);
    const upstream = await fetch(apiOrigin + path + search, {
      method: req.method, headers, body, redirect: 'manual', cache: 'no-store',
    });
    if (upstream.status >= 300 && upstream.status < 400) return apiError(req, 'Mailserveren svarede uventet.', 502);
    if (account.external && url.pathname === '/api/providers') {
      if (!upstream.ok) return apiError(req, 'Loginmulighederne kunne ikke hentes.', 503);
      const providers = await upstream.json<{google?:boolean; microsoft?:boolean}>();
      if (typeof providers?.google !== 'boolean' || typeof providers?.microsoft !== 'boolean') return apiError(req, 'Loginmulighederne kunne ikke hentes.', 502);
      return localResponse(req, JSON.stringify({google:providers.google, microsoft:providers.microsoft}), 200, 'application/json; charset=utf-8');
    }
    const download = (url.pathname.includes('/attachments/') || teamDownload.test(url.pathname)) && upstream.ok;
    const out = responseHeaders(download ? 'application/octet-stream' : 'application/json; charset=utf-8');
    if (!download && !upstream.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
      if (upstream.status === 413) return apiError(req, 'Beskeden er for stor.', 413);
      return apiError(req, 'Mailserveren er midlertidigt utilgængelig.', 502);
    }
    if (download) {
      const disposition = upstream.headers.get('Content-Disposition');
      out.set('Content-Disposition', disposition?.startsWith('attachment;') ? disposition : 'attachment');
      out.set('Content-Security-Policy', "default-src 'none'; sandbox");
    }
    if (url.pathname === '/api/session') {
      const revision = upstream.headers.get('X-Veyro-Mail-Revision');
      if (revision && /^[a-f0-9]{40}$/.test(revision)) out.set('X-Veyro-Mail-Revision', revision);
    }
    if (start) {
      if (upstream.ok) {
        copyHostCookie(upstream.headers, out, verifierName, account.slot, 'issue');
        if (!out.has('Set-Cookie')) return apiError(req, 'Godkendelsen kunne ikke startes. Prøv igen.', 502);
      }
    }
    else if (url.pathname !== recoveryRequest) account.copyCookie(upstream.headers, out);
    const retryAfter = upstream.headers.get('Retry-After');
    if (retryAfter && /^\d{1,6}$/.test(retryAfter)) out.set('Retry-After', retryAfter);
    return new Response(upstream.body, { status: upstream.status, headers: out });
  } catch {
    return apiError(req, 'Forbindelsen til mailserveren blev afbrudt.', 502);
  }
}

async function calendarApi(req: Request, env: Env, url: URL, account: BrowserAccount) {
  const write = url.pathname !== calendarListPath;
  const method = write ? 'POST' : 'GET';
  if (req.method !== method) return methodNotAllowed(req, method);
  if (!account.cookie) return apiError(req, 'Log ind igen.', 401);
  if (write && req.headers.get('Origin') !== webOrigin) return apiError(req, 'Ugyldig oprindelse.', 403);
  if (write && req.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return apiError(req, 'Send data som JSON.', 415);
  const sessionUrl = new URL('/api/session', webOrigin);
  const session = await proxy(new Request(sessionUrl, {headers:req.headers}), env, sessionUrl, false, account);
  if (!session.ok) return session;
  const identity = await session.json<{email?:string; csrfToken?:string; external?:boolean}>().catch(() => null);
  if (!identity || typeof identity.email !== 'string' || !identity.email || identity.external) return apiError(req, 'Log ind med en Veyro-postkasse.', 403);
  if (write && (!identity.csrfToken || req.headers.get('X-CSRF-Token') !== identity.csrfToken)) return apiError(req, 'Sikkerhedskontrollen mislykkedes.', 403);
  if (!env.MAIL_CALENDAR) return apiError(req, 'Kalenderen er midlertidigt utilgængelig.', 503);
  try {
    const body = write ? await boundedBody(req, 24 * 1024) : null;
    if (write && body === null) return apiError(req, 'Aftalen er for stor.', 413);
    // Never pass browser-supplied identity headers, account cookies or CSRF tokens to the calendar store.
    const headers = new Headers({'X-Veyro-Mailbox':identity.email});
    if (write) headers.set('Content-Type', 'application/json');
    const result = await env.MAIL_CALENDAR.fetch(new Request(url, {method, headers, body, redirect:'manual'}));
    if ((result.status >= 300 && result.status < 400) || !result.headers.get('Content-Type')?.startsWith('application/json')) return apiError(req, 'Kalenderen kunne ikke hentes.', 502);
    const out = responseHeaders('application/json; charset=utf-8');
    const refreshed = session.headers.get('Set-Cookie');
    if (refreshed) out.set('Set-Cookie', refreshed);
    return new Response(result.body, {status:result.status,headers:out});
  } catch {
    return apiError(req, 'Kalenderen er midlertidigt utilgængelig.', 503);
  }
}

async function administrationPage(req: Request, env: Env, account: BrowserAccount) {
  const url = new URL('/api/session', webOrigin);
  const session = await proxy(new Request(url, {headers:req.headers}), env, url, false, account);
  const data = await session.json<{canManageOrganizations?: boolean}>().catch(() => null);
  const status = session.ok ? 403 : session.status;
  const message = status === 401 ? 'Log ind i Veyro Mail for at fortsætte.'
    : status === 403 ? 'Din konto har ikke adgang til mailadministrationen.' : 'Mailadministrationen er midlertidigt utilgængelig.';
  const resumeScript = status === 401 ? '<script src="/device-login.js" data-resume-administration defer></script>' : '';
  const page = session.ok && data?.canManageOrganizations === true
    ? await asset(req, env, '/administration.html', true)
    : localResponse(req, '<!doctype html><html lang="da"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Mailadministration · Veyro Mail</title><meta name="theme-color" content="#20211f"><script src="/theme.js"></script>' + resumeScript + '<link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/administration.css"><main class="access"><h1>Mailadministration</h1><p>' + message + '</p><a href="' + account.prefix + '/">Åbn Veyro Mail</a></main></html>', status, 'text/html; charset=utf-8');
  const cookie = session.headers.get('Set-Cookie');
  if (cookie) page.headers.set('Set-Cookie', cookie);
  return page;
}

async function serveWebmail(req: Request, env: Env, url: URL, read: boolean): Promise<Response> {
  if (url.pathname.startsWith('/external/callback/')) {
    const callback = externalCallback.exec(url.pathname);
    return callback ? oauthCallback(req, env, url, callback[1]!) : localResponse(req, 'Siden findes ikke.', 404);
  }
  if (url.pathname === '/api/browser-accounts') {
    if (env.WEBMAIL_ENABLED !== '1') return apiError(req, 'Webmail er midlertidigt lukket.', 503);
    if (req.method !== 'GET') return methodNotAllowed(req, 'GET');
    const sessions = browserSessions(req);
    const slots = [...sessions.keys()].filter(slot => slot !== 'default').sort();
    if (sessions.has('default')) slots.unshift('default');
    const externalSlots = [...browserSessions(req, externalCookie).keys()].sort();
    return localResponse(req, JSON.stringify(externalSlots.length ? {slots, externalSlots} : {slots}), 200, 'application/json; charset=utf-8');
  }
  const scoped = accountPath.exec(url.pathname);
  if (/^\/(?:u|e)\//.test(url.pathname) && !scoped) return localResponse(req, 'Siden findes ikke.', 404);
  if (scoped) url.pathname = scoped[3]!;
  const external = scoped?.[1] === 'e';
  const account = browserAccount(scoped?.[2], browserSessions(req, external ? externalCookie : sessionCookie), external);
  const path = url.pathname;
  if (external) {
    const reads = readApi.test(path) || path === '/api/providers';
    const writes = externalWrites.has(path) || (messageWrite.test(path) && path.endsWith('/action'));
    if (path !== '/' && !reads && !writes) return localResponse(req, 'Siden findes ikke.', 404);
    if (env.WEBMAIL_ENABLED !== '1') return apiError(req, 'Webmail er midlertidigt lukket.', 503);
    if (path === '/') return read ? asset(req, env, '/inbox.html', true) : methodNotAllowed(req, 'GET, HEAD');
    if (reads && req.method === 'GET') return proxy(req, env, url, false, account);
    if (writes && req.method === 'POST') return proxy(req, env, url, true, account);
    return methodNotAllowed(req, reads ? 'GET' : 'POST');
  }
  const assistant = await aiRoute(req, env, url, account);
  if (assistant) return assistant;
  const calendarWrite = path === calendarSavePath || calendarDeletePath.test(path) || calendarConnectionWrites.has(path);
  const isReadApi = path === calendarListPath || readApi.test(path) || organizerReads.has(path) || adminReads.has(path) || teamRead.test(path);
  const isWriteApi = calendarWrite || writeApi.has(path) || organizerWrites.has(path) || cancelScheduled.test(path) || messageWrite.test(path) || teamWrite.test(path);
  if (scoped && !browserPages.has(path) && !isReadApi && !isWriteApi) return localResponse(req, 'Siden findes ikke.', 404);
  if (env.WEBMAIL_ENABLED !== '1' && (browserPages.has(path) || bookmarks.has(path) || path === '/SOGo/connect' || isReadApi || isWriteApi)) {
    if (isReadApi || isWriteApi) return apiError(req, 'Webmail er midlertidigt lukket.', 503);
    const page = read && req.headers.get('Accept')?.includes('text/html');
    return localResponse(req, page ? unavailablePage : 'Webmail er midlertidigt lukket.', 503, page ? 'text/html; charset=utf-8' : undefined);
  }
  if (path === calendarListPath || calendarWrite) return calendarApi(req, env, url, account);
  if (isReadApi || isWriteApi) {
    if (isWriteApi && req.method === 'POST') return proxy(req, env, url, true, account);
    if (isReadApi && req.method === 'GET') return proxy(req, env, url, false, account);
    return methodNotAllowed(req, isReadApi && isWriteApi ? 'GET, POST' : isWriteApi ? 'POST' : 'GET');
  }
  if (!read) return methodNotAllowed(req, 'GET, HEAD');
  // Only the empty reader and its script can be reused. Message data arrives after load.
  if (path === '/message-frame.js' && url.search === '?v=1') {
    const response = await asset(req, env, '/message-frame.js');
    if (response.ok) response.headers.set('Cache-Control', 'private, max-age=300');
    return response;
  }
  if (path === '/message-frame') {
    const response = await asset(req, env, '/message-frame.html', true);
    if (response.ok && (url.search === '?v=1' || url.search === '?v=1&images=1')) {
      response.headers.set('Cache-Control', 'private, max-age=300');
    }
    response.headers.set('Content-Security-Policy', messageFramePolicy(url.searchParams.get('images') === '1'));
    response.headers.set('X-Frame-Options', 'SAMEORIGIN');
    return response;
  }
  if (path === '/') return asset(req, env, '/inbox.html', true);
  if (path === '/download/android' || path === '/download/iphone') {
    const iphone = path === '/download/iphone';
    const installer = await asset(req, env, iphone ? '/veyro-mail-iphone-beta.ipa' : '/veyro-mail-android-beta.apk');
    if (installer.ok) {
      installer.headers.set('Content-Type', iphone ? 'application/octet-stream' : 'application/vnd.android.package-archive');
      const name = iphone ? 'Veyro-Mail-iPhone-beta.ipa' : 'Veyro-Mail-Android-beta.apk';
      installer.headers.set('Content-Disposition', 'attachment; filename="' + name + '"');
    }
    return installer;
  }
  if (path === '/.well-known/assetlinks.json' || path === '/mail.webmanifest') {
    const manifest = path === '/mail.webmanifest';
    const response = await asset(req, env, manifest ? path : '/android-assetlinks.json');
    if (response.ok) response.headers.set('Content-Type', manifest ? 'application/manifest+json' : 'application/json');
    return response;
  }
  const downloadPage = path === '/download' || path === '/download/';
  if (downloadPage) {
    const page = await asset(req, env, '/download.html', true);
    if (!page.ok || req.method === 'HEAD') return page;
    const template = await page.text();
    const release = await desktopRelease().catch(() => null);
    const html = release ? template.replace('{{releaseVersion}}', release.version)
      : template.replace(/<!-- desktop -->[\s\S]*?<!-- \/desktop -->/,
        '<p class="download-note" role="status">Computerudgaven kan ikke hentes lige nu. Prøv igen om lidt.</p>');
    return new Response(html, {headers:page.headers});
  }
  if (installerPlatforms.has(path)) {
    try {
      const release = await desktopRelease();
      const headers = responseHeaders();
      headers.set('Location', release.installers.get(path)!);
      return new Response(null, {status:302, headers});
    } catch {
      return localResponse(req, 'Den aktuelle appversion kunne ikke hentes. Prøv igen om lidt.', 503);
    }
  }
  if (path === '/calendar') return asset(req, env, '/calendar.html', true);
  if (path === '/team') return asset(req, env, '/team.html', true);
  if (path === '/administration') return administrationPage(req, env, account);
  if (bookmarks.has(path)) return redirect('/');
  if (path === '/robots.txt') return localResponse(req, 'User-agent: *\nDisallow: /\n', 200);
  const file = staticFiles.get(path);
  return file ? asset(req, env, file) : localResponse(req, 'Siden findes ikke.', 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (url.origin !== webOrigin) {
      if (url.pathname.startsWith('/external/callback/')) return localResponse(req, 'Ukendt adresse.', 404);
      if (read && url.origin === 'http://mail.veyro.dk') return redirect(webOrigin + url.pathname + url.search);
      if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && read && (url.pathname === '/' || bookmarks.has(url.pathname))) return redirect(webOrigin + '/');
      return localResponse(req, 'Ukendt adresse.', 404);
    }
    const response = await serveWebmail(req, env, url, read);
    response.headers.set('Strict-Transport-Security', 'max-age=31536000');
    return response;
  },
};
