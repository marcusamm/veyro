import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleTestDriveAdmin, handleTestDriveCustomer, purgeExpiredTestDrives } from '../src/aj/test-drive-service.ts';

const origin = 'https://aj.example.test';
const recipient = 'kunde@example.test';
const driver = {
  name: 'Fiktiv Fører', signature: 'Fiktiv Fører', address: 'Eksempelvej 1',
  postalCode: '4200', city: 'Slagelse', licence: 'TEST123', phone: '11111111', email: recipient,
};
const migration = readFileSync(new URL('../migrations/0032_aj_test_drives.sql', import.meta.url), 'utf8');
let sql, db, mailer;

beforeEach(() => {
  sql = new DatabaseSync(':memory:');
  sql.exec(migration);
  function prepare(sqlText, values = []) {
    const statement = sql.prepare(sqlText);
    return {
      bind: (...args) => prepare(sqlText, args),
      first: () => statement.get(...values) ?? null,
      all: () => ({results: statement.all(...values)}),
      run: () => ({meta: {changes: Number(statement.run(...values).changes)}}),
    };
  }
  db = {prepare};
  mailer = null;
});
afterEach(() => sql.close());

function req(path, payload, from = origin) {
  const init = {method: payload ? 'POST' : 'GET', headers: {Origin: from, 'Content-Type': 'application/json'}};
  if (payload) init.body = JSON.stringify(payload);
  return new Request(origin + '/' + path, init);
}
const admin = (path, data, from) => handleTestDriveAdmin(path, req(path, data, from), db, mailer);
const customer = (path, data, from) => handleTestDriveCustomer(path, req(path, data, from), db);
async function create() {
  const start = Date.now() - 60000;
  const response = await admin('cases', {vehicle:'Eksempelbil', plate:'KT 83', startAt:new Date(start).toISOString(), endAt:new Date(start + 3600000).toISOString()});
  expect(response.status).toBe(201);
  return response.json();
}

// Transport is injected. Nothing here opens a connection to a mail provider.
describe('AJ AUTO test-drive workflow', () => {
  it('reopens until first submission, accepts one atomic signature and exposes personal data only on the admin detail', async () => {
    const {token, case:drive} = await create();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(sql.prepare('SELECT token_hash FROM aj_test_drives').get().token_hash).not.toBe(token);
    for (let i=0; i<2; i++) {
      const response = await customer('open', {token});
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(Object.keys((await response.json()).drive).sort()).toEqual(['vehicle','plate','startAt','endAt'].sort());
    }
    expect((await customer('open', {token}, 'https://other.example')).status).toBe(403);
    const payload = {token, accepted: true, drivers: [driver]};
    expect((await customer('submit', {...payload, drivers:[{...driver, signature:'Anden Fører'}]})).status).toBe(422);
    const results = await Promise.all([customer('submit', payload), customer('submit', payload)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,410]);
    expect((await customer('open', {token})).status).toBe(410);
    expect((await (await admin('cases')).json()).cases[0].drivers).toBeUndefined();
    const {case:completed} = await (await admin('cases/'+drive.id)).json();
    expect(completed.drivers).toEqual([driver]);
    expect((await admin('cases/'+drive.id+'/close', {endedAt: new Date().toISOString()})).status).toBe(200);
  });

  it('hands a link to the mail provider once, pins the recipient and saves the receipt across page reloads', async () => {
    const {token, case:drive} = await create();
    const path = 'cases/'+drive.id;
    const send = (to=recipient) => admin(path+'/send-email', {recipient:to, token});
    expect((await send()).status).toBe(503);
    let notifyStarted, complete, calls=0;
    const started = new Promise(resolve=>{notifyStarted=resolve;});
    const wait = new Promise(resolve=>{complete=resolve;});
    mailer = async message => {
      calls++;
      expect(message).toMatchObject({caseId:drive.id,token,recipient,endAt:drive.endAt});
      notifyStarted(); await wait; return 'accepted';
    };
    const first = send(); await started;
    expect((await send()).status).toBe(409);
    expect((await admin(path+'/reissue', {})).status).toBe(409);
    expect((await admin(path+'/revoke', {})).status).toBe(409);
    complete();
    const receipt = await (await first).json();
    expect(receipt.recipient).toBe(recipient);
    expect((await (await admin(path)).json()).case.emailDelivery).toEqual(receipt);
    expect(await (await send()).json()).toEqual(receipt);
    expect((await send('another@example.test')).status).toBe(409);
    expect(calls).toBe(1);
    const replacement = await (await admin(path+'/reissue', {})).json();
    expect(replacement.token).not.toBe(token);
    expect(replacement.case.emailDelivery).toBeNull();
    expect((await customer('open', {token})).status).toBe(410);
    expect((await customer('open', {token:replacement.token})).status).toBe(200);
    expect((await admin(path+'/revoke', {})).status).toBe(200);
    expect((await customer('open', {token:replacement.token})).status).toBe(410);
  });

  it('retains the provider idempotency key across an ambiguous outcome and blocks unsafe late retries', async () => {
    const {token, case:drive} = await create();
    const send = () => admin('cases/'+drive.id+'/send-email', {recipient,token});
    const keys = [];
    mailer = async message => {keys.push(message.idempotencyKey); throw Error('simulated timeout');};
    expect((await send()).status).toBe(502);
    expect((await send()).status).toBe(502);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect((await (await admin('cases/'+drive.id)).json()).case.emailDelivery).toBeNull();
    sql.prepare('UPDATE aj_test_drives SET mail_first_attempt=? WHERE id=?').run(new Date(Date.now()-86400_000).toISOString(),drive.id);
    expect((await send()).status).toBe(409);
    expect(keys).toHaveLength(2);
  });

  it('enforces expiry and rejects unauthorized origins before creating or modifying a test drive', async () => {
    const {token, case:drive} = await create();
    const overThreeHours = {vehicle:'Bil',plate:'KT 83',startAt:new Date(Date.now()+60_000).toISOString(),endAt:new Date(Date.now()+185*60_000).toISOString()};
    expect((await admin('cases', overThreeHours)).status).toBe(422);
    expect((await admin('cases', overThreeHours, 'https://other.example')).status).toBe(403);
    sql.prepare('UPDATE aj_test_drives SET end_at=? WHERE id=?').run(new Date(Date.now()-1).toISOString(),drive.id);
    expect((await customer('open', {token})).status).toBe(410);
    expect((await customer('submit', {token,accepted:true,drivers:[driver]})).status).toBe(410);
    expect((await admin('cases/'+drive.id+'/send-email', {token,recipient})).status).toBe(410);
  });

  it('purges at local midnight after three calendar months even across a DST change and month end', async () => {
    // Derive a future year so the test stays valid in any calendar year.
    const year = new Date().getUTCFullYear()+1;
    const make = async date => {
      const response = await admin('cases', {vehicle:'Testbil',plate:'KT 83',startAt:date+'T12:00:00Z',endAt:date+'T13:00:00Z'});
      return (await response.json()).case;
    };
    const inJanuary = await make(year+'-01-31');
    const marchEnd = await make(year+'-03-31');
    expect(inJanuary.retainUntil).toBe(year+'-04-30T22:00:00.000Z');
    expect(marchEnd.retainUntil).toBe(year+'-06-30T22:00:00.000Z');
    await purgeExpiredTestDrives(db, year+'-04-30T21:59:59.999Z');
    expect(sql.prepare('SELECT count(*) AS n FROM aj_test_drives').get().n).toBe(2);
    await purgeExpiredTestDrives(db, inJanuary.retainUntil);
    expect(sql.prepare('SELECT id FROM aj_test_drives').get().id).toBe(marchEnd.id);
  });
});
