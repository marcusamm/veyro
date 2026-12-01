// Salgshjemmesiden veyro.dk. Kører i samme Worker som kundepanelet, men på sine egne domæner (SITE_HOSTS).
import { addonOptions, eligibleAddons, enquiryFromSearch, enquiryMonthlyTotal } from './enquiry-options';
import { Hono, type Context } from 'hono';
import { LOGISTICS_ORIGIN } from '../logistics-site';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Env } from '../env';
import { sha256Hex } from '../lib/crypto';
import { normalizeEmail, rateLimit } from '../lib/db';
import { adminNoticeEmail, sendEmail } from '../lib/email';
import { logError } from '../lib/errlog';
import { formatKr } from '../lib/format';
import { loadSite, type SiteData } from './content';
import { CONFIRMATIONS, getSettings, ORDER_EXCLUSIONS, POA_TEXT_VERSION, POWER_KEYS, POWERS, TERMS } from '../lib/poa';
import { samplePoaPdf } from '../lib/poa-pdf';
import { latestTemplate, veyroInfo } from '../lib/nda';
import { sampleNdaPdf } from '../lib/nda-docs';
import { asset, THEME_VERSION, translate, warmUp, type FormState } from './engine';
import { blockEmailKey, countView, createLead, ipHash, isBlockedSender, LEAD_KIND_LABEL, markLeadNotified, type LeadCartLine, type LeadKind } from './leads';
import { canonicalLanguageUrl, contentText, isSwedishHost, languagePath, localizedPath, requestLanguage, SITE_LANGUAGES, SWEDISH_ORIGIN, type SiteLanguage } from './localization';
import { LANGUAGE_COOKIE, domainLanguageRedirect } from './language-routing';
import { cartDrop, renderSitePage, type CartLine, type RenderRequest } from './render';
import { displayPrice } from './currency';
import { normalizeWebshopTierId, webshopTier } from './webshop-tiers';
import analytics, { analyticsPage } from './analytics';
import tiktok from './tiktok';

warmUp();

type SiteEnv = { Bindings: Env; Variables: { nonce: string; siteLanguage: SiteLanguage } };
const site = new Hono<SiteEnv>();

export function siteHosts(env: Env): string[] {
  return (env.SITE_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}
export function isSiteRequest(req: Request, env: Env): boolean {
  const host = new URL(req.url).hostname.toLowerCase();
  return siteHosts(env).includes(host);
}
function canonicalOrigin(env: Env): string {
  return (env.SITE_URL || 'https://veyro.dk').replace(/\/+$/, '');
}
function isCanonicalHost(c: Context<SiteEnv>): boolean {
  if (c.env.BETA_PREVIEW === '1') return false;
  const host = new URL(c.req.url).host;
  return host === new URL(canonicalOrigin(c.env)).host || host === new URL(SWEDISH_ORIGIN).host;
}

// ---------- Sikkerhed og headers ----------

site.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  c.set('siteLanguage', requestLanguage(url.pathname, url.hostname));
  // www.veyro.dk → veyro.dk, og http → https på de rigtige adresser (ikke ved lokal udvikling)
  const www = url.hostname.startsWith('www.') && siteHosts(c.env).includes(url.hostname.slice(4));
  const insecure = url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && canonicalOrigin(c.env).startsWith('https:');
  if (www || insecure) {
    if (www) url.hostname = url.hostname.slice(4);
    url.protocol = 'https:';
    return c.redirect(url.toString(), 301);
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const nonce = btoa(String.fromCharCode(...bytes));
  c.set('nonce', nonce);
  await next();
  const h = c.res.headers;
  h.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      // Trustpilots widget indlæses kun efter samtykke (se sections/trustpilot.liquid)
      `script-src 'self' 'nonce-${nonce}' https://widget.trustpilot.com https://analytics.tiktok.com`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https://*.trustpilot.com https://analytics.tiktok.com https://*.analytics.tiktok.com",
      "font-src 'self'",
      "connect-src 'self' https://*.trustpilot.com https://analytics.tiktok.com https://*.analytics.tiktok.com",
      'frame-src https://widget.trustpilot.com',
      "form-action 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "object-src 'none'",
    ].join('; '),
  );
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (url.protocol === 'https:') h.set('Strict-Transport-Security', 'max-age=31536000');
  // Prøveadressen (fx ny.veyro.dk) må ikke indekseres af søgemaskiner
  if (!isCanonicalHost(c)) h.set('X-Robots-Tag', 'noindex, nofollow');
  // Sider hentes altid på ny (no-cache), men uden no-store, så browserens frem/tilbage-cache
  // kan vise forsiden med det samme, når man går tilbage fra en underside.
  if (!h.has('Cache-Control')) {
    const html = c.req.method === 'GET' && (h.get('Content-Type') || '').startsWith('text/html');
    h.set('Cache-Control', html ? 'private, no-cache' : 'no-store');
  }
});

// Hono matcher strengt: normalisér offentlige sideadresser, før routing og sprogvalg.
// Sprogrødder, filer, demoer og POST-formularer beholder deres egne adresser.
site.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
  const url = new URL(c.req.url);
  if (!/^\/(?:(?:en|sv)\/)?(?:(?:pages|products)\/[a-z0-9-]+|cart)\/$/.test(url.pathname)) return next();
  return c.redirect(url.pathname.slice(0, -1) + url.search, 301);
});

/** Vælg sprog før gengivelse; gem kun et aktivt valg fra sprogvælgeren. */
site.use('*', async (c, next) => {
  const decision = domainLanguageRedirect(c.req.raw, getCookie(c, LANGUAGE_COOKIE), canonicalOrigin(c.env));
  if (!decision) return next();
  if (decision.selectedLanguage) {
    setCookie(c, LANGUAGE_COOKIE, decision.selectedLanguage, {
      path: '/', httpOnly: true, sameSite: 'Lax',
      secure: new URL(c.req.url).protocol === 'https:', maxAge: 365 * 86400,
    });
  }
  // A country/preference redirect must never be reused for another visitor.
  c.header('Cache-Control', 'private, no-store');
  return c.redirect(decision.location, decision.status ?? 302);
});

/** Formularer må kun sendes fra siden selv */
function sameOrigin(c: Context<SiteEnv>): boolean {
  const self = new URL(c.req.url).origin;
  const origin = c.req.header('Origin');
  if (origin) return origin === self;
  if (c.req.header('Sec-Fetch-Site') === 'cross-site') return false;
  const ref = c.req.header('Referer');
  if (ref) {
    try {
      return new URL(ref).origin === self;
    } catch {
      return false;
    }
  }
  return true;
}

// ---------- Statiske filer ----------

site.route('/analytics', analytics);
site.route('/marketing/tiktok', tiktok);

// The logistics calculator replaces the old free-tools landing pages.
for (const path of ['/tools', '/en/tools', '/sv/tools']) {
  for (const route of [path, `${path}/`]) {
    site.get(route, (c) => c.redirect(`${LOGISTICS_ORIGIN}/`, 302));
  }
}

site.get('/assets/:name', (c) => {
  const a = asset(c.req.param('name'));
  if (!a) return c.text('Ikke fundet', 404);
  const versioned = c.req.query('v') === THEME_VERSION;
  return c.body(a.body as any, 200, { 'Content-Type': a.type, 'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=3600' });
});

site.get('/files/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.text('Ikke fundet', 404);
  const row = await c.env.DB.prepare('SELECT type, data FROM site_files WHERE id = ?').bind(id).first<{ type: string; data: ArrayBuffer | number[] }>();
  if (!row) return c.text('Ikke fundet', 404);
  const body = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data);
  return c.body(body as any, 200, { 'Content-Type': row.type, 'Cache-Control': 'public, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox" });
});

// Demoer: fiktive designkoncepter i public/demo, fx /demo/holm-tomrer/. Må ikke indekseres.
site.get('/demo', (c) => c.redirect('/pages/eksempler', 302));
site.get('/demo/*', async (c) => {
  if (!c.env.ASSETS) return c.text('Ikke fundet', 404);
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const out = new Response(res.body, res);
  out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  if (res.status === 404) return c.text('Ikke fundet', 404, { 'X-Robots-Tag': 'noindex, nofollow' });
  // These generated filenames include the hash of the encoded image bytes.
  // HTML and unversioned JPEG originals retain the asset service's revalidation.
  if ((res.status === 200 || res.status === 304) && /^\/demo\/_previews\/[a-z0-9-]+\.[a-f0-9]{12}\.webp$/.test(c.req.path)) {
    out.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  }
  return out;
});

// Fast adresse uden ?v=, så Google kan finde ikonet til søgeresultaterne
site.get('/favicon.ico', (c) => {
  const a = asset('favicon.ico')!;
  return c.body(a.body as any, 200, { 'Content-Type': a.type, 'Cache-Control': 'public, max-age=86400' });
});

site.get('/robots.txt', (c) => {
  if (!isCanonicalHost(c)) return c.text('User-agent: *\nDisallow: /\n');
  // Kurven må crawles, så søgemaskiner kan læse dens noindex-header.
  const origin = isSwedishHost(new URL(c.req.url).hostname) ? SWEDISH_ORIGIN : canonicalOrigin(c.env);
  return c.text(`User-agent: *\nDisallow: /contact\n\nSitemap: ${origin}/sitemap.xml\n`, 200, { 'Cache-Control': 'public, max-age=3600' });
});

site.get('/sitemap.xml', async (c) => {
  const data = await loadSite(c.env.DB);
  const o = canonicalOrigin(c.env);
  const host = new URL(c.req.url).hostname;
  const languages: readonly SiteLanguage[] = isSwedishHost(host) ? ['sv'] : new URL(o).hostname === 'veyro.dk' ? ['da', 'en'] : SITE_LANGUAGES;
  const urls = ['/', ...data.pages.filter((p) => p.published && !p.archived).map((p) => `/pages/${p.handle}`), ...data.products.filter((p) => p.status === 'active').map((p) => `/products/${p.handle}`)];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.flatMap((u) => languages.map(language => `  <url><loc>${canonicalLanguageUrl(u, language, o)}</loc>${SITE_LANGUAGES.map(code => `<xhtml:link rel="alternate" hreflang="${code}" href="${canonicalLanguageUrl(u, code, o)}"/>`).join('')}</url>`)).join('\n')}\n</urlset>\n`;
  return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
});

// Gamle Shopify-adresser
site.get('/collections/*', (c) => c.redirect('/pages/kontakt#formular', 301));
site.get('/collections', (c) => c.redirect('/pages/kontakt#formular', 301));
site.get('/policies/privacy-policy', (c) => c.redirect('/pages/privatlivspolitik', 301));
site.get('/policies/*', (c) => c.redirect('/pages/privatlivspolitik', 301));
site.get('/search', (c) => c.redirect('/', 302));
site.get('/account', (c) => c.redirect('https://kunde.veyro.dk/login', 302));
site.get('/account/*', (c) => c.redirect('https://kunde.veyro.dk/login', 302));
site.get('/admin', (c) => c.redirect('https://kunde.veyro.dk/admin', 302));
site.get('/admin/*', (c) => c.redirect('https://kunde.veyro.dk/admin', 302));
site.get('/healthz', (c) => c.text('ok'));

// Skabelon til digital fuldmagt (vises på /pages/fuldmagt). Laves fra samme tekst som de rigtige fuldmagter.
site.get('/fuldmagt-skabelon.pdf', async (c) => {
  const s = await getSettings(c.env.DB);
  const pdf = await samplePoaPdf(
    { legal_name: s.veyro_legal_name, cvr: s.veyro_cvr, address: s.veyro_address, contact_name: s.veyro_contact_name, contact_email: s.veyro_contact_email },
    {
      version: POA_TEXT_VERSION,
      draft: !s.text_approved,
      powers: POWER_KEYS.map((k) => ({ key: k, label: POWERS[k].label, description: POWERS[k].description, granted: false })),
      terms: TERMS,
      confirmations: [...CONFIRMATIONS],
      exclusions: ORDER_EXCLUSIONS,
      requiresAcceptance: s.require_veyro_acceptance,
    },
  );
  return c.body(pdf as Uint8Array<ArrayBuffer>, 200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'inline; filename="Veyro-fuldmagt-skabelon.pdf"',
    'Cache-Control': 'public, max-age=3600',
  });
});

// Skabelon til fortrolighedsaftalen (vises på /pages/fortrolighedsaftale). Den aktuelle standardtekst med pladsholdere.
site.get('/fortrolighedsaftale-skabelon.pdf', async (c) => {
  const pdf = await sampleNdaPdf(veyroInfo(await getSettings(c.env.DB)), await latestTemplate(c.env.DB));
  return c.body(pdf as Uint8Array<ArrayBuffer>, 200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'inline; filename="Veyro-fortrolighedsaftale-skabelon.pdf"',
    'Cache-Control': 'public, max-age=3600',
  });
});

// ---------- Kurv (gemmes i en cookie; sendes som forespørgsel, der betales ikke her) ----------

const CART_COOKIE = 'veyro_cart';
const MAX_QTY = 10;
const MAX_LINES = 10;

function readCart(c: Context<SiteEnv>): CartLine[] {
  const raw = getCookie(c, CART_COOKIE) ?? '';
  const out: CartLine[] = [];
  for (const part of raw.split('.')) {
    const m = part.match(/^([a-z0-9-]{1,60})_(\d{1,2})$/);
    if (!m) continue;
    const q = Math.min(MAX_QTY, Number(m[2]));
    const handle = m[1]!;
    if (q > 0 && !out.some((l) => l.handle === handle)) out.push({ handle, quantity: q });
    if (out.length >= MAX_LINES) break;
  }
  return out;
}

function writeCart(c: Context<SiteEnv>, lines: CartLine[]) {
  const clean = lines.filter((l) => l.quantity > 0).slice(0, MAX_LINES);
  if (!clean.length) {
    deleteCookie(c, CART_COOKIE, { path: '/' });
    return;
  }
  setCookie(c, CART_COOKIE, clean.map((l) => `${l.handle}_${Math.min(MAX_QTY, l.quantity)}`).join('.'), {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    maxAge: 30 * 86400,
  });
}

const qty = (v: unknown, fallback: number) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.max(0, Math.min(MAX_QTY, n)) : fallback;
};

const cartLanguage = (c: Context<SiteEnv>, body?: Record<string, unknown>): SiteLanguage => {
  const url = new URL(c.req.url);
  const value = body?.site_language;
  const language = isSwedishHost(url.hostname) ? 'sv' : value === 'en' || value === 'sv' ? value : languagePath(url.pathname).language;
  c.set('siteLanguage', language);
  return language;
};

site.post('/cart/add', async (c) => {
  if (!sameOrigin(c)) return c.text('Ugyldig anmodning.', 403);
  const body = await c.req.parseBody();
  cartLanguage(c, body);
  const handle = String(body['id'] ?? '');
  const data = await loadSite(c.env.DB);
  const product = data.products.find((p) => p.handle === handle && p.status === 'active');
  if (!product) return c.redirect(localizedPath('/cart', cartLanguage(c, body), new URL(c.req.url).hostname), 303);
  const lines = readCart(c);
  const add = Math.max(1, qty(body['quantity'], 1));
  const line = lines.find((l) => l.handle === handle);
  if (line) line.quantity = Math.min(MAX_QTY, line.quantity + add);
  else lines.push({ handle, quantity: add });
  writeCart(c, lines);
  return c.redirect(localizedPath('/cart', cartLanguage(c, body), new URL(c.req.url).hostname), 303);
});

async function updateCart(c: Context<SiteEnv>) {
  if (!sameOrigin(c)) return c.text('Ugyldig anmodning.', 403);
  const body = await c.req.parseBody({ all: true });
  cartLanguage(c, body);
  const raw = body['updates[]'];
  const updates = Array.isArray(raw) ? raw : raw != null ? [raw] : [];
  const data = await loadSite(c.env.DB);
  // updates[] følger rækkefølgen af de linjer, der vises (kun aktive abonnementer)
  const shown = cartDrop(data, readCart(c)).items.map((i) => i.product.handle);
  const lines = readCart(c).filter((l) => shown.includes(l.handle));
  shown.forEach((h, i) => {
    const l = lines.find((x) => x.handle === h);
    if (l && updates[i] != null) l.quantity = qty(updates[i], l.quantity);
  });
  writeCart(c, lines);
  return c.redirect(localizedPath('/cart', cartLanguage(c, body), new URL(c.req.url).hostname), 303);
}
site.post('/cart', updateCart);
site.post('/cart/update', updateCart);

const changeCart = async (c: Context<SiteEnv>) => {
  const line = Number(c.req.query('line'));
  const q = qty(c.req.query('quantity'), 0);
  const data = await loadSite(c.env.DB);
  const shown = cartDrop(data, readCart(c)).items.map((i) => i.product.handle);
  const handle = shown[line - 1];
  if (handle) {
    const lines = readCart(c);
    const l = lines.find((x) => x.handle === handle);
    if (l) l.quantity = q;
    writeCart(c, lines);
  }
  return c.redirect(localizedPath('/cart', cartLanguage(c), new URL(c.req.url).hostname), 303);
};
site.get('/cart/change', changeCart);
site.get('/en/cart/change', changeCart);
site.get('/sv/cart/change', changeCart);

site.post('/cart/clear', async (c) => {
  if (!sameOrigin(c)) return c.text('Ugyldig anmodning.', 403);
  const body = await c.req.parseBody();
  cartLanguage(c, body);
  writeCart(c, []);
  return c.redirect(localizedPath('/cart', cartLanguage(c, body), new URL(c.req.url).hostname), 303);
});
site.post('/cart/clear.js', (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'forbidden' }, 403);
  writeCart(c, []);
  return c.json({ item_count: 0, items: [] });
});

// ---------- Sider ----------

type Resolved = Pick<RenderRequest, 'type' | 'page' | 'product'>;

function resolvePath(data: SiteData, path: string): Resolved | null {
  if (path === '/' || path === '') return { type: 'index' };
  if (path === '/cart') return { type: 'cart' };
  let m = path.match(/^\/pages\/([a-z0-9-]+)\/?$/);
  if (m) {
    const page = data.pages.find((p) => p.handle === m![1] && p.published);
    return page ? { type: 'page', page } : null;
  }
  m = path.match(/^\/products\/([a-z0-9-]+)\/?$/);
  if (m) {
    const product = data.products.find((p) => p.handle === m![1] && p.status === 'active');
    return product ? { type: 'product', product } : null;
  }
  return null;
}

// Gengivne sider i hukommelsen (pr. isolate) og i D1 (på tværs af servere), pr. indholdsversion
const memCache = new Map<string, string>();

async function pageHtml(c: Context<SiteEnv>, data: SiteData, path: string, r: Resolved, forms: Record<string, FormState> | null, language: SiteLanguage): Promise<string> {
  const host = new URL(c.req.url).host;
  const betaPreview = c.env.BETA_PREVIEW === '1';
  const req: RenderRequest = { ...r, betaPreview, language, path, host, canonicalOrigin: canonicalOrigin(c.env), cart: r.type === 'cart' ? readCart(c) : [], forms: forms ?? {} };
  const cacheable = !forms && r.type !== 'cart' && r.type !== '404';
  if (!cacheable) return renderSitePage(data, req);
  const key = `${betaPreview ? 'beta|' : ''}${data.version}|${host}|${language}|${path}`;
  const mem = memCache.get(key);
  if (mem) return mem;
  const row = await c.env.DB.prepare('SELECT html FROM site_cache WHERE key = ?').bind(key).first<{ html: string }>();
  let html = row?.html;
  if (!html) {
    html = renderSitePage(data, req);
    c.executionCtx.waitUntil(
      c.env.DB.prepare('INSERT OR REPLACE INTO site_cache (key, html, created_at) VALUES (?, ?, ?)')
        .bind(key, html, Math.floor(Date.now() / 1000))
        .run()
        .catch(() => {}),
    );
  }
  if (memCache.size > 60) memCache.clear();
  memCache.set(key, html);
  return html;
}

/** Ting, der er forskellige for hver besøgende, sættes ind efter cachen */
function personalize(c: Context<SiteEnv>, data: SiteData, html: string, language: SiteLanguage): string {
  const count = cartDrop(data, readCart(c)).item_count;
  // Kurven vises kun i headeren, når der ligger noget i den
  const badge =
    count > 0
      ? `<a class="site-header__cart" href="${localizedPath('/cart', language, new URL(c.req.url).hostname)}">${{ da: 'Kurv', en: 'Cart', sv: 'Varukorg' }[language]} <span class="site-header__count" aria-label="${translate('cart.count', { count }, language)}">${count}</span></a>`
      : '';
  const nonce = c.get('nonce');
  return html.replace('<!--cart-count-->', badge).replace(/<script(?=[\s>])/g, `<script nonce="${nonce}"`);
}

async function respond(c: Context<SiteEnv>, path: string, forms: Record<string, FormState> | null = null, status: 200 | 404 | 422 | 429 = 200) {
  const language = requestLanguage(path, new URL(c.req.url).hostname);
  const localized = languagePath(path);
  path = localized.path;
  const data = await loadSite(c.env.DB);
  let r = resolvePath(data, path);
  if (!r) {
    r = { type: '404' };
    status = 404;
  }
  const html = await pageHtml(c, data, path, r, forms, language);
  c.header('Content-Language', language);
  if (r.type === 'cart') c.header('X-Robots-Tag', 'noindex, follow');
  if (r.type === 'page' && r.page?.archived) c.header('X-Robots-Tag', 'noindex, follow');
  if (status === 200 && c.req.method === 'GET' && !/bot|crawl|spider|slurp|preview|monitor/i.test(c.req.header('User-Agent') ?? '')) {
    c.executionCtx.waitUntil(countView(c.env.DB, localizedPath(path, language)).catch(() => {}));
  }
  let output = personalize(c, data, html, language);
  if (status === 200 && c.req.method === 'GET' && isCanonicalHost(c) && analyticsPage(data, localizedPath(path, language))) {
    output = output.replace(/<body(?=[\s>])/, '<body data-analytics-page="true"');
  }
  return c.html(output, status);
}

/** ?kontakt=ok&form=<id> efter en vellykket formular viser takkebeskeden i den formular */
function formsFromQuery(c: Context<SiteEnv>): Record<string, FormState> | null {
  const id = c.req.query('form');
  if (c.req.query('kontakt') === 'ok' && id) return { [id]: { 'posted_successfully?': true, errors: null } };
  if (c.env.BETA_PREVIEW === '1') {
    const url = new URL(c.req.url);
    const choice = enquiryFromSearch(url.searchParams);
    if (choice) {
      const language = requestLanguage(url.pathname, url.hostname);
      const note = enquiryNote(choice.service, choice.webshop_tier, choice.addons, choice.pilot, language);
      return { __contact: { 'posted_successfully?': false, errors: null, ...choice, body: note, generated_note: note } };
    }
  }
  // Render the chosen webshop tier even without JavaScript. Form state also bypasses the shared HTML cache.
  if (['pakke-webshop', 'webshop'].includes(c.req.query('ydelse') ?? '')) {
    const choice = c.req.query('webshop_niveau');
    return { __contact: { 'posted_successfully?': false, errors: null, service: 'Pakke: Webshop', webshop_tier: choice === 'custom' ? 'custom' : normalizeWebshopTierId(choice) ?? '60' } };
  }
  return null;
}

site.get('/', (c) => respond(c, '/', formsFromQuery(c)));
site.get('/pages/:handle', (c) => respond(c, new URL(c.req.url).pathname.replace(/\/$/, ''), formsFromQuery(c)));
site.get('/products/:handle', (c) => respond(c, new URL(c.req.url).pathname.replace(/\/$/, ''), formsFromQuery(c)));
site.get('/cart', (c) => respond(c, '/cart', formsFromQuery(c)));

// Explicit language URLs take precedence over country detection and saved preferences.
for (const language of ['en', 'sv'] as const) {
  site.get(`/${language}`, (c) => c.redirect(`/${language}/${new URL(c.req.url).search}`, 301));
  site.get(`/${language}/`, (c) => respond(c, `/${language}/`, formsFromQuery(c)));
  site.get(`/${language}/pages/:handle`, (c) => respond(c, new URL(c.req.url).pathname.replace(/\/$/, ''), formsFromQuery(c)));
  site.get(`/${language}/products/:handle`, (c) => respond(c, new URL(c.req.url).pathname.replace(/\/$/, ''), formsFromQuery(c)));
  site.get(`/${language}/cart`, (c) => respond(c, `/${language}/cart`, formsFromQuery(c)));
}

// ---------- Formularer ----------

function enquiryNote(service: string, tierId: string | undefined, addons: string, pilot: string | undefined, language: SiteLanguage): string {
  const t = (key: string) => translate('beta_enquiry.' + key, {}, language);
  if (service === 'Testkunde') {
    const pilotName = pilot === 'drift' ? 'Drift' : pilot === 'alt-inkl' ? 'Alt inkl.' : '';
    return [t('pilot') + (pilotName ? ' · ' + contentText(pilotName, language) : ''), t('nonbinding')].join('\n');
  }
  const lines = [contentText(service, language)];
  const tier = webshopTier(tierId);
  if (service === 'Pakke: Webshop') {
    const choice = tier ? translate('webshop_tiers.option_label', { capacity: tier.capacity, price: displayPrice(tier.price_dkk, language) }, language) : translate('webshop_enquiry.custom', {}, language);
    lines.push(translate('webshop_tiers.label', {}, language) + ' · ' + choice);
  }
  if (addons) lines.push(t('selected') + ' · ' + addons.split(',').map(t).join(', '));
  return lines.join('\n');
}

function formErrors(fields: Record<string, string>, language: SiteLanguage = 'da'): FormState['errors'] {
  const keys = Object.keys(fields);
  return Object.assign(keys, { messages: fields, translated_fields: Object.fromEntries(keys.map((k) => [k, k === 'email' ? 'E-mail' : k === 'webshop_tier' ? translate('webshop_tiers.label', {}, language) : k])) });
}

site.post('/contact', async (c) => {
  if (!sameOrigin(c)) return c.text('Ugyldig anmodning.', 403);
  const body = await c.req.parseBody();
  const formId = String(body['form_id'] ?? '').slice(0, 80);
  let returnTo = String(body['return_to'] ?? '/');
  // Kun egne stier. "\" og "/./" kan ellers normaliseres til "//andet-domæne" i URL-parseren.
  if (!/^\/(?![\/\\])/.test(returnTo) || returnTo.includes('\\') || new URL(returnTo, 'http://x').pathname.startsWith('//')) returnTo = '/';
  const returnPath = returnTo.split(/[?#]/)[0] || '/';
  const language = requestLanguage(returnPath, new URL(c.req.url).hostname);
  c.set('siteLanguage', language);
  const errorText = (key: string) => translate(`forms.server.${key}`, {}, language);

  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) {
    const m = k.match(/^contact\[(.{1,60})\]$/);
    if (m && typeof v === 'string' && Object.keys(fields).length < 40) fields[m[1]!] = v.trim().slice(0, 5000);
  }
  const betaEnquiry = c.env.BETA_PREVIEW === '1' && formId.startsWith('Contact-');
  const service = fields['Ydelse'] || '';
  const addons = eligibleAddons(service, fields['Tilvalg-id']);
  const pilot = service === 'Testkunde' && ['drift', 'alt-inkl'].includes(fields['Pilotløsning'] || '') ? fields['Pilotløsning'] : undefined;
  const rawWebshopChoice = fields['Webshopniveau'] || '60';
  const webshopChoice = normalizeWebshopTierId(rawWebshopChoice) ?? rawWebshopChoice;
  // Enquiry details are derived from our tier model, never from a submitted price or limit.
  for (const key of ['Webshopniveau-id', 'Webshoppris DKK ekskl. moms', 'Vist webshoppris', 'Webshopgrænser', 'Webshopimport']) delete fields[key];
  // Record the actual source and locale; submitted fields cannot impersonate another site.
  fields['Hjemmesidesprog'] = language;
  fields['Kildedomæne'] = new URL(c.req.url).hostname;
  // Honningkrukke: robotter udfylder det skjulte felt. Lad som om det lykkedes.
  const success = () => {
    const u = new URL(returnTo, 'http://x');
    u.searchParams.set('kontakt', 'ok');
    u.searchParams.set('form', formId);
    return c.redirect(`${u.pathname}${u.search}#${encodeURIComponent(formId)}`, 303);
  };
  if (String(body['website_url'] ?? '').trim()) return success();

  const state = (errors: Record<string, string>): Record<string, FormState> => ({
    [formId]: { 'posted_successfully?': false, errors: formErrors(errors, language), name: fields['name'] ?? '', email: fields['email'] ?? '', body: fields['body'] ?? '', service: fields['Ydelse'] ?? '', webshop_tier: webshopChoice,
      ...(betaEnquiry ? { addons: addons.join(','), pilot, generated_note: String(body['enquiry_note'] || '').slice(0, 1000), company: fields['Virksomhed'], website: fields['Hjemmeside'], consent: !!fields['Samtykke'] } : {}) },
  });

  const ip = c.req.header('CF-Connecting-IP') ?? null;
  const ip_hash = ip ? await ipHash(ip) : null;
  const email = normalizeEmail(fields['email']);
  // Blokerede afsendere (admin › Forespørgsler › Bloker afsender) afvises i stilhed: takkebesked, men intet gemmes og ingen mail
  if (await isBlockedSender(c.env.DB, email, ip_hash, fields['name'] ?? null)) return success();

  const tooMany = () => respond(c, returnPath, state({ form: errorText('rate_limit') }), 429);
  if (!(await rateLimit(c.env.DB, 'lead-ip:' + (ip_hash ?? 'ukendt'), 8, 3600))) return tooMany();
  if (ip_hash && !(await rateLimit(c.env.DB, 'lead-ip-dag:' + ip_hash, 20, 86400))) return tooMany();
  if (email && !(await rateLimit(c.env.DB, 'lead-mail:' + (await sha256Hex(blockEmailKey(email))), 3, 3600))) return tooMany();

  const kind: LeadKind = formId === 'CartRequest' ? 'kurv' : formId.startsWith('Assessment') ? 'vurdering' : 'kontakt';
  const errors: Record<string, string> = {};
  if (!email) errors.email = errorText('email');
  if (!fields['Samtykke']) errors.form = errorText('consent');
  if (fields['Ydelse'] === 'Pakke: Webshop' && webshopChoice !== 'custom' && !webshopTier(webshopChoice)) {
    errors.webshop_tier = translate('webshop_enquiry.invalid', {}, language);
  }

  let cart: LeadCartLine[] | null = null;
  if (kind === 'kurv') {
    const data = await loadSite(c.env.DB);
    const drop = cartDrop(data, readCart(c));
    cart = drop.items.map((i) => {
      const p = data.products.find((x) => x.handle === i.product.handle)!;
      return { handle: p.handle, title: p.title, quantity: i.quantity, price: p.price, interval: p.interval };
    });
    if (!cart.length) errors.form = errorText('empty_cart');
  }
  if (Object.keys(errors).length) return respond(c, returnPath, state(errors), 422);

  if (betaEnquiry) {
    for (const key of ['Tilvalg-id', 'Tilvalg', 'Pilotløsning', 'Pilotløsning-id', 'Vist månedspris med tilvalg']) delete fields[key];
    const estimated = enquiryMonthlyTotal(service, webshopChoice, addons, language);
    if (estimated !== undefined) fields['Vist månedspris med tilvalg'] = translate('beta_enquiry.currency_amount', { amount: estimated }, language) + ' ' + translate('webshop_enquiry.per_month_ex_vat', {}, language);
    if (addons.length) {
      fields['Tilvalg-id'] = addons.join(',');
      fields['Tilvalg'] = addonOptions(language).filter(option => addons.includes(option.id)).map(option => {
        const label = translate('beta_enquiry.' + option.id, {}, language);
        const price = translate('beta_enquiry.currency_amount', { amount: option.amount }, language);
        return label + ' (+' + price + translate('subscriptions.per_month', {}, language) + ')';
      }).join(', ');
    }
    if (pilot) {
      fields['Pilotløsning-id'] = pilot;
      fields['Pilotløsning'] = pilot === 'drift' ? 'Drift' : 'Alt inkl.';
    }
  }

  if (fields['Ydelse'] === 'Pakke: Webshop') {
    fields['Webshopniveau-id'] = webshopChoice;
    const tier = webshopTier(webshopChoice);
    if (tier) {
      fields['Webshopniveau'] = `Webshop – op til ${tier.capacity} varer og varianter i alt`;
      fields['Webshoppris DKK ekskl. moms'] = `${tier.price_dkk} kr./md. ekskl. moms`;
      fields['Vist webshoppris'] = `${displayPrice(tier.price_dkk, language)} ${translate('webshop_enquiry.per_month_ex_vat', {}, language)}`;
      fields['Webshopgrænser'] = `Op til ${tier.capacity} salgbare varer og varianter i alt`;
      fields['Webshopimport'] = `De første 10 produkter manuelt ELLER én standardimport af op til ${tier.import_capacity} salgbare varer og varianter i alt. Manuel oprettelse er opstartshjælp, ikke en produktgrænse eller ubegrænset variantarbejde.`;
    } else {
      fields['Webshopniveau'] = 'Større webshop – individuelt tilbud';
    }
  } else {
    delete fields['Webshopniveau'];
  }

  const id = await createLead(c.env.DB, {
    kind,
    form_name: fields['Formular'] ?? null,
    name: fields['name'] || null,
    email: email!,
    phone: fields['Telefon'] || null,
    company: fields['Virksomhed'] || null,
    website: fields['Hjemmeside'] || null,
    service: fields['Ydelse'] || null,
    message: fields['body'] || null,
    fields,
    cart,
    page: returnPath,
    ip_hash,
  });
  if (kind === 'kurv') writeCart(c, []);

  // Besked til Veyro. Fejler e-mailen, ligger forespørgslen stadig i admin.
  if (c.env.NOTIFY_EMAIL) {
    const lines = [
      `${LEAD_KIND_LABEL[kind]} fra ${new URL(c.req.url).hostname}${fields['Formular'] ? ` (${fields['Formular']})` : ''}.`,
      `Hjemmesidesprog: ${language}`,
      `Navn: ${fields['name'] || '–'}`,
      `E-mail: ${email}`,
      ...(fields['Telefon'] ? [`Telefon: ${fields['Telefon']}`] : []),
      ...(fields['Virksomhed'] ? [`Virksomhed: ${fields['Virksomhed']}`] : []),
      ...(fields['Hjemmeside'] ? [`Hjemmeside: ${fields['Hjemmeside']}`] : []),
      ...(fields['Ydelse'] ? [`Ydelse: ${fields['Ydelse']}`] : []),
      ...['Webshopniveau', 'Webshoppris DKK ekskl. moms', 'Vist webshoppris', 'Webshopgrænser', 'Webshopimport', 'Tilvalg', 'Vist månedspris med tilvalg', 'Pilotløsning'].filter(k => fields[k]).map(k => `${k}: ${fields[k]}`),
      ...(['Branche', 'Antal medarbejdere'] as const).filter((k) => fields[k]).map((k) => `${k}: ${fields[k]}`),
      ...(cart ?? []).map((l) => `Kurv: ${l.quantity} × ${l.title} – ${formatKr(l.price * l.quantity)} ${l.interval === 'year' ? 'pr. år' : 'pr. md.'}`),
      ...(fields['body'] ? [`Besked: ${fields['body']}`] : []),
    ];
    const link = `${c.env.APP_URL.replace(/\/+$/, '')}/admin/forespoergsler/${id}`;
    c.executionCtx.waitUntil(
      sendEmail(c.env, { to: c.env.NOTIFY_EMAIL, replyTo: email!, ...adminNoticeEmail(`Ny forespørgsel: ${fields['name'] || email}`, lines, link) })
        .then((sent) => (sent ? markLeadNotified(c.env.DB, id) : undefined))
        .catch((err) => logError(c.env.DB, 'Forespørgsel-mail', err)),
    );
  }
  return success();
});

site.notFound((c) => respond(c, new URL(c.req.url).pathname, null, 404));

site.onError((err, c) => {
  console.error('Fejl på hjemmesiden:', err.message);
  c.executionCtx.waitUntil(logError(c.env.DB, 'Hjemmeside', err));
  const language = c.get('siteLanguage') ?? languagePath(new URL(c.req.url).pathname).language;
  const copy = {
    da: ['Der opstod en fejl', 'Prøv igen om lidt. Fortsætter problemet, så skriv til'],
    en: ['Something went wrong', 'Please try again shortly. If the problem continues, email'],
    sv: ['Ett fel uppstod', 'Försök igen om en stund. Om problemet kvarstår, mejla'],
  }[language];
  c.header('Content-Language', language);
  return c.html(
    `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${copy[0]} – Veyro</title><body style="font-family:system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>${copy[0]}</h1><p>${copy[1]} <a href="mailto:kontakt@veyro.dk">kontakt@veyro.dk</a>.</p></body></html>`,
    500,
  );
});

export default site;
