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
