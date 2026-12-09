import { sha256Bytes } from '../../lagerstyring/src/lib/files';
import type { Env } from '../env';
import { getCustomerById, normalizeEmail, rateLimit } from './db';
import { nowSec, randomToken, sha256Hex } from './crypto';
import { sendEmail } from './email';
import { isAdmin } from './session';
import { canSignForVeyro } from './nda';
import { canIssue, getSettings, isDate, todayDk, OTP_MAX_ATTEMPTS, OTP_TTL } from './poa';
import { renderAgreementPdf, type AgreementPdfSignature, type AgreementPdfSnapshot } from './agreement-documents';
import { deliverSigningMail, invitationStatement, receiptStatement } from './agreement-mail';
export { retrySigningMail } from './agreement-mail';

export type SigningKind = 'contract' | 'poa' | 'nda';
type Party = 'customer' | 'veyro';
export type SigningMethod = 'drawn' | 'uploaded';
export interface UploadedAgreement {
  id: string;
  family_id: string;
  replaces_id: string | null;
  superseded_by: string | null;
  version: number;
  kind: SigningKind;
  customer_id: number;
  customer_name: string;
  recipient: string;
  title: string;
  requires_veyro: number;
  status: 'draft' | 'awaiting_customer' | 'awaiting_veyro' | 'signed';
  original_hash: string;
  prepared_hash: string;
  final_hash: string | null;
  valid_until: string | null;
  valid_before: number | null;
  revoked_at: number | null;
  revoked_by: string | null;
  snapshot_json: string;
  created_by: string;
  created_at: number;
  sent_at: number | null;
  expires_at: number | null;
}
const columns =
  'id,family_id,replaces_id,superseded_by,version,kind,customer_id,customer_name,recipient,title,requires_veyro,status,original_hash,prepared_hash,final_hash,valid_until,valid_before,revoked_at,revoked_by,snapshot_json,created_by,created_at,sent_at,expires_at';
export class SigningError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409 | 410 | 429 | 502,
    message: string,
  ) {
    super(message);
  }
}
const missing = () => new SigningError(404, 'Aftalen kunne ikke findes.');
const conflict = () => new SigningError(409, 'Dokumentet eller underskriftsforløbet er ændret. Åbn aftalen igen.');
export function signingById(env: Env, id: string) {
  return env.DB.prepare(`SELECT ${columns} FROM signing_agreements WHERE id=?`).bind(id).first<UploadedAgreement>();
}
export async function listSigning(env: Env, options: { kind?: SigningKind; customerId?: number; recipient?: string } = {}) {
  const scoped = options.customerId !== undefined || Boolean(options.recipient);
  const where = ["status<>'draft'", scoped ? "(superseded_by IS NULL OR status='signed')" : 'superseded_by IS NULL'];
  const args: (string | number)[] = [];
  if (options.kind) {
    where.push('kind=?');
    args.push(options.kind);
  }
  if (options.customerId !== undefined && options.recipient) {
    where.push('(customer_id=? OR recipient=?)');
    args.push(options.customerId, options.recipient.toLowerCase());
  } else if (options.customerId !== undefined) {
    where.push('customer_id=?');
    args.push(options.customerId);
  } else if (options.recipient) {
    where.push('recipient=?');
    args.push(options.recipient.toLowerCase());
  }
  return (
    await env.DB.prepare(`SELECT ${columns} FROM signing_agreements WHERE ${where.join(' AND ')} ORDER BY sent_at DESC,id DESC`)
      .bind(...args)
      .all<UploadedAgreement>()
  ).results;
}
const CHUNK = 512_000;
type BlobKind = 'original' | 'prepared' | 'customer-pdf' | 'veyro-pdf' | 'customer-png' | 'veyro-png';
function blobStatements(env: Env, id: string, kind: BlobKind, data: Uint8Array, operation?: string) {
  const statements: D1PreparedStatement[] = [];
  for (let pos = 0; pos < data.length; pos += CHUNK) {
    const values = [id, kind, pos / CHUNK, data.slice(pos, pos + CHUNK).buffer] as const;
    statements.push(
      operation
        ? env.DB.prepare(
            'INSERT INTO signing_blobs SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM signing_evidence WHERE operation=?)',
          ).bind(...values, operation)
        : env.DB.prepare('INSERT INTO signing_blobs VALUES(?,?,?,?)').bind(...values),
    );
  }
  return statements;
}
async function readBlob(env: Env, id: string, kind: BlobKind) {
  const { results } = await env.DB.prepare(
    'SELECT idx,length(data) AS size FROM signing_blobs WHERE agreement_id=? AND kind=? ORDER BY idx',
  )
    .bind(id, kind)
    .all<{ idx: number; size: number }>();
  if (!results.length) return null;
  const bytes = new Uint8Array(results.reduce((sum, r) => sum + r.size, 0));
  let pos = 0;
  for (const { idx, size } of results) {
    const data = await env.DB.prepare('SELECT data FROM signing_blobs WHERE agreement_id=? AND kind=? AND idx=?')
      .bind(id, kind, idx)
      .first<ArrayBuffer | number[]>('data');
    if (!data) throw missing();
    bytes.set(new Uint8Array(data as ArrayBuffer), pos);
    pos += size;
  }
  return bytes;
}
export async function signingBytes(env: Env, id: string, which: 'original' | 'prepared' | 'current' | 'final') {
  if (which === 'original' || which === 'prepared') return readBlob(env, id, which);
  const row = await signingById(env, id);
  if (!row || (which === 'final' && row.status !== 'signed')) return null;
  if (row.status === 'signed') return readBlob(env, id, row.requires_veyro ? 'veyro-pdf' : 'customer-pdf');
  return readBlob(env, id, row.status === 'awaiting_veyro' ? 'customer-pdf' : 'prepared');
}
async function checkPoa(env: Env, kind: SigningKind, customerId: number) {
  if (kind !== 'poa') return null;
  const [settings, customer] = await Promise.all([getSettings(env.DB), getCustomerById(env.DB, customerId)]);
  if (!customer || !canIssue(settings, customer.email))
    throw new SigningError(403, 'Fuldmagter er kun åbne for godkendte pilotkunder, indtil Veyro åbner for alle.');
  return settings;
}
function eligibleAtCommit(alias: 'signing_agreements' | 'a') {
  return `(${alias}.kind<>'poa' OR EXISTS(SELECT 1 FROM signing_poa_eligibility eligible
    WHERE eligible.customer_id=${alias}.customer_id AND eligible.requires_veyro<=${alias}.requires_veyro))`;
}
export interface DraftInput {
  kind: SigningKind;
  customerId: number;
  recipient: string;
  title: string;
  requiresVeyro: boolean;
  actor: string;
  original: Uint8Array;
  snapshot: AgreementPdfSnapshot;
  replacesId?: string | null;
  validUntil?: string | null;
}
export async function createSigningDraft(env: Env, input: DraftInput) {
  if (!isAdmin(env, input.actor)) throw new SigningError(403, 'Du har ikke adgang til at oprette aftaler.');
  const title = input.title.trim(),
    recipient = normalizeEmail(input.recipient);
  if (!recipient || !title || title.length > 180 || /[\u0000-\u001f]/.test(title) || !['contract', 'poa', 'nda'].includes(input.kind))
    throw new SigningError(400, 'Kontrollér titel, aftaletype og modtageradresse.');
  const customer = await getCustomerById(env.DB, input.customerId);
  if (!customer) throw missing();
  const poa = await checkPoa(env, input.kind, input.customerId);
  const prior = input.replacesId ? await signingById(env, input.replacesId) : null;
  if (
    input.replacesId &&
    (!prior || prior.superseded_by || prior.status === 'draft' || prior.kind !== input.kind || prior.customer_id !== input.customerId)
  )
    throw conflict();
  const s = input.snapshot;
  if (
    !s.companyName?.trim() ||
    !s.companyCvr?.trim() ||
    !s.companyAddress?.trim() ||
    !s.contactName?.trim() ||
    !normalizeEmail(s.contactEmail)
  )
    throw new SigningError(400, 'Udfyld virksomhedens og kontaktpersonens oplysninger før afsendelse.');
  const validUntil = input.validUntil?.trim() || null;
  if (validUntil && (input.kind !== 'poa' || !isDate(validUntil) || validUntil < todayDk()))
    throw new SigningError(400, 'Vælg en gyldig slutdato for fuldmagten.');
  const validBefore = validUntil ? expiryAfterDanishDay(validUntil) : null;
  const originalHash = await sha256Bytes(input.original);
  const requiresVeyro = input.kind === 'nda' || !!poa?.require_veyro_acceptance || input.requiresVeyro;
  const id = crypto.randomUUID(),
    version = prior ? prior.version + 1 : 1;
  const snapshot: AgreementPdfSnapshot = {
    ...s,
    title,
    version,
    recipientEmail: recipient,
    customerName: customer.company?.trim() || customer.name?.trim() || customer.email,
    originalHash,
    requiresVeyro,
    validUntil,
  };
  if (env.TEST_LABEL) snapshot.testLabel = env.TEST_LABEL;
  if (poa && !poa.text_approved) snapshot.testLabel = [snapshot.testLabel, 'Udkast – pilotfuldmagt'].filter(Boolean).join(' · ');
  let prepared: Uint8Array;
  try {
    prepared = await renderAgreementPdf(input.original, snapshot);
  } catch {
    throw new SigningError(
      400,
      'Dokumentet kunne ikke læses. Upload en statisk PDF med mindst én side, højst 5 MB og uden adgangskode.',
    );
  }
  const stmt = env.DB.prepare(
    `INSERT INTO signing_agreements(id,family_id,replaces_id,version,kind,customer_id,customer_name,recipient,title,requires_veyro,status,original_hash,prepared_hash,snapshot_json,created_by,created_at,valid_until,valid_before)
    VALUES(?,?,?,?,?,?,?,?,?,?,'draft',?,?,?,?,?,?,?)`,
  ).bind(
    id,
    prior?.family_id || id,
    prior?.id || null,
    version,
    input.kind,
    customer.id,
    snapshot.customerName,
    recipient,
    title,
    Number(requiresVeyro),
    originalHash,
    await sha256Bytes(prepared),
    JSON.stringify(snapshot),
    input.actor,
    nowSec(),
    validUntil,
    validBefore,
  );
  await env.DB.batch([stmt, ...blobStatements(env, id, 'original', input.original), ...blobStatements(env, id, 'prepared', prepared)]);
  return (await signingById(env, id))!;
}
export async function sendSigningDraft(env: Env, id: string, actor: string, expectedHash: string) {
  if (!isAdmin(env, actor)) throw new SigningError(403, 'Du har ikke adgang til at sende aftaler.');
  const row = await signingById(env, id);
  if (!row || row.created_by !== actor) throw missing();
  if (row.prepared_hash !== expectedHash || row.superseded_by) throw conflict();
  if (row.status !== 'draft') return row;
  if (!env.RESEND_API_KEY && env.DEV_MODE !== '1') throw new SigningError(502, 'Mailafsendelse er ikke konfigureret. Kladden er gemt.');
  const poa = await checkPoa(env, row.kind, row.customer_id);
  if (poa?.require_veyro_acceptance && !row.requires_veyro) throw conflict();
  const token = randomToken(),
    tokenHash = await sha256Hex(token),
    now = nowSec(),
    expires = now + 7 * 86400;
  const result = await env.DB.batch([
    env.DB.prepare(
      `UPDATE signing_agreements SET status='awaiting_customer',sent_at=?,token_hash=?,expires_at=? WHERE id=? AND status='draft' AND prepared_hash=? AND revoked_at IS NULL AND (valid_before IS NULL OR valid_before>unixepoch()) AND ${eligibleAtCommit('signing_agreements')} AND
      (replaces_id IS NULL OR EXISTS (SELECT 1 FROM signing_agreements previous WHERE previous.id=signing_agreements.replaces_id AND previous.superseded_by IS NULL AND previous.status<>'draft'))`,
    ).bind(now, tokenHash, expires, id, expectedHash),
    env.DB.prepare(
      'UPDATE signing_agreements SET superseded_by=?,token_hash=NULL WHERE id=? AND EXISTS(SELECT 1 FROM signing_agreements WHERE id=? AND token_hash=?)',
    ).bind(id, row.replaces_id, id, tokenHash),
    await invitationStatement(env, id, token, row.recipient, row.title, expires, tokenHash),
  ]);
  const saved = (await signingById(env, id))!;
  if (!result[0]?.meta.changes && saved.status === 'draft') throw conflict();
  await deliverSigningMail(env, id, 'invite');
  return saved;
}
const openInvite = `status='awaiting_customer' AND expires_at>unixepoch() AND superseded_by IS NULL
  AND revoked_at IS NULL AND (valid_before IS NULL OR valid_before>unixepoch())`;
export async function activeSigningInvitation(env: Env, token: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const row = await env.DB.prepare(`SELECT kind,customer_id FROM signing_agreements WHERE token_hash=? AND ${openInvite}`)
    .bind(await sha256Hex(token))
    .first<Pick<UploadedAgreement, 'kind' | 'customer_id'>>();
  if (!row) return false;
  try {
    await checkPoa(env, row.kind, row.customer_id);
    return true;
  } catch (error) {
    if (error instanceof SigningError && error.status === 403) return false;
    throw error;
  }
}
export async function signingByToken(env: Env, token: string, email: string): Promise<UploadedAgreement | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !email) return null;
  const row = await env.DB.prepare(`SELECT ${columns} FROM signing_agreements WHERE token_hash=? AND recipient=? AND ${openInvite}`)
    .bind(await sha256Hex(token), email.toLowerCase())
    .first<UploadedAgreement>();
  if (row) await checkPoa(env, row.kind, row.customer_id);
  return row;
}
/** Caller must already be authorized for the family. Only dispatched versions are returned. */
export async function listSigningVersions(env: Env, id: string) {
  return (
    await env.DB.prepare(
      `SELECT ${columns} FROM signing_agreements WHERE family_id=(SELECT family_id FROM signing_agreements WHERE id=?) AND status<>'draft' ORDER BY version DESC`,
    )
      .bind(id)
      .all<UploadedAgreement>()
  ).results;
}
export function canCountersign(env: Env, row: UploadedAgreement, email: string) {
  return (
    !!email &&
    !row.revoked_at &&
    !row.superseded_by &&
    (row.valid_before === null || row.valid_before > nowSec()) &&
    row.status === 'awaiting_veyro' &&
    row.requires_veyro === 1 &&
    row.recipient !== email.toLowerCase() &&
    (row.kind === 'poa' ? isAdmin(env, email) : canSignForVeyro(env, email))
  );
}
async function maySign(env: Env, id: string, party: Party, email: string, token?: string) {
  const row = party === 'customer' ? await signingByToken(env, token || '', email) : await signingById(env, id);
  if (!row || row.id !== id) throw missing();
  if (party === 'veyro' && !canCountersign(env, row, email))
    throw new SigningError(403, 'Du kan ikke underskrive denne aftale på Veyros vegne.');
  if (
    row.superseded_by ||
    row.revoked_at ||
    (row.valid_before !== null && row.valid_before <= nowSec()) ||
    row.status !== (party === 'customer' ? 'awaiting_customer' : 'awaiting_veyro')
  )
    throw conflict();
  const poa = await checkPoa(env, row.kind, row.customer_id);
  if (poa?.require_veyro_acceptance && !row.requires_veyro)
    throw new SigningError(409, 'Veyros krav til godkendelse er ændret. Der skal sendes en ny version.');
  return row;
}

export async function signingOtp(env: Env, id: string, party: Party, email: string, token?: string) {
  email = email.toLowerCase();
  const row = await maySign(env, id, party, email, token);
  if (!(await rateLimit(env.DB, `signature-otp:${party}:${email}`, 6, 3600)))
    throw new SigningError(429, 'Der er bedt om flere koder. Prøv igen om en time.');
  const random = crypto.getRandomValues(new Uint32Array(1));
  const code = String(random[0]! % 1_000_000).padStart(6, '0');
  const salt = randomToken(),
    hash = await sha256Hex(`${salt}:${code}`);
  await env.DB.prepare(
    `INSERT INTO signing_otps(agreement_id,party,email,hash,salt,expires_at,attempts) VALUES(?,?,?,?,?,?,0)
    ON CONFLICT(agreement_id,party,email) DO UPDATE SET hash=excluded.hash,salt=excluded.salt,expires_at=excluded.expires_at,attempts=0`,
  )
    .bind(id, party, email, hash, salt, nowSec() + OTP_TTL)
    .run();
  if (env.DEV_MODE === '1' && !env.RESEND_API_KEY) return { devCode: code };
  try {
    const sent = await sendEmail(env, {
      to: email,
      subject: 'Engangskode til aftalen hos Veyro',
      text: `Din kode til »${row.title}« er ${code}. Koden er gyldig i 10 minutter.`,
    });
    if (!sent) throw new Error('Mail mangler');
  } catch {
    await env.DB.prepare('DELETE FROM signing_otps WHERE agreement_id=? AND party=? AND email=? AND salt=?')
      .bind(id, party, email, salt)
      .run();
    throw new SigningError(502, 'Koden kunne ikke sendes. Bed om en ny kode.');
  }
  return { devCode: null };
}
export interface SigningEvidence {
  party: Party;
  name: string;
  email: string;
  method: string;
  signed_at: number;
  document_hash: string;
  result_hash: string;
}
export async function listSigningEvidence(env: Env, id: string) {
  return (
    await env.DB.prepare(
      `SELECT party,name,email,method,signed_at,document_hash,result_hash FROM signing_evidence WHERE agreement_id=? ORDER BY CASE party WHEN 'customer' THEN 0 ELSE 1 END`,
    )
      .bind(id)
      .all<SigningEvidence>()
  ).results;
}
export interface SignatureImageInput {
  party: Party;
  name: string;
  email: string;
  method: SigningMethod;
  png: Uint8Array;
}
function signatureMethod(method: SigningMethod) {
  return `verificeret maillogin, engangskode pr. mail og ${method === 'drawn' ? 'håndtegnet underskrift' : 'uploadet underskriftsbillede'}`;
}
async function renderWithSignature(env: Env, row: UploadedAgreement, input: SignatureImageInput, signedAt: number | null) {
  if (
    !input.name.trim() ||
    input.name.trim().length > 150 ||
    /[\u0000-\u001f]/.test(input.name) ||
    !['uploaded', 'drawn'].includes(input.method)
  )
    throw new SigningError(400, 'Angiv underskriverens fulde navn og en underskrift.');
  if (!input.png.length || ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => input.png[i] === v))
    throw new SigningError(400, 'Underskriftsbilledet kunne ikke læses.');
  const previous = await listSigningEvidence(env, row.id);
  const signatures: AgreementPdfSignature[] = [];
  for (const entry of previous) {
    const image = await readBlob(env, row.id, `${entry.party}-png`);
    if (!image) throw new Error('Dokumentets tidligere underskriftsbillede mangler');
    signatures.push({
      role: entry.party,
      name: entry.name,
      email: entry.email,
      method: entry.method,
      signedAt: new Date(entry.signed_at * 1000).toISOString(),
      image,
    });
  }
  signatures.push({
    role: input.party,
    name: input.name.trim(),
    email: input.email.toLowerCase(),
    method: signatureMethod(input.method),
    signedAt: signedAt === null ? null : new Date(signedAt * 1000).toISOString(),
    image: input.png,
  });
  const original = await readBlob(env, row.id, 'original');
  if (!original) throw missing();
  return renderAgreementPdf(original, JSON.parse(row.snapshot_json), signatures);
}
// Caller has authenticated this viewer against the invite or staff role before previewing data.
export async function previewSigningImage(env: Env, id: string, input: SignatureImageInput) {
  const row = await signingById(env, id);
  if (!row) throw missing();
  if (
    input.party === 'customer'
      ? input.email.toLowerCase() !== row.recipient ||
        row.status !== 'awaiting_customer' ||
        !row.expires_at ||
        row.expires_at <= nowSec()
      : !canCountersign(env, row, input.email) || row.status !== 'awaiting_veyro'
  )
    throw conflict();
  if (row.superseded_by || row.revoked_at || (row.valid_before !== null && row.valid_before <= nowSec())) throw conflict();
  await checkPoa(env, row.kind, row.customer_id);
  return renderWithSignature(env, row, input, null);
}
export interface ConfirmSignature {
  party: Party;
  email: string;
  token?: string;
  code: string;
  expectedHash: string;
  confirmed: boolean;
  authorized: boolean;
  previewId: string;
  previewSession: string;
}
export async function applySignature(env: Env, id: string, input: ConfirmSignature) {
  const email = input.email.toLowerCase(),
    party = input.party;
  const row = await maySign(env, id, party, email, input.token);
  if (!input.confirmed || !input.authorized) throw new SigningError(400, 'Begge bekræftelser skal være valgt.');
  if (input.expectedHash !== row.prepared_hash) throw conflict();
  const otp = await env.DB.prepare(
    `SELECT salt,hash FROM signing_otps WHERE agreement_id=? AND party=? AND email=? AND expires_at>? AND attempts<?`,
  )
    .bind(id, party, email, nowSec(), OTP_MAX_ATTEMPTS)
    .first<{ salt: string; hash: string }>();
  const attempted = otp && /^\d{6}$/.test(input.code) ? await sha256Hex(`${otp.salt}:${input.code}`) : '';
  if (!otp || attempted !== otp.hash) {
    if (otp)
      await env.DB.prepare(
        'UPDATE signing_otps SET attempts=attempts+1 WHERE agreement_id=? AND party=? AND email=? AND salt=? AND attempts<?',
      )
        .bind(id, party, email, otp.salt, OTP_MAX_ATTEMPTS)
        .run();
    throw new SigningError(400, 'Koden er forkert eller udløbet. Kontrollér koden, eller bed om en ny.');
  }
  const preview = await env.DB.prepare(
    `SELECT name,method,png FROM agreement_signing_previews
    WHERE id=? AND agreement_id=? AND session_hash=? AND document_hash=? AND party=? AND expires_at>unixepoch()`,
  )
    .bind(input.previewId, id, input.previewSession, row.prepared_hash, party)
    .first<{ name: string; method: SigningMethod; png: ArrayBuffer }>();
  if (!preview) throw conflict();
  const image = new Uint8Array(preview.png);
  const signedAt = nowSec();
  const pdf = await renderWithSignature(env, row, { name: preview.name, method: preview.method, png: image, email, party }, signedAt),
    resultHash = await sha256Bytes(pdf);
  const operation = crypto.randomUUID(),
    method = signatureMethod(preview.method);
  const status = party === 'customer' && row.requires_veyro ? 'awaiting_veyro' : 'signed';
  const guard = `EXISTS(SELECT 1 FROM signing_evidence WHERE operation=?)`;
  const customerHash = party === 'customer' ? await sha256Hex(input.token!) : null;
  // The actual write checks both the one-time challenge generation and the exact invitation/version again.
  // Only statements tied to this operation's winning insertion may persist evidence, bytes and a receipt.
  const statements = [
    env.DB.prepare(
      `INSERT OR IGNORE INTO signing_evidence(agreement_id,party,name,email,method,document_hash,result_hash,signed_at,operation)
    SELECT a.id,?,?,?,?,a.prepared_hash,?,?,? FROM signing_agreements a JOIN signing_otps o ON o.agreement_id=a.id
    WHERE a.id=? AND a.status=? AND a.prepared_hash=? AND a.superseded_by IS NULL AND a.revoked_at IS NULL AND (a.valid_before IS NULL OR a.valid_before>unixepoch())
    AND ${eligibleAtCommit('a')} AND EXISTS(SELECT 1 FROM agreement_signing_previews p
      WHERE p.id=? AND p.agreement_id=a.id AND p.party=o.party AND p.session_hash=? AND p.document_hash=a.prepared_hash AND p.expires_at>unixepoch())
    AND o.party=? AND o.email=? AND o.hash=? AND o.salt=? AND o.attempts<? AND o.expires_at>unixepoch()
    AND (?='veyro' OR (a.recipient=? AND a.token_hash=? AND a.expires_at>unixepoch()))`,
    ).bind(
      party,
      preview.name,
      email,
      method,
      resultHash,
      signedAt,
      operation,
      id,
      row.status,
      row.prepared_hash,
      input.previewId,
      input.previewSession,
      party,
      email,
      otp.hash,
      otp.salt,
      OTP_MAX_ATTEMPTS,
      party,
      email,
      customerHash,
    ),
    ...blobStatements(env, id, `${party}-png`, image, operation),
    ...blobStatements(env, id, `${party}-pdf`, pdf, operation),
    env.DB.prepare(`UPDATE signing_agreements SET status=?,final_hash=?,token_hash=NULL WHERE id=? AND ${guard}`).bind(
      status,
      status === 'signed' ? resultHash : null,
      id,
      operation,
    ),
    env.DB.prepare(`DELETE FROM signing_otps WHERE agreement_id=? AND party=? AND ${guard}`).bind(id, party, operation),
  ];
  if (status === 'signed') {
    const customerMethod =
      party === 'customer' ? method : (await listSigningEvidence(env, id)).find((e) => e.party === 'customer')?.method;
    if (!customerMethod) throw conflict();
    statements.push(receiptStatement(env, id, operation, row.recipient, row.title, customerMethod));
  }
  const result = await env.DB.batch(statements);
  if (!result[0]?.meta.changes) throw conflict();
  if (status === 'signed') await deliverSigningMail(env, id, 'receipt');
  return (await signingById(env, id))!;
}

// Copenhagen's DST changes after midnight, so the offset at 00:00 UTC on the following day
// is also the offset at local midnight. The exclusive boundary is persisted in server seconds.
function expiryAfterDanishDay(day: string) {
  const midnightUtc = Date.parse(day + 'T00:00:00Z') + 86400_000;
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Copenhagen', hour: '2-digit', hourCycle: 'h23' }).format(
    new Date(midnightUtc),
  );
  return midnightUtc / 1000 - Number(hour) * 3600;
}
export function signingLifecycle(row: UploadedAgreement): string {
  if (row.revoked_at) return 'Tilbagekaldt';
  if (row.valid_before !== null && row.valid_before <= nowSec()) return 'Udløbet';
  if (row.status === 'signed') return 'Aktiv';
  if (row.superseded_by) return 'Erstattet af ny version';
  if (row.status === 'draft') return 'Kladde';
  if (row.status === 'awaiting_customer' && row.expires_at !== null && row.expires_at <= nowSec()) return 'Underskriftslink udløbet';
  return 'Afventer godkendelse';
}
export function mayRevokeSigning(row: UploadedAgreement) {
  return (
    row.kind === 'poa' &&
    row.revoked_at === null &&
    (row.status === 'awaiting_veyro' || row.status === 'signed') &&
    (row.valid_before === null || row.valid_before > nowSec())
  );
}
export async function revokeSigning(env: Env, id: string, customerId: number, email: string) {
  const row = await signingById(env, id);
  const customer = await getCustomerById(env.DB, customerId);
  if (!customer || customer.email.toLowerCase() !== email.toLowerCase() || !row || row.kind !== 'poa' || row.customer_id !== customerId)
    throw missing();
  if (row.revoked_at) return row;
  const changed = await env.DB.prepare(
    `UPDATE signing_agreements SET revoked_at=unixepoch(),revoked_by=?,token_hash=NULL WHERE id=? AND customer_id=? AND kind='poa' AND revoked_at IS NULL
    AND status IN ('awaiting_veyro','signed') AND (valid_before IS NULL OR valid_before>unixepoch())`,
  )
    .bind(customer.email, id, customer.id)
    .run();
  const updated = (await signingById(env, id))!;
  if (!changed.meta.changes && !updated.revoked_at) throw conflict();
  return updated;
}
