import type { Env } from '../env';
import { nowSec } from './crypto';
import { sendEmail, type EmailMessage } from './email';

type Kind = 'invite' | 'receipt';
const sender = (env: Env) => env.EMAIL_FROM || 'Veyro <kontakt@veyro.dk>';
const encoder = new TextEncoder();
function encode(data: Uint8Array) {
  return btoa(String.fromCharCode(...data));
}
function decode(data: string) {
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}
async function key(env: Env) {
  const secret = env.MAIL_TOKEN_KEY || env.RESEND_API_KEY || (env.DEV_MODE === '1' ? 'local-test' : '');
  if (!secret) throw new Error('Mailnøglen er ikke konfigureret.');
  const derived = await crypto.subtle.digest('SHA-256', encoder.encode(`veyro:agreement-invitation:v1\0${secret}`));
  return crypto.subtle.importKey('raw', derived, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(env: Env, msg: EmailMessage) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), encoder.encode(JSON.stringify(msg)));
  return encode(iv) + '.' + encode(new Uint8Array(cipher));
}
async function open(env: Env, data: string): Promise<EmailMessage> {
  const [iv, cipher] = data.split('.');
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv!) }, await key(env), decode(cipher!));
  return JSON.parse(new TextDecoder().decode(clear));
}

export async function invitationStatement(
  env: Env,
  id: string,
  token: string,
  recipient: string,
  title: string,
  expiresAt: number,
  tokenHash: string,
) {
  const link = new URL('/underskriv/' + token, env.APP_URL).href;
  const expiry = new Date(expiresAt * 1000).toLocaleDateString('da-DK', { timeZone: 'Europe/Copenhagen' });
  const msg: EmailMessage = {
    to: recipient,
    subject: 'Læs og underskriv ' + title,
    text: `Du har fået aftalen »${title}« til underskrift hos Veyro. Dit personlige link gælder til ${expiry}.\n\n${link}\n\nDu får mulighed for at læse hele dokumentet, før du underskriver.`,
  };
  return env.DB.prepare(
    `INSERT OR IGNORE INTO signing_mail(agreement_id,kind,sender,payload,encrypted)
    SELECT id,'invite',?,?,1 FROM signing_agreements WHERE id=? AND token_hash=? AND status='awaiting_customer'`,
  ).bind(sender(env), await seal(env, msg), id, tokenHash);
}
export function receiptStatement(env: Env, id: string, operation: string, to: string, title: string, method: string) {
  const link = new URL('/underskriv/kopi/' + id, env.APP_URL).href;
  const msg: EmailMessage = {
    to,
    subject: 'Din underskrevne aftale hos Veyro',
    text: `Alle krævede parter har underskrevet »${title}«. Din godkendelsesmetode var ${method}. Åbn din personlige kopi efter login.\n\n${link}`,
  };
  return env.DB.prepare(
    `INSERT OR IGNORE INTO signing_mail(agreement_id,kind,sender,payload,encrypted)
    SELECT a.id,'receipt',?,?,0 FROM signing_agreements a JOIN signing_evidence e ON e.agreement_id=a.id WHERE a.id=? AND a.status='signed' AND e.operation=?`,
  ).bind(sender(env), JSON.stringify(msg), id, operation);
}

const deliverable = `(signing_mail.kind='receipt' OR EXISTS(SELECT 1 FROM signing_agreements a WHERE a.id=signing_mail.agreement_id
  AND a.status='awaiting_customer' AND a.expires_at>unixepoch() AND a.superseded_by IS NULL
  AND a.revoked_at IS NULL AND (a.valid_before IS NULL OR a.valid_before>unixepoch())
  AND (a.kind<>'poa' OR EXISTS(SELECT 1 FROM signing_poa_eligibility p WHERE p.customer_id=a.customer_id AND p.requires_veyro<=a.requires_veyro))))`;
export async function deliverSigningMail(env: Env, id: string, kind: Kind) {
  if (!env.RESEND_API_KEY) return;
  const now = nowSec();
  // Resend's idempotency window is 24h. Outside it, keep an ambiguous delivery for inspection.
  const row = await env.DB.prepare(
    `UPDATE signing_mail SET status='sending',attempts=attempts+1,next_at=?1+90,first_attempt_at=coalesce(first_attempt_at,?1)
    WHERE agreement_id=?2 AND kind=?3 AND status IN ('queued','sending') AND next_at<=?1 AND (first_attempt_at IS NULL OR first_attempt_at>?1-82800) AND ${deliverable}
    RETURNING payload,encrypted,sender,attempts`,
  )
    .bind(now, id, kind)
    .first<{ payload: string; encrypted: number; sender: string; attempts: number }>();
  if (!row) return;
  try {
    const msg = row.encrypted ? await open(env, row.payload) : JSON.parse(row.payload);
    await sendEmail(env, msg, { from: row.sender, idempotencyKey: `agreement-${id}-${kind}` });
    await env.DB.prepare("UPDATE signing_mail SET status='sent',payload=NULL WHERE agreement_id=? AND kind=?").bind(id, kind).run();
  } catch {
    await env.DB.prepare(
      "UPDATE signing_mail SET status='queued',next_at=? WHERE agreement_id=? AND kind=? AND attempts=? AND status='sending'",
    )
      .bind(now + Math.min(3600, 30 * 2 ** Math.min(row.attempts, 6)), id, kind, row.attempts)
      .run();
  }
}
export async function retrySigningMail(env: Env) {
  const now = nowSec();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM signing_agreements WHERE status='draft' AND created_at<?").bind(now - 86400),
    env.DB.prepare('DELETE FROM signing_otps WHERE expires_at<=?').bind(now),
    env.DB.prepare(
      "UPDATE signing_mail SET status='expired',payload=NULL WHERE kind='invite' AND status<>'sent' AND agreement_id IN (SELECT id FROM signing_agreements WHERE expires_at<=? OR status<>'awaiting_customer' OR superseded_by IS NOT NULL)",
    ).bind(now),
    env.DB.prepare("UPDATE signing_mail SET status='review' WHERE status IN ('queued','sending') AND first_attempt_at<=?").bind(
      now - 82800,
    ),
  ]);
  const rows = await env.DB.prepare(
    `SELECT agreement_id,kind FROM signing_mail WHERE status IN ('queued','sending') AND next_at<=? AND ${deliverable} ORDER BY next_at LIMIT 20`,
  )
    .bind(now)
    .all<{ agreement_id: string; kind: Kind }>();
  for (const row of rows.results) await deliverSigningMail(env, row.agreement_id, row.kind);
}
