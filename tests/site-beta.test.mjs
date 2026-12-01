import { beforeAll, expect, it } from 'vitest';
import { loadSite } from '../src/site/content';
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
  const body = page => page.slice(page.indexOf('<body'), page.indexOf('<div class="cookie"'))
    .replace('<body class="beta-preview ', '<body class="');
  let expectedBody = body(original);
  if (language === 'en') {
    expectedBody = expectedBody
      .replace(/name="plan-priser" value="([^"]+)" data-plan-radio aria-label="Choose the ([^"]+) plan"/g,
        'name="plan-priser" value="$2" data-plan-key="$1" data-plan-radio aria-label="Choose the $2 plan"')
      .replace('name="contact[Samtykke]" value="Ja"', 'name="contact[Samtykke]" value="Yes"')
      .replaceAll('Expected price</span><span', 'Expected price</span> <span')
      .replace(/(Expected price<\/span>[^\n]*?class="pc__interval">\/month<\/span><\/span>)<span/g, '$1 <span');
    expect(beta).toContain('Leave this field blank<input');
  }
  expect(body(beta)).toBe(expectedBody);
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
