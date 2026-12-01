// Display-only choices for a studio enquiry. Billing and subscriptions are separate.
import { DISPLAY_EXCHANGE_RATE, PUBLIC_PRICE_POINTS, type PriceLanguage } from './currency';
import { normalizeWebshopTierId, webshopTier } from './webshop-tiers';
import type { FormState } from './engine';

const OPTIONS = [
  { id: 'language', eur: 10 },
  { id: 'team', eur: 9 },
  { id: 'seo', eur: 15 },
] as const;
const SERVICES: Record<string, string> = {
  'pakke-hjemmeside': 'Pakke: Hjemmeside',
  'pakke-booking': 'Pakke: Booking',
  'pakke-webshop': 'Pakke: Webshop',
  testkunde: 'Testkunde',
};
export function addonOptions(language: PriceLanguage) {
  const rate = language === 'da' ? DISPLAY_EXCHANGE_RATE.dkkPerEur : language === 'sv' ? DISPLAY_EXCHANGE_RATE.sekPerEur : 1;
  return OPTIONS.map(({ id, eur }) => ({ id, amount: Math.round(eur * rate) }));
}

export function eligibleAddons(service: string, raw = ''): string[] {
  if (!['Pakke: Hjemmeside', 'Pakke: Booking', 'Pakke: Webshop'].includes(service)) return [];
  const selected = new Set(raw.split(','));
  return OPTIONS.filter(({ id }) => selected.has(id) && (id !== 'team' || service === 'Pakke: Booking')).map(({ id }) => id);
}

export function enquiryFromSearch(search: URLSearchParams) {
  const key = search.get('ydelse') || '';
  if (!Object.hasOwn(SERVICES, key)) return null;
  const service = SERVICES[key]!;
  const tier = search.get('webshop_niveau');
  const pilot = search.get('pilot');
  return {
    service,
    webshop_tier: service === 'Pakke: Webshop' ? (tier === 'custom' ? tier : normalizeWebshopTierId(tier) || '60') : undefined,
    addons: eligibleAddons(service, search.getAll('tilvalg').join(',')).join(','),
    pilot: service === 'Testkunde' && (pilot === 'drift' || pilot === 'alt-inkl') ? pilot : undefined,
  };
}

/** Rebuild native language links from the validated enquiry, keeping personal form fields out of URLs. */
export function enquiryLinkParams(choice: FormState): URLSearchParams {
  const search = new URLSearchParams();
  const serviceKey = Object.keys(SERVICES).find(key => SERVICES[key] === choice.service);
  if (!serviceKey) return search;
  search.set('ydelse', serviceKey);
  if (choice.webshop_tier) search.set('webshop_niveau', choice.webshop_tier);
  if (choice.pilot) search.set('pilot', choice.pilot);
  for (const id of eligibleAddons(choice.service!, choice.addons)) search.append('tilvalg', id);
  return search;
}

export function enquiryMonthlyTotal(service: string, tier: string, selected: string[], language: PriceLanguage): number | undefined {
  const dkk = service === 'Pakke: Hjemmeside' ? 199 : service === 'Pakke: Booking' ? 299 : service === 'Pakke: Webshop' ? webshopTier(tier)?.price_dkk : undefined;
  if (dkk === undefined) return undefined;
  const base = language === 'da' ? dkk : PUBLIC_PRICE_POINTS[dkk]?.[language];
  if (base === undefined) return undefined;
  return addonOptions(language).reduce((total, option) => total + (selected.includes(option.id) ? option.amount : 0), base);
}
