import { Hono, type Context } from 'hono';
import type { AppEnv, Env } from '../env';
import { getSettings, getStaff, readiness } from './store';
import api from './api';
import { adminPage, adminCss, adminJs } from './admin-view';
import { testDriveCustomerHtml, testDriveCustomerJs, testDriveCustomerCss } from './test-drive-customer';
import { js } from './client';
import { cookiePolicy, privacyPolicy } from './privacy';
import { bookingTerms } from './booking-terms';
import { AJ_ADDRESS, AJ_PHONE } from './business';
import { formValidation } from './form-validation';
import { css } from './styles';
import { shell, home, services, about, booking, contact, manage } from './views';
import { carListPath, carIndex, carDetail, publishedCars, publishedCar, publishedPhoto } from './cars';
import { isWorkshopApex, legacyAjOrigin, publicAjOrigin } from './hosts';

export function isAjRequest(req: Request, env: Env): boolean {
  const host = new URL(req.url).hostname.toLowerCase();
  if (env.AJ_HOSTS) return env.AJ_HOSTS.split(',').some(value => value.trim().toLowerCase() === host);
  return publicAjOrigin(host) !== undefined;
}

const app = new Hono<AppEnv>();
app.use('*', async (c, next) => {
  await next();
  c.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  c.header('Cache-Control', c.res.headers.get('Content-Type')?.startsWith('text/html') ? 'no-store, no-transform' : 'no-store');
  const url = new URL(c.req.url);
  if (url.protocol === 'https:') c.header('Strict-Transport-Security', isWorkshopApex(url.hostname) ? 'max-age=31536000' : 'max-age=31536000; includeSubDomains');
  if (c.req.path.startsWith('/api') || c.req.path.startsWith('/admin') || c.req.path.startsWith('/booking/aftale') || c.req.path === '/koereseddel' || !publicAjOrigin(url.hostname)) c.header('X-Robots-Tag', 'noindex, nofollow');
});
app.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  const origin = publicAjOrigin(url.hostname);
  if (!origin || origin === legacyAjOrigin || (url.protocol === 'https:' && isWorkshopApex(url.hostname))) return next();
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    return c.json({ error: `Åbn ${origin}, og prøv igen.` }, 403);
  }
  return c.redirect(origin + url.pathname + url.search, 308);
});
const testDrivePaths = ['/koereseddel', '/assets/aj-koereseddel.js', '/assets/aj-koereseddel.css',
  '/api/koereseddel/*', '/api/admin/koeresedler/*'];
for (const path of testDrivePaths) {
  app.use(path, async (c, next) => {
    if (c.env.AJ_TEST_DRIVES_ENABLED === 'true') return next();
    return c.req.path.startsWith('/api/')
      ? c.json({ error: 'Siden findes ikke.' }, 404)
      : c.body(null, 404);
  });
}
app.get('/healthz', c => c.text('ok'));
app.get('/aj.css', c => c.body(css, 200, { 'Content-Type': 'text/css; charset=utf-8' }));
app.get('/aj.js', c => c.body(formValidation + js, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }));
app.get('/aj-admin.css', c => c.body(adminCss, 200, { 'Content-Type': 'text/css; charset=utf-8' }));
app.get('/aj-admin.js', c => c.body(formValidation + adminJs, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }));
app.get('/koereseddel', c => c.html(testDriveCustomerHtml));
app.get('/assets/aj-koereseddel.js', c => c.body(testDriveCustomerJs, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }));
app.get('/assets/aj-koereseddel.css', c => c.body(testDriveCustomerCss, 200, { 'Content-Type': 'text/css; charset=utf-8' }));
app.get('/aj-logo.png', c => c.env.ASSETS ? c.env.ASSETS.fetch(new Request(new URL('/aj/logo.png', c.req.url), c.req.raw)) : c.notFound());
app.get('/favicon.svg', c => c.redirect('/aj-logo.png', 301));
app.get('/favicon.ico', c => c.redirect('/aj-logo.png', 301));
app.route('/api', api);
// Render the action with the page so it works before JavaScript loads.
async function canBook(env: Env): Promise<boolean> {
  try {
    const settings = await getSettings(env.DB);
    return settings.bookingEnabled && (await readiness(env, settings)).ready;
  } catch {
    // Customers can still reach the workshop while the calendar is unavailable.
    return false;
  }
}

type Page = {
  title: string;
  description: string;
  content: (bookingReady: boolean, env: Env) => string;
  noindex?: boolean;
  admin?: boolean;
};

async function render(c: Context<AppEnv>, page: Page, status: 200 | 404 = 200) {
  const bookingReady = await canBook(c.env);
  const options = { bookingReady, noindex: page.noindex, admin: page.admin,
    canonicalOrigin: publicAjOrigin(new URL(c.req.url).hostname) };
  return c.html(shell(c.req.path, page.title, page.description, page.content(bookingReady, c.env), options), status);
}

const pages: Record<string, Page> = {
  '/': {
    title: 'Olieskift og bilhandel i Slagelse | AJ Auto',
    description: 'Autoværksted og bilhandel på Sorøvej i Slagelse. Vi tilbyder olieskift, serviceeftersyn, reparationer, fejlfinding og klargøring til syn.',
    content: home,
  },
  '/ydelser': {
    title: 'Værkstedsydelser og bilhandel i Slagelse | AJ Auto',
    description: 'Få olieskift, serviceeftersyn, reparationer, motorarbejde, fejlfinding og klargøring til syn hos AJ Auto. Vi køber, sælger og bytter også biler.',
    content: services,
  },
  '/kontakt': {
    title: 'Kontakt og rutevejledning | AJ Auto',
    description: `Ring på ${AJ_PHONE}, find vej til ${AJ_ADDRESS}, eller skriv til AJ Auto.`,
    content: contact,
  },
  '/booking': {
    title: 'Aftal tid til din bil | AJ Auto',
    description: `Aftal et besøg hos AJ Auto på ${AJ_ADDRESS}.`,
    content: booking,
  },
  '/privatlivspolitik': {
    title: 'Privatlivspolitik | AJ Auto',
    description: 'Se, hvordan AJ Auto behandler oplysninger om dig, når du besøger siden, skriver eller booker en tid, og hvordan du bruger dine rettigheder.',
    content: privacyPolicy,
  },
  '/cookiepolitik': {
    title: 'Cookiepolitik | AJ Auto',
    description: 'Læs om den nødvendige logincookie og de tekniske fejlrapporter på AJ Autos hjemmeside.',
    content: cookiePolicy,
  },
  '/bookingvilkaar': {
    title: 'Bookingvilkår og klager | AJ Auto',
    description: 'Se, hvad du aftaler ved onlinebooking, hvordan du flytter eller aflyser en tid, og hvor du kan klage.',
    content: bookingTerms,
  },
  '/booking/aftale': {
    title: 'Din aftale | AJ Auto',
    description: 'Se tidspunktet, flyt din tid eller aflys din aftale.',
    content: manage, noindex: true,
  },
  '/admin': {
    title: 'Værkstedets login | AJ Auto',
    description: 'Log ind for at se værkstedets aftaler, beskeder og kalendere.',
    content: (_ready, env) => adminPage(env.AJ_TEST_DRIVES_ENABLED === 'true'), admin: true, noindex: true,
  },
};

for (const [path, page] of Object.entries(pages)) {
  app.get(path, c => render(c, page));
}
app.get('/om-os', async c => {
  const staff = await getStaff(c.env.DB).catch(() => []);
  return render(c, {
    title: 'Om værkstedet på Sorøvej | AJ Auto',
    description: `Mød mekanikerne hos AJ Auto på ${AJ_ADDRESS}.`,
    content: ready => about(ready, staff.filter(member => member.active).map(member => member.name)),
  });
});
app.get(carListPath, async c => {
  const pageNumber = Number(c.req.query('side') ?? '1');
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 1_000_000) return c.notFound();
  const cars = await publishedCars(c.env.DB, pageNumber);
  if (!cars.length && pageNumber > 1) return c.notFound();
  return render(c, {
    title: 'Biler til salg i Slagelse | AJ Auto',
    description: 'Se bilerne til salg hos AJ Auto i Slagelse. Find pris, billeder og oplysninger om hver bil.',
    content: () => carIndex(cars, pageNumber),
  });
});
app.get('/biler-til-salg/:id{[1-9][0-9]*}', async c => {
  const id = Number(c.req.param('id'));
  if (!Number.isSafeInteger(id) || id < 1) return c.notFound();
  const advert = await publishedCar(c.env.DB, id);
  if (!advert) return c.notFound();
  return render(c, {
    title: advert.car.title + ' til salg | AJ Auto',
    description: advert.car.description.slice(0, 155) || 'Se pris og oplysninger om ' + advert.car.title + ' hos AJ Auto i Slagelse.',
    content: () => carDetail(advert.car, advert.photoIds),
  });
});
app.get('/biler-til-salg/:id{[1-9][0-9]*}/billeder/:photoId{[1-9][0-9]*}', async c => {
  const id = Number(c.req.param('id'));
  const photoId = Number(c.req.param('photoId'));
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(photoId) || photoId < 1) return c.body(null, 404);
  const bytes = await publishedPhoto(c.env.DB, id, photoId);
  return bytes ? c.body(bytes, 200, { 'Content-Type': 'image/jpeg' }) : c.body(null, 404);
});
app.get('/robots.txt', c => {
  const origin = publicAjOrigin(new URL(c.req.url).hostname);
  return c.text(origin ? `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nDisallow: /booking/aftale\nDisallow: /koereseddel\nSitemap: ${origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n');
});
app.get('/sitemap.xml', c => {
  const origin = publicAjOrigin(new URL(c.req.url).hostname) ?? legacyAjOrigin;
  const entries = ['/', '/ydelser', carListPath, '/om-os', '/booking', '/kontakt', '/privatlivspolitik', '/cookiepolitik', '/bookingvilkaar'].map(path => `<url><loc>${origin}${path}</loc></url>`).join('');
  return c.body(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`, 200, { 'Content-Type': 'application/xml' });
});
app.notFound(c => render(c, {
  title: 'Siden findes ikke | AJ Auto',
  description: 'Gå til forsiden eller kontakt AJ Auto.',
  content: () => `<section class="container message-page"><h1>Siden findes ikke</h1>
    <p>Linket kan være gammelt. Du kan finde vores ydelser og kontaktoplysninger på forsiden.</p>
    <a class="button" href="/">Gå til forsiden</a></section>`,
  noindex: true,
}, 404));

app.onError((_error, c) => {
  const message = 'Prøv igen om lidt, eller ring på 60 64 41 43.';
  if (c.req.path.startsWith('/api')) return c.json({ error: message }, 500);
  return c.html(shell(c.req.path, 'Siden kunne ikke indlæses | AJ Auto', message,
    `<section class="container message-page"><h1>Siden kunne ikke indlæses</h1>
     <p>Prøv igen om lidt, eller ring til værkstedet.</p>
     <a class="button" href="tel:+4560644143">Ring på 60 64 41 43</a></section>`,
    { noindex: true, bookingReady: false, canonicalOrigin: publicAjOrigin(new URL(c.req.url).hostname) }), 500);
});
export default app;
