import { globSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import jpeg from 'jpeg-js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ADMIN_EMAIL, Client, csrfFrom, login, seedCustomer, setMockState, startStack, waitFor } from './harness.mjs';

let stack, admin, customer, customerId, csrf, customerCsrf;
const address = 'kunde-aftaletest@example.test';
const name = 'Testperson';
const title = 'Drift af testhjemmeside';
const recipient = {
  company_name: 'Testvirksomhed',
  cvr: '12345678',
  address: 'Testvej 1',
  contact_name: name,
  approver_name: name,
  approver_title: 'Indehaver',
  project: title,
};
beforeAll(async () => {
  stack = await startStack({
    extraVars: { ADMIN_EMAILS: ADMIN_EMAIL + ',efe@veyro.dk', NDA_SIGNERS: ADMIN_EMAIL, TEST_LABEL: 'Lokal test' },
  });
  await seedCustomer(stack, {
    email: address,
    name,
    cus: 'cus_nativesign',
    sub: 'sub_nativesign',
    price: 'price_business_test',
    start: Math.floor(Date.now() / 1000) - 150,
  });
  admin = (await login(stack, ADMIN_EMAIL)).client;
  customer = (await login(stack, address)).client;
  const form = await admin.get('/admin/aftaler/ny?type=poa');
  customerId = Number(form.html.match(/<option data-email="kunde-aftaletest@example.test" value="(\d+)"/)[1]);
  csrf = csrfFrom(form.html);
  customerCsrf = csrfFrom((await customer.get('/konto/aftaler')).html);
  await admin.post('/admin/fuldmagter/indstillinger', {
    _csrf: csrf,
    veyro_legal_name: 'Veyro',
    veyro_cvr: '46857569',
    veyro_address: 'Testvej 1',
    veyro_contact_name: 'Tidligere kontakt',
    veyro_contact_email: 'kontakt@veyro.dk',
    require_veyro_acceptance: '1',
    pilot_emails: address,
  });
});
afterAll(async () => {
  await stack?.stop();
});

async function newPoa(idem) {
  const created = await customer.post('/konto/fuldmagter/ny', {
    _csrf: customerCsrf,
    _idem: idem,
    ...recipient,
    receipt_email: address,
    postal_city: '4200 Slagelse',
    purpose: 'Vedligeholdelse af testhjemmesiden',
    powers: 'other',
    other_text: 'Vedligehold af en fiktiv hjemmeside',
    next: 'draft',
  });
  return Number(created.headers.get('location').match(/\/fuldmagter\/(\d+)/)[1]);
}

it.each(['poa', 'nda'])('sender en eksisterende %s med samme id og den valgte kontaktperson', async (kind) => {
  let id;
  if (kind === 'nda') {
    const created = await admin.post('/admin/nda/ny', {
      _csrf: csrf,
      _idem: 'abcdefabcdef0011223',
      customer_id: customerId,
      project: title,
    });
    id = Number(created.headers.get('location').match(/\/nda\/(\d+)/)[1]);
    expect(
      (
        await customer.post('/konto/nda/' + id, {
          _csrf: customerCsrf,
          ...recipient,
          contact_email: address,
          postal_code: '4200',
          city: 'Slagelse',
          next: 'draft',
        })
      ).status,
    ).toBe(303);
  } else {
    id = await newPoa('abcdefabcdef0011224');
  }
  const input = {
    _csrf: csrf,
    kind,
    customer: customerId,
    recipient: address,
    title,
    contact: 'efe@veyro.dk',
    source: kind + '-' + id,
  };
  const preview = await admin.post('/admin/aftaler/forhaandsvis', input);
  expect(preview.status, preview.html).toBe(303);
  const url = preview.headers.get('location');
  const html = (await admin.get(url)).html;
  expect(html).toContain('efe@veyro.dk');
  const hash = html.match(/name="hash" value="([a-f0-9]{64})"/)[1];
  expect((await admin.post(url + '/send', { _csrf: csrf, hash: 'changed' })).status).toBe(409);
  expect((await admin.post(url + '/send', { _csrf: csrf, hash })).status).toBe(303);
  expect((await admin.post(url + '/send', { _csrf: csrf, hash })).status).toBe(303);
  const mails = (await (await fetch(stack.mock.url + '/__mock/emails')).json()).filter(
    (m) => m.subject === 'Læs og underskriv ' + title && m.to.includes(address),
  );
  const mail = mails.at(-1),
    link = new URL(mail.text.match(/http[^\s]+\/underskriv\/kilde\/[^\s]+/)[0]).pathname;
  const guest = await new Client(stack.base).get(link);
  const targetPath = kind === 'nda' ? '/konto/nda/' + id : '/konto/fuldmagter/' + id + '/oversigt';
  expect(guest.html).toContain('/login?next=' + encodeURIComponent(targetPath));
  const incoming = await customer.get(link);
  expect(incoming.status).toBe(303);
  expect(incoming.headers.get('location')).toBe(
    kind === 'nda' ? '/konto/nda/' + id : '/konto/fuldmagter/' + id + '/oversigt',
  );
  const target = await customer.get(incoming.headers.get('location'));
  expect(target.html).toContain('efe@veyro.dk');
  const list = await admin.get('/admin/aftaler?type=' + kind);
  expect(list.html).toContain('Afventer kunden');
  expect(list.html).toContain('Invitation · Afleveret til mailudbyderen');
  expect(list.html).toContain('/admin/' + (kind === 'nda' ? 'nda' : 'fuldmagter') + '/' + id);
  expect((await admin.get(link)).status).toBe(403);
  expect(mails.length).toBe(kind === 'nda' ? 2 : 1);
  await verifySigning(kind, id, incoming.headers.get('location'));
});

it('erstatter kun en udløbet invitation og annullerer levering efter en sletteanmodning', async () => {
  const id = await newPoa('abcdefabcdef0011230');
  const input = {
    _csrf: csrf,
    kind: 'poa',
    customer: customerId,
    recipient: address,
    title: 'Test af udløbet invitation',
    source: 'poa-' + id,
  };
  async function draft(contact) {
    const preview = await admin.post('/admin/aftaler/forhaandsvis', { ...input, contact });
    expect(preview.status, preview.html).toBe(303);
    const url = preview.headers.get('location');
    const page = await admin.get(url);
    const hash = page.html.match(/name="hash" value="([a-f0-9]{64})"/)[1];
    return { id: url.split('/').pop(), send: () => admin.post(url + '/send', { _csrf: csrf, hash }) };
  }
  const first = await draft('efe@veyro.dk');
  const second = await draft(ADMIN_EMAIL);
  expect((await first.send()).status).toBe(303);
  expect((await second.send()).status).toBe(409);
  const localFile = globSync('v3/d1/*/*.sqlite', { cwd: stack.persist }).find((p) => !p.endsWith('metadata.sqlite'));
  const sql = new DatabaseSync(stack.persist + '/' + localFile);
  try {
    sql.prepare('UPDATE agreement_native_invitations SET expires_at=1 WHERE id=?').run(first.id);
    await setMockState(stack.mock, { failEmailTo: [address] });
    expect((await second.send()).headers.get('location')).toContain('besked=koe');
    expect((await admin.get('/admin/aftaler?type=poa')).html).toContain('Invitation · I kø til afsendelse');
    expect(
      sql.prepare('SELECT superseded_at FROM agreement_native_invitations WHERE id=?').get(first.id).superseded_at,
    ).toBeGreaterThan(0);
    sql.prepare("UPDATE poas SET deletion_status='requested' WHERE id=?").run(id);
    await setMockState(stack.mock, { failEmailTo: [] });
    expect((await second.send()).status).toBe(409);
    expect(sql.prepare('SELECT state FROM agreement_native_invitations WHERE id=?').get(second.id).state).toBe('cancelled');
    const mails = (await (await fetch(stack.mock.url + '/__mock/emails')).json()).filter(
      (m) => m.subject === 'Læs og underskriv ' + input.title,
    );
    expect(mails).toHaveLength(1);
    const path = new URL(mails[0].text.match(/http[^\s]+\/underskriv\/kilde\/[^\s]+/)[0]).pathname;
    expect((await customer.get(path)).status).toBe(410);
  } finally {
    sql.close();
    await setMockState(stack.mock, { failEmailTo: [] });
  }
});

async function mockEmails() {
  return (await fetch(stack.mock.url + '/__mock/emails')).json();
}

async function requestOtp(client, base, html, email) {
  const hash = html.match(/name="hash" value="([a-f0-9]{64})"/)[1];
  const before = (await mockEmails()).length;
  expect((await client.post(base + '/kode', { _csrf: csrfFrom(html), hash })).status).toBe(303);
  const mail = await waitFor(async () =>
    (await mockEmails()).slice(before).find((m) => m.to.includes(email) && /Engangskode/.test(m.subject)),
  );
  return { hash, code: mail.text.match(/\b(\d{6})\b/)[1], confirm1: '1', confirm2: '1' };
}

async function images(bytes) {
  const pdf = await PDFDocument.load(bytes);
  return pdf.context
    .enumerateIndirectObjects()
    .filter(([, obj]) => obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image').length;
}

async function extractedPdfText(bytes) {
  const doc = await PDFDocument.load(bytes);
  const runs = [];
  for (const [, stream] of doc.context.enumerateIndirectObjects()) {
    if (!(stream instanceof PDFRawStream) || stream.dict.get(PDFName.of('Subtype'))) continue;
    const commands = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    for (const [, hex] of commands.matchAll(/<([0-9a-f]+)>\s+Tj/gi)) runs.push(Buffer.from(hex, 'hex').toString('latin1'));
  }
  return runs.join(' ');
}

async function download(client, path) {
  const response = await fetch(client.base + path, {
    redirect: 'manual',
    headers: { Cookie: client.cookieHeader(), 'CF-Connecting-IP': client.ip },
  });
  expect(response.status, path).toBe(200);
  expect(response.headers.get('content-type'), path).toBe('application/pdf');
  return new Uint8Array(await response.arrayBuffer());
}

async function prepareImage(client, detail, party, signerName) {
  const page = await client.get(detail + '?kode=sendt');
  const picker = page.html.match(new RegExp('href="(/underskriv/billede/[^/]+/' + party + ')"'))?.[1];
  expect(picker, detail).toBeTruthy();
  const form = await client.get(picker);
  const body = new FormData();
  body.set('_csrf', csrfFrom(form.html));
  body.set('version_hash', form.html.match(/name="version_hash" value="([^"]+)"/)[1]);
  body.set('name', signerName);
  body.set('method', 'uploaded');
  const jpegBytes = jpeg.encode({ width: 8, height: 8, data: Buffer.alloc(8 * 8 * 4, party === 'customer' ? 30 : 80) }).data;
  body.set('signature', new Blob([jpegBytes], { type: 'image/jpeg' }), 'test.jpg');
  const response = await fetch(client.base + picker + '/vis', {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: client.cookieHeader(), Origin: client.base, 'CF-Connecting-IP': client.ip },
    body,
  });
  expect(response.status, await response.text()).toBe(303);
  const returnTo = response.headers.get('location');
  const id = new URL(returnTo, client.base).searchParams.get('signatur');
  const signedPreview = await client.get(returnTo);
  expect(signedPreview.html).toContain('name="signature_preview" value="' + id + '"');
  expect(await images(await download(client, picker + '/vis/' + id + '/pdf'))).toBe(party === 'customer' ? 1 : 2);
  return id;
}

async function verifySigning(kind, id, customerReview) {
  const path = '/' + (kind === 'nda' ? 'nda' : 'fuldmagter') + '/' + id;
  const cBase = '/konto' + path,
    aBase = '/admin' + path;
  const readPage = await customer.get(customerReview);
  const customerOtp = await requestOtp(customer, cBase, readPage.html, address);
  const customerForm = { _csrf: customerCsrf, ...customerOtp };
  expect((await customer.post(cBase + '/godkend', customerForm)).status).toBe(400);
  const customerPreview = await prepareImage(customer, customerReview, 'customer', name);
  customerForm.signature_preview = customerPreview;
  const approved = await customer.post(cBase + '/godkend', customerForm);
  expect(approved.status, approved.html).toBe(303);
  expect(await images(await download(customer, cBase + (kind === 'nda' ? '/udkast.pdf' : '/pdf?original=1')))).toBe(1);

  const staffPage = await admin.get(aBase);
  const staffName = 'Test Medarbejder';
  const staffForm = { _csrf: csrf };
  if (kind === 'nda')
    Object.assign(staffForm, await requestOtp(admin, aBase, staffPage.html, ADMIN_EMAIL), {
      name: staffName,
      title: 'Partner',
    });
  staffForm.signature_preview = await prepareImage(admin, aBase, 'veyro', staffName);
  const staffAction = aBase + (kind === 'nda' ? '/godkend' : '/accepter');
  const before = (await mockEmails()).length;
  const final = await admin.post(staffAction, staffForm);
  expect(final.status, final.html).toBe(303);
  const finalPdf = await download(customer, cBase + (kind === 'nda' ? '/aftale.pdf' : '/pdf?original=1'));
  expect(await images(finalPdf)).toBe(2);
  const finalText = await extractedPdfText(finalPdf);
  expect(finalText).toContain('Underskrevet');
  expect(finalText).toContain(name);
  expect(finalText).toContain(staffName);
  expect(finalText).not.toContain('IKKE GODKENDT');

  await admin.post(staffAction, staffForm);
  await customer.post(cBase + '/godkend', customerForm);
  const isReceipt = (m) =>
    m.to.includes(address) && (kind === 'nda' ? /godkendt af begge parter/ : /er nu aktiv/).test(m.subject);
  const receipt = await waitFor(async () => (await mockEmails()).slice(before).find(isReceipt));
  expect((await mockEmails()).slice(before).filter(isReceipt)).toHaveLength(1);
  expect(receipt.text).toContain('uploadet underskriftsbillede');
  expect(Buffer.from(receipt.attachments[0].content, 'base64').equals(Buffer.from(finalPdf))).toBe(true);
}
