import { afterEach, describe, expect, it } from "vitest";
import { ImportFailure } from "../../../apps/api/src/import-run/failure";
import {
  NOT_A_ZIP,
  openZip,
  safeEntryPath,
  UNSUPPORTED_ZIP,
  type ZipArchive,
} from "../../../apps/api/src/page-import/zip";
import { buildZip, type FixtureFile, tempFile } from "./zip-fixture";

const LIMITS = {
  maxEntries: 50,
  maxTotalBytes: 1024 * 1024,
  maxEntryBytes: 256 * 1024,
};

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function open(
  files: readonly FixtureFile[] | Buffer,
  limits = LIMITS,
): Promise<ZipArchive> {
  const bytes = Buffer.isBuffer(files) ? files : buildZip(files);
  const file = await tempFile(bytes);
  cleanups.push(file.dispose);
  const archive = await openZip(file.path, file.size, limits);
  cleanups.unshift(() => archive.close());
  return archive;
}

describe("safeEntryPath", () => {
  it("normalizes separators and dot segments", () => {
    expect(safeEntryPath("docs\\guide\\.\\a.md")).toEqual({
      ok: true,
      path: "docs/guide/a.md",
    });
  });

  it.each([
    "../evil.md",
    "docs/../../evil.md",
    "..\\..\\evil.md",
    "docs/..",
    "/etc/passwd",
    "\\\\server\\share\\a.md",
    "C:\\Windows\\a.md",
    "c:/a.md",
    "a\u0000.md",
    "",
    "./",
  ])("refuses %j", (name) => {
    expect(safeEntryPath(name).ok).toBe(false);
  });

  it("refuses paths nested deeper than 32 folders", () => {
    const deep = `${Array.from({ length: 33 }, () => "d").join("/")}/a.md`;
    expect(safeEntryPath(deep).ok).toBe(false);
  });
});

describe("openZip", () => {
  it("reads stored and deflated entries", async () => {
    const archive = await open([
      { name: "docs/", stored: true },
      { name: "docs/a.md", data: "# A\n".repeat(200) },
      { name: "docs/b.html", data: "<p>b</p>", stored: true },
      { name: "docs/Ünïcode.md", data: "ü" },
    ]);
    expect(archive.entries.map((entry) => entry.path)).toEqual([
      "docs/a.md",
      "docs/b.html",
      "docs/Ünïcode.md",
    ]);
    expect(archive.skipped).toEqual([]);
    const [a, b, c] = archive.entries;
    expect((await archive.read(a)).toString()).toBe("# A\n".repeat(200));
    expect((await archive.read(b)).toString()).toBe("<p>b</p>");
    expect((await archive.read(c)).toString()).toBe("ü");
  });

  it("skips entries whose path leaves the archive", async () => {
    const archive = await open([
      { name: "../evil.md", data: "x" },
      { name: "docs/../../evil.md", data: "x" },
      { name: "..\\..\\evil.md", data: "x" },
      { name: "/etc/cron.d/evil.md", data: "x" },
      { name: "C:\\Users\\evil.md", data: "x" },
      { name: "ok.md", data: "fine" },
    ]);
    expect(archive.entries.map((entry) => entry.path)).toEqual(["ok.md"]);
    expect(archive.skipped).toHaveLength(5);
    for (const skip of archive.skipped) {
      expect(skip.reason).toMatch(/Absolute paths|leave the archive/);
    }
  });

  it("skips symbolic links and other special files", async () => {
    const archive = await open([
      { name: "link.md", data: "/etc/passwd", unixMode: 0o120777 },
      { name: "pipe.md", data: "", unixMode: 0o010644 },
      { name: "plain.md", data: "x", unixMode: 0o100644 },
    ]);
    expect(archive.entries.map((entry) => entry.path)).toEqual(["plain.md"]);
    expect(archive.skipped).toEqual([
      { path: "link.md", reason: "Symbolic links aren't imported" },
      { path: "pipe.md", reason: "Special files aren't imported" },
    ]);
  });

  it("skips encrypted entries and unknown compression", async () => {
    const archive = await open([
      { name: "secret.md", data: "x", flags: 0x0801 },
      { name: "odd.md", data: "x", method: 12 },
    ]);
    expect(archive.entries).toEqual([]);
    expect(archive.skipped.map((skip) => skip.reason)).toEqual([
      "The file is encrypted",
      "The file uses an unsupported compression",
    ]);
  });

  it("skips a path that appears twice and files over the entry limit", async () => {
    const archive = await open([
      { name: "a.md", data: "first" },
      { name: "a.md", data: "second" },
      { name: "big.bin", data: Buffer.alloc(300 * 1024, 1) },
    ]);
    expect(archive.entries.map((entry) => entry.path)).toEqual(["a.md"]);
    expect(archive.skipped.map((skip) => skip.reason)).toEqual([
      "The path appears twice",
      "The file is larger than 0 MB",
    ]);
  });

  it("refuses an archive that declares more than the expanded limit", async () => {
    // 20 entries of a few compressed bytes each, 100 KiB expanded: 2 MiB.
    const files = Array.from({ length: 20 }, (_, index) => ({
      name: `zero-${index}.md`,
      data: Buffer.alloc(100 * 1024),
    }));
    expect(buildZip(files).length).toBeLessThan(20 * 1024);
    await expect(open(files)).rejects.toThrow(/expands to more than 1 MB/);
  });

  it("stops inflating at the declared size when an entry lies about it", async () => {
    const archive = await open([
      { name: "bomb.md", data: Buffer.alloc(200 * 1024), declaredSize: 10 },
    ]);
    const [entry] = archive.entries;
    expect(entry.size).toBe(10);
    await expect(archive.read(entry)).rejects.toThrow(/is damaged/);
  });

  it("refuses an entry whose checksum does not match", async () => {
    const archive = await open([{ name: "a.md", data: "hello", crc: 1 }]);
    await expect(archive.read(archive.entries[0])).rejects.toBeInstanceOf(
      ImportFailure,
    );
  });

  it("refuses more entries than allowed", async () => {
    const files = Array.from({ length: 51 }, (_, index) => ({
      name: `${index}.md`,
      data: "x",
    }));
    await expect(open(files)).rejects.toThrow(/more than 50 files/);
  });

  it("refuses files that are not zip archives", async () => {
    await expect(open(Buffer.from("just some text"))).rejects.toThrow(
      NOT_A_ZIP,
    );
    await expect(open(Buffer.alloc(4096, 7))).rejects.toThrow(NOT_A_ZIP);
    const cut = buildZip([{ name: "a.md", data: "x".repeat(500) }]);
    await expect(open(cut.subarray(40))).rejects.toThrow(NOT_A_ZIP);
  });

  it("refuses zip64 archives", async () => {
    const bytes = buildZip([{ name: "a.md", data: "x" }], {
      entryCount: 0xffff,
    });
    await expect(open(bytes)).rejects.toThrow(UNSUPPORTED_ZIP);
  });
});
