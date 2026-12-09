-- Workshop administration is independent of the staff and calendars shown to customers.
CREATE TABLE aj_workshop_admins (
  email TEXT PRIMARY KEY COLLATE NOCASE NOT NULL
);

-- A grant or revocation requires a fresh login. No-op retries do not end sessions.
CREATE TRIGGER aj_workshop_admin_granted AFTER INSERT ON aj_workshop_admins
BEGIN
  DELETE FROM aj_login_tokens WHERE email = NEW.email COLLATE NOCASE;
  DELETE FROM aj_sessions WHERE email = NEW.email COLLATE NOCASE;
END;

CREATE TRIGGER aj_workshop_admin_revoked AFTER DELETE ON aj_workshop_admins
BEGIN
  DELETE FROM aj_login_tokens WHERE email = OLD.email COLLATE NOCASE;
  DELETE FROM aj_sessions WHERE email = OLD.email COLLATE NOCASE;
END;
