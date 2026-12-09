-- The mail Worker and workshop share one D1 database. Either deployment may create
-- the original personal calendar first. Its historical webmail migration is idempotent.
CREATE TABLE IF NOT EXISTS webmail_calendar_events (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL CHECK (end_at > start_at),
  location TEXT NOT NULL,
  notes TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (owner, id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS webmail_calendar_start ON webmail_calendar_events (owner,start_at);
CREATE INDEX IF NOT EXISTS aj_workshop_calendar_start ON aj_bookings (start_at) WHERE status = 'confirmed';

-- A read-only subscription is tied to the current secret of a single mechanic.
CREATE TABLE aj_calendar_subscriptions (
  mailbox TEXT NOT NULL COLLATE NOCASE,
  staff_id INTEGER NOT NULL REFERENCES aj_staff(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  PRIMARY KEY(mailbox,staff_id)
) WITHOUT ROWID;
CREATE INDEX aj_calendar_subscriptions_staff ON aj_calendar_subscriptions(staff_id);
CREATE INDEX aj_calendar_feed_history ON aj_bookings(staff_id,start_at DESC);

-- Bidirectional availability requires a separate workshop-issued, mailbox-bound invitation.
CREATE TABLE aj_calendar_pairing_tickets (
  staff_id INTEGER PRIMARY KEY REFERENCES aj_staff(id) ON DELETE CASCADE,
  mailbox TEXT NOT NULL COLLATE NOCASE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE aj_calendar_links (
  staff_id INTEGER PRIMARY KEY REFERENCES aj_staff(id) ON DELETE CASCADE,
  mailbox TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pairing_hash TEXT
);
CREATE TRIGGER aj_calendar_revoke_staff AFTER UPDATE OF active,email ON aj_staff
WHEN OLD.email IS NOT NEW.email OR NEW.active=0
BEGIN
  DELETE FROM aj_calendar_pairing_tickets WHERE staff_id=NEW.id;
  DELETE FROM aj_calendar_links WHERE staff_id=NEW.id;
  DELETE FROM aj_calendar_subscriptions WHERE staff_id=NEW.id;
END;
CREATE TRIGGER aj_calendar_revoke_feed AFTER UPDATE OF calendar_token_hash ON aj_staff
WHEN OLD.calendar_token_hash IS NOT NEW.calendar_token_hash
BEGIN
  DELETE FROM aj_calendar_subscriptions WHERE staff_id=NEW.id;
END;
