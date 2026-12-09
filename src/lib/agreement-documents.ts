import { PDFArray, PDFDict, PDFDocument, PDFName, PDFObject, PDFStream, PDFTextField, StandardFonts } from 'pdf-lib';
import { ACCENT, M, MUTED, Writer, winAnsi } from './pdfdoc';

export { MAX_SIGNATURE_BYTES, normalizeSignatureImage } from './agreement-signature-image';
export const MAX_AGREEMENT_PDF_BYTES = 5 * 1024 * 1024;

export interface AgreementPdfSnapshot {
  title: string;
  version: string | number;
  customerName: string;
  recipientEmail: string;
  companyName: string;
  companyCvr: string;
  companyAddress: string;
  contactName: string;
  contactEmail: string;
  requiresVeyro: boolean;
  validUntil?: string | null;
  originalHash?: string;
  testLabel?: string;
}

export interface AgreementPdfSignature {
  role: 'customer' | 'veyro';
  name: string;
  email: string;
  method: string;
  /** Null represents an unconfirmed image in the customer's preview. */
  signedAt: string | null;
  image?: Uint8Array;
}

const PDF_ERROR = 'Upload en læsbar PDF med mindst én side, højst 5 MB og uden adgangskode.';
const disallowedKeys = new Set(['JS', 'JavaScript', 'EmbeddedFiles', 'XFA', 'AA', 'RichMediaContent', 'ByteRange']);
const disallowedActions = new Set([
  'JavaScript',
  'Launch',
  'SubmitForm',
  'ImportData',
  'GoToE',
  'GoToR',
  'Rendition',
  'RichMediaExecute',
]);

async function loadSource(bytes: Uint8Array): Promise<PDFDocument> {
  if (!bytes.length || bytes.length > MAX_AGREEMENT_PDF_BYTES || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-')
    throw new Error(PDF_ERROR);
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
    if (!doc.getPageCount()) throw new Error(PDF_ERROR);
  } catch {
    throw new Error(PDF_ERROR);
  }
  // PDFs are opened by other users inline. Keep static pages and ordinary
  // hyperlinks, but refuse documents that would execute actions or lose a seal.
  const pending = doc.context.enumerateIndirectObjects().map(([, object]) => object);
  const seen = new Set<PDFObject>();
  for (let item = pending.pop(); item; item = pending.pop()) {
    if (seen.has(item)) continue;
    seen.add(item);
    if (item instanceof PDFStream) pending.push(item.dict);
    if (item instanceof PDFArray) for (const value of item.asArray()) pending.push(value);
    if (!(item instanceof PDFDict)) continue;
    const action = item.lookup(PDFName.of('S'));
    if (action instanceof PDFName && disallowedActions.has(action.decodeText()))
      throw new Error('Eksportér en statisk PDF uden aktive handlinger.');
    for (const [key, value] of item.entries()) {
      if (disallowedKeys.has(key.decodeText()))
        throw new Error('Eksportér en statisk PDF uden scripts, bilag eller eksisterende digitale signaturer.');
      pending.push(value);
    }
  }
  return doc;
}

export async function validateAgreementPdf(bytes: Uint8Array): Promise<void> {
  await loadSource(bytes);
}

function fillTemplate(doc: PDFDocument, s: AgreementPdfSnapshot): void {
  if (!doc.catalog.getAcroForm()) return;
  const form = doc.getForm();
  const fields: Record<string, string> = {
    'veyro.legal_name': s.companyName,
    'veyro.cvr': s.companyCvr,
    'veyro.address': s.companyAddress,
    'veyro.contact_name': s.contactName,
    'veyro.contact_email': s.contactEmail,
    'customer.company_name': s.customerName,
    'customer.email': s.recipientEmail,
    'agreement.title': s.title,
  };
  for (const field of form.getFields()) {
    const value = fields[field.getName()];
    if (typeof value === 'string' && field instanceof PDFTextField) field.setText(winAnsi(value));
  }
  form.flatten();
  doc.catalog.delete(PDFName.of('AcroForm'));
}

async function signerBlock(writer: Writer, heading: string, signer: AgreementPdfSignature | undefined, waiting: string) {
  writer.need(signer ? 165 : 54);
  writer.heading(heading);
  if (!signer) {
    writer.para(waiting, { color: MUTED });
    return;
  }
  writer.kv('Navn', signer.name);
  writer.kv('Mailadresse', signer.email);
  if (signer.signedAt) {
    writer.kv('Godkendelsesmetode', signer.method);
    writer.kv('Tidspunkt (UTC)', new Date(signer.signedAt).toISOString());
  } else writer.kv('Status', 'Forhåndsvisning · afventer din bekræftelse');
  if (signer.image) {
    const image = await writer.doc.embedPng(signer.image);
    const { width, height } = image.scaleToFit(230, 64);
    writer.need(height + 8);
    writer.page.drawImage(image, { x: M + 150, y: writer.y - height + 5, width, height });
    writer.y -= height + 4;
  }
}

/** Render the frozen source plus its signature page. Always start with original
 * bytes so reading, replacing an unconfirmed image, or countersigning never
 * appends a second copy of the signature page. No browser time or profile lookup. */
export async function renderAgreementPdf(
  original: Uint8Array,
  s: AgreementPdfSnapshot,
  signatures: AgreementPdfSignature[] = [],
): Promise<Uint8Array> {
  const doc = await loadSource(original);
  fillTemplate(doc, s);
  const font = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const customer = signatures.find((signature) => signature.role === 'customer');
  const veyro = signatures.find((signature) => signature.role === 'veyro');
  const signed = customer?.signedAt && (!s.requiresVeyro || veyro?.signedAt);
  const footer = s.testLabel ? 'Testdokument · ikke gyldigt' : `Veyro · Underskriftsside · Version ${s.version}`;
  const w = new Writer(doc, font, bold, footer);
  w.para('Underskriftsside', { size: 22, bold: true });
  w.para(s.title, { size: 14, bold: true });
  w.para(`Version ${s.version} · ${signed ? 'Underskrevet' : customer?.signedAt ? 'Afventer Veyro' : 'Afventer kunden'}`, {
    color: MUTED,
  });
  if (s.testLabel) w.stamp(`${s.testLabel} · Testdokument, ikke gyldigt`);
  w.y -= 4;
  w.page.drawLine({ start: { x: M, y: w.y }, end: { x: M + 44, y: w.y }, thickness: 2, color: ACCENT });
  w.y -= 12;
  w.heading('Parter og kontaktperson');
  w.kv('Veyro', s.companyName);
  w.kv('CVR', s.companyCvr);
  w.kv('Adresse', s.companyAddress);
  w.kv('Kontaktperson fra Veyro', s.contactName);
  w.kv('Kontaktpersonens mail', s.contactEmail);
  w.kv('Kunde', s.customerName);
  w.kv('Modtager', s.recipientEmail);
  if (s.validUntil) w.kv('Gælder til og med', s.validUntil);
  await signerBlock(w, 'Kundens underskrift', customer, `Afventer underskrift fra ${s.recipientEmail}.`);
  if (s.requiresVeyro) await signerBlock(w, 'Veyros underskrift', veyro, 'Veyros godkendelse kræves.');
  if (s.originalHash) {
    w.heading('Dokumentversion');
    w.para('Originalens SHA-256', { color: MUTED });
    w.para(s.originalHash, { size: 9 });
  }
  return doc.save({ updateFieldAppearances: false });
}
