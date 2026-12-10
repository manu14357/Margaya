import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import { contentDisposition } from "../../../apps/api/src/record-file/disposition";
import {
  decodeLibraryCursor,
  encodeLibraryCursor,
} from "../../../apps/api/src/record-file/library";
import {
  canReadFile,
  canWriteFile,
  inGroups,
  keyBelongsToRecord,
  newRecordFileKey,
  type RecordFileRow,
  recordFileKeyPrefix,
  toRecordFile,
  validateRecordUpload,
} from "../../../apps/api/src/record-file/service";

const ref = { workspaceId: "ws1", recordType: "item", recordId: "it1" };

function refused(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(HTTPException);
    expect((error as HTTPException).status).toBe(400);
    return (error as HTTPException).message;
  }
  throw new Error("expected a refusal");
}

describe("record file keys", () => {
  it("keeps every file of a record under its own folder", () => {
    expect(recordFileKeyPrefix(ref)).toBe("workspace/ws1/records/item/it1");
    const key = newRecordFileKey(ref, "Bracket drawing.pdf");
    expect(key).toMatch(
      /workspace\/ws1\/records\/item\/it1\/\d+-[a-z0-9]+-.+\.pdf$/,
    );
    expect(keyBelongsToRecord(key, ref)).toBe(true);
  });

  it("refuses keys of another record or with a path after the folder", () => {
    const key = newRecordFileKey(ref, "part.step");
    expect(keyBelongsToRecord(key, { ...ref, recordId: "it2" })).toBe(false);
    expect(keyBelongsToRecord(key, { ...ref, workspaceId: "ws2" })).toBe(false);
    const folder = key.slice(0, key.lastIndexOf("/") + 1);
    expect(keyBelongsToRecord(`${folder}../it2/x.pdf`, ref)).toBe(false);
    expect(keyBelongsToRecord(`${folder}sub/x.pdf`, ref)).toBe(false);
    expect(keyBelongsToRecord(`${folder}.hidden`, ref)).toBe(false);
  });

  it("drops path tricks from the stored name", () => {
    const key = newRecordFileKey(ref, "../../etc/passwd");
    expect(keyBelongsToRecord(key, ref)).toBe(true);
  });
});

describe("record file uploads", () => {
  it("accepts ordinary files and pictures as thumbnails", () => {
    expect(
      validateRecordUpload({
        fileName: "drawing.pdf",
        contentType: "application/pdf",
        size: 1000,
        kind: "file",
      }).type,
    ).toBe("application/pdf");
    expect(
      validateRecordUpload({
        fileName: "thumbnail.png",
        contentType: "image/png",
        size: 2000,
        kind: "thumbnail",
      }).type,
    ).toBe("image/png");
  });

  it("takes only PNG, JPEG or WebP as a thumbnail", () => {
    expect(
      refused(() =>
        validateRecordUpload({
          fileName: "thumbnail.svg",
          contentType: "image/svg+xml",
          size: 10,
          kind: "thumbnail",
        }),
      ),
    ).toMatch(/PNG, JPEG or WebP/);
    expect(() =>
      validateRecordUpload({
        fileName: "thumbnail.pdf",
        contentType: "application/pdf",
        size: 10,
        kind: "thumbnail",
      }),
    ).toThrow(HTTPException);
  });

  it("refuses empty files", () => {
    expect(() =>
      validateRecordUpload({
        fileName: "empty.txt",
        contentType: "text/plain",
        size: 0,
        kind: "file",
      }),
    ).toThrow(HTTPException);
  });
});

describe("file restriction roles", () => {
  const open = { readRoles: [], writeRoles: [] };

  it("lets everyone open and change an unrestricted file", () => {
    expect(canReadFile(open, "viewer")).toBe(true);
    expect(canWriteFile(open, "member", true)).toBe(true);
  });

  it("never lets a file be changed on a record the caller can't edit", () => {
    expect(canWriteFile(open, "owner", false)).toBe(false);
  });

  it("limits a restricted file to its roles, owners always", () => {
    const file = { readRoles: ["admin"], writeRoles: ["admin"] };
    expect(canReadFile(file, "member")).toBe(false);
    expect(canReadFile(file, "admin")).toBe(true);
    expect(canReadFile(file, "owner")).toBe(true);
    expect(canReadFile(file, null)).toBe(false);
    expect(canWriteFile(file, "member", true)).toBe(false);
    expect(canWriteFile(file, "owner", true)).toBe(true);
  });

  it("lets the write roles open what they may change", () => {
    const file = { readRoles: ["admin"], writeRoles: ["engineer"] };
    expect(canReadFile(file, "engineer")).toBe(true);
    expect(canReadFile(file, "member")).toBe(false);
  });

  it("keeps read open when only writing is restricted", () => {
    const file = { readRoles: [], writeRoles: ["admin"] };
    expect(canReadFile(file, "viewer")).toBe(true);
    expect(canWriteFile(file, "member", true)).toBe(false);
  });
});

describe("record file shape", () => {
  const row: RecordFileRow = {
    id: "f1",
    workspaceId: "ws1",
    recordType: "item",
    recordId: "it1",
    objectKey: "workspace/ws1/records/item/it1/1-a-part.step",
    fileName: "part.step",
    mimeType: "application/octet-stream",
    size: 1234,
    kind: "file",
    createdAt: new Date("2026-12-01T10:00:00Z"),
    creatorId: "u1",
    creatorName: "Ada",
    creatorImage: null,
    role: null,
    revisionLabel: null,
    released: null,
    releasedAt: null,
    readRoles: null,
    writeRoles: null,
  } as RecordFileRow;

  it("serves the bytes from the one download route and never the key", () => {
    const file = toRecordFile(row, "https://example.test/api", true);
    expect(file.url).toBe(
      "https://example.test/api/workspace/ws1/record-files/f1",
    );
    expect(JSON.stringify(file)).not.toContain(row.objectKey);
    expect(file.createdBy).toEqual({ id: "u1", name: "Ada", image: null });
  });

  it("reads a model without details as a model, anything else as other", () => {
    expect(toRecordFile(row, "", false).role).toBe("model");
    expect(
      toRecordFile({ ...row, fileName: "notes.txt" }, "", false).role,
    ).toBe("other");
    expect(toRecordFile({ ...row, role: "drawing" }, "", false).role).toBe(
      "drawing",
    );
    expect(toRecordFile(row, "", false).released).toBe(false);
    expect(toRecordFile(row, "", false).readRoles).toEqual([]);
  });
});

describe("file library cursor", () => {
  it("round-trips and refuses anything else", () => {
    const cursor = { createdAt: new Date("2026-12-09T08:30:00Z"), id: "f9" };
    expect(decodeLibraryCursor(encodeLibraryCursor(cursor))).toEqual(cursor);
    expect(decodeLibraryCursor("not-a-cursor")).toBeNull();
    expect(
      decodeLibraryCursor(Buffer.from('["nope","x"]').toString("base64url")),
    ).toBeNull();
    expect(
      decodeLibraryCursor(Buffer.from('{"a":1}').toString("base64url")),
    ).toBeNull();
  });
});

describe("download names", () => {
  it("quotes safely and keeps the UTF-8 name", () => {
    expect(contentDisposition('evil"\r\nname.pdf', false)).toBe(
      `attachment; filename="evilname.pdf"; filename*=UTF-8''evilname.pdf`,
    );
    const header = contentDisposition("Zeichnung Größe.pdf", true);
    expect(header).toContain('inline; filename="Zeichnung Gro_e.pdf"');
    expect(header).toContain(
      "filename*=UTF-8''Zeichnung%20Gr%C3%B6%C3%9Fe.pdf",
    );
    expect(contentDisposition("", true)).toContain('filename="file"');
  });
});

describe("file roles of members with several roles", () => {
  it("passes when any of the member's roles is in the groups", () => {
    expect(inGroups(["admin"], "member,admin")).toBe(true);
    expect(inGroups(["admin"], " member , admin ")).toBe(true);
    expect(inGroups(["admin"], "member,viewer")).toBe(false);
    expect(inGroups(["admin"], "viewer,owner")).toBe(true);
    expect(inGroups([], "viewer")).toBe(true);
    expect(inGroups(["admin"], null)).toBe(false);
  });

  it("opens and edits restricted files for multi-role members", () => {
    const file = { readRoles: ["admin"], writeRoles: ["admin"] };
    expect(canReadFile(file, "member,admin")).toBe(true);
    expect(canWriteFile(file, "member,admin", true)).toBe(true);
    expect(canWriteFile(file, "member,admin", false)).toBe(false);
    expect(canReadFile(file, "member,viewer")).toBe(false);
  });
});
