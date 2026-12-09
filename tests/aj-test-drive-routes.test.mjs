import { afterAll, beforeAll, expect, it } from 'vitest';
import workshop from '../src/aj/app';
import { ADMIN_EMAIL, Client, startStack, waitFor } from './harness.mjs';

// The host's real Hono worker, D1 migrations, session cookies and Resend simulator all run locally.
let stack;
const cases = '/api/admin/koeresedler/cases';
const recipient = 'proevekoersel@example.test';
const driver = {
  name: 'Ida Eksempel', address: 'Eksempelvej 12', postalCode: '4200', city: 'Slagelse',
  licence: 'TEST120040', phone: '12345678', email: recipient, signature: 'Ida Eksempel',
};

beforeAll(async () => {
  stack = await startStack({ extraVars: { AJ_HOSTS: '127.0.0.1', AJ_URL: '', AJ_TEST_DRIVES_ENABLED: 'true' } });
});
afterAll(async () => { await stack?.stop(); });

async function json(client, path, body, extraHeaders = {}) {
  const response = await fetch(client.base + path, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
    headers: {
      Cookie: client.cookieHeader(), 'CF-Connecting-IP': client.ip,
      ...(body === undefined ? {} : { Origin: client.base, 'Content-Type': 'application/json' }),
      ...extraHeaders,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  client.store(response);
  return { status: response.status, data: await response.json() };
}

const mailLog = async () => (await fetch(stack.mock.url + '/__mock/emails')).json();
function linkInMail(mail, path) {
  const link = (mail.text.match(/https?:\/\/[^\s<>]+/g) || [])
    .map(candidate => new URL(candidate)).find(url => url.pathname === path);
  expect(link, 'Mailen skal indeholde den forventede adresse').toBeDefined();
  expect(link.origin).toBe(stack.base);
  expect(link.search).toBe('');
  return link;
}

async function signIn(email) {
  const client = new Client(stack.base);
  const before = (await mailLog()).length;
  expect((await json(client, '/api/admin/login', { email })).status).toBe(200);
  const mail = await waitFor(async () => (await mailLog()).slice(before).find(entry => entry.to.includes(email)));
  const token = new URLSearchParams(linkInMail(mail, '/admin').hash.slice(1)).get('token');
  expect((await json(client, '/api/admin/verify', { token })).status).toBe(200);
  return client;
}

it('keeps test drives unavailable until this environment explicitly enables them', async () => {
  const request = (path, env = {}, method = 'GET') => workshop.request('https://ajauto-slagelse.dk' + path, { method }, env);
  for (const env of [{}, { AJ_TEST_DRIVES_ENABLED: 'false' }]) {
    expect(await (await request('/admin', env)).text()).not.toContain('data-panel="drives"');
    expect((await request('/healthz', env)).status).toBe(200);
    for (const path of ['/koereseddel', '/assets/aj-koereseddel.js', '/assets/aj-koereseddel.css', cases]) {
      expect((await request(path, env)).status).toBe(404);
    }
    for (const path of [cases, cases + '/1/send-email', '/api/koereseddel/open', '/api/koereseddel/submit']) {
      expect((await request(path, env, 'POST')).status).toBe(404);
    }
  }
  const enabled = { AJ_TEST_DRIVES_ENABLED: 'true' };
  expect(await (await request('/admin', enabled)).text()).toContain('data-panel="drives"');
  expect((await request('/koereseddel', enabled)).status).toBe(200);
  expect((await request(cases, enabled)).status).toBe(401);
});

it('uses the workshop session, sends one invitation and returns the completed form to the same panel', async () => {
  const guest = new Client(stack.base);
  const ts = Math.floor(Date.now() / 60_000) * 60_000;
  const vehicle = { vehicle: 'Toyota Yaris', plate: 'KT 83', startAt: new Date(ts - 600000).toISOString(), endAt: new Date(ts + 3600000).toISOString() };
  expect((await json(guest, cases)).status).toBe(401);
  expect((await json(guest, cases, vehicle)).status).toBe(401);

  const operator = await signIn(ADMIN_EMAIL);
  const adminEmail = 'kontor@example.test', staffEmail = 'mekaniker@example.test';
  expect((await json(operator, '/api/admin/administrators', { email: adminEmail, active: true })).status).toBe(200);
  expect((await json(operator, '/api/admin/staff', { name: 'Testmekaniker', email: staffEmail, role: 'staff', active: true })).status).toBe(200);
  const admin = await signIn(adminEmail), staff = await signIn(staffEmail);
  expect((await json(staff, cases)).status).toBe(403);
  expect((await json(staff, cases, vehicle)).status).toBe(403);
  expect((await json(admin, cases, vehicle, { Origin: 'https://other.example.test' })).status).toBe(403);
  const created = await json(admin, cases, vehicle);
  expect(created.status).toBe(201);
  const { token, case: drive } = created.data;
  const detail = cases + '/' + drive.id, send = detail + '/send-email';
  expect((await json(staff, detail)).status).toBe(403);
  expect((await json(staff, send, { recipient, token })).status).toBe(403);

  const submissions = await Promise.all([json(admin, send, { recipient, token }), json(admin, send, { recipient, token })]);
  expect(submissions.some(reply => reply.status === 200), JSON.stringify(submissions)).toBe(true);
  expect(submissions.every(reply => [200, 409].includes(reply.status))).toBe(true);
  const confirmed = await json(admin, send, { recipient, token });
  expect(confirmed.status).toBe(200);
  expect((await json(admin, detail)).data.case.emailDelivery).toEqual(confirmed.data);
  const invitations = (await mailLog()).filter(entry => entry.to.includes(recipient));
  expect(invitations).toHaveLength(1);
  expect(invitations[0]).not.toHaveProperty('html');
  expect(invitations[0].from.toLowerCase()).toContain('anas@ajauto-slagelse.dk');
  expect(invitations[0].reply_to.toLowerCase()).toBe('anas@ajauto-slagelse.dk');
  const customerLink = linkInMail(invitations[0], '/koereseddel');
  expect(new URLSearchParams(customerLink.hash.slice(1)).get('t')).toBe(token);

  const page = await guest.get(customerLink.pathname);
  expect(page.status).toBe(200);
  expect(page.html).toMatch(/køreseddel/i);
  expect(guest.cookies.size).toBe(0);
  for (let i = 0; i < 2; i++) {
    expect((await json(guest, '/api/koereseddel/open', { token })).data.drive).toEqual(vehicle);
  }
  const data = { token, accepted: true, drivers: [driver] };
  expect((await json(guest, '/api/koereseddel/submit', data)).status).toBe(200);
  expect((await json(guest, '/api/koereseddel/submit', data)).status).toBe(410);
  expect((await json(guest, '/api/koereseddel/open', { token })).status).toBe(410);
  expect((await json(guest, detail)).status).toBe(401);
  const completed = (await json(admin, detail)).data.case;
  expect(completed.status).toBe('submitted');
  expect(completed.drivers).toEqual([driver]);
  expect(completed.emailDelivery.recipient).toBe(recipient);
  const closed = await json(admin, detail + '/close', { endedAt: new Date().toISOString() });
  expect(closed.data.case.status).toBe('closed');
});
