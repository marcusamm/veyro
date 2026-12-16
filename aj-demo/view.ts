import type { Car } from './stock';
import { escapeHtml as esc } from '../src/lib/email';
import { AJ_ADDRESS as address, AJ_PHONE as phone, AJ_TELEPHONE as tel,
  AJ_TEST_DRIVE_SENDER as email, AJ_CVR as cvr, AJ_DIRECTIONS as maps, AJ_EMAIL } from '../src/aj/business';
import { privacyPolicy, cookiePolicy } from '../src/aj/privacy';
import { bookingTerms } from '../src/aj/booking-terms';

export function cleanCopy(value:string) {
  const clean = value.normalize('NFKC').replace(/\s+/g,' ').trim();
  if (/alle(?:bil)?mærker|fabriksgaranti|fabrikkensforskrifter|godkendtedele|stempeliservicebogen/i.test(clean.replace(/[^\p{L}]/gu,'')) ||
      /@|(?:\d[.-\s]*){8}/.test(clean)) return '';
  return clean.replace(/\baj[ -]?auto\b/gi,'AJ Auto').replace(/\bsyntjek\b/gi,'synstjek');
}
const icon = (name:string) => `<svg class="icon" aria-hidden="true" focusable="false"><use href="/demo/icons.svg#${name}"/></svg>`;
const arrow = icon('arrow-right');
const outward = icon('arrow-up-right');
const hours = 'Mandag–fredag kl. 09.00–16.00.<br>Lørdag og søndag efter aftale.';
const call = `<a class="call" href="${tel}">${icon('phone')}${phone}</a>`;
const brand = `<a href="/" class="brand" aria-label="AJ Auto, forside"><img src="/aj-logo.png" alt="AJ Auto" width="1536" height="1024"></a>`;
const emailLink = `<a href="mailto:${email}">${email}</a>`;
const visit = `<a href="${maps}" target="_blank" rel="noopener noreferrer">${address}</a>`;
const menu = `<a href="/#vaerksted">Værksted</a><a href="/#biler">Biler til salg</a><a href="/#byttebil">Sælg / Byt bil</a><a href="/#om-os">Om os</a><a href="/#kontakt">Kontakt</a>`;
const book = `<a class="btn primary" href="/booking">${icon('calendar-days')}Book tid</a>`;
const demoText = 'Demo · Brug testoplysninger. Der bliver ikke sendt noget til AJ Auto.';
const bookingInfo = `<p class="demo-info">Du ser en demo. Her kan du prøve forløbet uden at sende oplysninger eller reservere en tid hos AJ Auto.</p>`;
const policy = (source:()=>string) => () => `<main class="wrap legal" id="main"><a href="/">← Til forsiden</a>${bookingInfo}${source()
  .replaceAll(AJ_EMAIL,email).replaceAll('Aj auto (AJ Auto)','AJ Auto').replaceAll('Aj auto','AJ Auto')}</main>`;
export const legal = new Map([['/privatlivspolitik',policy(privacyPolicy)],['/cookiepolitik',policy(cookiePolicy)],['/bookingvilkaar',policy(bookingTerms)]]);

export function shell(content:string,booking=false) {
  return `<!doctype html>
<html lang="da"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#1b1922">
<title>${booking?'Book tid':'Autoværksted og biler til salg'} i Slagelse | AJ Auto · Demo</title>
<link rel="icon" href="/aj-logo.png">
<link rel="preload" href="/demo/plus-jakarta-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/demo/inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/demo/style.css"><script defer src="/demo/client.js"></script>
${booking?'<link rel="stylesheet" href="/demo/booking.css"><script defer src="/demo/booking.js"></script>':''}
</head><body data-aj-demo="true" data-booking-ready="false">
<a class="skip" href="#main">Gå til indhold</a>
<div class="benefits"><div class="wrap">
  <span>${icon('circle-check')}Altid aftalt pris</span><span>${icon('message-circle')}Direkte til mekanikeren</span>
  <span>${icon('car-front')}Gennemgåede biler &amp; bytte</span><span>${icon('map-pin')}${visit}</span>
</div></div>
<header><div class="wrap header-inner"><div class="identity">${brand}<small>Demo</small></div>
  <nav id="demo-navigation" aria-label="Hovedmenu">${menu}
    <div class="mobile-info">${call}${emailLink}${visit}<p>${hours}</p><small>AJ Auto · CVR ${cvr}</small></div>
  </nav>
  <div class="head-actions">${call}${booking?'<a class="btn primary" href="/">Forside</a>':book}
    <button id="nav-toggle" type="button" aria-expanded="false" aria-controls="demo-navigation" aria-label="Åbn menu">${icon('menu')}${icon('x')}</button>
  </div>
</div></header>
${content}
<footer><div class="wrap">
  <div class="foot-grid">
    <div><h3>AJ Auto</h3>${visit}${call}${emailLink}<p>${hours}</p></div>
    <div><h3>Værksted</h3><a href="/#vaerksted">Få en pris</a><a href="/booking">Book tid online</a><a href="/#ydelser">Vores ydelser</a></div>
    <div><h3>Bilsalg</h3><a href="/#biler">Biler til salg</a><a href="/#byttebil">Sælg eller byt bil</a><a href="/#biler">Vælg bil til prøvetur</a></div>
    <div><h3>Information</h3><a href="/#om-os">Om os</a><a href="/#kontakt">Kontakt</a><a href="/privatlivspolitik">Privatlivspolitik</a><a href="/cookiepolitik">Cookiepolitik</a><a href="/bookingvilkaar">Bookingvilkår</a></div>
  </div>
  <div class="foot-base"><span>© AJ Auto · CVR ${cvr} · Demo</span><a href="/admin">${icon('lock-keyhole')}Værkstedets login</a></div>
</div></footer>
</body></html>`;
}

const jobs = [['droplet','Olieskift'],['clipboard-check','Fuld service'],['disc-3','Dæk & bremser'],['scan-search','Synstjek & fejlfinding'],['settings','Motorarbejde & rep.']] as const;
const field = (text:string,name:string,opts:string) => `<label>${text}<input name="${name}" required ${opts}></label>`;
const contactFields = field('Navn','name','placeholder="Dit navn" maxlength="100" pattern=".*\\S.*"')+
  field('Telefon','phone','type="tel" placeholder="Dit telefonnummer" maxlength="20" pattern="[+]?[0-9 ]{8,20}"');
function plate(id:string) {
  return `<label class="plate"><span class="dk" aria-hidden="true"><svg viewBox="0 0 24 24">${Array.from({length:12},(_,i)=>`<path transform="rotate(${i*30} 12 12)" d="m12 1 .4 1 1 .1-.8.7.3 1-1-.5-.9.5.2-1-.8-.7 1.1-.1Z"/>`).join('')}</svg>DK</span>
  <input id="${id}" aria-label="Nummerplade" name="plate" placeholder="AB 12 345" autocomplete="off" spellcheck="false" autocapitalize="characters" maxlength="15" minlength="2" required pattern="[a-zA-Z0-9ÆØÅæøå \\-]{2,15}"></label>`;
}
const formatFacts = (car:Car) => [car.year,car.km,car.fuel,car.gear].filter(Boolean).map(esc).join(' <span>•</span> ');
const badge = (car:Car) => car.badge ? `<span class="badge">${esc(car.badge)}</span>` : '';
// Use landscape photos from the workshop's gallery where available. Pinned to
// photo paths (not positions), so a replacement advert always uses its own cover.
function cover(car:Car) {
  const chosen = car.photos.find(p=>['/biler-til-salg/5/billeder/19','/biler-til-salg/6/billeder/27','/biler-til-salg/7/billeder/33'].includes(p));
  return chosen || car.photos[0];
}
function photo(car:Car,hero=false) {
  const path = cover(car);
  return path? `<img src="${esc(path)}" alt="${esc(car.title)}" ${hero?'fetchpriority="high"':'loading="lazy"'} decoding="async">` : `<span class="no-photo">${icon('car-front')}Foto på vej</span>`;
}

function workshop() {
  return `<article class="work hero-card">
    <div class="drawing" aria-hidden="true"></div>
    <h2>Værksted &amp; service</h2>
    <p>Indtast din nummerplade, og vælg en opgave. <br>Så ringer vi med et prisoverslag.</p>
    <form method="dialog" id="hero-form">${plate('hero-plate')}<button class="btn on-dark">Få pris ${arrow}</button></form>
    <div class="direct"><a href="/booking">${icon('calendar-days')}Book tid direkte</a>${call}</div>
    <div class="assurance">${icon('shield-check')}Vi aftaler altid prisen med dig først.</div>
  </article>`;
}

function feature(cars:Car[]|null) {
  const choice = cars?.find(c=>cover(c)==='/biler-til-salg/5/billeder/19') ||
    cars?.find(c=>c.photos.length && c.year && c.km) || cars?.find(c=>c.photos.length) || cars?.[0];
  return `<article class="feature hero-card"><div class="line"><h2>Biler til salg</h2>
    ${cars?`<span class="stock-count">${cars.length} ${cars.length===1?'bil':'biler'} på lager</span>`:''}</div>
    ${choice?`<button type="button" class="feature-link" data-open-car="${choice.id}" aria-label="Se ${esc(choice.title)}">
      <span class="feature-photo">${photo(choice,true)}<span class="view-photo">${outward}</span></span>
      <span class="line"><strong>${esc(choice.title)}</strong><strong>${esc(choice.price || 'Ring for pris')}</strong></span>
      <span class="facts">${formatFacts(choice)}</span>
    </button>`:`<div class="empty">${icon('car-front')}<p>${cars?'Der er ingen biler til salg lige nu.':'Vi kunne ikke hente bilerne lige nu.'}</p>${call}</div>`}
    <div class="sale-links">${choice?`<a class="btn primary" href="#biler" data-reset>Se alle biler ${arrow}</a>`:''}
      <a class="btn outline" href="#byttebil">Vurdér byttebil ${icon('arrow-left-right')}</a></div>
  </article>`;
}

function stock(cars:Car[]|null) {
  return `<section class="stone block" id="biler"><div class="wrap">
    <div class="line"><h2>Udvalgte biler til salg</h2>
      <div class="arrows"><button type="button" id="stock-prev" aria-label="Forrige bil">${icon('chevron-left')}</button><button type="button" id="stock-next" aria-label="Næste bil">${icon('chevron-right')}</button></div>
    </div>
    <div class="filters" role="group" aria-label="Filtrér biler">
      ${[['all','Alle biler'],['petrol','Benzin'],['green','Hybrid / El'],['auto','Automatgear']].map(([key,title])=>`<button type="button" data-filter="${key}" aria-pressed="${key==='all'}">${title}</button>`).join('')}
    </div>
    <div class="rail" id="stock-rail" aria-label="Billager" role="region" tabindex="0">
      ${(cars||[]).map(c=>`<article data-car-id="${c.id}" data-fuel="${esc(c.fuel)}" data-gear="${esc(c.gear)}" class="stock-card">
        <button type="button" class="stock-picture" data-open-car="${c.id}" aria-label="Se billeder af ${esc(c.title)}">${photo(c)}${badge(c)}</button>
        <div class="stock-body"><h3>${esc(c.title)}</h3><strong>${esc(c.price||'Ring for pris')}</strong>
          <p class="facts">${formatFacts(c)}</p><button class="btn outline" type="button" data-open-car="${c.id}">Se bil ${arrow}</button>
        </div></article>`).join('')}
    </div>
    <p id="no-matches" role="status" ${cars?.length?'hidden':''}>${!cars?'Billageret kunne ikke hentes. <a href="/">Prøv igen</a>':cars.length?'Ingen biler matcher dette filter lige nu. <button data-reset>Vis alle biler</button>':'Der er ingen annoncer lige nu. Ring til os, hvis du søger en bestemt bil.'}</p>
  </div></section>`;
}

function details(cars:Car[]) {
  return `<dialog id="car-dialog" aria-labelledby="car-title">
    <div class="dialog-inner"><button type="button" class="close" aria-label="Luk bil">${icon('x')}</button>
      <div id="gallery"><img id="car-image" alt=""><div class="arrows"><button id="photo-prev" aria-label="Forrige foto">${icon('chevron-left')}</button><button id="photo-next" aria-label="Næste foto">${icon('chevron-right')}</button></div><span id="photo-count"></span></div>
      <div class="detail-body">
        <h2 id="car-title"></h2><strong id="car-price"></strong><p id="car-spec"></p><p id="car-extra"></p>
        <button type="button" class="btn primary" id="try-car">Book prøvetur ${arrow}</button>
        <form id="drive-form" class="fields" method="dialog" autocomplete="off" hidden>
          <p class="wide">Vælg et ønsket tidspunkt for en prøvetur. ${demoText}</p>
          ${field('Dato','date','type="date"')}<label>Klokkeslæt<select name="time" required><option value="">Vælg tid</option>
            ${Array.from({length:14},(_,i)=>`<option>${String(9+Math.floor(i/2)).padStart(2,'0')}:${i%2?'30':'00'}</option>`).join('')}</select></label>
          ${contactFields}<button class="btn primary wide">Book prøvetur ${arrow}</button>
        </form>
        <p id="drive-status" role="status" tabindex="-1" hidden></p>
      </div>
    </div>
  </dialog><script id="catalogue" type="application/json">${JSON.stringify(cars.map(c=>({...c,photos:[...new Set([cover(c),...c.photos].filter(Boolean))]}))).replaceAll('<','\\u003c')}</script>`;
}

type Settings = {services:{name:string}[]; campaign:{title:string;priceOre:number;expiresOn:string}|null};
function enquiries(settings: Settings | null) {
  const options = new Set([...jobs.map(([,label])=>label), ...(settings?.services.map(s=>s.name) || []),'Anden opgave']);
  const offer = settings?.campaign;
  return `<section class="wrap enquiry" id="pris" aria-label="Pris og byttebil">
    <div class="tabs" role="tablist" aria-label="Hvad vil du have vurderet?">
      <button id="work-tab" role="tab" aria-selected="true" aria-controls="price-form">${icon('wrench')}Få pris på værksted</button>
      <button id="trade-tab" role="tab" aria-selected="false" aria-controls="trade-form" tabindex="-1">${icon('arrow-left-right')}Vurdér din byttebil</button>
    </div>
    <form class="fields" id="price-form" role="tabpanel" aria-labelledby="work-tab" method="dialog" autocomplete="off">
      <div class="wide"><h2>Hvad skal vi hjælpe med?</h2>
      <p>Vælg en opgave, så kan mekanikeren ringe med et prisoverslag.</p>
      ${offer?`<p>${esc(offer.title)} · ${new Intl.NumberFormat('da-DK').format(offer.priceOre/100)} kr. til og med ${esc(offer.expiresOn)}</p>`:''}</div>
      <div class="plate-field">Nummerplade${plate('price-plate')}</div>
      <label>Opgave<select name="job" required><option value="">Vælg opgave</option>${[...options].map(job=>`<option>${esc(job)}</option>`).join('')}</select></label>
      ${contactFields}
      <div class="wide submit-line"><small>${demoText}</small><button class="btn on-dark">Få pris ${arrow}</button></div>
      <p class="wide receipt" tabindex="-1" id="price-status" role="status" hidden></p>
    </form>
    <form class="fields" id="trade-form" role="tabpanel" aria-labelledby="trade-tab" method="dialog" autocomplete="off" hidden>
      <div class="wide"><h2>Hvad er din bil værd?</h2><p>Fortæl lidt om bilen, uanset om du vil sælge den eller bytte til en anden.</p></div>
      <div class="plate-field">Nummerplade${plate('trade-plate')}</div>
      ${field('Kilometerstand','km','type="number" min="0" max="9999999" placeholder="Antal km" inputmode="numeric"')}
      <label class="wide">Bilens stand<select name="condition" required><option value="">Vælg stand</option><option>Meget pæn</option><option>Almindelig brug</option><option>Trænger til lidt</option></select></label>
      ${contactFields}
      <div class="wide submit-line"><small>${demoText}</small><button class="btn on-dark">Få en vurdering ${arrow}</button></div>
      <p class="wide receipt" tabindex="-1" id="trade-status" role="status" hidden></p>
    </form>
  </section>`;
}

const promises = [
  ['tag','En pris, du kender','Finder vi noget ekstra undervejs, ringer vi og aftaler en ny pris med dig først.'],
  ['phone','Tal med mekanikeren','Spørg den person, der arbejder på bilen. Også når du bare er i tvivl om en lyd.'],
  ['shield-check','Gennemgået hos os','Vi gennemgår bilerne på vores eget værksted, inden vi sætter dem til salg.'],
  ['handshake','Nem byttehandel','Tag din nuværende bil med. Vi vurderer den, mens du ser på din næste bil.']
] as const;
type Review = {text:string;author:string; googleMapsUrl:string};
// Populate only with approved, attributable reviews from AJ Auto's own listing.
const reviews: Review[] = [];
function about() {
  const verified = reviews.filter(r=>/^https:\/\/(?:www\.google\.com\/maps\/|maps\.app\.goo\.gl\/)/.test(r.googleMapsUrl) && cleanCopy(r.text) && cleanCopy(r.author)).slice(0,3);
  return `<section class="wrap about" id="om-os"><h2>Hvorfor AJ Auto?</h2>
    <div class="claims"><strong>100% aftalt pris</strong><strong>Direkte kontakt</strong><strong>Eget værksted</strong></div>
    <div class="reasons">${promises.map(([i,title,detail])=>`<article>${icon(i)}<h3>${title}</h3><p>${detail}</p></article>`).join('')}</div>
  </section>
  <section class="stone block"><div class="wrap reviews">
    <div class="line"><h2>Vi sender dig først ud på vejen, når alt spiller</h2>
      <a class="btn outline" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent('AJ Auto, '+address)}" target="_blank" rel="noopener noreferrer">Se AJ Auto på Google ${outward}</a></div>
    ${verified.length?`<div class="review-grid">${verified.map(r=>`<figure><blockquote>${esc(cleanCopy(r.text))}</blockquote><figcaption><a href="${esc(r.googleMapsUrl)}">${esc(cleanCopy(r.author))} · Google</a></figcaption></figure>`).join('')}</div>`:''}
  </div></section>
  <section class="wrap block" id="kontakt"><h2>Kontakt AJ Auto</h2>
    <div class="contact-grid"><article>${icon('phone')}<h3>Ring til værkstedet</h3><p>${hours}</p><a href="${tel}">${phone} ${outward}</a></article>
      <article>${icon('calendar-days')}<h3>Book tid online</h3><p>Vælg ydelse, mekaniker og en ledig tid i kalenderen.</p><a href="/booking">Book tid ${arrow}</a></article>
      <article>${icon('map-pin')}<h3>Besøg AJ Auto</h3><p>${address}</p><a href="${maps}" target="_blank" rel="noopener noreferrer">Åbn Google Maps ${outward}</a></article>
    </div>
  </section>`;
}

export function home(cars:Car[]|null,settings:Settings|null) {
  return `<main id="main">
    <div class="wrap intro">
      <h1>Autoværksted og gennemgåede biler i <span>Slagelse.</span></h1>
      <p>Få en pris på din værkstedsopgave, eller find din næste bil hos os.</p>
      <div class="jump"><a href="/#vaerksted">${icon('wrench')}Få pris</a><a href="#biler" data-reset>${icon('car-front')}Biler til salg</a></div>
    </div>
    <div class="wrap split">${workshop()}${feature(cars)}</div>
    <div class="wrap shortcuts" id="ydelser" role="group" aria-label="Vælg en værkstedsopgave">
      ${jobs.map(([i,s])=>`<button type="button" data-job="${esc(s)}">${icon(i)}${esc(s)}${icon('chevron-right')}</button>`).join('')}
    </div>
    ${stock(cars)}${enquiries(settings)}${about()}${details(cars||[])}
    <div class="mobile-bar"><a href="${tel}">${icon('phone')}Ring</a>${book}</div>
  </main>`;
}
