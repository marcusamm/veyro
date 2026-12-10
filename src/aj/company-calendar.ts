import { normalizeEmail } from '../lib/db';
import { AjError } from './types';

// The website's verified mail domain. A website alias is not a mail tenant.
export const AJ_CALENDAR_DOMAIN = 'ajauto-slagelse.dk';

function companyMailbox(value: unknown) {
  const email = normalizeEmail(value);
  return email?.split('@')[1] === AJ_CALENDAR_DOMAIN ? email : null;
}

/** Call with the authenticated mailbox. This grants access only to booking data. */
export async function getCompanyCalendarMembership(db: D1Database, verifiedMailbox: string) {
  const email = companyMailbox(verifiedMailbox);
  if (!email) return null;
  try {
    return await db
      .prepare(
        `WITH matches AS (
      SELECT id, active, 1 AS priority FROM aj_staff WHERE email=?1 COLLATE NOCASE
      UNION ALL SELECT s.id,s.active,2 FROM aj_calendar_links l JOIN aj_staff s ON s.id=l.staff_id WHERE l.mailbox=?1
      UNION ALL SELECT s.id,s.active,3 FROM aj_company_calendar_mailboxes m JOIN aj_staff s ON s.id=m.staff_id WHERE m.mailbox=?1
    ), employee AS (SELECT id,active FROM matches ORDER BY priority LIMIT 1)
    SELECT c.domain,employee.id AS staffId FROM aj_company_calendar c LEFT JOIN employee ON 1=1
    WHERE c.domain=?2 AND coalesce(employee.active,1)=1`,
      )
      .bind(email, AJ_CALENDAR_DOMAIN)
      .first<{ domain: string; staffId: number | null }>();
  } catch (error) {
    // The independently deployed calendar service still serves existing accounts
    // while the website is applying the new tables.
    const msg = error instanceof Error ? error.message + ' ' + String(error.cause ?? '') : '';
    if (/no such table: (?:main\.)?aj_(?:company_calendar(?:_mailboxes)?|calendar_links)\b/i.test(msg)) return null;
    throw error;
  }
}

interface StaffMailbox {
  staffId: number;
  name: string;
  email: string;
  pairing: string | null;
  assignment: string | null;
}

function suggestedAddress(person: StaffMailbox) {
  switch (person.name.trim().toLowerCase()) {
    case 'anas milad jarada':
      return 'anas@' + AJ_CALENDAR_DOMAIN;
    case 'milad jarada':
    case 'milad jarda':
      return 'milad@' + AJ_CALENDAR_DOMAIN;
    default:
      return '';
  }
}

async function staffMailboxes(db: D1Database) {
  return (
    await db
      .prepare(
        `SELECT s.id AS staffId,s.name,s.email,l.mailbox AS pairing,m.mailbox AS assignment
    FROM aj_staff s LEFT JOIN aj_calendar_links l ON l.staff_id=s.id
    LEFT JOIN aj_company_calendar_mailboxes m ON m.staff_id=s.id WHERE s.active=1 ORDER BY s.name`,
      )
      .all<StaffMailbox>()
  ).results;
}

export async function getCompanyCalendarSettings(db: D1Database, manage: boolean) {
  const linked = !!(await db.prepare('SELECT 1 FROM aj_company_calendar WHERE domain=?').bind(AJ_CALENDAR_DOMAIN).first());
  if (!manage) return { domain: AJ_CALENDAR_DOMAIN, linked };
  const staff = await staffMailboxes(db);
  const employees = staff.map((person) => {
    const knownMailbox = companyMailbox(person.email) || companyMailbox(person.pairing);
    let mailbox = knownMailbox || person.assignment || '';
    // A suggested address becomes an assignment only when the owner submits it.
    if (!linked && !mailbox) {
      const proposed = suggestedAddress(person);
      if (
        proposed &&
        !staff.some(
          (other) =>
            other.staffId !== person.staffId &&
            [companyMailbox(other.email), companyMailbox(other.pairing), suggestedAddress(other)].includes(proposed),
        )
      )
        mailbox = proposed;
    }
    return { staffId: person.staffId, name: person.name, mailbox, fixed: !!knownMailbox };
  });
  return { domain: AJ_CALENDAR_DOMAIN, linked, employees };
}

export async function setCompanyCalendar(db: D1Database, actor: string, data: Record<string, unknown>) {
  if (
    typeof data.domain !== 'string' ||
    data.domain.trim().toLowerCase() !== AJ_CALENDAR_DOMAIN ||
    typeof data.linked !== 'boolean'
  ) {
    throw new AjError('Vælg AJ Autos maildomæne.');
  }
  if (!data.linked) {
    await db.prepare('DELETE FROM aj_company_calendar WHERE domain=?').bind(AJ_CALENDAR_DOMAIN).run();
    return;
  }
  const statements = [
    db
      .prepare('INSERT INTO aj_company_calendar(domain,linked_by) VALUES(?,?) ON CONFLICT(domain) DO NOTHING')
      .bind(AJ_CALENDAR_DOMAIN, actor),
  ];
  if (data.assignments !== undefined) {
    if (!Array.isArray(data.assignments) || data.assignments.length > 50)
      throw new AjError('Kontrollér medarbejdernes postkasser.');
    const staff = await staffMailboxes(db);
    const mailboxes = new Set<string>();
    const calendars = new Set<number>();
    statements.push(
      db.prepare('DELETE FROM aj_company_calendar_mailboxes WHERE staff_id IN (SELECT id FROM aj_staff WHERE active=1)'),
    );
    for (const assignment of data.assignments) {
      const email = companyMailbox(assignment?.mailbox);
      const person = staff.find((row) => row.staffId === assignment?.staffId);
      if (!email || !person || calendars.has(person.staffId) || mailboxes.has(email)) {
        throw new AjError('Vælg en unik virksomhedspostkasse for hver medarbejder.');
      }
      if (
        [person.email, person.pairing].some(companyMailbox) ||
        staff.some((other) => other.staffId !== person.staffId && (other.email === email || other.pairing === email))
      ) {
        throw new AjError('Postkassen er allerede tilknyttet et medarbejderlogin eller en personlig kalender.');
      }
      calendars.add(person.staffId);
      mailboxes.add(email);
      statements.push(
        db
          .prepare('INSERT INTO aj_company_calendar_mailboxes(domain,staff_id,mailbox) VALUES(?,?,?)')
          .bind(AJ_CALENDAR_DOMAIN, person.staffId, email),
      );
    }
  }
  try {
    await db.batch(statements);
  } catch (err) {
    const msg = err instanceof Error ? err.message + ' ' + String(err.cause ?? '') : '';
    if (/UNIQUE constraint failed: aj_company_calendar_mailboxes/.test(msg))
      throw new AjError('Denne postkasse er allerede registreret på en anden medarbejder.', 409);
    throw err;
  }
}
