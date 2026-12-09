import { renderAgreementPdf, type AgreementPdfSignature, type AgreementPdfSnapshot } from './agreement-documents';
import { nowSec } from './crypto';

type Kind = 'nda' | 'poa';
export type Party = 'customer' | 'veyro';
export type NativeSelection = {
  id: string;
  invitation_id: string;
  session_hash: string;
  email: string;
  name: string;
  method: 'drawn' | 'uploaded';
};
export type NativeWidget = { base: string; selection: NativeSelection | null };

const sourceColumn = (kind: Kind) => (kind === 'poa' ? 'poa_id' : 'nda_version_id');

export async function nativeWidget(
  db: D1Database,
  kind: Kind,
  sourceId: number,
  hash: string | null,
  party: Party,
  session: string,
  email: string,
  preview?: string,
): Promise<NativeWidget | null> {
  if (!hash) return null;
  const id = await db
    .prepare(
      `SELECT id FROM agreement_native_invitations WHERE ${sourceColumn(kind)}=? AND source_hash=? AND sent_at IS NOT NULL AND superseded_at IS NULL`,
    )
    .bind(sourceId, hash)
    .first<string>('id');
  if (!id) return null;
  const selection = await db
    .prepare(
      `SELECT id,invitation_id,session_hash,email,name,method FROM agreement_native_signatures
    WHERE invitation_id=? AND party=? AND session_hash=? AND email=? AND confirmed_at IS NULL AND expires_at>?
      AND (? IS NULL OR id=?)`,
    )
    .bind(id, party, session, email, nowSec(), preview ?? null, preview ?? null)
    .first<NativeSelection>();
  return { base: `/underskriv/billede/${id}/${party}`, selection };
}

/** Recheck the version and the session's immutable preview *inside* the native approval mutation. */
export function nativeEvidenceGate(kind: Kind, id: number, hash: string, party: Party, selection?: NativeSelection | null) {
  const invite = `SELECT i.id FROM agreement_native_invitations i WHERE i.${sourceColumn(kind)}=? AND i.source_hash=? AND i.sent_at IS NOT NULL AND i.superseded_at IS NULL`;
  if (!selection) return { sql: ` AND NOT EXISTS (${invite})`, values: [id, hash] };
  return {
    sql: ` AND EXISTS (SELECT 1 FROM agreement_native_signatures x WHERE x.invitation_id IN (${invite} AND i.state != 'cancelled' AND (? != 'customer' OR i.expires_at > ?)) AND x.id=?
    AND x.session_hash=? AND x.email=? AND x.party=? AND x.confirmed_at IS NULL AND x.expires_at>?)`,
    values: [id, hash, party, nowSec(), selection.id, selection.session_hash, selection.email, party, nowSec()],
  };
}

// Must follow the conditional native UPDATE immediately in the same D1 batch.
export function confirmNativeEvidence(db: D1Database, selection: NativeSelection, now: number) {
  return db
    .prepare('UPDATE agreement_native_signatures SET confirmed_at=? WHERE id=? AND confirmed_at IS NULL AND changes()=1')
    .bind(now, selection.id);
}

export async function nativeSignedPdf(
  db: D1Database,
  kind: Kind,
  sourceId: number,
  hash: string | null,
  previewId?: string,
  customerOnly = false,
): Promise<Uint8Array | null> {
  if (!hash) return null;
  const source = await db
    .prepare(
      `SELECT i.id,i.display_json,o.pdf FROM agreement_native_invitations i JOIN agreement_native_originals o ON o.invitation_id=i.id
    WHERE i.${sourceColumn(kind)}=? AND i.source_hash=? AND i.sent_at IS NOT NULL AND i.superseded_at IS NULL`,
    )
    .bind(sourceId, hash)
    .first<{ id: string; display_json: string; pdf: ArrayBuffer }>();
  if (!source) return null;
  const rows = await db
    .prepare(
      `SELECT party,name,email,method,png,confirmed_at FROM agreement_native_signatures WHERE invitation_id=?
    AND (confirmed_at IS NOT NULL OR id=?) AND (?=0 OR party='customer') ORDER BY party`,
    )
    .bind(source.id, previewId ?? '', customerOnly ? 1 : 0)
    .all<{ party: Party; name: string; email: string; method: string; png: ArrayBuffer; confirmed_at: number | null }>();
  const signatures: AgreementPdfSignature[] = rows.results.map((row) => ({
    role: row.party,
    name: row.name,
    email: row.email,
    method:
      (kind === 'poa' && row.party === 'veyro'
        ? 'Medarbejderlogin og aktiv accept'
        : 'Verificeret login og engangskode på e-mail') +
      (row.method === 'drawn' ? ' · tegnet underskrift' : ' · uploadet underskriftsbillede'),
    signedAt: row.confirmed_at ? new Date(row.confirmed_at * 1000).toISOString() : null,
    image: new Uint8Array(row.png),
  }));
  return renderAgreementPdf(new Uint8Array(source.pdf), JSON.parse(source.display_json) as AgreementPdfSnapshot, signatures);
}
