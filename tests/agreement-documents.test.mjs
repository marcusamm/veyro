import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import jpeg from 'jpeg-js';
import { createHash } from 'node:crypto';
import { normalizeSignatureImage, renderAgreementPdf, validateAgreementPdf } from '../src/lib/agreement-documents.ts';

const snapshot = {
  title: 'Fuldmagt til drift af hjemmeside',
  version: 1,
  customerName: 'Prøvefirma',
  recipientEmail: 'kunde@example.test',
  companyName: 'Veyro',
  companyCvr: '12345678',
  companyAddress: 'Testvej 1',
  contactName: 'Efe',
  contactEmail: 'efe@veyro.dk',
  requiresVeyro: true,
};

async function sourcePdf(withFields = false) {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  page.drawText('Aftalens oprindelige vilkaar');
  if (withFields) doc.getForm().createTextField('veyro.contact_email').addToPage(page);
  return doc.save();
}

const jpegBytes = () =>
  jpeg.encode({
    width: 3,
    height: 2,
    data: Buffer.from(Array(6).fill([25, 30, 40, 255]).flat()),
    comments: ['private-metadata-test'],
  }).data;
const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function imageCount(doc) {
  return doc.context
    .enumerateIndirectObjects()
    .filter(([, obj]) => obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image').length;
}

describe('aftalens dokumentversion og underskriftsside', () => {
  it('afviser filer uden PDF-indhold', async () => {
    await expect(validateAgreementPdf(new TextEncoder().encode('Dokument.pdf'))).rejects.toThrow('PDF');
  });

  it('udfylder skabelonfelter og fryser de samme sider med og uden godkendelse', async () => {
    const source = await sourcePdf(true),
      originalHash = createHash('sha256').update(source).digest('hex');
    const s = { ...snapshot, originalHash };
    const png = await normalizeSignatureImage(jpegBytes());
    const proof = {
      role: 'customer',
      name: 'Test Fører',
      email: 'kunde@example.test',
      method: 'Verificeret login og mailkode',
      signedAt: '2026-12-10T12:34:56Z',
      image: png,
    };
    const unsigned = await PDFDocument.load(await renderAgreementPdf(source, s));
    const final = await renderAgreementPdf(source, s, [proof]);
    const partial = await PDFDocument.load(final);
    expect(await renderAgreementPdf(source, s, [proof])).toEqual(final);
    expect(unsigned.getPageCount()).toBe(2);
    expect(partial.getPageCount()).toBe(2);
    expect(unsigned.catalog.getAcroForm()).toBeUndefined();
    expect((await PDFDocument.load(source)).getForm().getTextField('veyro.contact_email').getText()).toBeUndefined();
    expect(imageCount(unsigned)).toBe(0);
    expect(imageCount(partial)).toBe(1);
    expect(createHash('sha256').update(source).digest('hex')).toBe(originalHash);
  });

  it('omdanner JPEG og PNG til stillestående PNG uden oprindelig metadata', async () => {
    const png = await normalizeSignatureImage(jpegBytes());
    expect(Buffer.from(png.subarray(0, 8))).toEqual(pngMagic);
    expect(Buffer.from(png).includes('private-metadata-test')).toBe(false);
    expect(await normalizeSignatureImage(png)).toEqual(png);
  });

  it('bevarer et fotografi med støj inden for pladsen til to underskrifter i samme PDF', async () => {
    const data = Buffer.alloc(900 * 360 * 4);
    let seed = 913;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = i % 4 === 3 ? 255 : seed >>> 24;
    }
    const jpegPhoto = jpeg.encode({ width: 900, height: 360, data }, 80).data;
    const png = await normalizeSignatureImage(jpegPhoto);
    const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
    expect(header.getUint32(16) * header.getUint32(20)).toBeLessThanOrEqual(80_000);
    expect(png.length).toBeLessThan(320 * 1024);
    const proof = {
      name: 'Testperson',
      email: 'kunde@example.test',
      method: 'Upload',
      signedAt: '2026-12-10T12:34:56Z',
      image: png,
    };
    const bytes = await renderAgreementPdf(await sourcePdf(), snapshot, [
      { ...proof, role: 'customer' },
      { ...proof, role: 'veyro' },
    ]);
    expect(bytes.length).toBeLessThan(640 * 1024);
    expect(imageCount(await PDFDocument.load(bytes))).toBe(2);
  });

  it('afviser forkert billedtype, store billeder og beskadigede pixeldata', async () => {
    await expect(normalizeSignatureImage(new TextEncoder().encode('SVG'))).rejects.toThrow('PNG');
    const png = await normalizeSignatureImage(jpegBytes());
    const tooBig = Buffer.from(png);
    tooBig.writeUInt32BE(9_000_000, 16);
    await expect(normalizeSignatureImage(tooBig)).rejects.toThrow('megapixel');
    await expect(normalizeSignatureImage(png.subarray(0, png.length - 12))).rejects.toThrow('PNG');
    const body = Buffer.from(png).indexOf('IDAT') + 4;
    const damaged = Buffer.from(png);
    damaged[body + 1] = 0;
    await expect(normalizeSignatureImage(damaged)).rejects.toThrow('PNG');
  });
});
