-- AJ AUTO workshop admin and customer invitation data share this AJ-specific table.
CREATE TABLE aj_test_drives (
  id TEXT PRIMARY KEY NOT NULL,
  vehicle TEXT NOT NULL,
  plate TEXT NOT NULL,
  km INTEGER CHECK (km IS NULL OR km >= 0),
  first_registration TEXT NOT NULL,
  production_month TEXT NOT NULL,
  model_year TEXT NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  retain_until TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'submitted', 'closed', 'revoked')),
  token_hash TEXT,
  driver_data TEXT,
  submitted_at TEXT,
  ended_at TEXT,
  terms_version TEXT NOT NULL,
  mail_recipient TEXT,
  mail_key TEXT,
  mail_first_attempt TEXT,
  mail_lease_until TEXT,
  mail_accepted_at TEXT
);

CREATE UNIQUE INDEX aj_test_drives_token ON aj_test_drives(token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX aj_test_drives_retention ON aj_test_drives(retain_until);
CREATE INDEX aj_test_drives_created ON aj_test_drives(created_at);
