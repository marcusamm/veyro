const TERMS_VERSION = 'AJ-forudfyldning-2026-12-09';
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const MAX_REQUEST_BYTES = 32 * 1024;
type Fields = Record<string, unknown>;
export type AjMailer = (mail: {
  caseId: string; token: string; recipient: string; endAt: string; idempotencyKey: string;
}) => Promise<'accepted' | 'rejected' | 'uncertain' | 'configuration' | 'rate_limited'>;
type Driver = {
  name: string; address: string; postalCode: string; city: string;
  licence: string; phone: string; email: string; signature: string;
};
type DriveRow = {
  id: string; vehicle: string; plate: string; km: number | null; first_registration: string;
  production_month: string; model_year: string; start_at: string; end_at: string;
  created_at: string; retain_until: string; status: string; driver_data?: string | null;
  submitted_at: string | null; ended_at: string | null; terms_version: string;
  mail_recipient?: string | null; mail_accepted_at?: string | null;
};
const LIST_COLUMNS = 'id,vehicle,plate,km,first_registration,production_month,model_year,start_at,end_at,created_at,retain_until,status,submitted_at,ended_at,terms_version';
const DETAIL_COLUMNS = LIST_COLUMNS + ',driver_data,mail_recipient,mail_accepted_at';
const dkDate = new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Copenhagen',year:'numeric', month:'2-digit', day:'2-digit'});
const dkDateTime = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Copenhagen', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit',hourCycle:'h23'});

class Failure extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

function unavailable(): never {
  throw new Failure(410, 'Linket kan ikke længere bruges. Kontakt AJ AUTO, hvis du har brug for et nyt.');
}

function json(data: unknown, status = 200) {
  return Response.json(data, {status, headers: {
    'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff', 'X-Robots-Tag':'noindex, nofollow',
  }});
}

async function body(request: Request): Promise<Fields> {
  const origin = request.headers.get('Origin');
  if (origin !== new URL(request.url).origin) throw new Failure(403, 'Anmodningen skal komme fra denne side.');
  if (request.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new Failure(415, 'Send formularen som JSON.');
  }
  if (Number(request.headers.get('Content-Length') || 0) > MAX_REQUEST_BYTES) throw new Failure(413, 'Formularen er for stor.');
  const reader = request.body?.getReader();
  if (!reader) throw new Failure(400, 'Formularen er tom.');
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MAX_REQUEST_BYTES) { await reader.cancel(); throw new Failure(413, 'Formularen er for stor.'); }
      chunks.push(part.value);
    }
    const data = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
    const obj = JSON.parse(new TextDecoder('utf-8', {fatal:true,ignoreBOM:false}).decode(data));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error();
    return obj;
  } catch (e) {
    if (e instanceof Failure) throw e;
    throw new Failure(400, 'Formularen kunne ikke læses.');
  } finally { reader.releaseLock(); }
}

function field(value: unknown, max: number, label: string, optional = false) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string') throw new Failure(422,'Udfyld ' + label + '.');
  const clean = value.trim().normalize('NFC');
  if ((!optional && !clean) || clean.length > max || /[\u0000-\u001f\u007f]/.test(clean)) throw new Failure(422,'Kontrollér ' + label + '.');
  return clean;
}

function instant(value: unknown, label: string) {
  const raw = typeof value === 'string' ? value : '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) throw new Failure(422,'Kontrollér ' + label + '.');
  const time = Date.parse(raw);
  if (!Number.isFinite(time) || !validCalendarDate(raw.slice(0,10))) throw new Failure(422,'Kontrollér ' + label + '.');
  return new Date(time).toISOString();
}

function validCalendarDate(value: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(value)) return false;
  const time = new Date(value + 'T12:00:00Z');
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0,10) === value;
}

function localParts(formatter: Intl.DateTimeFormat, at: Date) {
  const parts = Object.fromEntries(formatter.formatToParts(at).map(p => [p.type, p.value]));
  return {year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second)};
}

// Retain through the corresponding calendar day three months later in Denmark.
// The cutoff is the following local midnight, including when DST has changed.
function retainUntil(at: string): string {
  const local = localParts(dkDate, new Date(at));
  const ending = new Date(Date.UTC(local.year,local.month + 2,1));
  const y = ending.getUTCFullYear(), m = ending.getUTCMonth();
  const day = Math.min(local.day, new Date(Date.UTC(y,m + 1,0)).getUTCDate());
  const wanted = Date.UTC(y,m,day + 1);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = localParts(dkDateTime, new Date(guess));
    const difference = wanted - Date.UTC(p.year,p.month - 1,p.day,p.hour,p.minute,p.second);
    if (!difference) break;
    guess += difference;
  }
  return new Date(guess).toISOString();
}

function hex(bytes: Uint8Array) { return Array.from(bytes,b => b.toString(16).padStart(2,'0')).join(''); }
function newToken() { return hex(crypto.getRandomValues(new Uint8Array(32))); }
async function digest(value: unknown) {
  if (typeof value !== 'string' || !TOKEN_PATTERN.test(value)) unavailable();
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));
}

function driverFields(raw: unknown): Driver {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Failure(422, 'Kontrollér føreroplysningerne.');
  const f = raw as Fields;
  const driver = {
    name:field(f.name,160,'førerens navn'), address:field(f.address,200,'adresse'),
    postalCode:field(f.postalCode,12,'postnummer'), city:field(f.city,100,'by'),
    licence:field(f.licence,40,'kørekortnummer'), phone:field(f.phone,32,'telefonnummer'),
    email:field(f.email,254,'e-mailadresse'), signature:field(f.signature,160,'underskrift'),
  };
  if (!/^[\p{L}\p{N} -]{3,40}$/u.test(driver.licence)) throw new Failure(422,'Kontrollér kørekortnummeret.');
  if (!/^[+\d ().-]{6,32}$/.test(driver.phone) || driver.phone.replace(/\D/g,'').length < 6) throw new Failure(422,'Kontrollér telefonnummeret.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(driver.email)) throw new Failure(422,'Kontrollér e-mailadressen.');
  const nameKey = (name:string) => name.replace(/\s+/gu,' ').toLocaleLowerCase('da-DK');
  if (nameKey(driver.signature) !== nameKey(driver.name)) throw new Failure(422,'Underskriften skal svare til førerens fulde navn.');
  return driver;
}

function serialize(row: DriveRow, now: string, detail = false) {
  return {
    id:row.id, vehicle:row.vehicle, plate:row.plate, km:row.km,
    firstRegistration:row.first_registration, productionMonth:row.production_month, modelYear:row.model_year,
    startAt:row.start_at,endAt:row.end_at,createdAt:row.created_at,endedAt:row.ended_at,submittedAt:row.submitted_at,
    retainUntil:row.retain_until,termsVersion:row.terms_version,
    status:row.status === 'pending' && row.end_at <= now ? 'expired' : row.status,
    ...(detail ? {
      drivers:row.driver_data ? JSON.parse(row.driver_data) : [],
      emailDelivery:row.mail_recipient && row.mail_accepted_at
        ? {recipient:row.mail_recipient,acceptedAt:row.mail_accepted_at} : null,
    } : {}),
  };
}

async function customer(path: 'open' | 'submit', request: Request, db: D1Database) {
  const data = await body(request);
  const hash = await digest(data.token);
  const now = new Date().toISOString();
  if (path === 'open') {
    const row = await db.prepare("SELECT vehicle,plate,start_at,end_at FROM aj_test_drives WHERE token_hash=? AND status='pending' AND end_at>?").bind(hash,now).first<DriveRow>();
    if (!row) unavailable();
    return json({drive:{vehicle:row.vehicle, plate:row.plate, startAt:row.start_at, endAt:row.end_at}});
  }
  if (data.accepted !== true || !Array.isArray(data.drivers) || data.drivers.length < 1 || data.drivers.length > 8) {
    throw new Failure(422,'Tilføj mellem én og otte førere og bekræft oplysningerne.');
  }
  const drivers = data.drivers.map(driverFields);
  // One conditional write covers both consumption and data capture across all requests.
  const saved = await db.prepare("UPDATE aj_test_drives SET status='submitted', token_hash=NULL, driver_data=?,submitted_at=? WHERE token_hash=? AND status='pending' AND end_at>?").bind(JSON.stringify(drivers),now,hash,now).run();
  if (!saved.meta.changes) unavailable();
  return json({ok:true});
}

function createFields(data:Fields, now:string) {
  const vehicle = field(data.vehicle,160,'bilens mærke og model');
  const plate = field(data.plate,20,'prøveskilt');
  const start = instant(data.startAt,'starttidspunktet'), end = instant(data.endAt,'sluttidspunktet');
  const duration = Date.parse(end) - Date.parse(start);
  if (end <= now || duration < 60000 || duration > 180 * 60000) throw new Failure(422,'Sluttidspunktet skal være fremtidigt, og prøvekørslen skal vare fra 1 minut til 3 timer.');
  const km = data.km === '' || data.km == null ? null : Number(data.km);
  if (km !== null && (!(typeof data.km === 'number' || typeof data.km === 'string' && /^\d+$/.test(data.km)) || !Number.isSafeInteger(km) || km < 0)) throw new Failure(422,'Kontrollér kilometerstanden.');
  const first = field(data.firstRegistration,10,'første registrering',true);
  const prod = field(data.productionMonth,7,'produktionsmåneden',true);
  const year = field(data.modelYear,4,'modelåret',true);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/;
  if (first && !month.test(first) && !validCalendarDate(first)) throw new Failure(422,'Kontrollér datoen for første registrering.');
  if (prod && !month.test(prod)) throw new Failure(422,'Kontrollér produktionsmåneden.');
  if (year && !/^\d{4}$/.test(year)) throw new Failure(422,'Kontrollér modelåret.');
  return {vehicle,plate,start,end,km,first,prod,year};
}

const MAIL_LEASE_MS = 2 * 60 * 1000;
// The provider remembers an idempotency key for 24 hours. An ambiguous attempt
// must never turn into a second delivery after that guarantee expires.
const MAIL_RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
const MAIL_UNLOCKED = '(mail_lease_until IS NULL OR mail_lease_until <= ?)';
const MAIL_NOT_CONFIGURED = 'Mailafsendelse fra AJ AUTO er ikke sat op. Kontakt paneladministratoren.';
type MailRow = Pick<DriveRow, 'end_at'|'status'|'mail_recipient'|'mail_accepted_at'> & {
  token_hash:string|null; mail_key:string|null; mail_first_attempt:string|null; mail_lease_until:string|null;
};

function mailAddress(value:unknown) {
  const raw = field(value,254,'kundens mailadresse');
  const parts = raw.split('@');
  const [local = '', host = ''] = parts;
  if (parts.length !== 2 || local.length > 64 || !/^[\p{L}\p{N}!#$%&'*+/=?^_`{|}~.-]+$/u.test(local)
      || local.startsWith('.') || local.endsWith('.') || local.includes('..')
      || !/^[\p{L}\p{N}.-]+$/u.test(host)) throw new Failure(422,'Kontrollér kundens mailadresse.');
  let domain:string;
  try { domain = new URL('https://' + host).hostname; }
  catch { throw new Failure(422,'Kontrollér kundens mailadresse.'); }
  if (!domain.includes('.') || !domain.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
      || local.length + domain.length + 1 > 254) throw new Failure(422,'Kontrollér kundens mailadresse.');
  return local+'@'+domain;
}

async function sendCaseEmail(db:D1Database, mailer:AjMailer|null, id:string, data:Fields) {
  const recipient = mailAddress(data.recipient);
  const token = typeof data.token === 'string' ? data.token : '';
  const hash = await digest(token);
  const key = 'aj-test-drive/'+id+'/'+hash;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const earliest = new Date(nowMs - MAIL_RETRY_WINDOW_MS).toISOString();
  const lease = new Date(nowMs + MAIL_LEASE_MS).toISOString();
  const read = () => db.prepare('SELECT status,token_hash,end_at,mail_key,mail_recipient,mail_first_attempt,mail_lease_until,mail_accepted_at FROM aj_test_drives WHERE id=?').bind(id).first<MailRow>();
  const inspect = (row:MailRow|null) => {
    if (!row) throw new Failure(404,'Køresedlen kunne ikke findes.');
    if (row.mail_key === key) {
      if (row.mail_recipient !== recipient) throw new Failure(409,'Dette link er knyttet til en anden mailadresse. Udsted et nyt link for at skifte modtager.');
      if (row.mail_accepted_at) return json({recipient,acceptedAt:row.mail_accepted_at});
    }
    if (row.token_hash !== hash || row.status !== 'pending' || row.end_at <= now) unavailable();
    if (row.mail_lease_until && row.mail_lease_until > now) throw new Failure(409,'Mailen er ved at blive sendt. Opdatér status om lidt.');
    if (row.mail_first_attempt && row.mail_first_attempt <= earliest) throw new Failure(409,'Den tidligere afsendelse kan ikke længere gentages sikkert. Kontrollér leveringen, før du eventuelt udsteder et nyt link.');
    return null;
  };
  const replay = inspect(await read());
  if (replay) return replay;
  if (!mailer) throw new Failure(503,MAIL_NOT_CONFIGURED);
  const claimed = await db.prepare(`UPDATE aj_test_drives SET mail_recipient=?,mail_key=?,mail_first_attempt=COALESCE(mail_first_attempt,?),mail_lease_until=?
    WHERE id=? AND token_hash=? AND status='pending' AND end_at>? AND mail_accepted_at IS NULL
      AND (mail_recipient IS NULL OR mail_recipient=?) AND (mail_first_attempt IS NULL OR mail_first_attempt>?) AND `+MAIL_UNLOCKED+
      ' RETURNING end_at').bind(recipient,key,now,lease,id,hash,now,recipient,earliest,now).first<{end_at:string}>();
  if (!claimed) {
    const saved = inspect(await read());
    if (saved) return saved;
    throw new Failure(409,'Køresedlen er ændret. Opdatér status og prøv igen.');
  }
  let result:Awaited<ReturnType<AjMailer>>;
  try { result = await mailer({caseId:id,token,recipient,endAt:claimed.end_at,idempotencyKey:key}); }
  catch { result = 'uncertain'; }
  if (result === 'accepted') {
    // The customer may already have submitted. The issuance key still identifies
    // this delivery even after submission consumes the customer token.
    const saved = await db.prepare('UPDATE aj_test_drives SET mail_accepted_at=COALESCE(mail_accepted_at,?),mail_lease_until=NULL WHERE id=? AND mail_key=? RETURNING mail_accepted_at')
      .bind(new Date().toISOString(),id,key).first<{mail_accepted_at:string}>();
    if (!saved) throw new Failure(409,'Mailudbyderen har modtaget mailen, men køresedlen er siden ændret. Opdatér status.');
    return json({recipient,acceptedAt:saved.mail_accepted_at});
  }
  await db.prepare('UPDATE aj_test_drives SET mail_lease_until=NULL WHERE id=? AND mail_key=? AND mail_lease_until=?').bind(id,key,lease).run();
  if (result === 'rate_limited') throw new Failure(429,'Mailudbyderen har midlertidigt begrænset afsendelsen. Prøv igen om lidt med samme link og mailadresse.');
  if (result === 'configuration') throw new Failure(503,'Mailudbyderen afviste AJ AUTOs afsender eller nøgle. Kontrollér afsenderopsætningen.');
  if (result === 'rejected') throw new Failure(422,'Mailudbyderen afviste mailen. Kontrollér kundens mailadresse. Udsted et nyt link, hvis adressen skal ændres.');
  throw new Failure(502,'Mailudbyderens svar kunne ikke bekræftes. Prøv igen med samme link og mailadresse for at tjekke afsendelsen.');
}

export async function purgeExpiredTestDrives(db: D1Database, now = new Date().toISOString()) {
  await db.prepare('DELETE FROM aj_test_drives WHERE retain_until<=?').bind(now).run();
}

async function staff(path:string, request:Request, db:D1Database, mailer:AjMailer|null) {
  const now = new Date().toISOString();
  await purgeExpiredTestDrives(db, now);
  if (path === 'cases' && request.method === 'GET') {
    const rows = await db.prepare('SELECT ' + LIST_COLUMNS + ' FROM aj_test_drives ORDER BY created_at DESC,id DESC').all<DriveRow>();
    return json({cases: rows.results.map(r => serialize(r,now))});
  }
  if (path === 'cases' && request.method === 'POST') {
    const f = createFields(await body(request),now);
    const token = newToken(), hash = await digest(token);
    const row = await db.prepare("INSERT INTO aj_test_drives (id,vehicle,plate,km,first_registration,production_month,model_year,start_at,end_at,created_at,retain_until,status,token_hash,terms_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending',?,?) RETURNING " + DETAIL_COLUMNS).bind(
      crypto.randomUUID(),f.vehicle,f.plate,f.km,f.first,f.prod,f.year,f.start,f.end,now,retainUntil(f.end),hash,TERMS_VERSION
    ).first<DriveRow>();
    if (!row) throw new Failure(500,'Køresedlen kunne ikke oprettes.');
    return json({case:serialize(row,now,true),token},201);
  }
  const match = /^cases\/([\da-f-]{36})(?:\/(reissue|close|revoke|send-email))?$/.exec(path);
  if (!match) throw new Failure(404,'Siden blev ikke fundet.');
  const id = match[1]!;
  const action = match[2];
  if (!action && request.method === 'GET') {
    const row = await db.prepare('SELECT ' + DETAIL_COLUMNS + ' FROM aj_test_drives WHERE id=?').bind(id).first<DriveRow>();
    if (!row) throw new Failure(404,'Køresedlen kunne ikke findes.');
    return json({case:serialize(row,now,true)});
  }
  if (!action || request.method !== 'POST') throw new Failure(405,'Metoden er ikke tilladt.');
  const data = await body(request);
  if (action === 'send-email') return sendCaseEmail(db,mailer,id,data);
  let row: DriveRow|null;
  let token: string|undefined;
  if (action === 'reissue') {
    token = newToken();
    row = await db.prepare("UPDATE aj_test_drives SET token_hash=?,mail_recipient=NULL,mail_key=NULL,mail_first_attempt=NULL,mail_lease_until=NULL,mail_accepted_at=NULL WHERE id=? AND status='pending' AND end_at>? AND "+MAIL_UNLOCKED+" RETURNING " + DETAIL_COLUMNS).bind(await digest(token),id,now,now).first<DriveRow>();
  } else if (action === 'revoke') {
    row = await db.prepare("UPDATE aj_test_drives SET status='revoked', token_hash=NULL WHERE id=? AND status='pending' AND "+MAIL_UNLOCKED+" RETURNING " + DETAIL_COLUMNS).bind(id,now).first<DriveRow>();
  } else {
    const ended = instant(data.endedAt,'det faktiske sluttidspunkt');
    if (ended > now) throw new Failure(422,'Det faktiske sluttidspunkt må ikke ligge i fremtiden.');
    row = await db.prepare("UPDATE aj_test_drives SET status='closed',ended_at=?,retain_until=? WHERE id=? AND status='submitted' AND start_at<=? AND substr(submitted_at,1,16)<=substr(?,1,16) RETURNING " + DETAIL_COLUMNS).bind(ended,retainUntil(ended),id,ended,ended).first<DriveRow>();
  }
  if (!row) throw new Failure(409,'Køresedlens status eller tidspunkt tillader ikke denne handling. Opdatér siden og prøv igen.');
  return json({case:serialize(row,now,true),...(token ? {token}:{})});
}

function failureResponse(error: unknown): Response {
  if (error instanceof Failure) return json({error: error.message}, error.status);
  return json({error: 'Køresedlen kunne ikke hentes eller gemmes. Prøv igen.'}, 500);
}

/** Mount only behind AJ AUTO's existing workshop-admin session and host guard. */
export async function handleTestDriveAdmin(path: string, request: Request, db: D1Database, mailer: AjMailer | null): Promise<Response> {
  try { return await staff(path, request, db, mailer); }
  catch (error) { return failureResponse(error); }
}

/** Public capability routes: one current invitation grants one submission for one car. */
export async function handleTestDriveCustomer(path: 'open' | 'submit', request: Request, db: D1Database): Promise<Response> {
  try {
    if (path !== 'open' && path !== 'submit') throw new Failure(404, 'Siden blev ikke fundet.');
    if (request.method !== 'POST') throw new Failure(405, 'Åbn formularen fra dit personlige link.');
    return await customer(path, request, db);
  } catch (error) { return failureResponse(error); }
}
