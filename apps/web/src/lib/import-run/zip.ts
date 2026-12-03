// Packs loose files into one zip, so a folder or a handful of files reaches
// the import the same way an exported archive does. Files are stored
// without compression: the import reads them once and throws the zip away.

export type ZipInput = { path: string; file: Blob };

let table: Uint32Array | null = null;

function crcTable() {
  if (table) return table;
  table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
}

export function crc32(bytes: Uint8Array): number {
  const lookup = crcTable();
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (lookup[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Forward slashes, no leading slash and no `.` or `..` segments. */
export function zipPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .join("/");
}

function header(size: number, fill: (view: DataView) => void) {
  const buffer = new ArrayBuffer(size);
  fill(new DataView(buffer));
  return buffer;
}

/** A zip of the files, each stored as it is. */
export async function packZip(inputs: readonly ZipInput[]): Promise<Blob> {
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let directorySize = 0;
  let offset = 0;
  let count = 0;
  const seen = new Set<string>();

  for (const input of inputs) {
    const path = zipPath(input.path);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const name = encoder.encode(path);
    const data = new Uint8Array(await input.file.arrayBuffer());
    const crc = crc32(data);

    parts.push(
      header(30, (view) => {
        view.setUint32(0, 0x04034b50, true);
        view.setUint16(4, 20, true);
        // Bit 11: the name is UTF-8.
        view.setUint16(6, 0x0800, true);
        view.setUint32(14, crc, true);
        view.setUint32(18, data.length, true);
        view.setUint32(22, data.length, true);
        view.setUint16(26, name.length, true);
      }),
      name,
      data,
    );
    directory.push(
      header(46, (view) => {
        view.setUint32(0, 0x02014b50, true);
        view.setUint16(4, 20, true);
        view.setUint16(6, 20, true);
        view.setUint16(8, 0x0800, true);
        view.setUint32(16, crc, true);
        view.setUint32(20, data.length, true);
        view.setUint32(24, data.length, true);
        view.setUint16(28, name.length, true);
        view.setUint32(42, offset, true);
      }),
      name,
    );
    directorySize += 46 + name.length;
    offset += 30 + name.length + data.length;
    count += 1;
  }

  parts.push(
    ...directory,
    header(22, (view) => {
      view.setUint32(0, 0x06054b50, true);
      view.setUint16(8, count, true);
      view.setUint16(10, count, true);
      view.setUint32(12, directorySize, true);
      view.setUint32(16, offset, true);
    }),
  );
  return new Blob(parts, { type: "application/zip" });
}
