import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { copenhagenInstants } from '../src/aj/store';

const migrations = new URL('../migrations/', import.meta.url);
const mailbox = 'employee@work.example';
const onAutumnSunday = minute => copenhagenInstants('2027-10-31', minute);
const [first, repeated] = onAutumnSunday(150); // The two local 02:30 instants, an hour apart in UTC.
const duration = 15 * 60;
let db;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.function('unixepoch', () => Date.UTC(2027, 0, 1) / 1000);
  for (const file of readdirSync(migrations).filter(file => file.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  db.exec(`
    INSERT INTO aj_staff(id,name,email,role,active) VALUES(1,'Anas','mechanic@example.test','staff',1);
    INSERT INTO aj_hours(staff_id,weekday,start_minute,end_minute) VALUES(1,7,0,600);
    UPDATE aj_services SET duration_minutes=15,active=1 WHERE id=1;
    UPDATE aj_settings SET booking_enabled=1,workshop_email='test@example.test' WHERE id=1;
  `);
});
afterEach(() => db.close());

function link() {
  db.prepare('INSERT INTO aj_calendar_links(staff_id,mailbox) VALUES(1,?)').run(mailbox);
}
function appointment(id,start) {
  db.prepare(`INSERT INTO webmail_calendar_events(owner,id,title,start_at,end_at,location,notes)
    VALUES(?,?,'Privat',?,?,'','')`).run(mailbox,id,start,start+duration);
}
function booking(id,start) {
  db.prepare(`INSERT INTO aj_bookings(id,service_id,service_name,staff_id,staff_name,start_at,end_at,local_date,
    local_weekday,local_start,local_end,name,email,phone,manage_token_hash,mutation_id)
    VALUES(?,1,'Test',1,'Anas',?,?,'2027-10-31',7,150,165,'Test','kunde@example.test','12345678',?,?)`)
    .run(id,start,start+duration,id,id);
}

it('guards stale workshop writes in the transaction and distinguishes the two autumn 02:30 instants', () => {
  link();
  appointment('p', first);
  expect(() => booking('same', first)).toThrow('AJ_BLOCKED');
  booking('other-hour', repeated);
  expect(() => db.prepare('UPDATE aj_bookings SET start_at=?,end_at=? WHERE id=?')
    .run(first,first+duration,'other-hour')).toThrow('AJ_BLOCKED');
  expect(db.prepare('SELECT start_at FROM aj_bookings').get().start_at).toBe(repeated);

  db.prepare('UPDATE webmail_calendar_events SET start_at=?,end_at=? WHERE id=?')
    .run(first+duration,first+2*duration,'p');
  booking('touching',first); // Ending exactly at the private start is permitted.
});

it('guards the inverse ordering and releases the time when a workshop booking is cancelled', () => {
  link();
  booking('customer-first',first);
  expect(() => appointment('late',first)).toThrow('AJ_CALENDAR_BUSY');
  appointment('other',repeated);
  expect(() => db.prepare('UPDATE webmail_calendar_events SET start_at=?,end_at=? WHERE id=?')
    .run(first,first+duration,'other')).toThrow('AJ_CALENDAR_BUSY');
  db.prepare('UPDATE aj_bookings SET status=? WHERE id=?').run('cancelled','customer-first');
  appointment('after-cancel',first);
});

it('declines pairing overlapping agendas, preserving both, and allows pairing after resolving the conflict', () => {
  appointment('private-first',first);
  booking('workshop-first',first);
  expect(() => link()).toThrow('AJ_PAIR_BUSY');
  expect(db.prepare('SELECT COUNT(*) AS n FROM aj_calendar_links').get().n).toBe(0);
  expect(db.prepare('SELECT COUNT(*) AS n FROM webmail_calendar_events').get().n).toBe(1);
  expect(db.prepare("SELECT COUNT(*) AS n FROM aj_bookings WHERE status='confirmed'").get().n).toBe(1);
  db.prepare('UPDATE aj_bookings SET start_at=?,end_at=? WHERE id=?')
    .run(repeated,repeated+duration,'workshop-first');
  link();
  expect(() => booking('collision',first)).toThrow('AJ_BLOCKED');
  db.prepare('DELETE FROM aj_calendar_links WHERE staff_id=1').run();
  booking('after-unlink',first);
});
