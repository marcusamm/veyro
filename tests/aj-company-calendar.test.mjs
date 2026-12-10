import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import api from '../src/aj/api.ts';
import { AJ_CALENDAR_DOMAIN as domain, getCompanyCalendarMembership } from '../src/aj/company-calendar.ts';

let sqlite, db;
const owner = 'workshop-owner@example.test',
  staff = 'mechanic@example.test',
  admin = 'office@example.test';
const name = (local) => local + '@' + domain;
const config = (client, data, origin) => {
  const credential = client && createHash('sha256').update(client).digest('base64url');
  const headers = { 'Content-Type': 'application/json', Origin: origin ?? 'https://ajauto-slagelse.dk' };
  if (credential) headers.Cookie = '__Host-aj_session=' + credential;
  return api.request(
    'https://ajauto-slagelse.dk/admin/calendar/company',
    {
      method: data ? 'POST' : 'GET',
      headers,
      ...(data ? { body: JSON.stringify(data) } : {}),
    },
    { DB: db, ADMIN_EMAILS: 'operator@example.test' },
  );
};
const change = (linked, assignments) => ({ domain, linked, assignments });

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  for (const migration of [
    '0019_aj_booking',
    '0029_aj_workshop_admins',
    '0030_aj_calendar_connections',
    '0037_aj_company_calendar',
  ]) {
    sqlite.exec(readFileSync(new URL('../migrations/' + migration + '.sql', import.meta.url), 'utf8'));
  }
  sqlite.prepare('INSERT INTO aj_staff(id,name,email,role,active) VALUES(?,?,?,?,1)').run(1, 'Anas Milad Jarada', owner, 'owner');
  sqlite.prepare('INSERT INTO aj_staff(id,name,email,role,active) VALUES(?,?,?,?,1)').run(2, 'Milad Jarada', staff, 'staff');
  sqlite.prepare('INSERT INTO aj_workshop_admins(email) VALUES(?)').run(admin);
  for (const email of [owner, staff, admin, 'operator@example.test']) {
    const credential = createHash('sha256').update(email).digest('base64url');
    sqlite
      .prepare('INSERT INTO aj_sessions(token_hash,email,expires_at) VALUES(?,?,unixepoch()+600)')
      .run(createHash('sha256').update(credential).digest('hex'), email);
  }
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    run: async () => ({ meta: sqlite.prepare(sql).run(...args) }),
  });
  db = {
    prepare: (sql) => statement(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        for (const stmt of statements) await stmt.run();
        sqlite.exec('COMMIT');
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
});
afterEach(() => sqlite.close());

it('enables shared booking access once for the verified domain and retains no domain access after disconnect', async () => {
  expect(await getCompanyCalendarMembership(db, name('anas'))).toBeNull();
  const suggestions = await (await config(owner)).json();
  expect(suggestions).toEqual({
    domain,
    linked: false,
    employees: [
      { staffId: 1, name: 'Anas Milad Jarada', mailbox: name('anas'), fixed: false },
      { staffId: 2, name: 'Milad Jarada', mailbox: name('milad'), fixed: false },
    ],
  });
  expect((await config(null, change(true))).status).toBe(401);
  expect((await config(owner, change(true), 'https://other.example.test')).status).toBe(403);
  for (const email of [staff, admin]) {
    expect((await config(email, change(true))).status).toBe(403);
    expect(await (await config(email)).json()).toEqual({ domain, linked: false });
  }
  expect((await config(owner, { domain: 'gmail.com', linked: true })).status).toBe(400);
  const assignments = suggestions.employees.map(({ staffId, mailbox }) => ({ staffId, mailbox }));
  expect((await config(owner, change(true, assignments))).status).toBe(200);
  expect((await config(owner, change(true, assignments))).status).toBe(200);
  expect(await getCompanyCalendarMembership(db, name('ANAS'))).toEqual({ domain, staffId: 1 });
  expect(await getCompanyCalendarMembership(db, name('milad'))).toEqual({ domain, staffId: 2 });
  expect(await getCompanyCalendarMembership(db, name('kontakt'))).toEqual({ domain, staffId: null });
  for (const address of ['milad@other.example.test', name('milad') + '.example.test', 'milad@sub.' + domain]) {
    expect(await getCompanyCalendarMembership(db, address)).toBeNull();
  }
  expect(sqlite.prepare('SELECT count(*) n FROM aj_calendar_links').get().n).toBe(0);
  expect((await config(staff, change(false))).status).toBe(403);
  expect((await config(owner, change(false))).status).toBe(200);
  expect(await getCompanyCalendarMembership(db, name('milad'))).toBeNull();
  expect(sqlite.prepare('SELECT count(*) n FROM aj_company_calendar_mailboxes').get().n).toBe(0);
});

it('preserves login/paired ownership, rejects conflicting mappings and blocks disabled identities', async () => {
  sqlite.prepare('UPDATE aj_staff SET email=? WHERE id=2').run(name('milad'));
  sqlite.prepare('INSERT INTO aj_calendar_links(staff_id,mailbox) VALUES(?,?)').run(1, name('verksted'));
  expect((await config(owner, change(true))).status).toBe(200);
  expect((await config(owner, change(true, [{ staffId: 1, mailbox: name('milad') }]))).status).toBe(400);
  expect((await config(owner, change(true, [{ staffId: 2, mailbox: 'staff@example.test' }]))).status).toBe(400);
  expect(await getCompanyCalendarMembership(db, name('milad'))).toEqual({ domain, staffId: 2 });
  expect(await getCompanyCalendarMembership(db, name('verksted'))).toEqual({ domain, staffId: 1 });
  sqlite.prepare('UPDATE aj_staff SET active=0 WHERE id=2').run();
  expect(await getCompanyCalendarMembership(db, name('milad'))).toBeNull();
  expect(await getCompanyCalendarMembership(db, name('ny'))).toEqual({ domain, staffId: null });
});

it('does not guess names or conflate employees and fails closed before migration', async () => {
  sqlite.prepare("UPDATE aj_staff SET name='Milad Jarda' WHERE id=1").run();
  expect((await (await config(owner)).json()).employees.every((x) => x.mailbox === '')).toBe(true);
  expect(
    (
      await config(
        owner,
        change(true, [
          { staffId: 1, mailbox: name('m') },
          { staffId: 2, mailbox: name('m') },
        ]),
      )
    ).status,
  ).toBe(400);
  expect(await getCompanyCalendarMembership(db, name('m'))).toBeNull();
  sqlite.exec('DROP TABLE aj_company_calendar_mailboxes; DROP TABLE aj_company_calendar');
  expect(await getCompanyCalendarMembership(db, name('milad'))).toBeNull();
});
