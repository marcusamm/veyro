import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { html } from 'hono/html';
import type { AppEnv } from '../env';
import { nowSec, randomToken, sha256Hex } from './crypto';
import { normalizeEmail, rateLimit } from './db';
import { sendEmail } from './email';
import { signingByToken, signingById, SigningError, type UploadedAgreement } from './agreement-signing';
import { render } from '../render';
import { csrfField } from '../views/layout';

type C = Context<AppEnv>;
export type SigningIdentity = { email: string; sessionHash: string };
const HTTPS = (c: C) => new URL(c.req.url).protocol === 'https:';
const cookieName = (c: C) => (HTTPS(c) ? '__Host-veyro_agreement' : 'veyro_agreement');
export async function identities(c: C): Promise<SigningIdentity[]> {
  const loggedIn = c.get('session');
  const result = loggedIn ? [{ email: loggedIn.email, sessionHash: loggedIn.idHash }] : [];
  const key = getCookie(c, cookieName(c));
  if (!key || !/^[\w-]{43}$/.test(key)) return result;
  const sessionHash = await sha256Hex(key);
  const guest = await c.env.DB.prepare(
    "SELECT email FROM agreement_signing_access WHERE token_hash=? AND purpose='session' AND expires_at>?",
  )
    .bind(sessionHash, nowSec())
    .first<{ email: string }>();
  if (guest) result.push({ email: guest.email, sessionHash });
  return result;
}
export async function hasScope(c: C, id: string, who: SigningIdentity) {
  if (c.get('session')?.idHash === who.sessionHash) return true;
  return !!(await c.env.DB.prepare(
    "SELECT 1 FROM agreement_signing_access WHERE agreement_id=? AND token_hash=? AND email=? AND purpose='session' AND expires_at>?",
  )
    .bind(id, who.sessionHash, who.email, nowSec())
    .first());
}
export async function findAddressed(
  c: C,
  locator: string,
  copy: boolean,
  email: string,
): Promise<UploadedAgreement | null> {
  if (!copy) return signingByToken(c.env, locator, email);
  const row = await signingById(c.env, locator);
  return row && row.status === 'signed' && row.recipient === email ? row : null;
}
export function identifyForm(c: C, path: string) {
  return render(
    c,
    'Log ind til aftalen',
    html`<div class="narrow stack">
      <h1>Log ind til aftalen</h1>
      <p>Indtast den mailadresse, som modtog aftalen. Vi sender et loginlink til den adresse.</p>
      <form method="post" action="${path}/login" class="card stack">
        ${csrfField(c.get('csrf'))}
        <label class="field">Din mailadresse<input type="email" name="email" autocomplete="email" required /></label>
        <button class="btn btn-primary">Send loginlink</button>
      </form>
    </div>`,
  );
}
export async function requestAgreementLogin(c: C, locator: string, copy: boolean, path: string) {
  const form = await c.req.parseBody();
  const email = normalizeEmail(form.email);
  const db = c.env.DB;
  if (!email) throw new SigningError(400, 'Indtast en gyldig mailadresse.');
  const ipHash = await sha256Hex(c.req.header('CF-Connecting-IP') || 'lokal');
  if (
    !(await rateLimit(db, 'sign-login-ip:' + ipHash, 20, 900)) ||
    !(await rateLimit(db, 'sign-login:' + (await sha256Hex(email)), 5, 900))
  )
    throw new SigningError(429, 'Der er bedt om flere loginlinks. Prøv igen om lidt.');
  const row = await findAddressed(c, locator, copy, email);
  if (row) {
    const key = randomToken(),
      keyHash = await sha256Hex(key);
    await db
      .prepare(
        "INSERT INTO agreement_signing_access(token_hash,agreement_id,email,purpose,expires_at) VALUES(?,?,?,'login',?)",
      )
      .bind(keyHash, row.id, email, nowSec() + 900)
      .run();
    const url = new URL(path + '/login/' + key, c.env.APP_URL || new URL(c.req.url).origin);
    try {
      if (
        !(await sendEmail(c.env, {
          to: email,
          subject: 'Log ind til din aftale med Veyro',
          text: 'Åbn linket for at bekræfte dit login til aftalen. Linket virker i 15 minutter.\n\n' + url.href,
        }))
      )
        throw Error('Mail mangler');
    } catch {
      await db.prepare('DELETE FROM agreement_signing_access WHERE token_hash=?').bind(keyHash).run();
      throw new SigningError(502, 'Loginlinket kunne ikke sendes. Prøv igen om lidt.');
    }
  }
  return render(
    c,
    'Tjek din mail',
    html`<div class="narrow stack">
      <h1>Tjek din mail</h1>
      <p>Hvis adressen er modtager af aftalen, får du et loginlink fra Veyro.</p>
    </div>`,
  );
}
export function verifyLoginForm(c: C, path: string) {
  return render(
    c,
    'Bekræft login',
    html`<form action="${path}" method="post" class="card stack narrow">
      <h1>Åbn din aftale</h1>
      ${csrfField(c.get('csrf'))}<button class="btn btn-primary">Bekræft login til aftalen</button>
    </form>`,
  );
}
export async function useAgreementLogin(c: C, locator: string, copy: boolean, path: string, challenge: string) {
  const db = c.env.DB,
    hash = await sha256Hex(challenge);
  const row = await db
    .prepare(
      "SELECT email,agreement_id FROM agreement_signing_access WHERE token_hash=? AND purpose='login' AND expires_at>?",
    )
    .bind(hash, nowSec())
    .first<{ email: string; agreement_id: string }>();
  if (!row || (await findAddressed(c, locator, copy, row.email))?.id !== row.agreement_id)
    throw new SigningError(410, 'Loginlinket er brugt eller udløbet.');
  const token = randomToken();
  const result = await db
    .prepare(
      "UPDATE agreement_signing_access SET token_hash=?,purpose='session',expires_at=? WHERE token_hash=? AND purpose='login' AND expires_at>?",
    )
    .bind(await sha256Hex(token), nowSec() + 3600, hash, nowSec())
    .run();
  if (!result.meta.changes) throw new SigningError(410, 'Loginlinket er brugt eller udløbet.');
  setCookie(c, cookieName(c), token, { secure: HTTPS(c), httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 3600 });
  return c.redirect(path, 303);
}
