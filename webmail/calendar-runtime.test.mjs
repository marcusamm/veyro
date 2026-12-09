import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

// Node's fetch accepts redirect modes that workerd rejects. Use both actual Workers
// to verify POST and GET across the named binding, with an isolated D1 database.
let runtime;
const origin = 'https://mail.veyro.dk';
async function compiled(entry) {
  const built = await build({entryPoints:[entry], bundle:true, format:'esm', external:['cloudflare:workers'], write:false});
  return built.outputFiles[0].text;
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
  const db = await runtime.getD1Database('DB','calendar');
  await db.exec('CREATE TABLE aj_staff(id INTEGER,role TEXT,active INTEGER,email TEXT); CREATE TABLE aj_workshop_admins(email TEXT); CREATE TABLE aj_bookings(id TEXT,status TEXT,start_at INTEGER)');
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
