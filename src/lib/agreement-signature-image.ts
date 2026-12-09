import pngModule from '@pdf-lib/upng';
import { decode as decodeJpeg } from 'jpeg-js';

// The Node entry wraps the default export; the Worker's ESM entry exports it directly.
const UPNG = 'default' in pngModule ? (pngModule.default as typeof pngModule) : pngModule;

export const MAX_SIGNATURE_BYTES = 3 * 1024 * 1024;
const MAX_PIXELS = 4_000_000;
// The two embedded RGB signatures must also fit together in native D1 PDF rows,
// even when a photographed signature compresses poorly.
const MAX_STORED_PIXELS = 80_000;
const PNG_HEADER = [137, 80, 78, 71, 13, 10, 26, 10];
const PNG_ERROR = 'Billedet skal være en læsbar PNG eller JPG på højst 3 MB og 4 megapixel.';

// Only pass bounded, still-image chunks to the PNG decoder. In particular, text,
// embedded profiles and animation frames never reach it or the resulting document.
async function readPng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16),
    height = view.getUint32(20);
  const depth = bytes[24]!,
    color = bytes[25]!;
  const colorDepths: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  if (
    !width ||
    !height ||
    width * height > MAX_PIXELS ||
    !colorDepths[color]?.includes(depth) ||
    bytes[26] !== 0 ||
    bytes[27] !== 0 ||
    (bytes[28] !== 0 && bytes[28] !== 1)
  )
    throw new Error(PNG_ERROR);
  const channels = [1, 0, 3, 1, 2, 0, 4][color]!;
  const passes =
    bytes[28] === 0
      ? [[0, 0, 1, 1]]
      : [
          [0, 0, 8, 8],
          [4, 0, 8, 8],
          [0, 4, 4, 8],
          [2, 0, 4, 4],
          [0, 2, 2, 4],
          [1, 0, 2, 2],
          [0, 1, 1, 2],
        ];
  let expected = 0;
  for (const [x, y, dx, dy] of passes) {
    const w = Math.ceil((width - x!) / dx!),
      h = Math.ceil((height - y!) / dy!);
    if (w > 0 && h > 0) expected += h * (1 + Math.ceil((w * channels * depth) / 8));
  }
  const compressed = new Uint8Array(bytes.length);
  const clean = new Uint8Array(bytes.length);
  let compressedLength = 0;
  clean.set(PNG_HEADER);
  let next = 8,
    ended = false;
  for (let at = 8; at + 12 <= bytes.length && !ended; ) {
    const length = view.getUint32(at),
      end = at + length + 12;
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (
      end > bytes.length ||
      (at === 8) !== (type === 'IHDR') ||
      (type === 'IHDR' && length !== 13) ||
      (type === 'PLTE' && length > 768) ||
      (type === 'tRNS' && length > 256) ||
      type === 'acTL' ||
      type === 'fcTL' ||
      type === 'fdAT'
    )
      throw new Error(PNG_ERROR);
    if (type === 'IDAT') {
      compressed.set(bytes.subarray(at + 8, end - 4), compressedLength);
      compressedLength += length;
    }
    if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(type)) {
      clean.set(bytes.subarray(at, end), next);
      next += end - at;
    }
    ended = type === 'IEND' && length === 0;
    at = end;
  }
  if (!ended || !compressedLength) throw new Error(PNG_ERROR);
  // Validate the zlib stream in bounded chunks before decoding pixels. The
  // expected scanline budget includes every pass for interlaced PNG files.
  const stream = new Blob([compressed.subarray(0, compressedLength)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
    .getReader();
  let inflated = 0;
  while (true) {
    const { done, value } = await stream.read();
    if (done) break;
    inflated += value.length;
    if (inflated > expected) {
      await stream.cancel();
      throw new Error(PNG_ERROR);
    }
  }
  if (inflated !== expected) throw new Error(PNG_ERROR);
  const image = UPNG.decode(clean.slice(0, next).buffer);
  return { width, height, data: new Uint8Array(UPNG.toRGBA8(image)[0]!) };
}

/** Decode actual pixels and return a new metadata-free, still RGB PNG. */
export async function normalizeSignatureImage(bytes: Uint8Array): Promise<Uint8Array> {
  if (!bytes.length || bytes.length > MAX_SIGNATURE_BYTES) throw new Error(PNG_ERROR);
  try {
    let source;
    if (PNG_HEADER.every((value, i) => bytes[i] === value)) source = await readPng(bytes);
    else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      source = decodeJpeg(bytes, {
        useTArray: true,
        tolerantDecoding: false,
        maxResolutionInMP: MAX_PIXELS / 1_000_000,
        maxMemoryUsageInMB: 48,
      });
    } else throw new Error(PNG_ERROR);
    const scale = Math.min(
      1,
      900 / source.width,
      360 / source.height,
      Math.sqrt(MAX_STORED_PIXELS / (source.width * source.height)),
    );
    const width = Math.max(1, Math.floor(source.width * scale)),
      height = Math.max(1, Math.floor(source.height * scale));
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const row = Math.min(source.height - 1, Math.floor(((y + 0.5) * source.height) / height)) * source.width;
      for (let x = 0; x < width; x++) {
        const column = Math.min(source.width - 1, Math.floor(((x + 0.5) * source.width) / width));
        const src = (row + column) * 4,
          dest = (y * width + x) * 4;
        const alpha = source.data[src + 3]! / 255;
        for (let c = 0; c < 3; c++) rgba[dest + c] = Math.round(source.data[src + c]! * alpha + 255 * (1 - alpha));
        rgba[dest + 3] = 255;
      }
    }
    if (rgba.every((channel) => channel > 250)) throw new Error('Billedet indeholder ingen synlig underskrift.');
    return new Uint8Array(UPNG.encode([rgba.buffer], width, height, 0));
  } catch (error) {
    if (error instanceof Error && error.message === 'Billedet indeholder ingen synlig underskrift.') throw error;
    throw new Error(PNG_ERROR, { cause: error });
  }
}

export async function readSignatureUpload(body: Record<string, string | File>) {
  if (
    body.method === 'drawn' &&
    typeof body.drawing === 'string' &&
    body.drawing.length > 0 &&
    body.drawing.length < 2_800_000
  ) {
    return {
      method: 'drawn' as const,
      png: await normalizeSignatureImage(Uint8Array.from(atob(body.drawing), (char) => char.charCodeAt(0))),
    };
  }
  if (body.method === 'uploaded' && body.signature instanceof File && body.signature.size <= MAX_SIGNATURE_BYTES) {
    return {
      method: 'uploaded' as const,
      png: await normalizeSignatureImage(new Uint8Array(await body.signature.arrayBuffer())),
    };
  }
  throw new Error(PNG_ERROR);
}
