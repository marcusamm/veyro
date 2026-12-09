import { html } from 'hono/html';
import type { AgreementPdfSnapshot } from '../lib/agreement-documents';
import type { SigningKind } from '../lib/agreement-signing';
import { csrfField, alert, type H } from './layout';

export const AGREEMENT_BASE = '/admin/aftaler';
export const kinds = { contract: 'Kontrakter', poa: 'Fuldmagter', nda: 'NDA' } as const;
const B = AGREEMENT_BASE;
export interface AgreementListItem {
  title: string;
  customer: string;
  version: number;
  signing: string;
  state: string;
  detail: string;
  pdf?: string;
  approve?: string;
  updated: number;
  note?: string;
  delivery?: string;
  recovery?: string;
}
export interface SourceOption {
  id: number;
  customer_id: number;
  kind: 'nda' | 'poa';
  title: string;
}
export interface PersonOption {
  name: string;
  email: string;
}
export interface CustomerOption {
  id: number;
  display: string;
  email: string;
}
export function agreementsAdminList(kind: SigningKind, rows: AgreementListItem[], notice?: string) {
  const legacy =
    kind === 'nda'
      ? ['/admin/nda', 'Administrér NDA-skabeloner og anmodninger']
      : kind === 'poa'
        ? ['/admin/fuldmagter', 'Administrér fuldmagter og indstillinger']
        : null;
  return html`<div class="stack-lg">
    <div class="item-head">
      <div>
        <p class="eyebrow">Salg og kunder</p>
        <h1>Aftaler</h1>
      </div>
      <a class="btn btn-accent" href="${B}/ny?type=${kind}">Send til underskrift</a>
    </div>
    ${notice ? alert('info', notice) : ''}
    <nav class="row" aria-label="Aftaletyper">
      ${(Object.keys(kinds) as SigningKind[]).map(
        (k) =>
          html`<a
            class="btn ${k === kind ? 'btn-primary' : 'btn-secondary'}"
            ${k === kind ? html`aria-current="page"` : ''}
            href="${B}?type=${k}"
            >${kinds[k]}</a
          >`,
      )}
    </nav>
    <section class="card stack">
      <h2>${kinds[kind]}</h2>
      ${rows.length
        ? html`<div class="table-wrap">
            <table class="responsive">
              <thead>
                <tr>
                  <th>Aftale</th>
                  <th>Kunde</th>
                  <th>Underskrift</th>
                  <th>Aftalestatus</th>
                  <th>Dokument</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map(
                  (r) =>
                    html`<tr>
                      <td data-label="Aftale">
                        <a href="${r.detail}">${r.title}</a>
                        <div class="meta">Version ${r.version}</div>
                      </td>
                      <td data-label="Kunde">${r.customer}</td>
                      <td data-label="Underskrift">
                        ${r.signing}${r.note ? html`<div class="meta">${r.note}</div>` : ''}
                        ${r.delivery ? html`<div class="meta">${r.delivery}</div>` : ''}
                        ${r.recovery ? html`<div class="meta">${r.recovery}</div>` : ''}
                      </td>
                      <td data-label="Aftalestatus">${r.state}</td>
                      <td data-label="Dokument">
                        <div class="stack-xs">
                          ${r.pdf ? html`<a href="${r.pdf}">Åbn PDF</a>` : ''}${r.approve
                            ? html`<a href="${r.approve}">Godkend for Veyro</a>`
                            : ''}${!r.pdf && !r.approve ? html`<a href="${r.detail}">Åbn aftale</a>` : ''}
                        </div>
                      </td>
                    </tr>`,
                )}
              </tbody>
            </table>
          </div>`
        : html`<p class="muted">Ingen aftaler i denne fane endnu.</p>`}
      ${legacy ? html`<p><a href="${legacy[0]}">${legacy[1]}</a></p>` : ''}
    </section>
  </div>`;
}

export interface ComposerValues {
  kind: SigningKind;
  customerId?: number;
  recipient?: string;
  title?: string;
  contact?: string;
  requiresVeyro?: boolean;
  reuseId?: string;
  replacesId?: string;
  source?: string;
  validUntil?: string;
}
export function composer(args: {
  csrf: string;
  people: PersonOption[];
  customers: CustomerOption[];
  sources: SourceOption[];
  values: ComposerValues;
  company: string;
  cvr: string;
  address: string;
  requirePoa: boolean;
  error?: string;
}) {
  const v = args.values;
  const person = args.people.find((p) => p.email === v.contact) ?? args.people[0];
  return html`<div class="stack-lg">
    <div>
      <p class="eyebrow"><a href="${B}?type=${v.kind}">Aftaler</a></p>
      <h1>Send til underskrift</h1>
    </div>
    ${args.error ? alert('err', args.error) : ''}
    <form
      class="card stack-lg"
      data-agreement-compose
      method="post"
      enctype="multipart/form-data"
      action="${B}/forhaandsvis"
    >
      ${csrfField(args.csrf)}<input type="hidden" name="reuse" value="${v.reuseId || ''}" /><input
        type="hidden"
        name="replaces"
        value="${v.replacesId || ''}"
      />
      <div class="grid grid-2 form-grid">
        <label
          >Aftaletype<select name="kind" required>
            ${Object.entries(kinds).map(
              ([k, label]) => html`<option value="${k}" ${k === v.kind ? 'selected' : ''}>${label}</option>`,
            )}
          </select></label
        >
        <label
          >Kunde<select name="customer" required>
            <option value="">Vælg kunde</option>
            ${args.customers.map(
              (x) =>
                html`<option data-email="${x.email}" value="${x.id}" ${x.id === v.customerId ? 'selected' : ''}>
                  ${x.display} · ${x.email}
                </option>`,
            )}
          </select></label
        >
      </div>
      <label
        >Modtagerens mail<input type="email" name="recipient" value="${v.recipient || ''}" required maxlength="254"
      /></label>
      <label
        >Dokument<select name="source">
          <option value="upload">Upload en PDF</option>
          ${args.sources.map(
            (s) =>
              html`<option
                value="${s.kind}-${s.id}"
                data-kind="${s.kind}"
                data-customer="${s.customer_id}"
                data-title="${s.title}"
                ${v.source === s.kind + '-' + s.id ? 'selected' : ''}
              >
                ${s.title}
              </option>`,
          )}
        </select></label
      >
      <label data-file
        >PDF-fil<input name="pdf" type="file" accept="application/pdf,.pdf" /><span class="help"
          >${v.reuseId ? 'Den valgte PDF bruges, hvis du lader feltet være tomt.' : 'Vælg en PDF på højst 5 MB.'}</span
        ></label
      >
      <label>Dokumentets titel<input name="title" value="${v.title || ''}" required maxlength="160" /></label>
      <label
        >Kontaktperson fra Veyro<select required name="contact">
          ${args.people.map(
            (p) =>
              html`<option value="${p.email}" data-name="${p.name}" ${person?.email === p.email ? 'selected' : ''}>
                ${p.name} · ${p.email}
              </option>`,
          )}
        </select></label
      >
      <dl class="facts">
        <div>
          <dt>Veyro</dt>
          <dd>${args.company} · CVR ${args.cvr}<br />${args.address}</dd>
        </div>
        <div>
          <dt>Kontaktperson</dt>
          <dd aria-live="polite" data-contact>${person?.name || '–'} · ${person?.email || '–'}</dd>
        </div>
      </dl>
      <label data-validity
        >Fuldmagten gælder til og med<input type="date" name="valid_until" value="${v.validUntil || ''}" /><span class="help"
          >Udfyld, hvis fuldmagten har en slutdato.</span
        ></label
      >
      <label class="check"
        ><input
          type="checkbox"
          name="veyro"
          value="1"
          data-required-poa="${args.requirePoa ? '1' : '0'}"
          ${v.requiresVeyro ? 'checked' : ''}
        />Veyro skal også underskrive</label
      >
      <div class="row">
        <button class="btn btn-accent" type="submit">Vis PDF før afsendelse</button
        ><a href="${B}?type=${v.kind}">Annuller</a>
      </div>
    </form>
    <script src="${B}/formular.js" defer></script>
  </div>`;
}
export const composerScript = `(() => {
  const form=document.querySelector('[data-agreement-compose]');
  if(!form) return;
  const fields=form.elements, customer=fields.customer, type=fields.kind, source=fields.source, contact=fields.contact, title=fields.title, veyro=fields.veyro;
  function showSource() {
    const native=source.value!=='upload';
    form.querySelector('[data-file]').hidden=native;
    fields.pdf.required=!native&&!fields.reuse.value;
    const showValidity=!native && type.value==='poa';
    form.querySelector('[data-validity]').hidden=!showValidity;
    fields.valid_until.disabled=!showValidity;
    if(native && !title.value) title.value=source.selectedOptions[0].dataset.title.slice(0,160);
  }
  function filterSources() {
    for(const option of source.options) if(option.dataset.kind) {
      option.hidden=option.disabled=option.dataset.kind!==type.value||option.dataset.customer!==customer.value;
      if(option.selected && option.disabled) source.value='upload';
    }
    const forced=type.value==='nda'||(type.value==='poa'&&veyro.dataset.requiredPoa==='1');
    if(forced) veyro.checked=true;
    veyro.disabled=forced;
    showSource();
  }
  customer.addEventListener('change',()=>{ fields.recipient.value=customer.selectedOptions[0]?.dataset.email||''; filterSources(); });
  type.addEventListener('change',filterSources);
  source.addEventListener('change',()=>{ if(source.value!=='upload') title.value=source.selectedOptions[0].dataset.title.slice(0,160); showSource(); });
  contact.addEventListener('change',()=>{ form.querySelector('[data-contact]').textContent=contact.selectedOptions[0].dataset.name+' · '+contact.value; });
  fields.pdf.addEventListener('change',()=>{ if(!title.value && fields.pdf.files[0]) title.value=fields.pdf.files[0].name.replace(/\\.pdf$/i,''); });
  filterSources();
})();`;

export function agreementPreview(args: {
  csrf: string;
  snapshot: AgreementPdfSnapshot;
  pdf: string;
  send: string;
  hash: string;
  edit: string;
  error?: string;
}): H {
  const s = args.snapshot;
  return html`<div class="stack-lg">
    <div>
      <p class="eyebrow"><a href="${B}">Aftaler</a></p>
      <h1>Gennemse aftalen</h1>
    </div>
    ${args.error ? alert('err', args.error) : ''}
    <section class="card stack">
      <h2>${s.title}</h2>
      <dl class="facts">
        <div>
          <dt>Kunde</dt>
          <dd>${s.customerName}</dd>
        </div>
        <div>
          <dt>Modtager</dt>
          <dd>${s.recipientEmail}</dd>
        </div>
        <div>
          <dt>Underskrivere</dt>
          <dd>${s.requiresVeyro ? 'Kunden og Veyro' : 'Kunden'}</dd>
        </div>
        <div>
          <dt>Veyro</dt>
          <dd>${s.companyName} · CVR ${s.companyCvr}<br />${s.companyAddress}</dd>
        </div>
        <div>
          <dt>Kontaktperson fra Veyro</dt>
          <dd>${s.contactName} · ${s.contactEmail}</dd>
        </div>
      </dl>
      <a href="${args.pdf}" target="_blank" rel="noopener">Åbn PDF i en ny fane</a>
      <iframe title="Forhåndsvisning af aftalen" src="${args.pdf}" style="width:100%;height:65vh;border:0"></iframe>
      <form class="row" method="post" action="${args.send}">
        ${csrfField(args.csrf)}<input type="hidden" name="hash" value="${args.hash}" /><button
          type="submit"
          class="btn btn-accent"
        >
          Send til underskrift
        </button>
        <a class="btn btn-secondary" href="${args.edit}">Ret kladden</a>
      </form>
    </section>
  </div>`;
}
