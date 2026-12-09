-- Uploaded agreements are independent of operational powers and of staff roles.
CREATE TABLE signing_agreements (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  replaces_id TEXT REFERENCES signing_agreements(id) ON DELETE SET NULL,
  superseded_by TEXT,
  version INTEGER NOT NULL CHECK (version > 0),
  kind TEXT NOT NULL CHECK (kind IN ('contract','poa','nda')),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  recipient TEXT NOT NULL,
  title TEXT NOT NULL,
  requires_veyro INTEGER NOT NULL CHECK (requires_veyro IN (0,1)),
  status TEXT NOT NULL CHECK (status IN ('draft','awaiting_customer','awaiting_veyro','signed')),
  original_hash TEXT NOT NULL,
  prepared_hash TEXT NOT NULL,
  final_hash TEXT,
  valid_until TEXT,
  valid_before INTEGER,
  revoked_at INTEGER,
  revoked_by TEXT,
  snapshot_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  token_hash TEXT,
  expires_at INTEGER,
  UNIQUE(token_hash)
);
CREATE INDEX signing_customer ON signing_agreements(customer_id, created_at);
CREATE INDEX signing_recipient ON signing_agreements(recipient, status);
CREATE UNIQUE INDEX signing_sent_version ON signing_agreements(family_id,version) WHERE status <> 'draft';
CREATE TRIGGER signing_snapshot_locked BEFORE UPDATE OF family_id,version,kind,customer_id,
 customer_name,recipient,title,requires_veyro,valid_until,valid_before,original_hash,prepared_hash,snapshot_json,created_by,created_at ON signing_agreements
 BEGIN SELECT RAISE(ABORT,'agreement version is immutable'); END;
-- Retention may remove the previous version while a newer version is still in force.
CREATE TRIGGER signing_previous_version_locked BEFORE UPDATE OF replaces_id ON signing_agreements
 WHEN NOT (NEW.replaces_id IS NULL AND OLD.replaces_id IS NOT NULL
           AND NOT EXISTS(SELECT 1 FROM signing_agreements WHERE id=OLD.replaces_id))
 BEGIN SELECT RAISE(ABORT,'previous version is immutable'); END;
CREATE TRIGGER signing_status_transition BEFORE UPDATE OF status ON signing_agreements WHEN NOT (
  (OLD.status='draft' AND NEW.status='awaiting_customer') OR
  (OLD.status='awaiting_customer' AND NEW.status=CASE OLD.requires_veyro WHEN 1 THEN 'awaiting_veyro' ELSE 'signed' END) OR
  (OLD.status='awaiting_veyro' AND NEW.status='signed'))
 BEGIN SELECT RAISE(ABORT,'invalid agreement transition'); END;
CREATE TRIGGER signing_revocation_final BEFORE UPDATE OF revoked_at,revoked_by ON signing_agreements WHEN OLD.revoked_at IS NOT NULL
 BEGIN SELECT RAISE(ABORT,'revocation is final'); END;
CREATE TRIGGER signing_final_locked BEFORE UPDATE OF final_hash ON signing_agreements WHEN OLD.final_hash IS NOT NULL
 BEGIN SELECT RAISE(ABORT,'final PDF is immutable'); END;

-- Recheck the current pilot rules inside the same transaction that signs/sends.
-- getSettings splits pilot addresses on whitespace, commas and semicolons.
CREATE VIEW signing_poa_eligibility AS
WITH settings AS (
  SELECT coalesce((SELECT value FROM poa_settings WHERE key='require_veyro_acceptance'),'1') <> '0' requires_veyro,
    (SELECT value FROM poa_settings WHERE key='launched')='1' launched,
    replace(replace(replace(replace(replace(replace(replace(lower(coalesce((SELECT value FROM poa_settings WHERE key='pilot_emails'),'')),
       char(9),' '),char(10),' '),char(11),' '),char(12),' '),char(13),' '),',',' '),';',' ') emails
)
SELECT c.id customer_id,s.requires_veyro FROM customers c CROSS JOIN settings s
WHERE s.launched OR instr(' '||s.emails||' ',' '||lower(c.email)||' ')>0;

-- Separate chunks keep every D1 row within its size limit even for a multipage upload.
CREATE TABLE signing_blobs (
 agreement_id TEXT NOT NULL REFERENCES signing_agreements(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK (kind IN ('original','prepared','customer-pdf','veyro-pdf','customer-png','veyro-png')),
 idx INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(agreement_id,kind,idx)
);
CREATE TRIGGER signing_bytes_locked BEFORE UPDATE ON signing_blobs BEGIN SELECT RAISE(ABORT,'signed bytes are immutable'); END;
CREATE TABLE signing_evidence (
 agreement_id TEXT NOT NULL REFERENCES signing_agreements(id) ON DELETE CASCADE,
 party TEXT NOT NULL CHECK (party IN ('customer','veyro')), name TEXT NOT NULL, email TEXT NOT NULL,
 method TEXT NOT NULL, document_hash TEXT NOT NULL, result_hash TEXT NOT NULL, signed_at INTEGER NOT NULL,
 operation TEXT NOT NULL UNIQUE, PRIMARY KEY(agreement_id,party)
);
CREATE TRIGGER signing_evidence_locked BEFORE UPDATE ON signing_evidence BEGIN SELECT RAISE(ABORT,'signature is immutable'); END;
CREATE TABLE signing_otps (
 agreement_id TEXT NOT NULL REFERENCES signing_agreements(id) ON DELETE CASCADE,
 party TEXT NOT NULL, email TEXT NOT NULL, hash TEXT NOT NULL, salt TEXT NOT NULL,
 expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(agreement_id,party,email)
);
CREATE TABLE signing_mail (
 agreement_id TEXT NOT NULL REFERENCES signing_agreements(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK (kind IN ('invite','receipt')), sender TEXT NOT NULL,
 payload TEXT, encrypted INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
 next_at INTEGER NOT NULL DEFAULT 0, first_attempt_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(agreement_id,kind)
);
CREATE INDEX signing_mail_due ON signing_mail(status,next_at);
