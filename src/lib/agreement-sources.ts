import type { CustomerRow, Env } from '../env';
import type { AgreementPdfSnapshot } from './agreement-documents';
import { renderAgreementPdf } from './agreement-documents';
import { hmacSha256Hex, nowSec, randomToken, sha256Hex, timingSafeEqual } from './crypto';
import { sendEmail } from './email';
import * as nda from './nda';
import * as poa from './poa';
import { renderNdaPdf } from './nda-docs';
import { renderPoaPdf } from './poa-pdf';
import { sharedMailboxes, staffList, staffName } from './prospects';
import { sha256Bytes } from '../../lagerstyring/src/lib/files';

export class NativeSourceError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 | 410 | 502 = 400,
  ) {
    super(message);
  }
}

export async function agreementContacts(env: Env) {
  const personal = staffList(env);
  const shared = sharedMailboxes(env);
  const { results } = await env.DB.prepare('SELECT email,name,active FROM pos_staff ORDER BY name').all<{
    email: string;
    name: string;
    active: number;
  }>();
  const profiles = new Map(results.map((row) => [row.email.toLowerCase(), row]));
  const emailSet = new Set([...personal, ...profiles.keys()]);
  return [...emailSet]
    .filter((email) => !shared.has(email) && profiles.get(email)?.active !== 0)
    .map((email) => ({ email, name: profiles.get(email)?.name.trim() || staffName(email) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'da'));
}

const COLUMNS =
  'id,poa_id,nda_version_id,customer_id,recipient,created_by,created_at,source_form,source_snapshot,source_hash,display_json,preview_hash,state,sent_at,expires_at,superseded_at';
export interface NativeInvite {
  id: string;
  poa_id: number | null;
  nda_version_id: number | null;
  customer_id: number;
  recipient: string;
  created_by: string;
  created_at: number;
  source_form: string;
  source_snapshot: string;
  source_hash: string;
  display_json: string;
  preview_hash: string;
  state: 'draft' | 'queued' | 'sent' | 'review' | 'cancelled';
  sent_at: number | null;
  expires_at: number | null;
  superseded_at: number | null;
}
export async function nativeById(db: D1Database, id: string) {
  return db
    .prepare('SELECT ' + COLUMNS + ' FROM agreement_native_invitations WHERE id=?')
    .bind(id)
    .first<NativeInvite>();
}
export function nativeKind(inv: NativeInvite) {
  return inv.poa_id === null ? 'nda' : 'poa';
}
export async function nativePdf(db: D1Database, id: string) {
  return db
    .prepare('SELECT preview_pdf FROM agreement_native_invitations WHERE id=?')
    .bind(id)
    .first<ArrayBuffer>('preview_pdf');
}
export async function sourceOptions(db: D1Database) {
  return (
    await db
      .prepare(
        `SELECT 'poa' kind,id,customer_id,number||' · '||coalesce(project,'Fuldmagt') title FROM poas WHERE status='draft' AND deletion_status='none'
    UNION ALL SELECT 'nda',n.id,n.customer_id,n.number||' · '||coalesce(n.project,'Fortrolighedsaftale') FROM ndas n JOIN nda_versions v
      ON v.nda_id=n.id AND v.version=n.current_version WHERE n.status='draft' AND n.deletion_status='none' AND v.state='draft' ORDER BY title`,
      )
      .all<{ kind: 'nda' | 'poa'; id: number; customer_id: number; title: string }>()
  ).results;
}
export async function prepareNative(
  env: Env,
  kind: 'nda' | 'poa',
  sourceId: number,
  customer: CustomerRow,
  meta: AgreementPdfSnapshot,
  actor: string,
) {
  const db = env.DB;
  const settings = await poa.getSettings(db);
  let poaId: number | null = null,
    ndaVersionId: number | null = null;
  let form: string, snapJson: string, original: Uint8Array;
  if (kind === 'nda') {
    const n = await nda.getNdaForCustomer(db, sourceId, customer.id);
    if (!n || n.status !== 'draft' || n.deletion_status !== 'none')
      throw new NativeSourceError('Vælg en NDA-kladde for den valgte kunde.');
    const v = await nda.currentVersion(db, n);
    if (v.state !== 'draft') throw new NativeSourceError('Denne version afventer allerede godkendelse.');
    const check = await nda.sendCheck(env, v);
    if (check.blockers.length)
      throw new NativeSourceError(check.blockers.join(' ') + ' Åbn kladden under NDA for at rette oplysningerne.');
    const s = await nda.viewSnapshot(env, n, v);
    s.veyro.contact_email = meta.contactEmail;
    s.veyro.contact_name = meta.contactName;
    s.veyro.legal_name = meta.companyName;
    s.veyro.cvr = meta.companyCvr;
    s.veyro.address = meta.companyAddress;
    snapJson = JSON.stringify(s);
    form = v.form_json;
    ndaVersionId = v.id;
    meta.version = v.version;
    meta.requiresVeyro = true;
    original = await renderNdaPdf(s, null, { final: false, forSigning: true, hash: await sha256Hex(snapJson) });
  } else {
    const p = await poa.getPoaForCustomer(db, sourceId, customer.id);
    if (!p || p.status !== 'draft' || p.deletion_status !== 'none' || !p.draft_json)
      throw new NativeSourceError('Vælg en fuldmagtskladde for den valgte kunde.');
    if (!poa.canIssue(settings, customer.email))
      throw new NativeSourceError('Fuldmagter er kun åbne for godkendte pilotkunder.', 403);
    const f = poa.parseForm(p.draft_json);
    const errors = Object.values(poa.validateForm(f, { complete: true }));
    if (errors.length) throw new NativeSourceError(errors.join(' ') + ' Kunden kan rette fuldmagtskladden i kundeportalen.');
    const s = poa.buildSnapshot(
      p,
      f,
      {
        ...settings,
        veyro_legal_name: meta.companyName,
        veyro_cvr: meta.companyCvr,
        veyro_address: meta.companyAddress,
        veyro_contact_name: meta.contactName,
        veyro_contact_email: meta.contactEmail,
        require_veyro_acceptance: settings.require_veyro_acceptance || meta.requiresVeyro,
      },
      customer.email,
      env,
    );
    snapJson = JSON.stringify(s);
    form = p.draft_json;
    poaId = p.id;
    meta.version = p.version;
    meta.requiresVeyro = s.requires_veyro_acceptance;
    original = await renderPoaPdf(s, p, 'preview', await sha256Hex(snapJson));
  }
  meta.originalHash = await sha256Bytes(original);
  const preview = await renderAgreementPdf(original, meta);
  const id = randomToken(24);
  await db.batch([
    db
      .prepare(
        `INSERT INTO agreement_native_invitations
    (id,poa_id,nda_version_id,customer_id,recipient,created_by,created_at,source_form,source_snapshot,source_hash,display_json,preview_hash,preview_pdf)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        id,
        poaId,
        ndaVersionId,
        customer.id,
        customer.email,
        actor,
        nowSec(),
        form,
        snapJson,
        await sha256Hex(snapJson),
        JSON.stringify(meta),
        await sha256Bytes(preview),
        preview,
      ),
    db.prepare('INSERT INTO agreement_native_originals(invitation_id,pdf) VALUES(?,?)').bind(id, original),
  ]);
  return id;
}
export async function sourceLocation(db: D1Database, row: NativeInvite, admin: boolean) {
  const base = admin ? '/admin' : '/konto';
  if (row.poa_id !== null) return base + '/fuldmagter/' + row.poa_id;
  const id = await db.prepare('SELECT nda_id FROM nda_versions WHERE id=?').bind(row.nda_version_id).first<number>('nda_id');
  return id ? base + '/nda/' + id : null;
}
async function nativeProof(env: Env, row: NativeInvite) {
  const secret = env.MAIL_TOKEN_KEY || env.RESEND_API_KEY || (env.DEV_MODE === '1' ? 'local-native-invitations' : '');
  if (!secret) throw new NativeSourceError('Mailintegrationen mangler.', 502);
  return hmacSha256Hex(secret, 'veyro-native-agreement:' + row.id + ':' + row.source_hash);
}
export async function sendNative(env: Env, id: string, actor: string, hash: string) {
  const row = await nativeById(env.DB, id);
  if (!row || row.created_by !== actor) throw new NativeSourceError('Kladden blev ikke fundet.', 404);
  if (row.preview_hash !== hash) throw new NativeSourceError('Forhåndsvisningen er ændret. Gennemse den igen.', 409);
  if (!env.RESEND_API_KEY && env.DEV_MODE !== '1') throw new NativeSourceError('Mailintegrationen mangler.', 502);
  if (row.superseded_at || row.state === 'cancelled' || (row.expires_at && row.expires_at <= nowSec()))
    throw new NativeSourceError('Invitationen er erstattet eller udløbet.', 410);
  if (row.poa_id !== null) {
    const settings = await poa.getSettings(env.DB);
    if (!poa.canIssue(settings, row.recipient))
      throw new NativeSourceError('Kunden har ikke adgang til at oprette fuldmagter.', 403);
    if (settings.require_veyro_acceptance && !JSON.parse(row.display_json).requiresVeyro)
      throw new NativeSourceError('Veyros godkendelseskrav er ændret. Gennemse fuldmagten igen.', 409);
  }
  const now = nowSec(),
    db = env.DB;
  if (row.state === 'draft') {
    if (row.created_at < now - 86400) throw new NativeSourceError('Forhåndsvisningen er udløbet.', 410);
    const stmts = [
      db
        .prepare(
          `UPDATE agreement_native_invitations SET state='queued',sent_at=?1,expires_at=?1+604800
      WHERE id=?2 AND state='draft' AND EXISTS (SELECT 1 FROM customers WHERE id=customer_id AND lower(email)=recipient)
      AND (EXISTS (SELECT 1 FROM poas p WHERE p.id=poa_id AND p.customer_id=agreement_native_invitations.customer_id AND p.status='draft' AND p.deletion_status='none' AND p.draft_json=source_form)
        OR EXISTS (SELECT 1 FROM nda_versions v JOIN ndas n ON n.id=v.nda_id WHERE v.id=nda_version_id AND n.customer_id=agreement_native_invitations.customer_id AND n.current_version=v.version AND n.status='draft' AND n.deletion_status='none' AND v.state='draft' AND v.form_json=source_form AND v.template_version=json_extract(source_snapshot,'$.template_version')))`,
        )
        .bind(now, id),
    ];
    if (row.nda_version_id !== null) {
      const snap = JSON.parse(row.source_snapshot) as nda.Snapshot;
      stmts.push(
        db
          .prepare(
            `UPDATE nda_versions SET state='sent',snapshot_json=?1,content_hash=?2,sent_at=?3,sent_by=?4,updated_at=?3
        WHERE id=?5 AND state='draft' AND EXISTS(SELECT 1 FROM agreement_native_invitations WHERE id=?6 AND state='queued' AND sent_at=?3)`,
          )
          .bind(row.source_snapshot, row.source_hash, now, actor, row.nda_version_id, id),
      );
      stmts.push(
        db
          .prepare(
            `UPDATE ndas SET status='awaiting_customer',updated_at=?1,company_name=?4,project=?5 WHERE id=(SELECT nda_id FROM nda_versions WHERE id=?2 AND content_hash=?3 AND state='sent') AND status='draft'`,
          )
          .bind(now, row.nda_version_id, row.source_hash, snap.customer.company_name, snap.project),
      );
      stmts.push(
        db
          .prepare(
            `INSERT INTO nda_events(nda_id,at,actor,type,detail) SELECT nda_id,?1,?2,'sent','Sendt fra Aftaler' FROM nda_versions WHERE id=?3 AND content_hash=?4 AND sent_at=?1 AND changes()=1`,
          )
          .bind(now, actor, row.nda_version_id, row.source_hash),
      );
    }
    try {
      const result = await db.batch(stmts);
      if (!result[0]?.meta.changes) {
        const current = await nativeById(db, id);
        if (current?.sent_at && !current.superseded_at && current.state !== 'cancelled') return;
        throw new NativeSourceError('Aftalen er ændret. Åbn kladden igen.', 409);
      }
    } catch (err) {
      if (String(err).includes('UNIQUE constraint'))
        throw new NativeSourceError('Denne version har allerede en invitation.', 409);
      throw err;
    }
  }
  if (row.state === 'sent') return;
  await deliverNative(env, id);
}

async function deliverNative(env: Env, id: string) {
  const row = await nativeById(env.DB, id);
  if (!row || row.state !== 'queued') return;
  if (row.superseded_at || !row.expires_at || row.expires_at <= nowSec() || !(await nativeCanBeOpened(env, row))) {
    await env.DB.prepare("UPDATE agreement_native_invitations SET state='cancelled' WHERE id=? AND state='queued'")
      .bind(id)
      .run();
    return;
  }
  if (!row.sent_at || row.sent_at < nowSec() - 23 * 3600) {
    await env.DB.prepare("UPDATE agreement_native_invitations SET state='review' WHERE id=? AND state='queued'")
      .bind(id)
      .run();
    return;
  }
  if (!env.RESEND_API_KEY) return;
  const link = new URL('/underskriv/kilde/' + row.id + '/' + (await nativeProof(env, row)), env.APP_URL);
  const snapshot = JSON.parse(row.display_json) as AgreementPdfSnapshot;
  try {
    await sendEmail(
      env,
      {
        to: row.recipient,
        subject: 'Læs og underskriv ' + snapshot.title,
        text:
          'Du har fået »' +
          snapshot.title +
          '« til underskrift hos Veyro. Dit personlige link gælder i syv dage. Log ind med din kundekonto for at læse og godkende version ' +
          snapshot.version +
          '.\n\n' +
          link.href,
      },
      { from: env.EMAIL_FROM || 'Veyro <kontakt@veyro.dk>', idempotencyKey: 'agreement-native-' + row.id },
    );
  } catch {
    // The durable queued row retries with the same provider idempotency key.
    console.error('Kunne ikke levere en aftaleinvitation.');
    return;
  }
  await env.DB.prepare("UPDATE agreement_native_invitations SET state='sent' WHERE id=? AND state='queued'").bind(id).run();
}
export async function retryNativeInvitations(env: Env) {
  const db = env.DB;
  await db
    .prepare("DELETE FROM agreement_native_invitations WHERE state='draft' AND created_at<?")
    .bind(nowSec() - 86400)
    .run();
  const queued = await db
    .prepare("SELECT id FROM agreement_native_invitations WHERE state='queued' ORDER BY sent_at LIMIT 20")
    .all<{ id: string }>();
  for (const row of queued.results) {
    try {
      await deliverNative(env, row.id);
    } catch {
      console.error('Kunne ikke levere en aftaleinvitation.');
    }
  }
}
export async function openNativeInvitation(env: Env, id: string, proof: string) {
  const row = await nativeById(env.DB, id);
  if (!row?.expires_at || row.expires_at <= nowSec() || row.superseded_at || row.state === 'cancelled') return null;
  if (!timingSafeEqual(await nativeProof(env, row), proof)) return null;
  return (await nativeCanBeOpened(env, row)) ? row : null;
}

async function nativeCanBeOpened(env: Env, row: NativeInvite): Promise<boolean> {
  const account = await env.DB.prepare('SELECT 1 FROM customers WHERE id=? AND lower(email)=?')
    .bind(row.customer_id, row.recipient)
    .first();
  if (!account) return false;
  if (row.poa_id !== null) {
    const [p, settings] = await Promise.all([
      poa.getPoaForCustomer(env.DB, row.poa_id, row.customer_id),
      poa.getSettings(env.DB),
    ]);
    const expiresOn = poa.parseForm(row.source_form).expires_on;
    return (
      (!expiresOn || expiresOn >= poa.todayDk()) &&
      !!p &&
      p.status === 'draft' &&
      p.deletion_status === 'none' &&
      p.draft_json === row.source_form &&
      poa.canIssue(settings, row.recipient) &&
      (!settings.require_veyro_acceptance || JSON.parse(row.display_json).requiresVeyro)
    );
  }
  return !!(await env.DB.prepare(
    `SELECT 1 FROM nda_versions v JOIN ndas n ON n.id=v.nda_id AND n.current_version=v.version
     WHERE v.id=? AND n.customer_id=? AND n.deletion_status='none' AND n.status IN ('awaiting_customer','awaiting_veyro')
       AND v.content_hash=? AND v.state='sent' AND v.customer_approved_at IS NULL`,
  )
    .bind(row.nda_version_id, row.customer_id, row.source_hash)
    .first());
}

export function currentNativePoaInvitation(db: D1Database, p: poa.PoaRow) {
  return db
    .prepare(
      'SELECT ' +
        COLUMNS +
        ' FROM agreement_native_invitations WHERE poa_id=? AND customer_id=? AND source_form=? AND sent_at IS NOT NULL AND superseded_at IS NULL ORDER BY sent_at DESC,id DESC LIMIT 1',
    )
    .bind(p.id, p.customer_id, p.draft_json)
    .first<NativeInvite>();
}
