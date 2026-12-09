-- Only a confirmed mailbox/staff pairing contributes personal time to availability.
-- The workshop worker selects timestamps only. Read-only calendar subscriptions are separate.
CREATE VIEW aj_staff_private_busy AS
SELECT l.staff_id, e.owner AS mailbox, e.id AS event_id, e.start_at, e.end_at
FROM aj_calendar_links l
JOIN aj_staff s ON s.id = l.staff_id AND s.active = 1
JOIN webmail_calendar_events e ON e.owner = l.mailbox;

CREATE VIEW aj_calendar_booking_conflicts AS
SELECT b.id AS booking_id, p.staff_id, p.mailbox, p.event_id
FROM aj_staff_private_busy p
JOIN aj_bookings b ON b.staff_id = p.staff_id AND b.status = 'confirmed'
  AND b.start_at < p.end_at AND b.end_at > p.start_at
WHERE b.end_at > unixepoch() AND p.end_at > unixepoch();

-- After-write guards see the new rows in the same D1 transaction. Raising ABORT
-- rolls back the booking and its notification batch even if a slot was just advertised.
CREATE TRIGGER aj_booking_private_time_insert AFTER INSERT ON aj_bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM aj_calendar_booking_conflicts WHERE booking_id = NEW.id
)
BEGIN SELECT RAISE(ABORT, 'AJ_BLOCKED'); END;

CREATE TRIGGER aj_booking_private_time_update AFTER UPDATE OF staff_id, start_at, end_at, status ON aj_bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM aj_calendar_booking_conflicts WHERE booking_id = NEW.id
)
BEGIN SELECT RAISE(ABORT, 'AJ_BLOCKED'); END;

CREATE TRIGGER aj_private_time_booking_insert AFTER INSERT ON webmail_calendar_events
WHEN EXISTS (
  SELECT 1 FROM aj_calendar_booking_conflicts WHERE mailbox = NEW.owner AND event_id = NEW.id
)
BEGIN SELECT RAISE(ABORT, 'AJ_CALENDAR_BUSY'); END;

CREATE TRIGGER aj_private_time_booking_update AFTER UPDATE OF owner, start_at, end_at ON webmail_calendar_events
WHEN EXISTS (
  SELECT 1 FROM aj_calendar_booking_conflicts WHERE mailbox = NEW.owner AND event_id = NEW.id
)
BEGIN SELECT RAISE(ABORT, 'AJ_CALENDAR_BUSY'); END;

CREATE TRIGGER aj_calendar_link_conflict_insert AFTER INSERT ON aj_calendar_links
WHEN EXISTS (
  SELECT 1 FROM aj_calendar_booking_conflicts WHERE staff_id = NEW.staff_id AND mailbox = NEW.mailbox
)
BEGIN SELECT RAISE(ABORT, 'AJ_PAIR_BUSY'); END;

CREATE TRIGGER aj_calendar_link_conflict_update AFTER UPDATE OF staff_id, mailbox ON aj_calendar_links
WHEN (OLD.staff_id <> NEW.staff_id OR OLD.mailbox <> NEW.mailbox) AND EXISTS (
  SELECT 1 FROM aj_calendar_booking_conflicts WHERE staff_id = NEW.staff_id AND mailbox = NEW.mailbox
)
BEGIN SELECT RAISE(ABORT, 'AJ_PAIR_BUSY'); END;
