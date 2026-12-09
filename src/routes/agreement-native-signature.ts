import { Hono, type Context } from 'hono';
import type { AppEnv } from '../env';
import { nativeSignedPdf, nativeWidget, type Party } from '../lib/agreement-native-evidence';
import { readSignatureUpload } from '../lib/agreement-signature-image';
import { nativeById, sourceLocation } from '../lib/agreement-sources';
import type { AgreementPdfSnapshot } from '../lib/agreement-documents';
import { getCustomerByEmail } from '../lib/db';
import { nowSec } from '../lib/crypto';
import { isAdmin } from '../lib/session';
import { canSignForVeyro } from '../lib/nda';
import { canIssue, getPoa, getSettings, todayDk } from '../lib/poa';
import { pdfResponse } from '../lib/nda-docs';
import { render } from '../render';
import { errorPage } from '../views/pages';
import { signatureInput } from '../views/agreement-signing';

const router = new Hono<AppEnv>();
const missing = (c: Context<AppEnv>) => c.text('Denne dokumentversion kan ikke underskrives her.', 404);
async function signingTarget(c: Context<AppEnv>) {
  const session = c.get('session'),
    party = c.req.param('party') as Party;
  if (!session || (party !== 'veyro' && party !== 'customer')) return null;
  const db = c.env.DB,
    inv = await nativeById(db, c.req.param('id')!);
  if (!inv?.sent_at || inv.superseded_at || inv.state === 'cancelled') return null;
  const customer = party === 'customer';
  if (
    customer &&
    (session.email !== inv.recipient ||
      (await getCustomerByEmail(db, session.email))?.id !== inv.customer_id ||
      !inv.expires_at ||
      inv.expires_at <= nowSec())
  )
    return null;
  if (!customer && !isAdmin(c.env, session.email)) return null;
  let signerName = '';
  const kind = inv.poa_id === null ? 'nda' : 'poa';
  const sourceId = inv.poa_id ?? inv.nda_version_id!;
  if (kind === 'poa') {
    const p = await getPoa(db, sourceId);
    if (
      !p ||
      p.customer_id !== inv.customer_id ||
      p.deletion_status !== 'none' ||
      (p.expires_on && p.expires_on < todayDk())
    )
      return null;
    if (
      customer &&
      (p.status !== 'draft' || p.draft_json !== inv.source_form || !canIssue(await getSettings(db), session.email))
    )
      return null;
    if (!customer && (p.status !== 'pending' || p.content_hash !== inv.source_hash)) return null;
    signerName = customer ? JSON.parse(inv.source_snapshot).approver.name : '';
  } else {
    if (!customer && !canSignForVeyro(c.env, session.email)) return null;
    const approvedColumn = customer ? 'customer_approved_at' : 'veyro_approved_at';
    const ok = await db
      .prepare(
        `SELECT 1 FROM nda_versions v JOIN ndas n ON n.id=v.nda_id AND n.current_version=v.version
      WHERE v.id=? AND n.customer_id=? AND v.content_hash=? AND n.deletion_status='none' AND n.status IN ('awaiting_customer','awaiting_veyro') AND v.state='sent' AND v.${approvedColumn} IS NULL`,
      )
      .bind(sourceId, inv.customer_id, inv.source_hash)
      .first();
    if (!ok) return null;
    signerName = customer ? JSON.parse(inv.source_snapshot).customer_approver.name : '';
  }
  const location = await sourceLocation(db, inv, !customer);
  if (!location) return null;
  return {
    session,
    party,
    inv,
    kind: kind as 'nda' | 'poa',
    sourceId,
    signerName,
    returnTo: location + (customer && kind === 'poa' ? '/oversigt' : ''),
    base: `/underskriv/billede/${inv.id}/${party}`,
    snapshot: JSON.parse(inv.display_json) as AgreementPdfSnapshot,
  };
}

router.get('/:id/:party', async (c) => {
  const t = await signingTarget(c);
  if (!t) return missing(c);
  return render(
    c,
    'Din underskrift',
    signatureInput({
      base: t.base,
      csrf: c.get('csrf'),
      hash: t.inv.preview_hash,
      title: t.snapshot.title,
      version: Number(t.snapshot.version),
      recipient: t.session.email,
      name: t.signerName,
      evidence: [],
    }),
  );
});
router.post('/:id/:party/vis', async (c) => {
  const t = await signingTarget(c);
  if (!t) return missing(c);
  const body = await c.req.parseBody();
  const fail = (message: string) =>
    render(
      c,
      'Kontrollér underskriften',
      errorPage('Kontrollér underskriften', message, { href: t.base, label: 'Tilbage til underskriften' }),
      { status: 400 },
    );
  if (body.version_hash !== t.inv.preview_hash) return fail('Åbn den aktuelle dokumentversion igen.');
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 120 || /[\u0000-\u001f]/.test(name) || (t.signerName && name !== t.signerName))
    return fail('Bekræft underskriverens fulde navn fra aftalen.');
  let upload;
  try {
    upload = await readSignatureUpload(body);
  } catch {
    return fail('Vælg en PNG eller JPG på højst 3 MB og 4 megapixel, eller tegn din underskrift.');
  }
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO agreement_native_signatures (id,invitation_id,party,session_hash,name,email,method,png,expires_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(invitation_id,party,session_hash) WHERE confirmed_at IS NULL DO UPDATE SET id=excluded.id,name=excluded.name,method=excluded.method,png=excluded.png,expires_at=excluded.expires_at`,
  )
    .bind(id, t.inv.id, t.party, t.session.idHash, name, t.session.email, upload.method, upload.png, nowSec() + 1800)
    .run();
  return c.redirect(`${t.returnTo}?kode=sendt&signatur=${id}#godkend`, 303);
});
router.get('/:id/:party/pdf', async (c) => {
  const t = await signingTarget(c);
  if (!t) return missing(c);
  const bytes = await nativeSignedPdf(c.env.DB, t.kind, t.sourceId, t.inv.source_hash);
  return bytes ? pdfResponse(bytes, 'Aftale.pdf', true) : missing(c);
});
router.get('/:id/:party/vis/:preview/pdf', async (c) => {
  const t = await signingTarget(c);
  if (!t) return missing(c);
  const p = await nativeWidget(
    c.env.DB,
    t.kind,
    t.sourceId,
    t.inv.source_hash,
    t.party,
    t.session.idHash,
    t.session.email,
    c.req.param('preview'),
  );
  if (!p?.selection) return missing(c);
  const bytes = await nativeSignedPdf(c.env.DB, t.kind, t.sourceId, t.inv.source_hash, p.selection.id);
  return bytes ? pdfResponse(bytes, 'Aftale-med-underskriftsbillede.pdf', true) : missing(c);
});
export default router;
