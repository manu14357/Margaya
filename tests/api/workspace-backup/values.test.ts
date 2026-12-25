import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { encodeValue, rewriteBytes, rewriteJson, rewriteText } = await import(
  "../../../apps/api/src/workspace-backup/values"
);
const { readManifest, NEWER_BACKUP, NOT_A_BACKUP, BROKEN_BACKUP } =
  await import("../../../apps/api/src/workspace-backup/restore/archive");
const { BACKUP_FORMAT, BACKUP_VERSION, backupVersion } = await import(
  "../../../apps/api/src/workspace-backup/format"
);
const { breakCycles } = await import(
  "../../../apps/api/src/workspace-backup/restore/restore"
);

const OLD = "a1b2c3d4e5f6g7h8i9j0k1l2";
const NEW = "z9y8x7w6v5u4t3s2r1q0p9o8";
const ids = new Map([[OLD, NEW]]);

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: "2026-12-09T10:00:00.000Z",
    workspace: { id: "w1", name: "Plant", slug: "plant" },
    requestedBy: "u1",
    includeFiles: true,
    people: [],
    tables: { task: { rows: 2, files: ["data/task/00001.json"] } },
    ...overrides,
  };
}

describe("backup values", () => {
  it("encodes dates, bytes and big numbers as JSON", () => {
    expect(encodeValue(new Date("2026-01-02T03:04:05.000Z"))).toBe(
      "2026-01-02T03:04:05.000Z",
    );
    expect(encodeValue(Buffer.from("hi"))).toEqual({ $b64: "aGk=" });
    expect(encodeValue(12n)).toBe("12");
    expect(encodeValue("plain")).toBe("plain");
  });

  it("rewrites only ids the backup holds, as whole tokens", () => {
    expect(rewriteText(`see /task/${OLD} now`, ids)).toBe(
      `see /task/${NEW} now`,
    );
    // Part of a longer token: left alone.
    expect(rewriteText(`x${OLD}x`, ids)).toBe(`x${OLD}x`);
    // An unknown id never changes, so text can't gain a reference.
    const other = "q".repeat(24);
    expect(rewriteText(other, ids)).toBe(other);
  });

  it("rewrites ids in JSON values and keys", () => {
    expect(
      rewriteJson({ [OLD]: [{ href: `/p/${OLD}` }], n: 3, flag: true }, ids),
    ).toEqual({ [NEW]: [{ href: `/p/${NEW}` }], n: 3, flag: true });
  });

  it("rewrites binary state only where the length stays", () => {
    const bytes = Buffer.from(`\u0001${OLD}\u0002`, "latin1");
    expect(rewriteBytes(bytes, ids).toString("latin1")).toBe(
      `\u0001${NEW}\u0002`,
    );
    const longer = new Map([[OLD, `${NEW}xx`]]);
    expect(rewriteBytes(bytes, longer)).toBe(bytes);
  });
});

describe("backup manifest", () => {
  it("reads a manifest of this version", () => {
    expect(readManifest(manifest()).workspace.name).toBe("Plant");
  });

  it("asks for a newer server only when the backup holds supplier credits", () => {
    expect(backupVersion({ supplierCredits: false })).toBe(1);
    expect(backupVersion({ supplierCredits: true })).toBe(2);
    // Both are read here.
    for (const version of [1, 2]) {
      expect(readManifest(manifest({ version })).version).toBe(version);
    }
  });

  it("refuses a newer archive version before anything else", () => {
    expect(() =>
      readManifest(manifest({ version: BACKUP_VERSION + 1, tables: "junk" })),
    ).toThrow(NEWER_BACKUP);
  });

  it("refuses files that are not backups, and broken manifests", () => {
    expect(() => readManifest({ format: "something-else" })).toThrow(
      NOT_A_BACKUP,
    );
    expect(() => readManifest(null)).toThrow(NOT_A_BACKUP);
    expect(() => readManifest(manifest({ people: "nobody" }))).toThrow(
      BROKEN_BACKUP,
    );
  });
});

describe("parent links on restore", () => {
  it("drops links that would put a row inside itself", () => {
    const patches = [
      { table: "page", id: "a", column: "parent_id", value: "b" },
      { table: "page", id: "b", column: "parent_id", value: "a" },
      { table: "page", id: "c", column: "parent_id", value: "a" },
      { table: "page", id: "d", column: "parent_id", value: "d" },
    ];
    expect(breakCycles(patches).map((patch) => patch.id)).toEqual(["c"]);
  });
});
