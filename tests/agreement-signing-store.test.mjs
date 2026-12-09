import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import jpeg from 'jpeg-js';
import { Hono } from 'hono';
import { sessionMiddleware, csrfMiddleware } from '../src/lib/session.ts';
import signingRoutes from '../src/routes/agreement-signing.ts';
import customerRoutes from '../src/routes/account.ts';
import { normalizeSignatureImage } from '../src/lib/agreement-documents.ts';
import {
  createSigningDraft,
  sendSigningDraft,
  listSigning,
  signingBytes,
  signingByToken,
  signingOtp,
  applySignature,
  listSigningEvidence,
  retrySigningMail,
  revokeSigning,
  signingLifecycle,
  activeSigningInvitation,
  listSigningVersions,
} from '../src/lib/agreement-signing.ts';

let sql, env, mails, original, png;
const officer = 'efe@veyro.dk',
  recipient = 'intern@example.test';
const snapshot = {
  companyName: 'Fiktiv Veyro',
  companyCvr: '12345678',
  companyAddress: 'Testvej 1',
  contactName: 'Efe',
  contactEmail: officer,
};
const digest = (value) => createHash('sha256').update(value).digest('hex');
function memoryDB() {
  const prepare = (query, values = []) => {
    const args = [];
    let index = 0;
    const normalized = query.replace(/\?(\d*)/g, (_, n) => {
      const value = values[n ? Number(n) - 1 : index++];
      args.push(value instanceof ArrayBuffer ? new Uint8Array(value) : value);
      return '?';
    });
    const stmt = () => sql.prepare(normalized);
    return {
      bind: (...v) => prepare(query, v),
      all: () => ({ results: stmt().all(...args) }),
      run: () => ({ meta: { changes: Number(stmt().run(...args).changes) } }),
      first: (col) => {
        const r = stmt().get(...args);
        return r ? (col ? r[col] : r) : null;
      },
    };
  };
  return {
    prepare,
    batch: async (stmts) => {
      sql.exec('BEGIN');
      try {
        const rs = stmts.map((s) => s.run());
        sql.exec('COMMIT');
        return rs;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
function migration(name) {
  return readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8');
}
beforeEach(async () => {
  sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const file of ['0001_initial.sql', '0006_fuldmagter.sql', '0033_agreement_signing.sql', '0034_agreement_signing_sessions.sql'])
    sql.exec(migration(file));
  sql.prepare('INSERT INTO customers(email,name,created_at,updated_at) VALUES(?,?,0,0)').run(recipient, 'Fiktiv kunde');
  sql.prepare("UPDATE poa_settings SET value=? WHERE key='pilot_emails'").run(recipient);
  env = {
    DB: memoryDB(),
    APP_URL: 'https://kundepanel.example.test',
    ADMIN_EMAILS: officer + ',marcus@veyro.dk',
    NDA_SIGNERS: officer,
    RESEND_API_KEY: 'mock',
    RESEND_API_BASE: 'https://resend.example.test',
    TEST_LABEL: 'Testmiljø',
  };
  mails = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, req) => {
      expect(url).toBe('https://resend.example.test/emails');
      mails.push(JSON.parse(req.body));
      return Response.json({ id: 'simulated' });
    }),
  );
  const doc = await PDFDocument.create();
  doc.addPage().drawText('Fiktivt testdokument');
  original = await doc.save();
  png = await normalizeSignatureImage(jpeg.encode({ width: 8, height: 6, data: Buffer.alloc(8 * 6 * 4, 100) }).data);
});
afterEach(() => {
  vi.unstubAllGlobals();
  sql.close();
});
function draft(kind = 'poa', params = {}) {
  return createSigningDraft(env, {
    kind,
    customerId: 1,
    recipient,
    title: 'Fuldmagt til drift af hjemmeside',
    requiresVeyro: false,
    actor: officer,
    original,
    snapshot,
    ...params,
  });
}
async function issue(row) {
  return sendSigningDraft(env, row.id, officer, row.prepared_hash);
}
const tokenFrom = (mail) => mail.text.match(/\/underskriv\/([\w-]{43})/)[1];
async function consent(row, party, token) {
  const customer = party === 'customer',
    email = customer ? recipient : officer;
  await signingOtp(env, row.id, party, email, token);
  const code = mails.at(-1).text.match(/\b(\d{6})\b/)[1];
  const previewId = crypto.randomUUID(),
    previewSession = crypto.randomUUID();
  sql
    .prepare(
      `INSERT INTO agreement_signing_previews(id,agreement_id,session_hash,party,name,method,png,document_hash,expires_at) VALUES(?,?,?,?,?,'uploaded',?,?,unixepoch()+1800)`,
    )
    .run(previewId, row.id, previewSession, party, customer ? 'Fiktiv Kunde' : 'Fiktiv Veyro', png, row.prepared_hash);
  return {
    previewId,
    previewSession,
    party,
    email,
    token,
    expectedHash: row.prepared_hash,
    code,
    confirmed: true,
    authorized: true,
  };
}
describe('Versionslåst underskrift', () => {
  it('afslutter testfuldmagten én gang, bevarer begge godkendelser og sender én separat kvittering', async () => {
    const d = await draft();
    expect(d.requires_veyro).toBe(1);
    const r = await issue(d);
    await issue(d);
    expect(mails).toHaveLength(1);
    const token = tokenFrom(mails[0]);
    expect(await activeSigningInvitation(env, token)).toBe(true);
    expect(await signingByToken(env, token, recipient)).toMatchObject({ id: d.id });
    expect(await signingByToken(env, token, 'anden@example.test')).toBeNull();
    const args = await consent(r, 'customer', token);
    const both = await Promise.allSettled([applySignature(env, r.id, args), applySignature(env, r.id, args)]);
    expect(both.filter((x) => x.status === 'fulfilled').map((x) => x.value.status)).toEqual(['awaiting_veyro']);
    expect(await activeSigningInvitation(env, token)).toBe(false);
    expect(await signingByToken(env, token, recipient)).toBeNull();
    expect(await signingBytes(env, r.id, 'final')).toBeNull();
    expect(digest(await signingBytes(env, r.id, 'current'))).not.toBe(r.prepared_hash);
    const second = await consent(r, 'veyro');
    const result = await applySignature(env, r.id, second);
    expect(result.status).toBe('signed');
    expect(digest(await signingBytes(env, r.id, 'final'))).toBe(result.final_hash);
    expect(digest(await signingBytes(env, r.id, 'original'))).toBe(result.original_hash);
    expect((await listSigningEvidence(env, r.id)).map((x) => [x.party, x.document_hash])).toEqual([
      ['customer', r.prepared_hash],
      ['veyro', r.prepared_hash],
    ]);
    await retrySigningMail(env);
    expect(mails.filter((m) => m.subject === 'Din underskrevne aftale hos Veyro')).toHaveLength(1);
    expect(mails.at(-1).text).toContain('/underskriv/kopi/' + r.id);
    expect(mails.at(-1).text).not.toContain(token);
    expect(sql.prepare('SELECT count(*) AS n FROM poas').get().n).toBe(0);
  });
  it('tilbagekalder en fuldmagt uden at omskrive de endelige underskrifter, og gemmer udløbsdagen i den version', async () => {
    const r = await issue(await draft('poa', { validUntil: '2030-07-14' }));
    expect(new Date(r.valid_before * 1000).toISOString()).toBe('2030-07-14T22:00:00.000Z');
    const token = tokenFrom(mails.at(-1));
    await applySignature(env, r.id, await consent(r, 'customer', token));
    const signed = await applySignature(env, r.id, await consent(r, 'veyro'));
    expect(signingLifecycle(signed)).toBe('Aktiv');
    await expect(revokeSigning(env, r.id, 1, officer)).rejects.toMatchObject({ status: 404 });
    const revoked = await revokeSigning(env, r.id, 1, recipient);
    expect(revoked.status).toBe('signed');
    expect(signingLifecycle(revoked)).toBe('Tilbagekaldt');
    expect(await revokeSigning(env, r.id, 1, recipient)).toMatchObject({ revoked_at: revoked.revoked_at });
    expect(digest(await signingBytes(env, r.id, 'final'))).toBe(signed.final_hash);
    expect(signingLifecycle({ ...signed, valid_before: 1 })).toBe('Udløbet');
  });
  it('kræver pilotadgang under godkendelse, og kræver signerrolle for en uploadet NDA', async () => {
    const p = await issue(await draft()),
      t = tokenFrom(mails.at(-1));
    sql.exec("UPDATE poa_settings SET value='' WHERE key='pilot_emails'");
    await expect(signingOtp(env, p.id, 'customer', recipient, t)).rejects.toMatchObject({ status: 403 });
    await expect(draft()).rejects.toMatchObject({ status: 403 });
    const nda = await issue(await draft('nda'));
    const token = tokenFrom(mails.at(-1));
    const pending = await applySignature(env, nda.id, await consent(nda, 'customer', token));
    expect(pending.status).toBe('awaiting_veyro');
    await expect(signingOtp(env, nda.id, 'veyro', 'marcus@veyro.dk')).rejects.toMatchObject({ status: 403 });
  });
  it('udsteder en ny dokumentversion med nye godkendelser og lukker det ældre link ved afsendelse', async () => {
    const r = await issue(await draft('contract'));
    const token = tokenFrom(mails.at(-1));
    const replacement = await draft('contract', {
      replacesId: r.id,
      snapshot: { ...snapshot, contactName: 'Marcus', contactEmail: 'marcus@veyro.dk' },
    });
    expect(replacement.family_id).toBe(r.id);
    expect(replacement.version).toBe(2);
    expect(replacement.prepared_hash).not.toBe(r.prepared_hash);
    expect(await signingByToken(env, token, recipient)).toMatchObject({ id: r.id });
    await issue(replacement);
    expect(await activeSigningInvitation(env, token)).toBe(false);
    expect(await signingByToken(env, token, recipient)).toBeNull();
    expect((await listSigning(env, { kind: 'contract' })).map((a) => a.id)).toEqual([replacement.id]);
    expect((await listSigningVersions(env, r.id)).map((row) => row.version)).toEqual([2, 1]);
    const token2 = tokenFrom(mails.at(-1));
    sql.prepare('UPDATE signing_agreements SET expires_at=1 WHERE id=?').run(replacement.id);
    expect(await signingByToken(env, token2, recipient)).toBeNull();
  });
  it('lader præcis én af to samtidige erstatningskladder afløse samme version', async () => {
    const first = await issue(await draft('contract'));
    const a = await draft('contract', { replacesId: first.id, title: 'Version A' });
    const b = await draft('contract', { replacesId: first.id, title: 'Version B' });
    const attempts = await Promise.allSettled([issue(a), issue(b)]);
    expect(attempts.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((x) => x.status === 'rejected')[0].reason.status).toBe(409);
    expect((await listSigningVersions(env, first.id)).map((x) => x.version)).toEqual([2, 1]);
    expect(mails).toHaveLength(2);
  });
  it('genbruger leveringsnøglen og den samme invitation ved en uklar kvittering fra mailudbyderen', async () => {
    const calls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, options) => {
        calls.push({ key: options.headers['Idempotency-Key'], body: options.body });
        if (calls.length === 1) throw Error('mocked lost response');
        return Response.json({ id: 'simulated-delivery' });
      }),
    );
    const record = await issue(await draft('contract'));
    expect(calls).toHaveLength(1);
    sql.prepare('UPDATE signing_mail SET next_at=0 WHERE agreement_id=?').run(record.id);
    await retrySigningMail(env);
    await retrySigningMail(env);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(calls[1]);
    expect(sql.prepare('SELECT status,payload FROM signing_mail WHERE agreement_id=?').get(record.id)).toMatchObject({
      status: 'sent',
      payload: null,
    });
  });
  it('beskytter invitation, dokument, kvittering og tilbagekaldelse mod en anden indlogget kunde', async () => {
    sql.exec(migration('0015_free_tools.sql'));
    const other = 'anden-kunde@example.test',
      cookie = 'local-wrong-account-session-'.padEnd(43, '0');
    sql.prepare('INSERT INTO customers(email,name,created_at,updated_at) VALUES(?,?,0,0)').run(other, 'Anden testkunde');
    sql
      .prepare('INSERT INTO sessions(id_hash,email,csrf_token,expires_at,created_at) VALUES(?,?,?,unixepoch()+1000,unixepoch())')
      .run(digest(cookie), other, 'test-csrf');
    const r = await issue(await draft()),
      token = tokenFrom(mails.at(-1));
    const app = new Hono()
      .use('*', sessionMiddleware, csrfMiddleware)
      .route('/underskriv', signingRoutes)
      .route('/konto', customerRoutes);
    function request(path, fields) {
      const headers = { Cookie: '__Host-vk_session=' + cookie };
      return app.request(
        new Request(
          env.APP_URL + path,
          fields ? { method: 'POST', headers, body: new URLSearchParams({ _csrf: 'test-csrf', ...fields }) } : { headers },
        ),
        {},
        env,
      );
    }
    const intro = await request('/underskriv/' + token);
    expect(await intro.text()).toContain('Log ind til aftalen');
    expect((await request('/underskriv/' + token + '/pdf')).status).toBe(404);
    await applySignature(env, r.id, await consent(r, 'customer', token));
    await applySignature(env, r.id, await consent(r, 'veyro'));
    const copy = await request('/underskriv/kopi/' + r.id);
    expect(copy.headers.get('Content-Type')).not.toContain('application/pdf');
    expect(await copy.text()).not.toContain(r.title);
    expect((await request('/konto/aftaler/dokument/' + r.id + '/pdf')).status).toBe(404);
    expect((await request('/konto/aftaler/dokument/' + r.id + '/tilbagekald', {})).status).toBe(404);
    expect(sql.prepare('SELECT revoked_at FROM signing_agreements WHERE id=?').get(r.id).revoked_at).toBeNull();
  });
  it('kontrollerer en udskiftet forhåndsvisning og ændrede pilotregler ved selve lagringen', async () => {
    const r = await issue(await draft()),
      token = tokenFrom(mails.at(-1));
    const args = await consent(r, 'customer', token);
    await expect(applySignature(env, r.id, { ...args, previewId: 'tidligere', previewSession: 'session' })).rejects.toMatchObject({
      status: 409,
    });
    const batch = env.DB.batch;
    env.DB.batch = (stmts) => {
      sql.exec("UPDATE poa_settings SET value='' WHERE key='pilot_emails'");
      return batch(stmts);
    };
    await expect(applySignature(env, r.id, args)).rejects.toMatchObject({ status: 409 });
    expect(await listSigningEvidence(env, r.id)).toHaveLength(0);
  });
  it('bevarer kundens tidligere underskrevne og tilbagekaldte version efter oprydning', async () => {
    const a = await issue(await draft()),
      token = tokenFrom(mails.at(-1));
    await applySignature(env, a.id, await consent(a, 'customer', token));
    const final = await applySignature(env, a.id, await consent(a, 'veyro'));
    await revokeSigning(env, a.id, 1, recipient);
    const b = await issue(await draft('poa', { replacesId: a.id }));
    await retrySigningMail(env);
    expect(digest(await signingBytes(env, a.id, 'final'))).toBe(final.final_hash);
    expect(await listSigningEvidence(env, a.id)).toHaveLength(2);
    expect((await listSigningVersions(env, b.id)).map((a) => a.version)).toEqual([2, 1]);
    const history = await listSigning(env, { customerId: 1 });
    expect(history.find((x) => x.id === a.id).revoked_at).toBeTruthy();
    expect(history.find((x) => x.id === b.id).status).toBe('awaiting_customer');
  });
});
