import { inflateSync } from "node:zlib";

// A PNG someone sent, made safe to hand to the PDF writer. The writer trusts
// the header: it reserves the size the header names, and unpacks the pixels
// without a limit. So the header is read first, and the pixels are unpacked
// here once, up to exactly what that header asks for.

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Grey, colour, grey with alpha, colour with alpha: bytes a pixel takes. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/**
 * The picture again, with only its header and pixels: no text, no palette,
 * no animation. Throws an Error that says what is wrong with it.
 */
export function plainPng(
  bytes: Uint8Array,
  limit: { width: number; height: number },
): Buffer {
  const png = Buffer.from(bytes);
  const damaged = () => new Error("The PNG is damaged.");
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("Not a PNG.");
  const kept: Buffer[] = [SIGNATURE];
  const pixels: Buffer[] = [];
  let row = 0;
  let height = 0;
  let ended = false;
  for (let at = 8; !ended; ) {
    if (at + 12 > png.length) throw damaged();
    const size = png.readUInt32BE(at);
    const end = at + 12 + size;
    if (end > png.length) throw damaged();
    const type = png.toString("latin1", at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + size);
    // The header is the first chunk, and the only one of its kind.
    if ((type === "IHDR") !== (at === 8)) throw damaged();
    if (type === "IHDR") {
      if (size !== 13) throw damaged();
      const width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (width < 1 || height < 1) throw damaged();
      if (width > limit.width || height > limit.height) {
        throw new Error(
          `The picture is larger than ${limit.width} by ${limit.height} pixels.`,
        );
      }
      const channels = CHANNELS[data.readUInt8(9)];
      const plain =
        data.readUInt8(8) === 8 &&
        data.readUInt8(10) === 0 &&
        data.readUInt8(11) === 0 &&
        data.readUInt8(12) === 0;
      if (!channels || !plain) {
        throw new Error(
          "Send the PNG with 8 bits per channel, without a palette and not interlaced.",
        );
      }
      row = 1 + width * channels;
    }
    if (type === "IDAT") pixels.push(data);
    ended = type === "IEND";
    if (type === "IHDR" || type === "IDAT" || ended) {
      kept.push(png.subarray(at, end));
    }
    at = end;
  }
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(pixels), { maxOutputLength: row * height });
  } catch {
    throw damaged();
  }
  if (raw.length !== row * height) throw damaged();
  // Each row starts with the filter it was packed with: 0 to 4.
  for (let at = 0; at < raw.length; at += row) {
    if ((raw[at] ?? 5) > 4) throw damaged();
  }
  return Buffer.concat(kept);
}

/** Channels of each PNG colour type: grey, colour, palette, grey and colour with alpha. */
const CHANNELS_BY_TYPE: Record<number, number> = {
  0: 1,
  2: 3,
  3: 1,
  4: 2,
  6: 4,
};
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;
/** Unpacked pixels a printed picture may take: about 16 megapixels in colour. */
const MAX_PRINT_PIXEL_BYTES = 64 * 1024 * 1024;

/**
 * Whether the PDF writer can take this PNG: its header is whole, the picture
 * is not huge, and its pixels unpack to no more than the header asks for.
 * Palettes, 16 bits and interlacing are fine, unlike in `plainPng`, which is
 * for pictures this app's own pages draw.
 */
export function isPrintablePng(bytes: Uint8Array): boolean {
  const png = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!png.subarray(0, 8).equals(SIGNATURE)) return false;
  const pixels: Buffer[] = [];
  let expected = 0;
  for (let at = 8; ; ) {
    if (at + 12 > png.length) return false;
    const size = png.readUInt32BE(at);
    const end = at + 12 + size;
    if (end > png.length) return false;
    const type = png.toString("latin1", at + 4, at + 8);
    if ((type === "IHDR") !== (at === 8)) return false;
    if (type === "IHDR") {
      if (size !== 13) return false;
      const width = png.readUInt32BE(at + 8);
      const height = png.readUInt32BE(at + 12);
      const depth = png.readUInt8(at + 16);
      const channels = CHANNELS_BY_TYPE[png.readUInt8(at + 17)];
      const interlaced = png.readUInt8(at + 20);
      if (!width || !height || !channels || interlaced > 1) return false;
      if (![1, 2, 4, 8, 16].includes(depth)) return false;
      const rows = (w: number, h: number) =>
        w && h ? (1 + Math.ceil((w * channels * depth) / 8)) * h : 0;
      expected = interlaced
        ? ADAM7.reduce(
            (sum, [x, y, dx, dy]) =>
              sum +
              rows(
                Math.max(0, Math.ceil((width - x) / dx)),
                Math.max(0, Math.ceil((height - y) / dy)),
              ),
            0,
          )
        : rows(width, height);
      // The writer unpacks small depths to a byte each, so count pixels too.
      if (Math.max(expected, width * height * 4) > MAX_PRINT_PIXEL_BYTES) {
        return false;
      }
    }
    if (type === "IDAT") pixels.push(png.subarray(at + 8, at + 8 + size));
    if (type === "IEND") break;
    at = end;
  }
  try {
    const raw = inflateSync(Buffer.concat(pixels), {
      maxOutputLength: expected,
    });
    return raw.length === expected;
  } catch {
    return false;
  }
}
