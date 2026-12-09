import { Hono, type Context } from 'hono';
import { html } from 'hono/html';
import type { AppEnv } from '../env';
import { render } from '../render';
import { adminGuard } from './admin-guard';
import { getCustomerById, normalizeEmail } from '../lib/db';
import { getSettings, expireDue, STATUS_LABEL as poaLabels, type PoaStatus } from '../lib/poa';
import { canSignForVeyro, listAll as listNdas, STATUS_LABEL as ndaLabels } from '../lib/nda';
import { formatDateTime } from '../lib/format';
import {
  canCountersign,
  createSigningDraft,
  listSigning,
  listSigningVersions,
  sendSigningDraft,
  signingById,
  signingBytes,
  signingLifecycle,
  SigningError,
  type SigningKind,
} from '../lib/agreement-signing';
import { MAX_AGREEMENT_PDF_BYTES, type AgreementPdfSnapshot } from '../lib/agreement-documents';
import {
  NativeSourceError,
  agreementContacts,
  nativeById,
  nativeKind,
  nativePdf,
  openNativeInvitation,
  prepareNative,
  sendNative,
  sourceLocation,
  sourceOptions,
} from '../lib/agreement-sources';
import {
  agreementsAdminList,
  agreementPreview,
  AGREEMENT_BASE as B,
  composer,
  composerScript,
  kinds,
  type AgreementListItem,
  type ComposerValues,
  type CustomerOption,
} from '../views/admin-agreements';
import { errorPage } from '../views/pages';

const adminAgreements = new Hono<AppEnv>();
const opts = { nav: 'admin-aftaler' as const, admin: true };
const who = (c: Context<AppEnv>) => c.get('session')!.email;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
function kindOf(v: unknown): SigningKind | null {
  return v === 'contract' || v === 'poa' || v === 'nda' ? v : null;
}
const labels = {
  draft: 'Kladde',
  awaiting_customer: 'Afventer kunden',
  awaiting_veyro: 'Afventer Veyro',
  signed: 'Underskrevet',
};
const deliveryNotices: Record<string, string> = {
  afsendt: 'Aftalen er sendt til underskrift.',
  koe: 'Invitationen ligger i mailkøen.',
  kontroller: 'Mailudbyderen har ikke bekræftet afsendelsen. Kontrollér leveringen, før der udstedes et nyt link.',
  lukket: 'Denne invitation er udløbet eller erstattet.',
};
const deliveryLabels: Record<string, string> = {
  queued: 'I kø til afsendelse',
  sending: 'Sender til mailudbyderen',
  sent: 'Afleveret til mailudbyderen',
  expired: 'Udløbet eller erstattet',
  cancelled: 'Afsendelsen er annulleret',
  review: 'Kontrollér leveringen i Resend',
};
function mailStatus(status: string) {
  return Object.hasOwn(deliveryLabels, status) ? deliveryLabels[status] : 'Leveringsstatus ukendt';
}
function deliveryNotice(status: string | null) {
  if (status === 'sent') return 'afsendt';
  if (status === 'review') return 'kontroller';
  if (status === 'expired' || status === 'cancelled') return 'lukket';
  return 'koe';
}
function fail(c: Context<AppEnv>, msg: string, status: 400 | 403 | 404 | 409 | 410 | 429 | 502 = 400) {
  return render(c, 'Aftaler', errorPage('Aftaler', msg, { href: B, label: 'Til aftaler' }), { ...opts, status });
}
adminAgreements.use('*', adminGuard);
adminAgreements.onError((error, c) => {
  if (error instanceof NativeSourceError || error instanceof SigningError)
    return fail(c, error.message, error.status as 400);
  throw error;
});

adminAgreements.get('/', async (c) => {
  const kind = kindOf(c.req.query('type')) || 'contract';
  const uploads = await listSigning(c.env, { kind });
  const rows: AgreementListItem[] = uploads.map((row) => ({
    title: row.title,
    customer: row.customer_name,
    version: row.version,
    signing: labels[row.status],
    state: signingLifecycle(row),
    detail: B + '/dokument/' + row.id,
    pdf: row.status === 'signed' || row.status === 'awaiting_veyro' ? B + '/dokument/' + row.id + '/pdf' : undefined,
    approve:
      row.status === 'awaiting_veyro' && canCountersign(c.env, row, who(c)) ? '/underskriv/veyro/' + row.id : undefined,
    note: row.status === 'awaiting_veyro' ? 'Kunden har underskrevet.' : undefined,
    updated: row.sent_at || row.created_at,
  }));
  if (kind === 'nda') {
    const [ndas, invitationRows] = await Promise.all([
      listNdas(c.env.DB, null),
      c.env.DB.prepare(
        `SELECT n.id,i.state,i.expires_at FROM agreement_native_invitations i
        JOIN nda_versions v ON v.id=i.nda_version_id JOIN ndas n ON n.id=v.nda_id AND n.current_version=v.version
        WHERE i.sent_at IS NOT NULL AND i.superseded_at IS NULL AND i.source_hash=v.content_hash`,
      ).all<{ id: number; state: string; expires_at: number }>(),
    ]);
    const invitations = new Map(invitationRows.results.map((i) => [i.id, i]));
    for (const n of ndas) {
      const invite = invitations.get(n.id);
      const expired = invite && !n.customer_approved_at && invite.expires_at <= Math.floor(Date.now() / 1000);
      const both = Boolean(n.customer_approved_at && n.veyro_approved_at);
      rows.push({
        title: n.number + (n.project ? ' · ' + n.project : ''),
        customer: n.company_name || n.email || '–',
        version: n.current_version,
        signing: both ? 'Underskrevet' : ndaLabels[n.status],
        state: ndaLabels[n.status],
        detail: '/admin/nda/' + n.id,
        pdf: both
          ? '/admin/nda/' + n.id + '/aftale.pdf'
          : n.customer_approved_at || n.veyro_approved_at
            ? '/admin/nda/' + n.id + '/udkast.pdf'
            : undefined,
        approve:
          n.status === 'awaiting_veyro' && n.deletion_status === 'none' && canSignForVeyro(c.env, who(c))
            ? '/admin/nda/' + n.id + '#godkend'
            : undefined,
        note: n.customer_approved_at
          ? 'Kunden godkendte ' + formatDateTime(n.customer_approved_at)
          : n.veyro_approved_at
            ? 'Veyro godkendte ' + formatDateTime(n.veyro_approved_at)
            : undefined,
        delivery: invite ? 'Invitation · ' + mailStatus(invite.state) : undefined,
        recovery:
          expired && n.deletion_status === 'none'
            ? 'Linket er udløbet. Åbn aftalen og vælg »Ret aftalen« for at sende en ny invitation.'
            : undefined,
        updated: n.updated_at,
      });
    }
  }
  if (kind === 'poa') {
    await expireDue(c.env.DB);
    const { results } = await c.env.DB.prepare(
      `SELECT p.id,p.number,p.project,p.version,p.status,p.approved_at,p.veyro_accepted_at,coalesce(json_extract(p.snapshot_json,'$.requires_veyro_acceptance'),0) requires_veyro,p.updated_at,coalesce(nullif(p.company_name,''),c.company,c.name,c.email) customer,
      i.state delivery_state, (i.state<>'cancelled' AND p.deletion_status='none' AND i.expires_at>unixepoch()) invited
      FROM poas p JOIN customers c ON c.id=p.customer_id LEFT JOIN agreement_native_invitations i ON i.poa_id=p.id
        AND i.sent_at IS NOT NULL AND i.superseded_at IS NULL AND (i.source_form=p.draft_json OR i.source_hash=p.content_hash)
      ORDER BY p.updated_at DESC`,
    ).all<{
      id: number;
      number: string;
      project: string | null;
      version: number;
      customer: string;
      status: PoaStatus;
      approved_at: number | null;
      veyro_accepted_at: number | null;
      requires_veyro: number;
      updated_at: number;
      invited: number;
      delivery_state: string | null;
    }>();
    for (const p of results)
      rows.push({
        title: p.number + (p.project ? ' · ' + p.project : ''),
        customer: p.customer,
        version: p.version,
        signing:
          p.status === 'pending'
            ? 'Afventer Veyro'
            : p.approved_at
              ? p.requires_veyro && !p.veyro_accepted_at
                ? 'Kun kunden har godkendt'
                : 'Underskrevet'
              : p.invited
                ? 'Afventer kunden'
                : 'Kladde',
        state: poaLabels[p.status],
        detail: '/admin/fuldmagter/' + p.id,
        pdf: p.approved_at ? '/admin/fuldmagter/' + p.id + '/pdf' : undefined,
        delivery: p.delivery_state ? 'Invitation · ' + mailStatus(p.delivery_state) : undefined,
        updated: p.updated_at,
      });
  }
  const msg = c.req.query('besked') || '';
  const notice = Object.hasOwn(deliveryNotices, msg) ? deliveryNotices[msg] : undefined;
  return render(
    c,
    'Aftaler',
    agreementsAdminList(
      kind,
      rows.sort((a, b) => b.updated - a.updated),
      notice,
    ),
    opts,
  );
});

adminAgreements.get('/formular.js', (c) =>
  c.body(composerScript, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'private, no-store' }),
);
async function showForm(c: Context<AppEnv>, values: ComposerValues, error?: string) {
  const [customers, people, sources, s] = await Promise.all([
    c.env.DB.prepare(
      "SELECT id,coalesce(nullif(company,''),nullif(name,''),email) display,email FROM customers ORDER BY display COLLATE NOCASE",
    ).all<CustomerOption>(),
    agreementContacts(c.env),
    sourceOptions(c.env.DB),
    getSettings(c.env.DB),
  ]);
  return render(
    c,
    'Send til underskrift',
    composer({
      csrf: c.get('csrf'),
      customers: customers.results,
      people,
      sources,
      values,
      company: s.veyro_legal_name,
      cvr: s.veyro_cvr,
      address: s.veyro_address,
      requirePoa: s.require_veyro_acceptance,
      error,
    }),
    { ...opts, status: error ? 400 : 200 },
  );
}
adminAgreements.get('/ny', async (c) => {
  const reuse = c.req.query('kladde'),
    replaces = c.req.query('ny-version'),
    native = c.req.query('kildekladde');
  if (native) {
    const row = await nativeById(c.env.DB, native);
    if (!row || row.created_by !== who(c) || row.state !== 'draft') return fail(c, 'Kladden findes ikke.', 404);
    const snap = JSON.parse(row.display_json) as AgreementPdfSnapshot;
    const source = (await sourceLocation(c.env.DB, row, true))?.split('/').pop();
    return showForm(c, {
      kind: nativeKind(row),
      source: nativeKind(row) + '-' + source,
      customerId: row.customer_id,
      recipient: row.recipient,
      title: snap.title,
      contact: snap.contactEmail,
      requiresVeyro: snap.requiresVeyro,
    });
  }
  if (reuse || replaces) {
    const row = await signingById(c.env, (reuse || replaces)!);
    if (!row || (reuse && (row.status !== 'draft' || row.created_by !== who(c))) || (replaces && row.status === 'draft'))
      return fail(c, 'Dokumentet findes ikke.', 404);
    const snap = JSON.parse(row.snapshot_json) as AgreementPdfSnapshot;
    return showForm(c, {
      kind: row.kind,
      customerId: row.customer_id,
      recipient: row.recipient,
      title: row.title,
      contact: snap.contactEmail,
      requiresVeyro: !!row.requires_veyro,
      reuseId: row.id,
      replacesId: replaces || row.replaces_id || undefined,
      validUntil: row.valid_until || undefined,
    });
  }
  return showForm(c, { kind: kindOf(c.req.query('type')) || 'contract', contact: who(c) });
});

adminAgreements.post('/forhaandsvis', async (c) => {
  const body = await c.req.parseBody(),
    kind = kindOf(body.kind);
  if (!kind) return fail(c, 'Vælg en aftaletype.');
  const customer = await getCustomerById(c.env.DB, Number(body.customer));
  const recipient = normalizeEmail(body.recipient),
    actor = who(c);
  const title = text(body.title),
    contact = text(body.contact);
  const values: ComposerValues = {
    kind,
    customerId: customer?.id,
    recipient: recipient || '',
    contact,
    title,
    source: text(body.source) || 'upload',
    reuseId: text(body.reuse),
    replacesId: text(body.replaces),
    requiresVeyro: body.veyro === '1',
    validUntil: text(body.valid_until),
  };
  const [people, settings] = await Promise.all([agreementContacts(c.env), getSettings(c.env.DB)]);
  const person = people.find((p) => p.email === contact);
  if (!customer || !recipient) return showForm(c, values, 'Vælg en kunde og angiv en gyldig modtageradresse.');
  if (values.source !== 'upload' && recipient !== customer.email.toLowerCase())
    return showForm(c, values, 'Brug kundens egen loginadresse til en eksisterende fuldmagt eller NDA.');
  if (!person) return showForm(c, values, 'Vælg en aktiv kontaktperson fra Veyro.');
  if (!title || title.length > 160) return showForm(c, values, 'Skriv en titel på højst 160 tegn.');
  if (!settings.veyro_legal_name || !settings.veyro_cvr || !settings.veyro_address)
    return showForm(c, values, 'Udfyld juridisk navn, CVR og adresse i Veyros virksomhedsoplysninger under Fuldmagter.');
  const requiresVeyro = kind === 'nda' || (kind === 'poa' && settings.require_veyro_acceptance) || !!values.requiresVeyro;
  const snapshot: AgreementPdfSnapshot = {
    title,
    version: 1,
    customerName: customer.company || customer.name || customer.email,
    recipientEmail: recipient,
    companyName: settings.veyro_legal_name,
    companyCvr: settings.veyro_cvr,
    companyAddress: settings.veyro_address,
    contactName: person.name,
    contactEmail: person.email,
    requiresVeyro,
    testLabel: c.env.TEST_LABEL || undefined,
  };
  if (values.source !== 'upload') {
    const selected = /^(nda|poa)-(\d+)$/.exec(values.source || '');
    if (!selected || selected[1] !== kind || kind === 'contract' || values.replacesId)
      return fail(c, 'Vælg en aftale fra den valgte kundes fane.');
    const id = await prepareNative(c.env, kind, Number(selected[2]), customer, snapshot, actor);
    return c.redirect(B + '/kilde/' + id, 303);
  }
  let original: Uint8Array | null = null;
  const file = body.pdf;
  if (file && typeof file !== 'string' && file.size) {
    if (file.size > MAX_AGREEMENT_PDF_BYTES)
      return showForm(c, values, 'Den valgte PDF er for stor. Vælg en fil på højst 5 MB.');
    original = new Uint8Array(await file.arrayBuffer());
  } else if (values.reuseId) {
    const old = await signingById(c.env, values.reuseId);
    if (
      !old ||
      (old.status === 'draft' && old.created_by !== actor) ||
      (old.status !== 'draft' && values.replacesId !== old.id)
    )
      return fail(c, 'Kildedokumentet er utilgængeligt.', 404);
    original = await signingBytes(c.env, old.id, 'original');
  }
  if (!original) return showForm(c, values, 'Vælg den PDF, der skal underskrives.');
  const draft = await createSigningDraft(c.env, {
    kind,
    customerId: customer.id,
    recipient,
    title,
    requiresVeyro,
    actor,
    original,
    snapshot,
    validUntil: kind === 'poa' ? values.validUntil : null,
    replacesId: values.replacesId || undefined,
  });
  return c.redirect(B + '/dokument/' + draft.id, 303);
});

function pdfResponse(bytes: Uint8Array | ArrayBuffer, filename: string) {
  return new Response(new Uint8Array(bytes as ArrayBuffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline; filename="' + filename + '.pdf"',
    },
  });
}
adminAgreements.get('/dokument/:id/pdf', async (c) => {
  const row = await signingById(c.env, c.req.param('id'));
  if (!row || (row.status === 'draft' && row.created_by !== who(c))) return fail(c, 'Dokumentet findes ikke.', 404);
  const flavor = c.req.query('original') === '1' ? 'original' : row.status === 'signed' ? 'final' : 'current';
  const bytes = await signingBytes(c.env, row.id, flavor);
  return bytes ? pdfResponse(bytes, 'Aftale-v' + row.version) : fail(c, 'PDF-filen findes ikke.', 404);
});
adminAgreements.get('/dokument/:id', async (c) => {
  const row = await signingById(c.env, c.req.param('id'));
  if (!row || (row.status === 'draft' && row.created_by !== who(c))) return fail(c, 'Dokumentet findes ikke.', 404);
  const path = B + '/dokument/' + row.id,
    snap = JSON.parse(row.snapshot_json) as AgreementPdfSnapshot;
  if (row.status === 'draft')
    return render(
      c,
      'Gennemse aftalen',
      agreementPreview({
        csrf: c.get('csrf'),
        snapshot: snap,
        pdf: path + '/pdf',
        send: path + '/send',
        hash: row.prepared_hash,
        edit: B + '/ny?kladde=' + row.id,
      }),
      opts,
    );
  const [versions, mailRows] = await Promise.all([
    listSigningVersions(c.env, row.id),
    c.env.DB.prepare('SELECT kind,status FROM signing_mail WHERE agreement_id=?')
      .bind(row.id)
      .all<{ kind: string; status: string }>(),
  ]);
  const mail = new Map(mailRows.results.map((m) => [m.kind, mailStatus(m.status)]));
  return render(
    c,
    row.title,
    html`<div class="stack-lg">
      <div>
        <p class="eyebrow"><a href="${B}?type=${row.kind}">${kinds[row.kind]}</a></p>
        <h1>${row.title}</h1>
      </div>
      <section class="card stack">
        <p>${row.customer_name} · Version ${row.version} · ${labels[row.status]} · ${signingLifecycle(row)}</p>
        <p>Modtager · ${row.recipient}<br />Kontaktperson · ${snap.contactName} · ${snap.contactEmail}</p>
        <div class="row">
          <a class="btn btn-primary" href="${path}/pdf">${row.status === 'signed' ? 'Åbn underskrevet PDF' : 'Åbn PDF'}</a>
          ${row.status === 'awaiting_veyro' && canCountersign(c.env, row, who(c))
            ? html`<a href="/underskriv/veyro/${row.id}" class="btn btn-accent">Godkend for Veyro</a>`
            : ''}
          <a class="btn btn-secondary" href="${path}/pdf?original=1">Åbn oprindelig PDF</a>${row.superseded_by
            ? ''
            : html`<a href="${B}/ny?ny-version=${row.id}">Opret ny version</a>`}
        </div>
      </section>
      <section class="card stack">
        <h2>Maillevering</h2>
        <dl class="facts">
          <div>
            <dt>Invitation til underskrift</dt>
            <dd>${mail.get('invite') || 'Ingen afsendelse registreret'}</dd>
          </div>
          <div>
            <dt>Kvittering til kunden</dt>
            <dd>
              ${mail.get('receipt') ||
              (row.status === 'signed' ? 'Ingen afsendelse registreret' : 'Afventer sidste underskrift')}
            </dd>
          </div>
        </dl>
      </section>
      ${versions.length > 1
        ? html`<section class="card stack">
            <h2>Dokumentversioner</h2>
            <ul class="stack">
              ${versions.map(
                (v) =>
                  html`<li>
                    <a href="${B}/dokument/${v.id}" ${v.id === row.id ? html`aria-current="page"` : ''}
                      >Version ${v.version} · ${v.title}</a
                    >
                    <span class="meta"> · ${labels[v.status]} · ${formatDateTime(v.sent_at!)}</span>
                  </li>`,
              )}
            </ul>
          </section>`
        : ''}
    </div>`,
    opts,
  );
});
adminAgreements.post('/dokument/:id/send', async (c) => {
  const body = await c.req.parseBody();
  const id = c.req.param('id'),
    existing = await signingById(c.env, id);
  if (!existing || existing.created_by !== who(c)) return fail(c, 'Kladden findes ikke.', 404);
  const row = await sendSigningDraft(c.env, id, who(c), text(body.hash));
  const delivered = await c.env.DB.prepare("SELECT status FROM signing_mail WHERE agreement_id=? AND kind='invite'")
    .bind(id)
    .first<string>('status');
  return c.redirect(B + '?type=' + row.kind + '&besked=' + deliveryNotice(delivered), 303);
});
adminAgreements.get('/kilde/:id', async (c) => {
  const row = await nativeById(c.env.DB, c.req.param('id'));
  if (!row || row.created_by !== who(c)) return fail(c, 'Kladden blev ikke fundet.', 404);
  if (row.sent_at) return c.redirect((await sourceLocation(c.env.DB, row, true)) || B, 303);
  const p = B + '/kilde/' + row.id;
  return render(
    c,
    'Gennemse aftalen',
    agreementPreview({
      csrf: c.get('csrf'),
      snapshot: JSON.parse(row.display_json),
      pdf: p + '/pdf',
      hash: row.preview_hash,
      send: p + '/send',
      edit: B + '/ny?kildekladde=' + row.id,
    }),
    opts,
  );
});
adminAgreements.get('/kilde/:id/pdf', async (c) => {
  const row = await nativeById(c.env.DB, c.req.param('id'));
  if (!row || (!row.sent_at && row.created_by !== who(c))) return fail(c, 'Dokumentet findes ikke.', 404);
  const bytes = await nativePdf(c.env.DB, row.id);
  return bytes ? pdfResponse(bytes, 'Aftale') : fail(c, 'Dokumentet findes ikke.', 404);
});
adminAgreements.post('/kilde/:id/send', async (c) => {
  const id = c.req.param('id'),
    body = await c.req.parseBody();
  await sendNative(c.env, id, who(c), text(body.hash));
  const row = await nativeById(c.env.DB, id);
  if (row?.state === 'cancelled') return fail(c, 'Dokumentet kan ikke længere sendes til godkendelse.', 409);
  return c.redirect(
    B + '?type=' + (row ? nativeKind(row) : 'contract') + '&besked=' + deliveryNotice(row?.state ?? null),
    303,
  );
});

export const nativeInvitations = new Hono<AppEnv>();
nativeInvitations.get('/:id/:proof', async (c) => {
  const row = await openNativeInvitation(c.env, c.req.param('id'), c.req.param('proof'));
  if (!row) return c.text('Dette link er udløbet, eller versionen er allerede godkendt.', 410);
  const dest = await sourceLocation(c.env.DB, row, false);
  if (!dest) return c.notFound();
  const target = row.poa_id === null ? dest : dest + '/oversigt';
  const session = c.get('session');
  if (!session)
    return render(
      c,
      'Log ind for at underskrive',
      html`<div class="card narrow stack">
        <h1>Log ind for at underskrive</h1>
        <p>Log ind med den mailadresse, som modtog invitationen.</p>
        <a class="btn btn-primary" href="${'/login?next=' + encodeURIComponent(target)}">Log ind i kundepanelet</a>
      </div>`,
    );
  if (session.email !== row.recipient) return c.text('Log ind med den konto, der modtog invitationen.', 403);
  return c.redirect(target, 303);
});
export default adminAgreements;
