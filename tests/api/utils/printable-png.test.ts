import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { isPrintablePng } from "../../../apps/api/src/utils/png";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function chunk(type: string, data: Uint8Array) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}

function png(options: {
  width: number;
  height: number;
  depth?: number;
  color?: number;
  interlaced?: boolean;
  raw: Uint8Array;
}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(options.width, 0);
  header.writeUInt32BE(options.height, 4);
  header.writeUInt8(options.depth ?? 8, 8);
  header.writeUInt8(options.color ?? 6, 9);
  header.writeUInt8(options.interlaced ? 1 : 0, 12);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(SIGNATURE),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(options.raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

describe("isPrintablePng", () => {
  it("takes the kinds of PNG that logos and photos are", () => {
    // Colour with alpha, palette at 4 bits, and 16-bit grey.
    expect(
      isPrintablePng(png({ width: 2, height: 2, raw: Buffer.alloc(18) })),
    ).toBe(true);
    expect(
      isPrintablePng(
        png({
          width: 3,
          height: 2,
          depth: 4,
          color: 3,
          raw: Buffer.alloc(6),
        }),
      ),
    ).toBe(true);
    expect(
      isPrintablePng(
        png({
          width: 2,
          height: 1,
          depth: 16,
          color: 0,
          raw: Buffer.alloc(5),
        }),
      ),
    ).toBe(true);
  });

  it("takes an interlaced PNG", () => {
    // 8 by 8 grey: seven passes of 1+1, 1+1, 1+2, 2*(1+2), 2*(1+4), 4*(1+4)
    // and 4*(1+8) bytes.
    expect(
      isPrintablePng(
        png({
          width: 8,
          height: 8,
          color: 0,
          interlaced: true,
          raw: Buffer.alloc(2 + 2 + 3 + 6 + 10 + 20 + 36),
        }),
      ),
    ).toBe(true);
  });

  it("refuses a small file that claims or unpacks to a huge picture", () => {
    expect(
      isPrintablePng(
        png({ width: 100_000, height: 100_000, raw: Buffer.alloc(10) }),
      ),
    ).toBe(false);
    expect(
      isPrintablePng(
        png({ width: 2, height: 2, raw: Buffer.alloc(20 * 1024 * 1024) }),
      ),
    ).toBe(false);
  });

  it("refuses a cut or empty file", () => {
    const whole = png({ width: 2, height: 2, raw: Buffer.alloc(18) });
    expect(isPrintablePng(whole.subarray(0, whole.length - 6))).toBe(false);
    expect(isPrintablePng(new Uint8Array(SIGNATURE))).toBe(false);
    expect(
      isPrintablePng(png({ width: 2, height: 2, raw: Buffer.alloc(17) })),
    ).toBe(false);
  });
});
