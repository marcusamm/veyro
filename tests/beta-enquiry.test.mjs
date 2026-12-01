import { describe, expect, it } from 'vitest';
import { addonOptions, eligibleAddons, enquiryFromSearch, enquiryMonthlyTotal } from '../src/site/enquiry-options';
import { renderSitePage } from '../src/site/render';
import { loadSite } from '../src/site/content';

const site = await loadSite({ prepare: () => ({ all: async () => ({ results: [] }) }) });
const html = (language, betaPreview) => renderSitePage(site, { language, betaPreview, type: 'index', path: '/', host: 'beta.veyro.dk', canonicalOrigin: 'https://veyro.dk', cart: [] });
describe('studio beta optional add-ons', () => {
  it.each([
    ['en', [10, 9, 15], 73, 94],
    ['da', [75, 67, 112], 553, 686],
    ['sv', [110, 99, 165], 823, 1024],
  ])('uses the displayed %s line amounts for both estimates and controls', (lang, amounts, booking, shop) => {
    expect(addonOptions(lang).map(option => option.amount)).toEqual(amounts);
    const chosen = eligibleAddons('Pakke: Booking', 'seo,team,language,seo,fake');
    expect(chosen).toEqual(['language', 'team', 'seo']);
    expect(enquiryMonthlyTotal('Pakke: Booking', '', chosen, lang)).toBe(booking);
    expect(enquiryMonthlyTotal('Pakke: Webshop', '200', eligibleAddons('Pakke: Webshop', chosen.join(',')), lang)).toBe(shop);
    const page = html(lang, true);
    for (const amount of amounts) expect(page).toContain('data-addon-amount="' + amount + '"');
    expect(page).toContain('name="contact[Pilotløsning]"');
    expect(page).toContain('name="contact[Tilvalg-id]"');
    expect(page).toContain('data-enquiry-note');
    expect(html(lang, false)).not.toContain('data-plan-addons');
  });

  it('handles repeated native GET inputs, legacy tiers and the Booking restriction', () => {
    expect(enquiryFromSearch(new URLSearchParams('ydelse=pakke-webshop&webshop_niveau=30&tilvalg=team&tilvalg=seo&tilvalg=language'))).toEqual({
      service: 'Pakke: Webshop', webshop_tier: '120', addons: 'language,seo', pilot: undefined,
    });
    expect(enquiryMonthlyTotal('Pakke: Webshop', 'custom', ['seo'], 'en')).toBeUndefined();
    expect(enquiryFromSearch(new URLSearchParams('ydelse=constructor'))).toBeNull();
  });

  it('preserves the selected pilot solution independently from paid add-ons', () => {
    expect(enquiryFromSearch(new URLSearchParams('ydelse=testkunde&pilot=alt-inkl&tilvalg=seo&webshop_niveau=200'))).toEqual({
      service: 'Testkunde', webshop_tier: undefined, addons: '', pilot: 'alt-inkl',
    });
    expect(enquiryFromSearch(new URLSearchParams('ydelse=testkunde&pilot=unexpected')).pilot).toBeUndefined();
  });
});
