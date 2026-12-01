import { beforeAll, expect, it } from 'vitest';
import { loadSite } from '../src/site/content';
import { readThemeJson } from '../src/site/engine';
import { renderSitePage } from '../src/site/render';

let site;
beforeAll(async () => {
  site = await loadSite({ prepare: () => ({ all: async () => ({ results: [] }) }) });
});

it.each(['da', 'en', 'sv'])('uses the original homepage and cookie banner for the %s studio preview', language => {
  // Hold host and locale constant so domain-specific links have identical destinations.
  const request = { type: 'index', language, path: '/', host: 'beta.veyro.dk', canonicalOrigin: 'https://veyro.dk', cart: [] };
  const original = renderSitePage(site, request);
  const beta = renderSitePage(site, { ...request, betaPreview: true });
  // These landmarks, headings and screenshot sources define the editorial layout.
  // Pricing controls and contact fields may evolve inside their original sections.
  const main = html => html.slice(html.indexOf('<main '), html.indexOf('</main>'));
  const captures = (html, pattern) => [...main(html).matchAll(pattern)].map(match => match[1]);
  for (const pattern of [
    /id="shopify-section-([^"]+)"/g,
    /<(h[12]\b[^>]*>[\s\S]*?<\/h[12]>)/g,
    /<img\b[^>]*?\ssrc="([^"]+)"/g,
  ]) {
    const baseline = captures(original, pattern);
    expect(baseline.length).toBeGreaterThan(0);
    expect(captures(beta, pattern)).toEqual(baseline);
  }
  const hero = html => main(html).match(/<section class="home-hero">[\s\S]*?<\/section>/)[0];
  expect(hero(beta)).toBe(hero(original));
  if (language === 'en') {
    expect(beta).toContain('Leave this field blank<input');
    expect(beta).toContain('name="contact[Samtykke]" value="Yes"');
  }
  const publicHost = language === 'sv' ? 'veyro.se' : 'veyro.dk';
  const publicPage = renderSitePage(site, { ...request, host: publicHost });
  const cookie = page => page.match(/<div class="cookie"[^>]*>[\s\S]*?<p class="visually-hidden"[^>]*data-cookie-status><\/p>/)[0]
    .replace('data-tiktok-consent', '').replace(/href="\/sv\//g, 'href="/');
  expect(cookie(beta)).toBe(cookie(publicPage));
  expect(beta).toContain('data-cookie-action="reject"');
  expect(beta).toContain('<meta name="robots" content="noindex, nofollow">');
  expect(beta).toContain('/assets/beta-studio.js?');
  expect(original).not.toContain('/assets/beta-studio.js?');
});

it('includes every interface label and substitution in all three languages', () => {
  function messages(object, prefix = '') {
    return Object.entries(object).flatMap(([key, value]) => {
      const path = prefix + key;
      if (typeof value !== 'string') return messages(value, path + '.');
      expect(value.trim(), path).not.toBe('');
      return [[path, [...new Set([...value.matchAll(/{{\s*(\w+)\s*}}/g)].map(match => match[1]))].sort()]];
    }).sort(([a], [b]) => a.localeCompare(b));
  }
  const danish = messages(readThemeJson('locales/da.default.json'));
  for (const language of ['en', 'sv']) {
    expect(messages(readThemeJson('locales/' + language + '.json'))).toEqual(danish);
  }
});

it('keeps only selected plan options in native language links', () => {
  const request = { type: 'index', language: 'en', path: '/', host: 'beta.veyro.dk', canonicalOrigin: 'https://veyro.dk', cart: [], betaPreview: true };
  for (const [choice, parameters] of [
    [{ service: 'Pakke: Webshop', webshop_tier: '200', addons: 'language,seo' }, 'ydelse=pakke-webshop&webshop_niveau=200&tilvalg=language&tilvalg=seo'],
    [{ service: 'Testkunde', pilot: 'alt-inkl' }, 'ydelse=testkunde&pilot=alt-inkl'],
  ]) {
    const forms = { __contact: { ...choice, body: 'Private draft', email: 'private@example.test' } };
    const html = renderSitePage(site, { ...request, forms });
    const link = html.match(/href="([^"]+)" lang="sv"/)[1].replaceAll('&amp;', '&');
    expect(link).toBe('/sv/?lang=sv&' + parameters + '#kontakt');
  }
});
