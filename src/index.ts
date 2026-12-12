import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppEnv, Env } from './env';
import { cleanup } from './lib/db';
import { logError } from './lib/errlog';
import { csrfMiddleware, readSession, sessionMiddleware } from './lib/session';
import { render, toolHeader } from './render';
import account from './routes/account';
import bookingCalendar from './routes/booking-calendar';
import admin from './routes/admin';
import auth from './routes/auth';
import tools from './routes/tools';
import logistics from './routes/logistics';
import { LOGISTICS_PORTAL_CSS, logisticsNavKey, logisticsPortalPage } from './views/logistics-portal-theme';
import { PORTAL_HEADER_CSS, PORTAL_HEADER_JS } from './views/portal-header-assets';
import { TOOLS_CSS, TOOLS_JS } from './views/tools-assets';
import card from './routes/card';
import offer from './routes/offer';
import pub from './routes/public';
import webhook from './routes/webhook';
import adminSite from './routes/admin-site';
import adminStats from './routes/admin-stats';
import adminVisitors from './routes/admin-visitors';
import { purgeSiteAnalytics } from './lib/site-analytics';
import adminPoa from './routes/admin-poa';
import adminNda from './routes/admin-nda';
import adminAgreements, { nativeInvitations } from './routes/admin-agreements';
import nativeSignature from './routes/agreement-native-signature';
import agreementSigning from './routes/agreement-signing';
import { signingCanvasJs } from './views/agreement-signing';
import { retryNativeInvitations } from './lib/agreement-sources';
import { retrySigningMail } from './lib/agreement-signing';
import kasse from './routes/kasse';
import adminProspects from './routes/admin-prospects';
import adminCosts from './routes/admin-costs';
import adminAccounting from './routes/admin-accounting';
import adminLogistics from './routes/admin-logistics';
import adminMail from './routes/admin-mail';
import adminProspectTools from './routes/admin-prospect-tools';
import adminProspectImport from './routes/admin-prospect-import';
import { runMailSync } from './lib/gmail-sync';
import { runJobs } from './lib/prospect-jobs';
import { reconcilePending } from './lib/pos/sales';
import { getPosSettings } from './lib/pos/settings';
import { applyRetention as ndaRetention } from './lib/nda';
import { deliverAll as ndaDeliverAll, queueMail as ndaQueueMail, retryMails as ndaRetryMails } from './lib/nda-docs';
import { policyPage } from './routes/aftaler';
import { applyRetention, expireDue } from './lib/poa';
import { deliverAll, queueMail, retryMails } from './lib/poa-docs';
import site, { isSiteRequest } from './site/app';
import { purgeOldLeads } from './site/leads';
import { PORTAL_THEME_CSS } from './views/portal-theme';
import { layout } from './views/layout';
import { html } from 'hono/html';
import { CSS, FAVICON, JS } from './views/assets';
import { KASSE_CSS, KASSE_JS } from './views/kasse-assets';
import { ICON_PNG, INTER_TIGHT_WOFF2, LOGO_PNG } from './views/brand';
import { errorPage } from './views/pages';
import { isSavedLogisticsView, logisticsRobots, publicLogisticsRequest } from './lib/logistics-seo';
import { fetchLogisticsSite, isLogisticsSiteRequest } from './logistics-site';
import aj, { isAjRequest } from './aj/app';
import { purgeExpiredTestDrives } from './aj/test-drive-service';
import { retryAjMail } from './aj/store';

const app = new Hono<AppEnv>();

// Sikkerheds-headers på alle svar
app.use('*', async (c, next) => {
  await next();
  const h = c.res.headers;
  const signingPdf = h.get('Content-Type')?.startsWith('application/pdf') &&
    /^\/(?:underskriv|(?:admin|konto)\/aftaler)\//.test(c.req.path);
  h.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      // *.veyro.dk: Kundelogin sender brugere videre til deres virksomheds system
      "form-action 'self' https://checkout.stripe.com https://billing.stripe.com https://*.veyro.dk",
      signingPdf ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
      "base-uri 'none'",
      "object-src 'none'",
    ].join('; '),
  );
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', signingPdf ? 'SAMEORIGIN' : 'DENY');
  h.set('Referrer-Policy', c.req.path.startsWith('/underskriv/') ? 'strict-origin' : 'same-origin'); // ikke no-referrer: så sender browsere Origin: null på egne formularer
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  // The customer portal remains private to search; only the anonymous library
  // on its canonical host is indexable. This does not replace authentication.
  if (!publicLogisticsRequest(new URL(c.req.url), c.env.APP_URL)) h.set('X-Robots-Tag', 'noindex, nofollow');
  if (new URL(c.req.url).protocol === 'https:') {
    h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (!h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
});

// Statiske filer
const STATIC_CACHE = 'public, max-age=3600';
app.get('/static/agreement-signing.js', c => c.body(signingCanvasJs, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/static/portal-theme.css', (c) => c.body(PORTAL_THEME_CSS, 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/static/portal-header.css', (c) => c.body(PORTAL_HEADER_CSS, 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/static/portal-header.js', (c) => c.body(PORTAL_HEADER_JS, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/static/app.css', (c) => c.body(CSS, 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/static/tools.css', (c) => c.body(TOOLS_CSS, 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/static/tools.js', (c) => c.body(TOOLS_JS, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/static/app.js', (c) =>
  c.body(JS, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': STATIC_CACHE }),
);
app.get('/static/kasse.css', (c) => c.body(KASSE_CSS, 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/static/kasse.js', (c) => c.body(KASSE_JS, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/favicon.svg', (c) => c.body(FAVICON, 200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': STATIC_CACHE }));
app.get('/static/logo.png', (c) => c.body(LOGO_PNG, 200, { 'Content-Type': 'image/png', 'Cache-Control': STATIC_CACHE }));
app.get('/static/icon.png', (c) => c.body(ICON_PNG, 200, { 'Content-Type': 'image/png', 'Cache-Control': STATIC_CACHE }));
app.get('/static/inter-tight.woff2', (c) =>
  c.body(INTER_TIGHT_WOFF2, 200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'public, max-age=31536000, immutable' }),
);
app.get('/favicon.ico', (c) => c.redirect('/favicon.svg', 301));
app.get('/robots.txt', (c) => c.text(logisticsRobots(new URL(c.req.url), c.env.APP_URL), 200, { 'Cache-Control': STATIC_CACHE }));
app.get('/healthz', (c) => c.text('ok'));

// Public calculators do not create cookies. Only a verified session gets a private page header.
app.get('/logistik', (c) => c.redirect('/logistik/', 308));
app.get('/logistik/assets/portal.css', (c) => c.body(LOGISTICS_PORTAL_CSS, 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': STATIC_CACHE }));
app.get('/logistik/*', async (c, next) => {
  if (/^\/logistik\/(?:api|login|verify|logout)(?:\/|$)/.test(c.req.path)) return next();
  if (!c.env.ASSETS) return c.text('Logistikværktøjer er midlertidigt utilgængelige.', 503);
  const asset = new Request(c.req.raw);
  // A mirrored page's validator describes the original HTML, before theming.
  if (!/\.[^/]+$/.test(c.req.path) || c.req.path.endsWith('.html')) {
    asset.headers.delete('If-None-Match');
    asset.headers.delete('If-Modified-Since');
  }
  const response = await c.env.ASSETS.fetch(asset);
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', c.req.path.startsWith('/logistik/mine') || isSavedLogisticsView(new URL(c.req.url)) ? 'no-store' : 'public, max-age=300');
  if ((response.status === 200 || response.status === 404) && headers.get('Content-Type')?.includes('text/html')) {
    headers.delete('Content-Length');
    headers.delete('ETag');
    headers.delete('Last-Modified');
    headers.append('Vary', 'Cookie');
    let header = '';
    const session = await readSession(c);
    if (session) {
      headers.set('Cache-Control', 'private, no-store');
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      c.set('session', session);
      c.set('csrf', session.csrf);
      header = await toolHeader(c, logisticsNavKey(c.req.path));
    }
    // Include a renewed session cookie, if readSession extended the administrator's login.
    return c.newResponse(logisticsPortalPage(await response.text(), header), { status: response.status, headers });
  }
  return new Response(response.body, { status: response.status, headers });
});

// Stripe-webhook: før session/CSRF (verificeres med signatur i stedet)
app.route('/', webhook);

// Session + CSRF for resten
app.use('/tools/*', bodyLimit({ maxSize: 80 * 1024, onError: c => c.text('Request too large.', 413) }));
app.use('/admin/bogfoering/*', bodyLimit({ maxSize: 16 * 1024 * 1024, onError: c => c.text('Filen er for stor. Brug højst 15 MB.', 413) }));
app.use('/logistik/*', bodyLimit({ maxSize: 512 * 1024, onError: c => c.json({ code: 'body_too_large', error: 'Beregningen fylder for meget. Reducér antallet af rækker eller tekstlængden.' }, 413) }));
app.use('/admin/aftaler/*', bodyLimit({ maxSize: 10 * 1024 * 1024, onError: c => c.text('PDF-filen er for stor.', 413) }));
app.use('/underskriv/*', bodyLimit({ maxSize: 4 * 1024 * 1024, onError: c => c.text('Underskriftsbilledet er for stort.', 413) }));
app.use('*', sessionMiddleware);
app.use('*', csrfMiddleware);

app.route('/tools', tools);
app.route('/logistik', logistics);
app.route('/', pub);
app.route('/', auth);
app.route('/', card);
app.route('/', offer);
app.route('/konto/kalender', bookingCalendar);
app.route('/underskriv/kilde', nativeInvitations);
app.route('/underskriv/billede', nativeSignature);
app.route('/underskriv', agreementSigning);
app.route('/konto', account);
app.get('/fuldmagter/opbevaring', policyPage);
// Kassen før resten af admin: medarbejdere med en rolle i kassen skal kunne bruge den uden ADMIN_EMAILS
app.route('/admin/kasse', kasse);
// Faste undersider (mail, link, find, import) før /kundeemner/:id
app.route('/admin', adminMail);
app.route('/admin', adminProspectTools);
app.route('/admin', adminProspectImport);
app.route('/admin', adminProspects);
app.route('/admin', adminCosts);
app.route('/admin', adminAccounting);
app.route('/admin/logistik', adminLogistics);
app.route('/admin', adminSite);
app.route('/admin', adminStats);
app.route('/admin', adminVisitors);
app.route('/admin', adminPoa);
app.route('/admin', adminNda);
app.route('/admin/aftaler', adminAgreements);
app.route('/admin', admin);

app.notFound((c) =>
  render(c, 'Siden findes ikke', errorPage('Siden findes ikke', 'Vi kunne ikke finde den side, du leder efter.'), { status: 404 }),
);

app.onError((err, c) => {
  console.error('Uventet fejl:', err.message);
  // Gemmes i error_log, så fejlen kan findes bagefter (kun metode og sti, ingen forespørgselsdata)
  c.executionCtx.waitUntil(logError(c.env.DB, `Kundepanel ${c.req.method} ${(c.req.path.startsWith('/underskriv/') ? '/underskriv' : c.req.path)}`, err));
  return c.html(
    layout({ title: 'Fejl' }, html`<div class="narrow stack-lg">
      <h1>Der opstod en fejl</h1><p class="lead">Prøv igen om lidt. Fortsætter problemet, så skriv til <a href="mailto:kontakt@veyro.dk">kontakt@veyro.dk</a>.</p>
      <a class="btn btn-primary" href="/">Til forsiden</a></div>`),
    500,
  );
});

/** Skal svare til den hyppige cron i wrangler.toml; den daglige oprydning kører kun ved den daglige */
const FREQUENT_CRON = '*/10 * * * *';

export default {
  // Salgshjemmesiden (veyro.dk) og kundepanelet (kunde.veyro.dk) kører i samme Worker; domænet afgør hvilken.
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    if (isLogisticsSiteRequest(req)) return fetchLogisticsSite(req, env, (request, bindings) => app.fetch(request, bindings, ctx));
    if (isAjRequest(req, env)) return aj.fetch(req, env, ctx);
    return isSiteRequest(req, env) ? site.fetch(req, env, ctx) : app.fetch(req, env, ctx);
  },
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(retryAjMail(env).catch((err) => logError(env.DB, 'AJ Auto mail', err)));
    // Kundeemner (hvert 10. minut): Gmail-synkronisering og genforsøg på hentninger. Gør intet, før Google er sat op.
    ctx.waitUntil(runMailSync(env).catch((err) => logError(env.DB, 'Gmail cron', err)));
    ctx.waitUntil(runJobs(env).catch((err) => logError(env.DB, 'Kundeemner cron', err)));
    ctx.waitUntil(retryNativeInvitations(env).catch(err => logError(env.DB, 'Aftaleinvitationer', err)));
    ctx.waitUntil(retrySigningMail(env).catch(err => logError(env.DB, 'Aftalemails', err)));
    ctx.waitUntil(env.DB.batch([
      env.DB.prepare('DELETE FROM agreement_signing_previews WHERE expires_at <= unixepoch()'),
      env.DB.prepare('DELETE FROM agreement_native_signatures WHERE confirmed_at IS NULL AND expires_at <= unixepoch()'),
      env.DB.prepare('DELETE FROM agreement_signing_access WHERE expires_at <= unixepoch()'),
    ]).catch(err => logError(env.DB, 'Udløbne aftaleforhåndsvisninger', err)));
    if (event.cron === FREQUENT_CRON) return;
    ctx.waitUntil(cleanup(env.DB));
    ctx.waitUntil(purgeExpiredTestDrives(env.DB).catch(err => logError(env.DB, 'AJ Auto køresedler', err)));
    ctx.waitUntil(purgeOldLeads(env.DB));
    ctx.waitUntil(purgeSiteAnalytics(env.DB).catch(err => logError(env.DB, 'Besøgsstatistik oprydning', err)));
    // Fuldmagter: udløb, opbevaringspolitik og genforsøg på mails
    ctx.waitUntil(
      (async () => {
        await expireDue(env.DB);
        const done = await applyRetention(env.DB);
        for (const rid of done) {
          const req = await env.DB.prepare('SELECT c.email FROM poa_deletion_requests d JOIN customers c ON c.id = d.customer_id WHERE d.id = ?')
            .bind(rid)
            .first<{ email: string }>();
          if (req) await deliverAll(env, [await queueMail(env.DB, { deletionRequestId: rid, kind: 'deletion_result', to: req.email })]);
        }
        await retryMails(env);
      })().catch((err) => logError(env.DB, 'Fuldmagter cron', err)),
    );
    // Kassen: kortbetalinger, der har ventet over 30 minutter, afsluttes eller annulleres
    ctx.waitUntil(
      (async () => reconcilePending(env, await getPosSettings(env.DB)))().catch((err) => logError(env.DB, 'Kasse cron', err)),
    );
    // Fortrolighedsaftaler: opbevaringsfrister, gamle kladder og genforsøg på mails
    ctx.waitUntil(
      (async () => {
        for (const rid of await ndaRetention(env.DB)) {
          const req = await env.DB.prepare('SELECT c.email FROM nda_requests r JOIN customers c ON c.id = r.customer_id WHERE r.id = ?')
            .bind(rid)
            .first<{ email: string }>();
          if (req) await ndaDeliverAll(env, [await ndaQueueMail(env.DB, { requestId: rid, kind: 'request_result', to: req.email })]);
        }
        await ndaRetryMails(env);
      })().catch((err) => logError(env.DB, 'Fortrolighedsaftaler cron', err)),
    );
  },
} satisfies ExportedHandler<Env>;
