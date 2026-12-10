import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import gateway from './worker.ts';
import { handleCalendar } from './calendar/service.ts';

const origin = 'https://mail.veyro.dk';
const phone = '24000000';
const owner = 'owner@aj.example', staff = 'staff@aj.example', admin = 'office@aj.example', stranger = 'other@example.test';
const companyDomain = 'ajauto-slagelse.dk';
const mechanics = {anas:'anas@'+companyDomain, milad:'milad@'+companyDomain};
const companyAccounts = {...mechanics, contact:'kontakt@'+companyDomain, nearMatch:'milad@ajauto-slagelse.dk.example'};
const sessionName = '__Host-veyro_session';
const slot = 'a'.repeat(32);
const date = Math.floor(Date.now()/1000) + 86400;
const id = '1c104052-50c0-4913-8dc1-9ae6731ea503';
const listing = `/api/calendar?from=${date}&to=${date + 86400}`;
const save = '/api/calendar/events';
const del = `${save}/${id}/delete`;
const event = {id,title:'Møde',location:'Hal 1',notes:'Husk papirer',start:date,end:date+900,version:0};
let sql, database, env, upstream;

function statement(query, values = []) {
  return {
    bind: (...params) => statement(query,params),
    first: async () => sql.prepare(query).get(...values) ?? null,
    all: async () => ({results:sql.prepare(query).all(...values)}),
    run: async () => ({meta:sql.prepare(query).run(...values)}),
    batchItem: () => {
      const stmt = sql.prepare(query);
      if (stmt.columns().length) return {results:stmt.all(...values),meta:{changes:0}};
      return {results:[],meta:stmt.run(...values)};
    },
  };
}
function request(path, {user='owner', body, headers={}, method}={}) {
  return gateway.fetch(new Request(origin+path, {method:method || (body ? 'POST' : 'GET'),
    headers:{Cookie:`${sessionName}=${user}`, Origin:origin, 'X-CSRF-Token':'secret-'+user, 'Content-Type':'application/json',...headers},
    ...(body ? {body:JSON.stringify(body)} : {}),
  }),env);
}
beforeEach(() => {
  sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync('migrations/0019_aj_booking.sql','utf8'));
  sql.exec(readFileSync('migrations/0029_aj_workshop_admins.sql','utf8'));
  sql.exec(readFileSync('webmail/calendar/migrations/0001_webmail_calendar.sql','utf8'));
  sql.exec(readFileSync('migrations/0030_aj_calendar_connections.sql','utf8'));
  sql.exec(readFileSync('migrations/0031_aj_calendar_busy_times.sql','utf8'));
  sql.prepare('INSERT INTO aj_staff(id,name,email,role) VALUES(1,?,?,\'owner\'),(2,?,?,\'staff\')').run('Anas',owner,'Milad',staff);
  sql.prepare('INSERT INTO aj_workshop_admins(email) VALUES(?)').run(admin);
  sql.exec("UPDATE aj_settings SET workshop_email='office@aj.example',booking_enabled=1; UPDATE aj_services SET duration_minutes=15,active=1 WHERE id=1; INSERT INTO aj_hours(staff_id,weekday,start_minute,end_minute) VALUES(1,1,480,1080),(2,1,480,1080)");
  // The workshop trigger prevents a double booking; each person receives a separate appointment.
  const insert = sql.prepare(`INSERT INTO aj_bookings(id,service_id,service_name,staff_id,staff_name,start_at,end_at,local_date,local_weekday,local_start,local_end,
    name,email,phone,registration,note,manage_token_hash,mutation_id) VALUES(?,1,'Olieskift',?,?,?,?, '2030-04-01',1,600,615, 'Kunde','kunde@example.dk',?,'AA12345','privat besked',?,?)`);
  for (const [member,name] of [[1,'Anas'],[2,'Milad']]) insert.run('booking-'+member,member,name,date-300,date+600,phone,'hemmelig-'+member,'mutation-'+member);
  database = {prepare:query=>statement(query),batch:async statements=>{
    sql.exec('BEGIN');
    try {const results=statements.map(stmt=>stmt.batchItem()); sql.exec('COMMIT'); return results;}
    catch (error) { sql.exec('ROLLBACK'); throw error; }
  }};
  const verified = {owner,staff,admin,stranger,...companyAccounts};
  upstream = vi.fn(async (url, opts) => {
    expect(url).toBe('https://post.veyro.dk/webmail-api/api/session'); expect(opts.method).toBe('GET');
    const token = opts.headers.get('Cookie')?.split('=')[1];
    return verified[token] ? Response.json({email:verified[token],csrfToken:'secret-'+token}) : Response.json({error:'Log ind igen.'},{status:401});
  });
  vi.stubGlobal('fetch',upstream);
  env = {WEBMAIL_ENABLED:'1', VEYRO_MAIL_ORIGIN_TOKEN:'fixture', MAIL_CALENDAR:{fetch:vi.fn(req=>handleCalendar(req,database))}, ASSETS:{fetch:vi.fn(()=>new Response('Kalender'))}};
});
afterEach(()=>{ vi.unstubAllGlobals(); sql.close(); });

describe('Veyro calendar',()=>{
  it('uses the verified mailbox on each request and current AJ grants, with minimal booking details', async()=>{
    const all = await (await request(listing)).json();
    expect(all.workshop).toBe(true); expect(all.events).toHaveLength(2); expect(all.truncated).toBe(false);
    expect(all.events[0]).toMatchObject({source:'aj',title:'Olieskift · Kunde',location:'AJ Auto',end:date+600});
    expect(JSON.stringify(all)).not.toMatch(/hemmelig|mutation|privat besked|kunde@example|24000000|AA12345/);
    expect((await (await request(listing,{user:'staff'})).json()).events.map(e=>e.notes)).toEqual(['Milad']);
    expect((await (await request(listing,{user:'admin'})).json()).events).toHaveLength(2);
    sql.prepare('DELETE FROM aj_workshop_admins WHERE email=?').run(admin);
    expect(await (await request(listing,{user:'admin'})).json()).toEqual({workshop:false,companyCalendar:null,connections:[],truncated:false,events:[]});
    sql.prepare('INSERT INTO aj_workshop_admins(email) VALUES(?)').run(staff);
    expect((await (await request(listing,{user:'staff'})).json()).events).toHaveLength(2);
    sql.prepare('UPDATE aj_staff SET active=0 WHERE email=?').run(staff);
    expect((await (await request(listing,{user:'staff'})).json()).workshop).toBe(false);
    sql.exec("UPDATE aj_bookings SET status='cancelled' WHERE staff_id=1");
    expect((await (await request(listing)).json()).events).toHaveLength(1);
    const spoof = await request(listing+'&email='+owner,{user:'stranger',headers:{'X-Veyro-Mailbox':owner}});
    expect(await spoof.json()).toEqual({workshop:false,companyCalendar:null,connections:[],truncated:false,events:[]}); expect(spoof.headers.get('Cache-Control')).toBe('no-store');
  });
  it('persists mailbox-scoped events, supports retry after lost replies and detects conflicting edits',async()=>{
    expect((await request(save,{body:event})).status).toBe(200);
    expect((await request(save,{body:event})).status).toBe(200);
    const personal=(await (await request(listing)).json()).events.filter(e=>e.source==='personal');
    expect(personal).toEqual([{...event,source:'personal',version:1}]);
    expect((await request(save,{user:'stranger',body:{...event,version:1}})).status).toBe(409);
    expect((await request(del,{user:'stranger',body:{version:1}})).status).toBe(200);
    expect((await request(save,{body:{...event,title:'Ny titel',version:1}})).status).toBe(200);
    expect((await request(save,{body:{...event,title:'Ny titel',version:1}})).status).toBe(200);
    expect((await request(save,{body:{...event,title:'Gammel ændring',version:1}})).status).toBe(409);
    expect((await request(del,{body:{version:1}})).status).toBe(409);
    expect((await request(del,{body:{version:2}})).status).toBe(200);
    expect((await request(del,{body:{version:2}})).status).toBe(200);
    expect((await (await request(listing)).json()).events.filter(e=>e.source==='personal')).toEqual([]);
  });
  it('requires hosted session, scoped cookies, origin, CSRF, bounded data and the correct route/method',async()=>{
    const child = `/u/${slot}`;
    const scoped = {headers:{Cookie:`${sessionName}=owner; ${sessionName}_${slot}=stranger`}};
    expect(await (await request(child+listing,scoped)).json()).toMatchObject({workshop:false});
    expect((await request(child+listing)).status).toBe(401);
    expect((await request(listing,{user:'expired'})).status).toBe(401);
    expect((await request(`/e/${slot}`+listing)).status).toBe(404);
    expect((await request(listing,{method:'HEAD'})).status).toBe(405);
    expect((await request('/api/calendar?from=0&to=2147483647')).status).toBe(400);
    expect((await request('/api/calendar?from=0&from=1&to=2')).status).toBe(400);
    for (const [headers,status] of [[{Origin:'https://other.invalid'},403],[{'X-CSRF-Token':'wrong'},403],[{'Content-Type':'text/plain'},415],[{Cookie:''},401]]) {
      expect((await request(save,{body:event,headers})).status).toBe(status);
    }
    expect((await request(save,{body:{...event,notes:'x'.repeat(26000)}})).status).toBe(413);
    expect((await request(save,{body:{...event,end:event.start}})).status).toBe(400);
    expect((await request(save,{body:{...event,id:'aj:booking-1'}})).status).toBe(400);
    expect((await request(save,{body:{...event,version:-1}})).status).toBe(400);
    expect((await request(child+'/calendar')).status).toBe(200);
    env.WEBMAIL_ENABLED='0'; expect((await request(child+'/calendar')).status).toBe(503); expect((await request(listing)).status).toBe(503);
  });
});

const connectPath = '/api/calendar/connections/';
describe('shared workshop calendar', () => {
  function linkDomain() {
    sql.exec(readFileSync('migrations/0037_aj_company_calendar.sql', 'utf8'));
    sql.prepare('INSERT INTO aj_company_calendar(domain,linked_by) VALUES(?,?)').run(companyDomain, owner);
    sql.prepare('UPDATE aj_staff SET email=? WHERE id=1').run(mechanics.anas);
    sql.prepare('UPDATE aj_staff SET email=? WHERE id=2').run(mechanics.milad);
  }
  async function agenda(user, scope) {
    const result = await request(listing + (scope ? '&scope='+scope : ''), {user});
    expect(result.status).toBe(200);
    return result.json();
  }
  it('lets a hosted company mailbox follow all workshop appointments or just its assigned times; personal events stay local', async () => {
    linkDomain();
    for (const user of ['anas', 'milad', 'contact']) {
      expect((await request(save,{user,body:{...event,title:'Privat '+user}})).status).toBe(200);
    }
    const mine = await agenda('milad','mine');
    expect(mine.companyCalendar).toEqual({name:'AJ Auto',domain:companyDomain,scope:'mine'});
    expect(mine.events.map(row=>row.title)).toEqual(['Olieskift · Kunde','Privat milad']);
    const team = await agenda('milad');
    expect(team.companyCalendar.scope).toBe('all');
    expect(team.events.map(row=>[row.title,row.staffName])).toEqual([['Olieskift','Anas'],['Olieskift · Kunde','Milad'],['Privat milad',undefined]]);
    const shared = await agenda('contact','all');
    expect(shared.events.map(row=>row.title)).toEqual(['Olieskift','Olieskift','Privat contact']);
    expect((await agenda('contact','mine')).events.map(row=>row.title)).toEqual(['Privat contact']);
    expect(sql.prepare('SELECT * FROM aj_staff_private_busy').all()).toEqual([]);
    expect(JSON.stringify(shared)).not.toMatch(/hemmelig|mutation|privat besked|kunde@example|24000000|AA12345/);
    sql.prepare('UPDATE aj_bookings SET start_at=start_at+900, end_at=end_at+900 WHERE staff_id=1').run();
    expect((await agenda('milad','all')).events.find(row=>row.id==='aj:booking-1').start).toBe(date+600);
    sql.prepare("UPDATE aj_bookings SET status='cancelled' WHERE staff_id=1").run();
    expect((await agenda('milad','all')).events.map(row=>row.id)).not.toContain('aj:booking-1');
    sql.exec('DELETE FROM aj_company_calendar');
    expect(await agenda('milad','all')).toMatchObject({companyCalendar:null,events:[{staffName:'Milad'},{title:'Privat milad'}]});
    expect(await agenda('contact','all')).toMatchObject({companyCalendar:null,events:[{title:'Privat contact'}]});
  });
  it('requires a linked domain and verified hosted identity, including in secondary accounts', async () => {
    // Independent deployment: the calendar continues to serve requests before the workshop migration.
    expect(await agenda('contact','all')).toMatchObject({companyCalendar:null,workshop:false});
    linkDomain();
    for (const user of ['stranger','nearMatch']) {
      const spoof = await request(listing+'&scope=all&email='+mechanics.anas,{user,headers:{'X-Veyro-Mailbox':mechanics.anas}});
      expect(await spoof.json()).toMatchObject({workshop:false,companyCalendar:null,events:[]});
    }
    sql.prepare('UPDATE aj_staff SET active=0 WHERE email=?').run(mechanics.milad);
    expect(await agenda('milad','all')).toMatchObject({workshop:false,companyCalendar:null,events:[]});
    const secondary = await request('/u/'+slot+listing+'&scope=all',{headers:{Cookie:`${sessionName}=anas; ${sessionName}_${slot}=stranger`}});
    expect(await secondary.json()).toMatchObject({companyCalendar:null,events:[]});
    expect((await request('/e/'+slot+listing+'&scope=all')).status).toBe(404);
    expect((await request(listing+'&scope=mine&scope=all')).status).toBe(400);
    expect((await request(listing+'&scope=unknown')).status).toBe(400);
    upstream.mockResolvedValueOnce(Response.json({email:mechanics.anas,csrfToken:'aaa',external:true}));
    expect((await request(listing+'&scope=all')).status).toBe(403);
  });
  it('uses the owner-confirmed mailbox mapping for Mine tider without revealing the customer name', async () => {
    linkDomain();
    sql.prepare('UPDATE aj_staff SET email=? WHERE id=2').run(staff);
    sql.prepare('INSERT INTO aj_company_calendar_mailboxes(domain,staff_id,mailbox) VALUES(?,2,?)').run(companyDomain,mechanics.milad);
    expect((await agenda('milad','mine')).events).toMatchObject([{title:'Olieskift',staffName:'Milad'}]);
  });
});
const hash = text => createHash('sha256').update(text).digest('hex');
const feedKey = 'a'.repeat(43), pairingKey = 'b'.repeat(43);
const feed = `https://ajauto-slagelse.dk/api/calendar.ics?token=${feedKey}`;
function connection(action, body, user = 'stranger') {
  return request(connectPath + action, {user,body});
}
function invite(staffId=2, mailbox=stranger, token=pairingKey, expires=300) {
  sql.prepare('INSERT OR REPLACE INTO aj_calendar_pairing_tickets(staff_id,mailbox,token_hash,expires_at) VALUES(?,?,?,unixepoch()+?)')
    .run(staffId,mailbox,hash(token),expires);
}
describe('workshop connections', () => {
  it('shows the chosen personal workshop calendar for a shared administrator account', async () => {
    sql.prepare('UPDATE aj_staff SET calendar_token_hash=? WHERE id=2').run(hash(feedKey));
    expect((await connection('subscribe', {url:feed}, 'admin')).status).toBe(200);
    const agenda = await (await request(listing, {user:'admin'})).json();
    expect(agenda.events.map(event => event.notes)).toEqual(['Milad']);
  });
  it('accepts only exact original AJ feed URLs, detects changes and rotation, and never grants busy-time access from a feed', async () => {
    sql.prepare('UPDATE aj_staff SET calendar_token_hash=? WHERE id=2').run(hash(feedKey));
    for (const bad of [feed.replace('.dk/', '.dk.example/'),feed.replace('https://','http://'),feed+'&x=1',feed+'#extra',feed.replace('//aj','//secret@aj'),feed.replace('/api/','/admin/')]) {
      expect((await connection('subscribe',{url:bad})).status).toBe(400);
    }
    expect((await connection('subscribe',{url:feed})).status).toBe(200);
    expect((await connection('subscribe',{url:feed})).status).toBe(200);
    const agenda = async user => (await request(listing,{user})).json();
    expect((await agenda('stranger')).events.map(row=>row.notes)).toEqual(['Milad']);
    expect((await agenda('stranger')).connections).toEqual([{kind:'subscription',name:'Milad',staffId:2}]);
    expect((await agenda('staff')).connections).toEqual([]);
    expect((await connection('subscribe',{url:feed},'staff')).status).toBe(200);
    expect((await agenda('staff')).events).toHaveLength(1);
    expect((await connection('pair',{token:feedKey})).status).toBe(403);
    expect((await request(save,{user:'stranger',body:event})).status).toBe(200);
    expect(sql.prepare('SELECT * FROM aj_staff_private_busy').all()).toEqual([]);
    sql.prepare('UPDATE aj_bookings SET start_at=start_at+900, end_at=end_at+900 WHERE staff_id=2').run();
    expect((await agenda('stranger')).events.find(row=>row.source==='aj').start).toBe(date+600);
    sql.prepare("UPDATE aj_bookings SET status='cancelled' WHERE staff_id=2").run();
    expect((await agenda('stranger')).events.filter(row=>row.source==='aj')).toEqual([]);
    sql.prepare('UPDATE aj_staff SET calendar_token_hash=? WHERE id=2').run(hash('another-key'));
    expect((await agenda('stranger')).connections).toEqual([]);
    expect((await connection('subscribe',{url:feed})).status).toBe(404);
  });
  it('redeems a workshop invite only for the named mailbox, preserves it on conflicts, and blocks overlapping writes until disconnected', async () => {
    invite(2,stranger,pairingKey,-1);
    expect((await connection('pair',{token:pairingKey})).status).toBe(403);
    invite();
    expect((await connection('pair',{token:pairingKey},'admin')).status).toBe(403);
    expect((await request(save,{user:'stranger',body:event})).status).toBe(200);
    const conflict = await connection('pair',{token:pairingKey});
    expect(conflict.status).toBe(409); expect((await conflict.json()).code).toBe('pairing_conflict');
    expect((await request(del,{user:'stranger',body:{version:1}})).status).toBe(200);
    expect((await connection('pair',{token:pairingKey})).status).toBe(200);
    expect((await connection('pair',{token:pairingKey})).status).toBe(200);
    expect(sql.prepare('SELECT * FROM aj_calendar_pairing_tickets').all()).toEqual([]);
    expect((await (await request(listing,{user:'stranger'})).json()).connections).toEqual([{staffId:2,name:'Milad',kind:'pairing'}]);
    const overlapping = await request(save,{user:'stranger',body:event});
    expect(overlapping.status).toBe(409); expect((await overlapping.json()).code).toBe('workshop_conflict');
    expect((await connection('remove',{kind:'pairing',staffId:2},'admin')).status).toBe(200);
    expect(sql.prepare('SELECT count(*) n FROM aj_calendar_links').get().n).toBe(1);
    expect((await connection('remove',{kind:'pairing',staffId:2})).status).toBe(200);
    expect((await connection('pair',{token:pairingKey})).status).toBe(403);
    expect((await request(save,{user:'stranger',body:event})).status).toBe(200);
  });
  it('never silently reassigns staff and mailboxes, revokes links on staff identity change and enforces the active account and CSRF', async () => {
    invite(); await connection('pair',{token:pairingKey});
    const replacement = 'c'.repeat(43);
    invite(1,stranger,replacement); expect((await connection('pair',{token:replacement})).status).toBe(409);
    invite(2,admin,replacement); expect((await connection('pair',{token:replacement},'admin')).status).toBe(409);
    expect((await request(connectPath+'pair',{user:'admin',body:{token:replacement},headers:{'X-CSRF-Token':'wrong'}})).status).toBe(403);
    expect((await request(`/e/${slot}`+connectPath+'pair',{body:{token:replacement}})).status).toBe(404);
    sql.prepare('UPDATE aj_staff SET email=? WHERE id=2').run('new-mechanic@aj.example');
    expect(sql.prepare('SELECT count(*) n FROM aj_calendar_links').get().n).toBe(0);
    expect((await connection('pair',{token:replacement},'admin')).status).toBe(403);
  });
});
