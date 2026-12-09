import { publicAjOrigin } from '../../src/aj/hosts';
import type { AjUser } from '../../src/aj/types';
import { sha256Hex } from '../../src/lib/crypto';
import { calendarSubscribePath, calendarPairPath } from './routes';

type ConnectionKind = 'pairing' | 'subscription';
export interface CalendarConnection { staffId: number; name: string; kind: ConnectionKind }
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const ok = () => Response.json({ ok: true });
const error = (text: string, status = 400) => Response.json({ error: text }, { status });

export function databaseErrorText(error: unknown): string {
  return error instanceof Error ? error.message + (error.cause instanceof Error ? ' ' + error.cause.message : '') : '';
}

export async function listConnections(db: D1Database, email: string): Promise<CalendarConnection[]> {
  try {
    const rows = await db.prepare(`SELECT s.id AS staffId, s.name, 'pairing' AS kind
      FROM aj_calendar_links l JOIN aj_staff s ON s.id=l.staff_id AND s.active=1 WHERE l.mailbox=?
      UNION ALL SELECT s.id, s.name, 'subscription'
      FROM aj_calendar_subscriptions f JOIN aj_staff s ON s.id=f.staff_id AND s.active=1 AND s.calendar_token_hash=f.token_hash
      WHERE f.mailbox=? ORDER BY name, kind`).bind(email, email).all<CalendarConnection>();
    return rows.results;
  } catch (problem) {
    // Calendar reads keep working while the independent workshop migration rolls out.
    if (/no such table: (?:main\.)?aj_calendar_(?:links|subscriptions)\b/i.test(databaseErrorText(problem))) return [];
    throw problem;
  }
}

/** Only original, exact AJ feed URLs. The service never fetches a user-supplied address. */
function feedToken(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 256) return null;
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (url.protocol !== 'https:' || !publicAjOrigin(url.hostname) || url.username || url.password || url.port || url.href !== input ||
      url.pathname !== '/api/calendar.ics' || input.includes('#')) return null;
  return /^\?token=([A-Za-z0-9_-]{43})$/.exec(url.search)?.[1] ?? null;
}

async function subscribe(db: D1Database, email: string, input: unknown) {
  const token = feedToken(input);
  if (!token) return error('Indsæt hele kalenderlinket fra AJ Autos værksted.');
  const hash = await sha256Hex(token);
  // Match and store the hash in the same statement so an expired link cannot be reactivated.
  const row = await db.prepare(`INSERT INTO aj_calendar_subscriptions(mailbox,staff_id,token_hash)
    SELECT ?, id, calendar_token_hash FROM aj_staff WHERE active=1 AND calendar_token_hash=?
    ON CONFLICT(mailbox,staff_id) DO UPDATE SET token_hash=excluded.token_hash RETURNING staff_id`)
    .bind(email, hash).first();
  return row ? ok() : error('Kalenderlinket er ugyldigt eller er blevet erstattet.', 404);
}

async function pair(db: D1Database, email: string, token: unknown) {
  if (typeof token !== 'string' || !tokenFormat.test(token)) return error('Kalenderinvitationen er ugyldig.', 400);
  const ready = await db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='aj_calendar_link_conflict_insert'").first();
  if (!ready) return error('Kalenderkoblingen opdateres. Prøv igen om lidt.', 503);
  const hash = await sha256Hex(token);
  // The ticket authorises exactly one named mailbox and one active employee. One transaction
  // redeems it and consumes it. Reassignment always requires disconnecting the prior link.
  const [issued, , current, ticket] = await db.batch([
    db.prepare(`INSERT INTO aj_calendar_links(staff_id,mailbox,pairing_hash)
      SELECT t.staff_id,t.mailbox,t.token_hash FROM aj_calendar_pairing_tickets t JOIN aj_staff s ON s.id=t.staff_id AND s.active=1
      WHERE t.token_hash=? AND t.mailbox=? AND t.expires_at>unixepoch()
        AND NOT EXISTS (SELECT 1 FROM aj_calendar_links l WHERE (l.mailbox=t.mailbox AND l.staff_id<>t.staff_id)
          OR (l.staff_id=t.staff_id AND l.mailbox<>t.mailbox))
      ON CONFLICT(staff_id) DO UPDATE SET pairing_hash=excluded.pairing_hash WHERE aj_calendar_links.mailbox=excluded.mailbox`)
      .bind(hash, email),
    db.prepare(`DELETE FROM aj_calendar_pairing_tickets WHERE token_hash=? AND mailbox=? AND
      EXISTS (SELECT 1 FROM aj_calendar_links WHERE mailbox=? AND pairing_hash=?)`).bind(hash, email, email, hash),
    db.prepare('SELECT 1 FROM aj_calendar_links WHERE mailbox=? AND pairing_hash=?').bind(email, hash),
    db.prepare(`SELECT 1 FROM aj_calendar_pairing_tickets t JOIN aj_staff s ON s.id=t.staff_id AND s.active=1
      WHERE t.token_hash=? AND t.mailbox=? AND t.expires_at>unixepoch()`).bind(hash, email),
  ]);
  if (issued!.meta.changes || current!.results.length) return ok();
  if (ticket!.results.length) return error('Postkassen eller medarbejderen har allerede en kobling. Afbryd den først.', 409);
  return error('Åbn invitationen i den valgte postkasse, eller opret en ny invitation i værkstedet.', 403);
}

export async function changeConnection(db: D1Database, email: string, path: string, input: Record<string, unknown>) {
  if (path === calendarSubscribePath) return subscribe(db, email, input.url);
  if (path === calendarPairPath) return pair(db, email, input.token);
  const { staffId, kind } = input;
  if (typeof staffId !== 'number' || !Number.isSafeInteger(staffId) || staffId < 1 || (kind !== 'subscription' && kind !== 'pairing')) {
    return error('Vælg en kalenderkobling.');
  }
  if (kind === 'subscription') {
    await db.prepare('DELETE FROM aj_calendar_subscriptions WHERE mailbox=? AND staff_id=?').bind(email, staffId).run();
  } else {
    await db.batch([
      db.prepare('DELETE FROM aj_calendar_pairing_tickets WHERE mailbox=? AND staff_id=?').bind(email, staffId),
      db.prepare('DELETE FROM aj_calendar_links WHERE mailbox=? AND staff_id=?').bind(email, staffId),
    ]);
  }
  return ok();
}

export function appointmentScope(member: AjUser | null, connections: CalendarConnection[]) {
  if (member && member.role !== 'staff' && !connections.length) return { sql: '', args: [] };
  const full = new Set<number>();
  if (member?.staffId && (member.role === 'staff' || !connections.length)) full.add(member.staffId);
  for (const link of connections) if (link.kind === 'pairing') full.add(link.staffId);
  const args = [...full];
  const restrictions: string[] = [];
  if (full.size) restrictions.push(`staff_id IN (${args.map(() => '?').join(',')})`);
  // Subscribers see only the history and employees included by the original published ICS.
  // Use one indexed lookup per connected employee, never a repeated lookup per appointment.
  for (const link of connections) {
    if (link.kind !== 'subscription' || full.has(link.staffId)) continue;
    restrictions.push(`(end_at>unixepoch()-2592000 AND id IN (SELECT id FROM aj_bookings
      WHERE staff_id=? ORDER BY start_at DESC LIMIT 1000))`);
    args.push(link.staffId);
  }
  return restrictions.length ? { sql: ` AND (${restrictions.join(' OR ')})`, args } : null;
}
