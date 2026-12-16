// The demo only reads the public, published catalogue. It has no database binding.
export type Car = {
  id: number; title: string; price: string; year: string; km: string; fuel: string;
  gear: string; badge: string; photos: string[]; description: string;
};
type Read = (path: string) => Promise<Response>;
type Listing = { id: number; title: string; price: string; facts: string; photos: string[] };
const catalogue = '/biler-til-salg';
const number = new Intl.NumberFormat('da-DK');

function titleOf(text: string): string {
  const title = text.replace(/&amp;/g, '&').replace(/&#39;/g, "'").normalize('NFKC').replace(/\s+/g, ' ').trim();
  // Never reuse arbitrary advert copy as a title (including phone numbers or links).
  if (!/^[\p{L}\p{N} &.'+,()\-–/]{1,90}$/u.test(title) ||
      /(?:\d[ .-]*){8}|www\.|\.dk\b|\b(?:kontakt|ring|tlf|cvr|mail|fejl|error)\b/i.test(title) ||
      /alle(?:bil)?mærker|fabriksgaranti|fabrikkensforskrifter|godkendtedele|stempeliservicebogen/i.test(title.replace(/[^\p{L}]/gu, ''))) return '';
  return title.replace(/\baj[ -]?auto\b/gi, 'AJ Auto').replace(/\bsyntjek\b/gi, 'synstjek')
    .replace(/\bchevrolet spark\b/gi, 'Chevrolet Spark');
}

function addPhoto(item: Listing, src: string | null) {
  if (src && src.startsWith(catalogue + '/' + item.id + '/billeder/') &&
      /^\/biler-til-salg\/[1-9]\d*\/billeder\/[1-9]\d*$/.test(src) &&
      !item.photos.includes(src) && item.photos.length < 8) item.photos.push(src);
}

async function page(read: Read, n: number) {
  const response = await read(catalogue + (n === 1 ? '' : '?side=' + n));
  if (!response.ok) throw new Error('Billageret kunne ikke hentes.');
  const rows: Listing[] = [];
  let current: Listing, next = false, empty = false;
  const parser = new HTMLRewriter()
    .on('.cars-empty', { element() { empty = true; } })
    .on('.car-preview', { element() {
      current = { id: 0, title: '', price: '', facts: '', photos: [] };
      rows.push(current);
    } })
    .on('.car-preview .car-preview-link', { element(el) {
      const id = Number(el.getAttribute('href')?.match(/^\/biler-til-salg\/([1-9]\d*)$/)?.[1]);
      if (Number.isSafeInteger(id)) current.id = id;
    } })
    .on('.car-preview h2', { text(chunk) { current.title += chunk.text; } })
    .on('.car-preview .car-cover', { element(el) { addPhoto(current, el.getAttribute('src')); } })
    .on('.car-preview .car-facts', { text(chunk) { current.facts += chunk.text; } })
    .on('.car-preview .car-preview-price', { text(chunk) { current.price += chunk.text; } })
    .on('a[rel="next"]', { element(el) {
      next = el.getAttribute('href') === catalogue + '?side=' + (n + 1);
    } });
  await parser.transform(response).arrayBuffer();
  const listings = rows.filter(item => item.id);
  if (!listings.length && !empty) throw new Error('Billageret kunne ikke læses.');
  return { listings, next };
}

// An advert can contain an exact reading even if the CMS field only contains
// the thousands. Never multiply a short reading or advertise it as low mileage.
function mileage(listed: string, text: string): string {
  const value = Number(listed.replace(/\D/g, ''));
  const readings = new Map<number, boolean>();
  for (const match of text.matchAll(/(?:^|[^\d.,])((?:ca\.?|cirka)\s*)?(\d{1,3}[. ](?:\d{3}|xxx)|\d{4,7})[ \u00a0]*km\b(?!\s*[/:])/gi)) {
    const km = Number(match[2]!.replace(/[. ]/g, '').replace(/xxx/i, '000'));
    if (km >= 1000) readings.set(km, !!match[1] || /x/i.test(match[2]!));
  }
  if (readings.size > 1) return '';
  const [detail] = readings.keys();
  if (detail && value && detail !== value && Math.floor(detail / 1000) !== value) return '';
  const km = detail || (value >= 1000 && value <= 9_999_999 ? value : 0);
  return km ? (readings.get(km) ? 'ca. ' : '') + number.format(km) + ' km' : '';
}

// Only return structured facts we recognise, not free text, contact details,
// markdown, or generic sales claims from the original advertisement.
function highlights(text: string, gear: string, fuel: string) {
  const lines = text.split(/[\n;•]/).map(s => s.replace(/^[^\p{L}\d]+/u, '').trim())
    .filter(s => !/\b(ikke|uden|defekt|virker ej|mangler|fejl|dumpet|skal synes)\b/i.test(s));
  const equipment: [RegExp, string][] = [
    [/^(?:kun )?1 ejer(?: fra ny)?[.!]?$/i, '1 ejer'],
    [/^1 tidligere ejer[.!]?$/i, '1 tidligere ejer'],
    [/^nøglefri start\b/i, 'Nøglefri start'], [/^aircondition\b/i, 'Aircondition'],
    [/^klimaanlæg\b/i, 'Klimaanlæg'], [/^sædevarme\b/i, 'Sædevarme'],
    [/^isofix\b/i, 'ISOFIX'], [/^integreret barnesæde\b/i, 'Integreret barnesæde'],
    [/^\d[ -]dørs$/i, ''], [/^(?:\d+x? )?el-?ruder\b/i, 'Elruder'],
    [/^(?:fjernbetjent )?centrallås\b/i, 'Centrallås'],
  ];
  const features: string[] = [];
  for (const [pattern, name] of equipment) {
    const line = lines.find(s => pattern.test(s));
    if (line) features.push(name || line);
  }
  const inspection = lines.join('\n').match(/^(?:ny|senest )?synet(?: den)?[: ]+([0-3]?\d)[/.-]([01]?\d)[/.-](20\d\d|\d\d)\b/im);
  let recent = false;
  if (inspection) {
    const d = Number(inspection[1]), m = Number(inspection[2]), y = 2000 + Number(inspection[3]) % 100;
    const date = new Date(Date.UTC(y, m - 1, d));
    const age = Date.now() - date.getTime();
    recent = date.getUTCDate() === d && date.getUTCMonth() === m - 1 && age >= 0 && age < 90 * 86_400_000;
  }
  const motor = lines.join('\n').match(/\b([0-6][.,]\d)\s*(benzin|diesel)(?:motor)?\b/i);
  if (motor && motor[2]!.toLowerCase() === fuel.toLowerCase()) {
    features.push(motor[1]!.replace('.', ',') + ' l ' + fuel.toLowerCase());
  }
  const badge = recent ? 'Nysynet' : features[0] || (gear === 'Automat' ? 'Automatgear' : '');
  return { badge, description: features.filter(s => s !== badge).slice(0, 4).join(' · ') };
}

async function car(item: Listing, read?: Read): Promise<Car | null> {
  let description = '';
  if (read) {
    try {
      const response = await read(catalogue + '/' + item.id);
      if (response.status === 404 || response.status === 410) return null;
      if (response.ok) {
        const parser = new HTMLRewriter()
          .on('.car-description', { text(chunk) { description += chunk.text; } })
          .on('.car-primary-photo img, .car-gallery img', { element(el) { addPhoto(item, el.getAttribute('src')); } });
        await parser.transform(response).arrayBuffer();
      }
    } catch { description = ''; } // A single unavailable detail page still has a public preview.
  }
  const facts = item.facts.split('·').map(s => s.trim());
  const year = facts.find(s => /^(?:19|20)\d\d$/.test(s)) || '';
  const otherYear = description.match(/årgang\s*:?\s*((?:19|20)\d\d)\b/i)?.[1];
  const listed = facts.find(s => /^[\d. ]+\s*km$/i.test(s)) || '';
  const gear = facts.some(s => /^(?:autom|aut\.|dsg|cvt)/i.test(s)) ? 'Automat'
    : facts.some(s => /^manu/i.test(s)) ? 'Manuel' : '';
  const fuel = ['Hybrid', 'El', 'Benzin', 'Diesel'].find(f =>
    facts.some(s => f === 'El' ? /^el(?:bil|ektrisk|$)/i.test(s) : s.toLowerCase().includes(f.toLowerCase()))) || '';
  const price = item.price.trim();
  return {
    id: item.id, title: titleOf(item.title) || 'Bil nr. ' + item.id,
    price: /^[\d. ]+kr\.$/i.test(price) ? price : '',
    year: otherYear && otherYear !== year ? '' : year,
    km: mileage(listed, description), fuel, gear, photos: item.photos,
    ...highlights(description, gear, fuel),
  };
}

export async function getStock(read: Read): Promise<Car[]> {
  const stock = new Map<number, Listing>();
  for (let n = 1; ; n++) {
    if (n > 12) throw new Error('Billageret kunne ikke optælles.');
    const { listings, next } = await page(read, n);
    for (const item of listings) stock.set(item.id, item);
    if (!next) break;
  }
  // Bound both parallel requests and total subrequests, retaining the entire
  // catalogue even if more than two pages of vehicles are published.
  const listings = [...stock.values()];
  const result: Car[] = [];
  for (let i = 0; i < listings.length; i += 4) {
    const batch = await Promise.all(listings.slice(i, i + 4).map(row => car(row, i < 32 ? read : undefined)));
    for (const item of batch) if (item) result.push(item);
  }
  return result;
}
