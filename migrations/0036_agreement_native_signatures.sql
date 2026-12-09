CREATE TABLE agreement_native_originals (
  invitation_id TEXT PRIMARY KEY REFERENCES agreement_native_invitations(id) ON DELETE CASCADE,
  pdf BLOB NOT NULL
);

CREATE TABLE agreement_native_signatures (
  id TEXT PRIMARY KEY,
  invitation_id TEXT NOT NULL REFERENCES agreement_native_invitations(id) ON DELETE CASCADE,
  party TEXT NOT NULL CHECK (party IN ('customer','veyro')),
  session_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('drawn','uploaded')),
  png BLOB NOT NULL,
  expires_at INTEGER NOT NULL,
  confirmed_at INTEGER
);
CREATE UNIQUE INDEX native_signature_confirmed ON agreement_native_signatures(invitation_id,party) WHERE confirmed_at IS NOT NULL;
CREATE UNIQUE INDEX native_signature_preview ON agreement_native_signatures(invitation_id,party,session_hash) WHERE confirmed_at IS NULL;
CREATE INDEX native_signature_expiry ON agreement_native_signatures(expires_at) WHERE confirmed_at IS NULL;
CREATE TRIGGER native_signature_immutable BEFORE UPDATE ON agreement_native_signatures
WHEN OLD.confirmed_at IS NOT NULL BEGIN SELECT RAISE(ABORT,'Den godkendte underskrift er låst'); END;
