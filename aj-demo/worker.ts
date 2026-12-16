import { getStock, type Car } from './stock';
import { home, shell, cleanCopy, legal } from './view';
import { bookingContent, bookingScript } from './booking';

const origin = 'https://aj.veyro.dk';
const policy = {
  'Cache-Control': 'no-store, no-transform',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
};
const html = (page:string) => new Response(page,{headers:{...policy,'Content-Type':'text/html; charset=utf-8'}});
const json = (body:unknown,status=200) => Response.json(body,{status,headers:policy});

// Same-zone fetch passes the route to the existing custom domain. No credentials,
// arbitrary path or request body is passed to the public catalogue or calendar.
const read = (path:string) => {
  if (!/^\/(?:biler-til-salg(?:\?side=\d+|\/\d+)?|api\/config|api\/slots\?serviceId=\d+&date=\d{4}-\d{2}-\d{2}&staffId=\d*)$/.test(path)) {
    throw new Error('Ukendt datakilde');
  }
  return fetch(origin + path,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(6000)});
};

type Config = {
  bookingReady: boolean;
  staff: {id:number; name:string}[];
  services: {id:number; name:string; description:string; durationMinutes:number; active:boolean}[];
  campaign: { title: string; priceOre: number; expiresOn:string } | null;
};
async function config() {
  const response = await read('/api/config');
  if (!response.ok) throw new Error('Kalenderen er utilgængelig');
  const data = await response.json<Config>();
  const services = data.services.filter(s=>s.active && cleanCopy(s.name)).map(s=>({
    id:s.id,active:true,name:cleanCopy(s.name),durationMinutes:s.durationMinutes,description:cleanCopy(s.description)
  }));
  const c = data.campaign;
  const campaign = c && cleanCopy(c.title) && Number.isSafeInteger(c.priceOre) && c.priceOre > 0
    ? {title:cleanCopy(c.title),priceOre:c.priceOre,expiresOn:c.expiresOn} : null;
  return {services,campaign,staff:data.staff.map(s=>({id:s.id,name:cleanCopy(s.name)})),bookingReady:data.bookingReady === true};
}

// Local development reaches the public route, where the former catalogue URLs
// now open the redesign. The deployed Worker reads the origin directly.
async function catalogue(local:boolean) {
  if (local) {
    const r = await fetch(origin+'/demo/api/cars',{redirect:'manual',signal:AbortSignal.timeout(6000)});
    if (r.ok && r.headers.get('Content-Type')?.includes('application/json')) return r.json<Car[]>();
  }
  return getStock(read);
}

async function serve(request:Request,env:{ASSETS:Fetcher}) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (url.hostname !== 'aj.veyro.dk' && !['127.0.0.1','localhost'].includes(url.hostname)) return new Response(null,{status:404});
  const get = request.method === 'GET' || request.method === 'HEAD';
  if (!get) {
    // Keep existing workshop login and signed customer links functional.
    // Public forms and all new routes are denied by default.
    const existing = /^\/api\/(?:admin\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*|manage\/(?:reschedule|cancel)|koereseddel\/(?:open|submit))$/;
    if (url.origin === origin && request.method === 'POST' && existing.test(path)) return fetch(request);
    return json({error:'Demoen gemmer ingen aftaler eller beskeder.'},405);
  }
  if (path === '/demo/api/cars') {
    try { return json(await getStock(read)); }
    catch { return json({error:'Billageret kunne ikke hentes.'},503); }
  }
  if (path === '/demo/api/config' || path === '/demo/api/slots') {
    try {
      if (path === '/demo/api/config') return json(await config());
      const q = url.searchParams;
      const slot = '/api/slots?serviceId='+q.get('serviceId')+'&date='+q.get('date')+'&staffId='+(q.get('staffId') || '');
      const r = await read(slot);
      if (!r.ok) return json({error:'Prøv at vælge en anden dato.'},r.status);
      return json(await r.json());
    } catch { return json({error:'Vi kunne ikke hente kalenderen. Prøv igen senere.'},503); }
  }
  if (path.startsWith('/demo/')) {
    if (path === '/demo/booking.js') return new Response(bookingScript,{headers:{...policy,'Content-Type':'text/javascript; charset=utf-8'}});
    return env.ASSETS.fetch(request);
  }
  if (path === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n',{headers:policy});
  const aliases:Record<string,string> = {'/kontakt':'kontakt','/ydelser':'vaerksted','/om-os':'om-os','/biler-til-salg':'biler'};
  const detail = path.match(/^\/biler-til-salg\/(\d+)$/);
  if (aliases[path] || detail) return Response.redirect(url.origin+'/#'+(detail?'bil-'+detail[1]:aliases[path]),302);
  if (path === '/' || path === '/booking' || legal.has(path)) {
    if (path === '/booking') return html(shell(bookingContent(),true));
    if (legal.has(path)) return html(shell(legal.get(path)!()));
    const [cars, settings] = await Promise.all([catalogue(url.origin !== origin).catch(()=>null), config().catch(()=>null)]);
    return html(shell(home(cars,settings)));
  }
  // Existing authenticated administration, signed links, and original stock
  // photos keep their existing routes. No demo form points at these handlers.
  if (url.origin !== origin) {
    if (/^\/(?:aj-logo\.png|biler-til-salg\/\d+\/billeder\/\d+)$/.test(path)) {
      return fetch(origin + path,{redirect:'manual'});
    }
    return new Response(null,{status:404});
  }
  return fetch(request);
}
export default { fetch: serve };
