import { Hono, type Context } from 'hono';
import { html } from 'hono/html';
import type { AppEnv } from '../env';
import {
  identifyForm,
  findAddressed,
  hasScope,
  identities,
  requestAgreementLogin,
  useAgreementLogin,
  verifyLoginForm,
  type SigningIdentity,
} from '../lib/agreement-access';
import { readSignatureUpload } from '../lib/agreement-signature-image';
import { nowSec } from '../lib/crypto';
import { pdfResponse } from '../lib/nda-docs';
import {
  activeSigningInvitation,
  applySignature,
  canCountersign,
  listSigningEvidence,
  previewSigningImage,
  signingById,
  signingBytes,
  signingOtp,
  SigningError,
  type UploadedAgreement,
} from '../lib/agreement-signing';
import { render } from '../render';
import { confirmSignature, signatureInput } from '../views/agreement-signing';
import { errorPage } from '../views/pages';

type C = Context<AppEnv>;
type Party = 'customer' | 'veyro';
type Method = 'drawn' | 'uploaded';
type Target = { row: UploadedAgreement; who: SigningIdentity; party: Party; token?: string; base: string };
type Preview = { id: string; name: string; method: Method; png: ArrayBuffer; document_hash: string };
const router = new Hono<AppEnv>();
const root = '/underskriv';
function missing() {
  return new SigningError(
    404,
    'Linket kan være brugt eller udløbet. En færdig kopi kan åbnes fra kvitteringen eller fra Aftaler og dokumenter.',
  );
}
router.onError((err, c) => {
  if (!(err instanceof SigningError)) throw err;
  return render(
    c,
    'Aftalen kunne ikke åbnes',
    errorPage('Aftalen kunne ikke åbnes', err.message, { href: '/konto/aftaler', label: 'Aftaler og dokumenter' }),
    { status: err.status },
  );
});
for (const copy of [true, false]) {
  const route = copy ? '/kopi/:key' : '/:key';
  const base = (key: string) => root + (copy ? '/kopi/' : '/') + encodeURIComponent(key);
  router.post(route + '/login', (c) => requestAgreementLogin(c, c.req.param('key')!, copy, base(c.req.param('key')!)));
  router.get(route + '/login/:challenge', (c) => verifyLoginForm(c, c.req.path));
  router.post(route + '/login/:challenge', (c) =>
    useAgreementLogin(c, c.req.param('key')!, copy, base(c.req.param('key')!), c.req.param('challenge')!),
  );
}
router.get('/kopi/:key', async (c) => {
  const id = c.req.param('key');
  for (const who of await identities(c)) {
    const row = await findAddressed(c, id, true, who.email);
    if (row && (await hasScope(c, row.id, who))) {
      const pdf = await signingBytes(c.env, row.id, 'final');
      if (!pdf) throw missing();
      return pdfResponse(pdf, 'Aftale-v' + row.version + '.pdf', true);
    }
  }
  return identifyForm(c, c.req.path);
});

async function current(c: C, party: Party, key: string): Promise<Target | null> {
  const base = root + (party === 'veyro' ? '/veyro/' : '/') + encodeURIComponent(key);
  if (party === 'veyro') {
    const session = c.get('session');
    if (!session) return null;
    const row = await signingById(c.env, key);
    if (!row || !canCountersign(c.env, row, session.email)) throw missing();
    return { row, who: { email: session.email, sessionHash: session.idHash }, party, base };
  }
  for (const who of await identities(c)) {
    const row = await findAddressed(c, key, false, who.email);
    if (row && (await hasScope(c, row.id, who))) return { row, who, party, token: key, base };
  }
  return null;
}

async function makePreview(c: C, t: Target) {
  const b = await c.req.parseBody();
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 120 || /[\u0000-\u001f]/.test(name)) throw new SigningError(400, 'Indtast dit fulde navn.');
  if (b.version_hash !== t.row.prepared_hash) throw new SigningError(409, 'Dokumentversionen er ændret. Åbn aftalen igen.');
  let image: Awaited<ReturnType<typeof readSignatureUpload>>;
  try {
    image = await readSignatureUpload(b);
  } catch {
    throw new SigningError(400, 'Billedet kunne ikke læses. Vælg et almindeligt PNG- eller JPG-billede.');
  }
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO agreement_signing_previews(id,agreement_id,session_hash,party,name,method,png,document_hash,expires_at)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(agreement_id,session_hash,party) DO UPDATE SET id=excluded.id,
    name=excluded.name,method=excluded.method,png=excluded.png,document_hash=excluded.document_hash,expires_at=excluded.expires_at`,
  )
    .bind(id, t.row.id, t.who.sessionHash, t.party, name, image.method, image.png, t.row.prepared_hash, nowSec() + 1800)
    .run();
  return c.redirect(t.base + '/vis/' + id, 303);
}
async function loadPreview(c: C, t: Target) {
  const item = await c.env.DB.prepare(
    'SELECT id,name,method,png,document_hash FROM agreement_signing_previews WHERE id=? AND agreement_id=? AND session_hash=? AND party=? AND document_hash=? AND expires_at>?',
  )
    .bind(c.req.param('preview') ?? '', t.row.id, t.who.sessionHash, t.party, t.row.prepared_hash, nowSec())
    .first<Preview>();
  if (!item) throw new SigningError(410, 'Forhåndsvisningen er udløbet eller erstattet. Åbn aftalen og vælg din underskrift igen.');
  return item;
}

for (const party of ['veyro', 'customer'] as const) {
  const prefix = party === 'veyro' ? '/veyro/:key' : '/:key';
  const resolve = async (c: C, display = false) => {
    const target = await current(c, party, c.req.param('key') ?? '');
    if (target) return target;
    if (party === 'veyro' && !c.get('session')) return c.redirect('/admin/login', 303);
    if (display && party === 'customer') {
      if (!(await activeSigningInvitation(c.env, c.req.param('key') ?? ''))) {
        throw new SigningError(410, 'Linket er brugt, udløbet eller erstattet. Du kan åbne en færdig kopi fra din kvittering.');
      }
      return identifyForm(c, c.req.path);
    }
    throw missing();
  };
  router.get(prefix, async (c) => {
    const t = await resolve(c, true);
    if (t instanceof Response) return t;
    const evidence = await listSigningEvidence(c.env, t.row.id);
    return render(
      c,
      'Underskriv aftalen',
      signatureInput({
        base: t.base,
        csrf: c.get('csrf'),
        hash: t.row.prepared_hash,
        title: t.row.title,
        version: t.row.version,
        recipient: t.who.email,
        evidence: evidence.map((e) => 'Underskrevet af ' + e.name + ' (' + e.email + ')'),
      }),
      { nav: 'aftaler' },
    );
  });
  router.get(prefix + '/pdf', async (c) => {
    const t = await resolve(c);
    if (t instanceof Response) return t;
    const bytes = await signingBytes(c.env, t.row.id, 'current');
    if (!bytes) throw missing();
    return pdfResponse(bytes, 'Aftale-v' + t.row.version + '.pdf', true);
  });
  router.post(prefix + '/vis', async (c) => {
    const t = await resolve(c);
    return t instanceof Response ? t : makePreview(c, t);
  });
  const preview = prefix + '/vis/:preview';
  async function review(c: C, t: Target, p: Preview, extra: { otpSent?: boolean; devCode?: string | null; error?: string } = {}) {
    return render(
      c,
      'Gennemse og underskriv',
      confirmSignature({
        base: t.base,
        csrf: c.get('csrf'),
        preview: p.id,
        name: p.name,
        title: t.row.title,
        version: t.row.version,
        email: t.who.email,
        ...extra,
      }),
      { nav: 'aftaler' },
    );
  }
  router.get(preview, async (c) => {
    const t = await resolve(c);
    if (t instanceof Response) return t;
    return review(c, t, await loadPreview(c, t));
  });
  router.get(preview + '/pdf', async (c) => {
    const t = await resolve(c);
    if (t instanceof Response) return t;
    const p = await loadPreview(c, t);
    const bytes = await previewSigningImage(c.env, t.row.id, {
      party: t.party,
      name: p.name,
      email: t.who.email,
      method: p.method,
      png: new Uint8Array(p.png),
    });
    return pdfResponse(bytes, 'Underskrift-forhaandsvisning.pdf', true);
  });
  router.post(preview + '/kode', async (c) => {
    const t = await resolve(c);
    if (t instanceof Response) return t;
    const p = await loadPreview(c, t);
    const otp = await signingOtp(c.env, t.row.id, t.party, t.who.email, t.token);
    return review(c, t, p, { otpSent: !otp.devCode, devCode: otp.devCode });
  });
  router.post(preview + '/bekraeft', async (c) => {
    const t = await resolve(c);
    if (t instanceof Response) return t;
    const p = await loadPreview(c, t);
    const b = await c.req.parseBody();
    let result: UploadedAgreement;
    try {
      result = await applySignature(c.env, t.row.id, {
        party: t.party,
        email: t.who.email,
        token: t.token,
        code: String(b.code || ''),
        expectedHash: p.document_hash,
        previewId: p.id,
        previewSession: t.who.sessionHash,
        confirmed: b.read === '1',
        authorized: b.authorized === '1',
      });
    } catch (e) {
      if (e instanceof SigningError && e.status === 400) return review(c, t, p, { error: e.message });
      throw e;
    }
    await c.env.DB.prepare('DELETE FROM agreement_signing_previews WHERE agreement_id=? AND party=?').bind(result.id, t.party).run();
    return render(
      c,
      'Underskriften er registreret',
      html`<div class="narrow stack">
        <h1>Underskriften er registreret</h1>
        <p>${result.title} · Version ${result.version}</p>
        ${result.status === 'signed'
          ? html`<p>Alle krævede underskrifter er modtaget.</p>
              ${party === 'customer'
                ? html`<a href="/underskriv/kopi/${result.id}">Åbn din underskrevne PDF</a>`
                : html`<a href="/admin/aftaler">Tilbage til Aftaler</a>`}`
          : html`<p>Aftalen afventer nu Veyros underskrift. Du får en kvittering med adgang til din kopi, når aftalen er færdig.</p>`}
      </div>`,
    );
  });
}

export default router;
