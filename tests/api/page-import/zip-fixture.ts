import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

// A tiny zip writer for tests: every field an archive can lie about is
// settable, so the reader's refusals can be exercised.

export type FixtureFile = {
  name: string;
  data?: string | Buffer;
  /** Store without compression (method 0). */
  stored?: boolean;
  /** Unix mode with the file type, e.g. 0o120777 for a symbolic link. */
  unixMode?: number;
  flags?: number;
  method?: number;
  /** Declared expanded size, when the archive lies. */
  declaredSize?: number;
  crc?: number;
};

export function buildZip(
  files: readonly FixtureFile[],
  overrides: { entryCount?: number } = {},
): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const data = Buffer.isBuffer(file.data)
      ? file.data
      : Buffer.from(file.data ?? "", "utf8");
    const method = file.method ?? (file.stored ? 0 : 8);
    const body = method === 8 ? deflateRawSync(data) : data;
    const name = Buffer.from(file.name, "utf8");
    const flags = file.flags ?? 0x0800;
    const crc = file.crc ?? crc32(data);
    const size = file.declaredSize ?? data.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(file.unixMode === undefined ? 20 : (3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(((file.unixMode ?? 0) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(overrides.entryCount ?? files.length, 8);
  end.writeUInt16LE(overrides.entryCount ?? files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** Writes bytes to a temp file; `dispose` removes it. */
export async function tempFile(bytes: Buffer) {
  const folder = await mkdtemp(join(tmpdir(), "margaya-import-test-"));
  const path = join(folder, "upload");
  await writeFile(path, bytes);
  return {
    path,
    size: bytes.length,
    dispose: () => rm(folder, { recursive: true, force: true }),
  };
}
