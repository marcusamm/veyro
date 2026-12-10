import { appointmentScope, listConnections, changeConnection, databaseErrorText } from './connections';
import { workshopUser } from '../../src/aj/workshop-access';
import { getCompanyCalendarMembership } from '../../src/aj/company-calendar';
import { normalizeEmail } from '../../src/lib/db';
import { calendarListPath, calendarSavePath, calendarDeletePath, calendarId, calendarConnectionWrites } from './routes';

const day = 86400;
const longestEvent = 366 * day;
const maxRows = 500;
const columns = 'id, title, start_at AS start, end_at AS end, location, notes, version';
interface CalendarEvent {
  id: string; title: string; start: number; end: number; location: string; notes: string; version: number;
}
class InvalidCalendarData extends Error { }

function instant(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= -2208988800 && value <= 7258118400;
}
function versionNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function field(value: unknown, limit: number, multiline = false): string {
  if (typeof value !== 'string' || value.length > limit || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || (!multiline && /[\t\r\n]/.test(value))) {
    throw new InvalidCalendarData('Kontrollér teksten i aftalen.');
  }
  return value.trim();
}
async function loadCalendar(db: D1Database, email: string, url: URL) {
  const bounds = ['from', 'to'].map(key => {
    const values = url.searchParams.getAll(key);
    return values.length === 1 && /^-?\d{1,10}$/.test(values[0]!) ? Number(values[0]) : NaN;
  });
  const [from, to] = bounds;
  if (!instant(from) || !instant(to) || to <= from || to - from > 62 * day) throw new InvalidCalendarData('Vælg en periode på højst 62 dage.');
  const scopes = url.searchParams.getAll('scope');
  if (scopes.length > 1 || (scopes.length && scopes[0] !== 'mine' && scopes[0] !== 'all')) {
    throw new InvalidCalendarData('Vælg Mine tider eller Alles tider.');
  }
  const requestedScope = scopes[0] === 'mine' ? 'mine' : 'all';
  const [personal, member, connections, company] = await Promise.all([
    db.prepare(`SELECT ${columns}, 'personal' AS source FROM webmail_calendar_events
      WHERE owner=? AND start_at>=? AND start_at<? AND end_at>? ORDER BY start_at,id LIMIT ?`).bind(email, from - longestEvent, to, from, maxRows + 1).all<CalendarEvent>(),
    workshopUser(db, email),
    listConnections(db, email),
    getCompanyCalendarMembership(db, email),
  ]);
  const events = personal.results;
  const existingAccess = appointmentScope(member, connections);
  const companyCalendar = company ? { name: 'AJ Auto', domain: company.domain, scope: requestedScope } : null;
  // Only service, mechanic and times are shared through the domain. Customer names retain
  // their personal/workshop scope. The original, token-bound ICS subscriptions keep their own limits.
  const bookingScope = company
    ? requestedScope === 'all' ? {sql:'1',args:[]} : {sql:'staff_id=?', args:[company.staffId]}
    : existingAccess;
  if (bookingScope) {
    const showCustomer = company ? existingAccess ?? {sql:'0', args:[]} : {sql:'1', args:[]};
    const workshop = await db.prepare(`SELECT 'aj:' || id AS id, 'aj' AS source,
      CASE WHEN ${showCustomer.sql} THEN service_name || ' · ' || name ELSE service_name END AS title,
      start_at AS start, end_at AS end, 'AJ Auto' AS location, staff_name AS notes, staff_name AS staffName, version FROM aj_bookings
      WHERE status='confirmed' AND start_at>=? AND start_at<? AND end_at>? AND ${bookingScope.sql}
      ORDER BY start_at,id LIMIT ?`).bind(...showCustomer.args, from - 2 * day, to, from, ...bookingScope.args, maxRows + 1).all<CalendarEvent>();
    events.push(...workshop.results);
  }
  events.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  return { events: events.slice(0, maxRows), workshop: !!bookingScope, companyCalendar, connections, truncated: events.length > maxRows };
}
function eventData(input: Record<string, unknown>): CalendarEvent {
  const { id, start, end, version } = input;
  const title = field(input.title, 160);
  if (typeof id !== 'string' || !calendarId.test(id) || !title || !instant(start) || !instant(end) || end <= start || end - start > longestEvent || !versionNumber(version)) {
    throw new InvalidCalendarData('Kontrollér titel og tidspunkt for aftalen.');
  }
  return { id, title, start, end, version, location: field(input.location ?? '', 240), notes: field(input.notes ?? '', 2000, true) };
}
const conflict = () => Response.json({ error: 'Aftalen er blevet ændret. Hent kalenderen igen.' }, { status: 409 });
async function save(db: D1Database, email: string, event: CalendarEvent) {
  const { id, title, start, end, location, notes, version } = event;
  const write = version === 0
    ? db.prepare('INSERT INTO webmail_calendar_events(owner,id,title,start_at,end_at,location,notes) VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,id) DO NOTHING')
      .bind(email, id, title, start, end, location, notes)
    : db.prepare('UPDATE webmail_calendar_events SET title=?, start_at=?, end_at=?, location=?, notes=?, version=version+1 WHERE owner=? AND id=? AND version=?')
      .bind(title, start, end, location, notes, email, id, version);
  const result = await write.run();
  if (!result.meta.changes) {
    // A client may retry after the first response was lost. Recognise the same committed mutation.
    const equal = await db.prepare(`SELECT 1 FROM webmail_calendar_events WHERE owner=? AND id=? AND version=?
      AND title=? AND start_at=? AND end_at=? AND location=? AND notes=?`).bind(email, id, version + 1, title, start, end, location, notes).first();
    if (!equal) return conflict();
  }
  return Response.json({ ok: true });
}
async function remove(db: D1Database, email: string, id: string, version: unknown) {
  if (!versionNumber(version) || version === 0) throw new InvalidCalendarData('Hent aftalen igen.');
  const result = await db.prepare('DELETE FROM webmail_calendar_events WHERE owner=? AND id=? AND version=?').bind(email, id, version).run();
  if (!result.meta.changes && await db.prepare('SELECT 1 FROM webmail_calendar_events WHERE owner=? AND id=?').bind(email, id).first()) return conflict();
  return Response.json({ ok: true });
}
export async function handleCalendar(request: Request, db: D1Database): Promise<Response> {
  // Only service-binding callers can invoke this handler. The gateway supplies a verified mailbox.
  const email = normalizeEmail(request.headers.get('X-Veyro-Mailbox'));
  if (!email) return Response.json({ error: 'Log ind igen.' }, { status: 401 });
  const url = new URL(request.url);
  try {
    if (url.pathname === calendarListPath && request.method === 'GET') return Response.json(await loadCalendar(db, email, url));
    const deletion = calendarDeletePath.exec(url.pathname);
    if ((url.pathname !== calendarSavePath && !deletion && !calendarConnectionWrites.has(url.pathname)) || request.method !== 'POST') return Response.json({ error: 'Ukendt kalenderhandling.' }, { status: 404 });
    const input = await request.json<Record<string, unknown>>().catch(() => null);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InvalidCalendarData('Aftalen kunne ikke læses.');
    if (calendarConnectionWrites.has(url.pathname)) return await changeConnection(db, email, url.pathname, input);
    return deletion ? await remove(db, email, deletion[1]!, input.version) : await save(db, email, eventData(input));
  } catch (error) {
    const databaseError = databaseErrorText(error);
    if (/\bAJ_CALENDAR_BUSY\b/.test(databaseError)) return Response.json({ error: 'Medarbejderen er optaget i værkstedet på det tidspunkt.', code: 'workshop_conflict' }, { status: 409 });
    if (/\bAJ_PAIR_BUSY\b/.test(databaseError)) return Response.json({ error: 'En personlig aftale overlapper en værkstedstid. Flyt en af tiderne, og prøv igen.', code: 'pairing_conflict' }, { status: 409 });
    if (error instanceof InvalidCalendarData) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ error: 'Kalenderen er midlertidigt utilgængelig.' }, { status: 503 });
  }
}
