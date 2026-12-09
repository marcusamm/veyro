-- Delivery and preview metadata belong to the existing native document version.
CREATE TABLE agreement_native_invitations (
  id TEXT PRIMARY KEY,
  poa_id INTEGER REFERENCES poas(id) ON DELETE CASCADE,
  nda_version_id INTEGER REFERENCES nda_versions(id) ON DELETE CASCADE,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  source_form TEXT NOT NULL, source_snapshot TEXT NOT NULL, source_hash TEXT NOT NULL,
  display_json TEXT NOT NULL, preview_hash TEXT NOT NULL, preview_pdf BLOB NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','queued','sent','review','cancelled')),
  sent_at INTEGER, expires_at INTEGER, superseded_at INTEGER,
  CHECK ((poa_id IS NULL) <> (nda_version_id IS NULL))
);
CREATE INDEX native_agreement_poa ON agreement_native_invitations(poa_id, sent_at);
CREATE INDEX native_agreement_nda ON agreement_native_invitations(nda_version_id, sent_at);
CREATE UNIQUE INDEX native_agreement_poa_invited ON agreement_native_invitations(poa_id) WHERE sent_at IS NOT NULL AND superseded_at IS NULL;
CREATE UNIQUE INDEX native_agreement_nda_invited ON agreement_native_invitations(nda_version_id) WHERE sent_at IS NOT NULL AND superseded_at IS NULL;

-- Only an eligible, freshly reviewed draft can replace a prior invitation.
CREATE TRIGGER native_agreement_reissue BEFORE UPDATE OF sent_at ON agreement_native_invitations
WHEN OLD.sent_at IS NULL AND NEW.sent_at IS NOT NULL BEGIN
  UPDATE agreement_native_invitations SET superseded_at=NEW.sent_at
    WHERE (poa_id=NEW.poa_id OR nda_version_id=NEW.nda_version_id)
      AND sent_at IS NOT NULL AND superseded_at IS NULL
      AND (expires_at<=NEW.sent_at OR source_form<>NEW.source_form OR state='cancelled'
        OR (json_extract(display_json,'$.requiresVeyro')=0 AND json_extract(NEW.display_json,'$.requiresVeyro')=1)
        OR EXISTS(SELECT 1 FROM nda_versions WHERE id=NEW.nda_version_id AND state='draft'));
END;
