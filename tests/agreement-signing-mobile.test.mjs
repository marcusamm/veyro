import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ADMIN_EMAIL, ROOT, login, seedCustomer, startStack, waitFor } from './harness.mjs';

const customer = 'aftale-intern@example.test',
  title = 'Fuldmagt til drift af hjemmeside';
const signer = 'testmodtager@example.test';
let stack, browser;
async function messages(subject, to) {
  const mails = await (await fetch(stack.mock.url + '/__mock/emails')).json();
  return mails.filter((m) => m.subject.includes(subject) && m.to.includes(to));
}
async function arriving(subject, to) {
  return waitFor(async () => (await messages(subject, to)).at(-1));
}
function link(mail) {
  const url = new URL(mail.text.match(/http:\/\/127\.0\.0\.1:[0-9]+\/underskriv\/[^\s]+/)[0]);
  expect(url.origin).toBe(stack.base);
  return url.href;
}
async function loggedIn(email) {
  const { client } = await login(stack, email);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addCookies([...client.cookies].map(([name, value]) => ({ name, value, url: stack.base })));
  return context.newPage();
}
beforeAll(async () => {
  stack = await startStack({
    extraVars: { ADMIN_EMAILS: ADMIN_EMAIL + ',efe@veyro.dk,marcus@veyro.dk', TEST_LABEL: 'Lokal test' },
  });
  await seedCustomer(stack, {
    email: customer,
    name: 'Fiktiv Pilotkunde',
    cus: 'cus_agreements',
    sub: 'sub_agreements',
    price: 'price_business_test',
    start: Math.floor(Date.now() / 1000) - 100,
  });
  execFileSync(
    join(ROOT, 'node_modules/.bin/wrangler'),
    [
      'd1',
      'execute',
      'veyro-kundepanel',
      '--local',
      '--persist-to',
      stack.persist,
      '--config',
      join(ROOT, '.wrangler-test.toml'),
      '--command',
      "UPDATE poa_settings SET value='aftale-intern@example.test' WHERE key='pilot_emails'",
    ],
    { stdio: 'pipe' },
  );
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  await stack?.stop();
});

it('sender en pilotfuldmagt, viser billedet på mobilen og afleverer den samme version efter to godkendelser', async () => {
  const admin = await loggedIn(ADMIN_EMAIL);
  await admin.goto(stack.base + '/admin/aftaler?type=poa');
  await admin.getByRole('link', { name: 'Send til underskrift' }).click();
  expect(await admin.getByLabel('Aftaletype').inputValue()).toBe('poa');
  expect(await admin.locator('select[name=customer]').innerText()).toContain(customer);
  const customerId = await admin.locator('select[name=customer]').locator('option').filter({ hasText: customer }).getAttribute('value');
  await admin.locator('select[name=customer]').selectOption(customerId);
  expect(await admin.getByLabel('Modtagerens mail').inputValue()).toBe(customer);
  await admin.getByLabel('Modtagerens mail').fill(signer);
  const company = await admin.locator('dl.facts').locator('dd').first().innerText();
  const pdf = await PDFDocument.create();
  const sourcePage = pdf.addPage();
  sourcePage.drawText('Veyro', { x: 48, y: 765, size: 20 });
  sourcePage.drawText(title, { x: 48, y: 660, size: 25 });
  sourcePage.drawText('Fiktiv Pilotkunde', { x: 48, y: 610, size: 15 });
  sourcePage.drawText('Dokumentet bruges til at afprøve underskrift på mobil.', { x: 48, y: 578, size: 12 });
  sourcePage.drawText('Testdokument uden beføjelser.', { x: 48, y: 544, size: 12 });
  await admin
    .locator('input[name=pdf]')
    .setInputFiles({ name: 'Test.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
  await admin.getByLabel('Dokumentets titel').fill(title);
  await admin.getByLabel('Kontaktperson fra Veyro').selectOption('efe@veyro.dk');
  await admin.getByRole('button', { name: 'Vis PDF før afsendelse' }).click();
  await admin.getByRole('heading', { name: 'Gennemse aftalen' }).waitFor();
  expect(await admin.locator('dl').innerText()).toContain('efe@veyro.dk');
  const original = await admin.request.get(
    await admin
      .locator('iframe')
      .getAttribute('src')
      .then((s) => new URL(s, stack.base).href),
  );
  expect(original.status()).toBe(200);
  expect((await PDFDocument.load(await original.body())).getPageCount()).toBeGreaterThan(1);
  await admin.getByRole('link', { name: 'Ret kladden' }).click();
  await admin.getByLabel('Kontaktperson fra Veyro').selectOption('marcus@veyro.dk');
  expect(await admin.locator('dl.facts').locator('dd').first().innerText()).toBe(company);
  expect(await admin.getByLabel('Modtagerens mail').inputValue()).toBe(signer);
  await admin.getByRole('button', { name: 'Vis PDF før afsendelse' }).click();
  await admin.getByRole('heading', { name: 'Gennemse aftalen' }).waitFor();
  expect(await admin.locator('dl').innerText()).toContain('marcus@veyro.dk');
  await admin.getByRole('button', { name: 'Send til underskrift' }).click();
  const invitation = link(await arriving('Læs og underskriv', signer));
  const visitor = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await visitor.goto(invitation);
  await visitor.getByLabel('Din mailadresse').fill(signer);
  await visitor.getByRole('button', { name: 'Send loginlink' }).click();
  await visitor.goto(link(await arriving('Log ind til din aftale', signer)));
  await visitor.getByRole('button', { name: 'Bekræft login til aftalen' }).click();
  await visitor.getByLabel('Dit fulde navn').fill('Fiktiv Underskriver');
  const sample = await visitor.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 380;
    canvas.height = 100;
    const pen = canvas.getContext('2d');
    pen.fillStyle = 'white';
    pen.fillRect(0, 0, 380, 100);
    pen.fillStyle = '#171717';
    pen.font = 'italic 48px serif';
    pen.fillText('Testkunde', 10, 68);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  const pic = Buffer.from(sample, 'base64');
  await visitor.locator('input[type=file]').setInputFiles({ name: 'test.jpg', mimeType: 'image/jpeg', buffer: pic });
  await visitor.getByRole('button', { name: 'Vis underskrift i dokumentet' }).click();
  await visitor.getByRole('heading', { name: 'Gennemse og underskriv' }).waitFor();
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const preview = await visitor.request.get(new URL(await visitor.locator('iframe').getAttribute('src'), stack.base).href);
  expect(preview.headers()['x-frame-options']).toBe('SAMEORIGIN');
  expect(preview.headers()['content-type']).toContain('application/pdf');
  await visitor.getByRole('button', { name: 'Send engangskode' }).click();
  const otp = (await arriving('Engangskode til aftalen', signer)).text.match(/\b(\d{6})\b/)[1];
  await visitor.getByLabel('Engangskode fra mail').fill(otp);
  for (const check of await visitor.getByRole('checkbox').all()) await check.check();
  await visitor.getByRole('button', { name: 'Underskriv dokument' }).click();
  await visitor.getByRole('heading', { name: 'Underskriften er registreret' }).waitFor();
  expect((await visitor.goto(invitation)).status()).toBe(410);
  expect(await visitor.getByRole('button', { name: 'Underskriv dokument' }).count()).toBe(0);
  expect((await messages('Din underskrevne aftale', signer)).length).toBe(0);
  await admin.goto(stack.base + '/admin/aftaler?type=poa');
  const row = admin.getByRole('row').filter({ hasText: title });
  expect(await row.innerText()).toContain('Afventer Veyro');
  await row.getByRole('link', { name: 'Godkend for Veyro' }).click();
  expect(await admin.locator('body').innerText()).toContain('Fiktiv Underskriver');
  await admin.getByLabel('Dit fulde navn').fill('Fiktiv Veyro-godkender');
  await admin.getByLabel('Tegn med finger eller mus').check();
  const pad = await admin.locator('canvas').boundingBox();
  await admin.mouse.move(pad.x + 20, pad.y + 20);
  await admin.mouse.down();
  await admin.mouse.move(pad.x + 60, pad.y + 35);
  await admin.mouse.up();
  await admin.getByRole('button', { name: 'Vis underskrift i dokumentet' }).click();
  await admin.getByRole('button', { name: 'Send engangskode' }).click();
  const second = (await arriving('Engangskode til aftalen', ADMIN_EMAIL)).text.match(/\b(\d{6})\b/)[1];
  await admin.getByLabel('Engangskode fra mail').fill(second);
  for (const check of await admin.getByRole('checkbox').all()) await check.check();
  await admin.getByRole('button', { name: 'Underskriv dokument' }).click();
  await admin.getByRole('heading', { name: 'Underskriften er registreret' }).waitFor();
  const receipt = link(await arriving('Din underskrevne aftale', signer));
  const complete = await visitor.request.get(receipt);
  expect(complete.headers()['content-type']).toContain('application/pdf');
  if (process.env.AGREEMENT_SAMPLE_PDF) writeFileSync(process.env.AGREEMENT_SAMPLE_PDF, await complete.body());
  const customerPage = await loggedIn(customer);
  await customerPage.goto(stack.base + '/konto/aftaler');
  const path = await customerPage.getByRole('link', { name: 'Åbn underskrevet PDF' }).getAttribute('href');
  expect(await (await customerPage.request.get(stack.base + path)).body()).toEqual(await complete.body());
  expect((await messages('Din underskrevne aftale', signer)).length).toBe(1);
  await admin.goto(stack.base + '/admin/aftaler?type=poa');
  await admin.getByRole('link', {name:title, exact:true}).click();
  const delivery = admin.locator('section').filter({has:admin.getByRole('heading', {name:'Maillevering'})});
  for (const kind of ['Invitation til underskrift','Kvittering til kunden']) {
    expect(await delivery.locator('dl > div').filter({hasText:kind}).innerText()).toContain('Afleveret til mailudbyderen');
  }
});
