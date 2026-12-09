-- A guest identity is limited to one agreement. Mail links are consumed by POST.
CREATE TABLE agreement_signing_access (
  token_hash TEXT PRIMARY KEY,
  agreement_id TEXT NOT NULL REFERENCES signing_agreements(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('login', 'session')),
  expires_at INTEGER NOT NULL
);
CREATE INDEX agreement_signing_access_expiry ON agreement_signing_access(expires_at);

-- A confirmation can only apply the exact name, image and document just previewed.
CREATE TABLE agreement_signing_previews (
  id TEXT PRIMARY KEY,
  agreement_id TEXT NOT NULL REFERENCES signing_agreements(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  party TEXT NOT NULL CHECK (party IN ('customer', 'veyro')),
  name TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('drawn', 'uploaded')),
  png BLOB NOT NULL,
  document_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (agreement_id, session_hash, party)
);
CREATE INDEX agreement_signing_previews_expiry ON agreement_signing_previews(expires_at);
