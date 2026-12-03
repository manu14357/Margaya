import { type FileHandle, open } from "node:fs/promises";
import { promisify } from "node:util";
import { crc32, inflateRaw } from "node:zlib";
import { ImportFailure } from "../import-run/failure";

// A small, defensive zip reader for uploaded exports. It never writes an
// entry to disk and never trusts a name or a size:
// - entry names are normalized and anything absolute, with a `..` segment
//   or a drive letter is refused (zip slip);
// - symbolic links and other special files are refused;
// - the entry count, each entry's size and the archive's total expanded
//   size are capped from the central directory before anything is inflated,
//   and inflating stops at the declared size (zip bombs);
// - encrypted, multi-disk and zip64 archives are refused.
// Entries are read one at a time, so memory stays at one entry.

const inflateRawAsync = promisify(inflateRaw);

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;
const MAX_DIRECTORY_BYTES = 8 * 1024 * 1024;
const MAX_NAME_BYTES = 1024;
const MAX_PATH_DEPTH = 32;

export type ZipLimits = {
  maxEntries: number;
  /** Sum of the declared expanded sizes of every entry. */
  maxTotalBytes: number;
  /** Larger entries are listed as skipped instead of read. */
  maxEntryBytes: number;
};

export type ZipEntry = {
  /** Normalized: forward slashes, no leading slash, no `.` or `..`. */
  path: string;
  size: number;
  compressedSize: number;
  method: number;
  crc: number;
  offset: number;
};

export type ZipSkip = { path: string; reason: string };

export type ZipArchive = {
  entries: ZipEntry[];
  skipped: ZipSkip[];
  /** The entry's bytes, verified against its declared size and checksum. */
  read(entry: ZipEntry): Promise<Buffer>;
  close(): Promise<void>;
};

export const NOT_A_ZIP = "This file isn't a zip archive";
export const UNSUPPORTED_ZIP =
  "This zip archive can't be read: split, encrypted and zip64 archives aren't supported";

/**
 * The entry's path if it is safe to use as a relative path, else why not.
 * Names are only ever used as lookup keys, but refusing the dangerous ones
 * keeps that true wherever the paths travel later.
 */
export function safeEntryPath(
  raw: string,
): { ok: true; path: string } | { ok: false; reason: string } {
  const name = raw.replace(/\\/g, "/");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return { ok: false, reason: "The name has control characters" };
  }
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) {
    return { ok: false, reason: "Absolute paths aren't imported" };
  }
  const segments: string[] = [];
  for (const segment of name.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      return {
        ok: false,
        reason: "Paths that leave the archive aren't imported",
      };
    }
    segments.push(segment);
  }
  if (segments.length === 0) return { ok: false, reason: "The name is empty" };
  if (segments.length > MAX_PATH_DEPTH) {
    return { ok: false, reason: "The folders are nested too deep" };
  }
  return { ok: true, path: segments.join("/").normalize("NFC") };
}

async function readAt(file: FileHandle, position: number, length: number) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  if (bytesRead !== length) throw new ImportFailure(NOT_A_ZIP);
  return buffer;
}

function megabytes(bytes: number) {
  return Math.floor(bytes / (1024 * 1024));
}

function decodeName(bytes: Buffer, utf8: boolean) {
  if (utf8) return bytes.toString("utf8");
  const text = bytes.toString("utf8");
  // Older tools write names in a legacy code page without flagging it.
  return text.includes("�") ? bytes.toString("latin1") : text;
}

export async function openZip(
  path: string,
  fileSize: number,
  limits: ZipLimits,
): Promise<ZipArchive> {
  const file = await open(path, "r");
  try {
    if (fileSize < EOCD_MIN_BYTES) throw new ImportFailure(NOT_A_ZIP);
    const tailLength = Math.min(fileSize, EOCD_MIN_BYTES + MAX_COMMENT_BYTES);
    const tail = await readAt(file, fileSize - tailLength, tailLength);
    let eocd = -1;
    for (let index = tail.length - EOCD_MIN_BYTES; index >= 0; index -= 1) {
      if (tail.readUInt32LE(index) === EOCD_SIGNATURE) {
        eocd = index;
        break;
      }
    }
    if (eocd < 0) throw new ImportFailure(NOT_A_ZIP);
    const diskNumber = tail.readUInt16LE(eocd + 4);
    const directoryDisk = tail.readUInt16LE(eocd + 6);
    const entriesHere = tail.readUInt16LE(eocd + 8);
    const entryCount = tail.readUInt16LE(eocd + 10);
    const directorySize = tail.readUInt32LE(eocd + 12);
    const directoryOffset = tail.readUInt32LE(eocd + 16);
    if (
      diskNumber !== 0 ||
      directoryDisk !== 0 ||
      entriesHere !== entryCount ||
      entryCount === 0xffff ||
      directorySize === 0xffffffff ||
      directoryOffset === 0xffffffff
    ) {
      throw new ImportFailure(UNSUPPORTED_ZIP);
    }
    if (entryCount > limits.maxEntries) {
      throw new ImportFailure(
        `The archive has more than ${limits.maxEntries.toLocaleString("en-US")} files. Split the export into smaller archives.`,
      );
    }
    if (
      directorySize > MAX_DIRECTORY_BYTES ||
      directoryOffset + directorySize > fileSize
    ) {
      throw new ImportFailure(NOT_A_ZIP);
    }

    const directory = await readAt(file, directoryOffset, directorySize);
    const entries: ZipEntry[] = [];
    const skipped: ZipSkip[] = [];
    const seen = new Set<string>();
    let total = 0;
    let cursor = 0;
    for (let index = 0; index < entryCount; index += 1) {
      if (
        cursor + 46 > directory.length ||
        directory.readUInt32LE(cursor) !== CENTRAL_SIGNATURE
      ) {
        throw new ImportFailure(NOT_A_ZIP);
      }
      const madeBy = directory.readUInt16LE(cursor + 4);
      const flags = directory.readUInt16LE(cursor + 8);
      const method = directory.readUInt16LE(cursor + 10);
      const crc = directory.readUInt32LE(cursor + 16);
      const compressedSize = directory.readUInt32LE(cursor + 20);
      const size = directory.readUInt32LE(cursor + 24);
      const nameLength = directory.readUInt16LE(cursor + 28);
      const extraLength = directory.readUInt16LE(cursor + 30);
      const commentLength = directory.readUInt16LE(cursor + 32);
      const externalAttributes = directory.readUInt32LE(cursor + 38);
      const offset = directory.readUInt32LE(cursor + 42);
      const nameEnd = cursor + 46 + nameLength;
      if (nameEnd + extraLength + commentLength > directory.length) {
        throw new ImportFailure(NOT_A_ZIP);
      }
      const rawName = decodeName(
        directory.subarray(cursor + 46, nameEnd),
        (flags & 0x0800) !== 0,
      );
      cursor = nameEnd + extraLength + commentLength;

      if (
        compressedSize === 0xffffffff ||
        size === 0xffffffff ||
        offset === 0xffffffff
      ) {
        throw new ImportFailure(UNSUPPORTED_ZIP);
      }
      // The whole archive is refused before any entry is read.
      total += size;
      if (total > limits.maxTotalBytes) {
        throw new ImportFailure(
          `The archive expands to more than ${megabytes(limits.maxTotalBytes)} MB. Split the export into smaller archives.`,
        );
      }
      if (rawName.endsWith("/") || rawName.endsWith("\\")) continue;

      const shown = rawName.slice(0, 200);
      if (nameLength > MAX_NAME_BYTES) {
        skipped.push({ path: shown, reason: "The name is too long" });
        continue;
      }
      const safe = safeEntryPath(rawName);
      if (!safe.ok) {
        skipped.push({ path: shown, reason: safe.reason });
        continue;
      }
      // Unix mode bits, when a Unix tool made the archive: regular files only.
      const mode = madeBy >> 8 === 3 ? (externalAttributes >>> 16) & 0xf000 : 0;
      if (mode === 0xa000) {
        skipped.push({
          path: safe.path,
          reason: "Symbolic links aren't imported",
        });
        continue;
      }
      if (mode !== 0 && mode !== 0x8000) {
        skipped.push({
          path: safe.path,
          reason: "Special files aren't imported",
        });
        continue;
      }
      if ((flags & 0x0001) !== 0) {
        skipped.push({ path: safe.path, reason: "The file is encrypted" });
        continue;
      }
      if (method !== 0 && method !== 8) {
        skipped.push({
          path: safe.path,
          reason: "The file uses an unsupported compression",
        });
        continue;
      }
      if (size > limits.maxEntryBytes) {
        skipped.push({
          path: safe.path,
          reason: `The file is larger than ${megabytes(limits.maxEntryBytes)} MB`,
        });
        continue;
      }
      if (seen.has(safe.path)) {
        skipped.push({ path: safe.path, reason: "The path appears twice" });
        continue;
      }
      seen.add(safe.path);
      entries.push({
        path: safe.path,
        size,
        compressedSize,
        method,
        crc,
        offset,
      });
    }

    const read = async (entry: ZipEntry): Promise<Buffer> => {
      const corrupt = () =>
        new ImportFailure(`"${entry.path}" is damaged in the archive`);
      if (entry.offset + 30 > fileSize) throw corrupt();
      const header = await readAt(file, entry.offset, 30);
      if (header.readUInt32LE(0) !== LOCAL_SIGNATURE) throw corrupt();
      const start =
        entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      if (start + entry.compressedSize > fileSize) throw corrupt();
      const stored =
        entry.compressedSize === 0
          ? Buffer.alloc(0)
          : await readAt(file, start, entry.compressedSize);
      let data: Buffer;
      if (entry.method === 0) {
        data = stored;
      } else {
        try {
          // Stops at the declared size: a lying header can't expand further.
          data = await inflateRawAsync(stored, {
            maxOutputLength: Math.max(entry.size, 1),
          });
        } catch {
          throw corrupt();
        }
      }
      if (data.length !== entry.size || crc32(data) !== entry.crc) {
        throw corrupt();
      }
      return data;
    };

    return { entries, skipped, read, close: () => file.close() };
  } catch (error) {
    await file.close().catch(() => undefined);
    throw error;
  }
}
