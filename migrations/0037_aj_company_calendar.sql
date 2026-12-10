-- The workshop can enable sharing for its commissioned mail domain. A fresh
-- installation has no shared calendar until its owner connects the domain.
CREATE TABLE aj_company_calendar (
  domain TEXT PRIMARY KEY NOT NULL CHECK(domain='ajauto-slagelse.dk'),
  linked_by TEXT NOT NULL,
  linked_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Maps existing workshop calendars with a different login to "Mine tider".
-- These addresses grant no workshop login, edit permission or private busy access.
CREATE TABLE aj_company_calendar_mailboxes (
  domain TEXT NOT NULL REFERENCES aj_company_calendar(domain) ON DELETE CASCADE,
  staff_id INTEGER PRIMARY KEY REFERENCES aj_staff(id) ON DELETE CASCADE,
  mailbox TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(instr(mailbox,'@')>1 AND substr(mailbox,instr(mailbox,'@')+1)=domain)
);
