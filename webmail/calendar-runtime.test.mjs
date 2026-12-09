import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

// Node's fetch accepts redirect modes that workerd rejects. Use both actual Workers
// to verify POST and GET across the named binding, with an isolated D1 database.
let runtime, db;
const origin = 'https://mail.veyro.dk';
async function compiled(entry) {
  const built = await build({entryPoints:[entry], bundle:true, format:'esm', external:['cloudflare:workers'], write:false});
  return built.outputFiles[0].text;
}
async function apply(path) {
  // D1 exec interprets each newline as a statement boundary, including in triggers.
  const script = readFileSync(path,'utf8').replace(/--[^\n]*/g,'').replace(/\s*\n\s*/g,' ').trim();
  await db.exec(script);
}
beforeAll(async () => {
  const [gateway, calendar] = await Promise.all(['webmail/worker.ts','webmail/calendar/index.ts'].map(compiled));
  const worker = {compatibilityDate:'2026-10-01', modules:true};
  runtime = new Miniflare(convertV4MiniflareOptions({workers:[
    {...worker, name:'mail', script:gateway, bindings:{WEBMAIL_ENABLED:'1', VEYRO_MAIL_ORIGIN_TOKEN:'fixture'},
      serviceBindings:{MAIL_CALENDAR:{name:'calendar',entrypoint:'MailCalendar'}}, outboundService:'test-origin'},
    {...worker, name:'calendar', script:calendar, d1Databases:{DB:'calendar-runtime-test'}},
    {...worker, name:'test-origin', script:`export default { fetch(request) {
      if (request.headers.get('Cookie') !== '__Host-veyro_session=sample') return Response.json({error:'Log ind igen.'},{status:401});
      return Response.json({email:'mechanic@example.test',csrfToken:'sample-csrf'});
    } };`},
  ]}));
  db = await runtime.getD1Database('DB','calendar');
  await apply('migrations/0019_aj_booking.sql');
  await apply('migrations/0029_aj_workshop_admins.sql');
  const migration = readFileSync('webmail/calendar/migrations/0001_webmail_calendar.sql','utf8');
  for (const sql of migration.split(';').map(s=>s.trim()).filter(Boolean)) await db.prepare(sql).run();
});
afterAll(async () => { await runtime?.dispose(); });
it('saves and reloads a personal event through the private calendar binding', async () => {
  const headers = {Cookie:'__Host-veyro_session=sample','X-CSRF-Token':'sample-csrf',Origin:origin,'Content-Type':'application/json'};
  const input = {id:crypto.randomUUID(),title:'Værksted',version:0,start:7200,end:10800};
  const saved = await runtime.dispatchFetch(origin+'/api/calendar/events',{method:'POST',headers,body:JSON.stringify(input)});
  expect(saved.status).toBe(200);
  const result = await runtime.dispatchFetch(origin+'/api/calendar?from=1800&to=7201',{headers});
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({workshop:false, events:[{...input,source:'personal',version:1}]});
});
it('redeems and revokes an account-bound workshop invitation in a real D1 transaction',async () => {
  await apply('migrations/0030_aj_calendar_connections.sql');
  await apply('migrations/0031_aj_calendar_busy_times.sql');
  await db.prepare("INSERT INTO aj_staff(id,name,email,role) VALUES(1,'Anas','workshop@example.test','staff')").run();
  const token = 'j'.repeat(43), email = 'mechanic@example.test';
  await db.prepare('INSERT INTO aj_calendar_pairing_tickets(staff_id,mailbox,token_hash,expires_at) VALUES(1,?,?,unixepoch()+60)')
    .bind(email,createHash('sha256').update(token).digest('hex')).run();
  const headers = {Cookie:'__Host-veyro_session=sample','X-CSRF-Token':'sample-csrf',Origin:origin,'Content-Type':'application/json'};
  const post = (action,body) => runtime.dispatchFetch(origin+'/api/calendar/connections/'+action,{method:'POST',headers,body:JSON.stringify(body)});
  expect((await post('pair',{token})).status).toBe(200);
  expect((await post('pair',{token})).status).toBe(200);
  const result = await runtime.dispatchFetch(origin+'/api/calendar?from=1800&to=7201',{headers});
  expect(await result.json()).toMatchObject({workshop:true,connections:[{kind:'pairing',staffId:1,name:'Anas'}]});
  expect((await post('remove',{kind:'pairing',staffId:1})).status).toBe(200);
  expect((await post('pair',{token})).status).toBe(403);
});
