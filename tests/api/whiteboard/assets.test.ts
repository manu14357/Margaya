import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  head: new Uint8Array(),
  inserted: [] as Record<string, unknown>[],
  deleted: [] as string[],
}));

vi.mock("../../../apps/api/src/database", () => {
  const select = () => ({
    from: () => ({
      where: () => ({ limit: async () => [] }),
    }),
  });
  const insert = () => ({
    values: (row: Record<string, unknown>) => {
      storage.inserted.push(row);
      return {
        onConflictDoNothing: () => ({
          returning: async () => [{ ...row, createdAt: new Date(0) }],
        }),
      };
    },
  });
  return { default: { select, insert } };
});

vi.mock("../../../apps/api/src/storage/cleanup-assets", () => ({
  deleteS3Keys: vi.fn(),
}));

vi.mock("../../../apps/api/src/storage/upload-sweep", () => ({
  recordPendingUpload: vi.fn(async () => {}),
}));

vi.mock("../../../apps/api/src/storage/s3", () => {
  class InvalidUploadedAssetError extends Error {}
  return {
    InvalidUploadedAssetError,
    assertStorageConfigured: () => {},
    createWhiteboardAssetUploadUrl: async (context: {
      contentType: string;
    }) => ({
      key: "key",
      uploadUrl: "https://storage.test/put",
      headers: { "Content-Type": context.contentType },
    }),
    deleteS3Object: async (key: string) => {
      storage.deleted.push(key);
    },
    getPrivateObject: async () => ({
      body: "bytes",
      contentLength: 5,
      etag: "e",
    }),
    readObjectHead: async () => storage.head,
    validateTaskAssetUploadInput: () => {},
    verifyTaskAssetUpload: async (
      _key: string,
      input: { size: number; contentType: string },
    ) => input,
    whiteboardAssetKey: () => "workspace/w/project/p/whiteboard/b/files/a",
  };
});

const {
  createWhiteboardAssetUpload,
  finalizeWhiteboardAsset,
  streamBoardAsset,
} = await import("../../../apps/api/src/whiteboard/assets");

const board = { id: "board1", workspaceId: "ws1", projectId: "p1" };
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
  0x52, 0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0,
]);

beforeEach(() => {
  storage.head = new Uint8Array();
  storage.inserted = [];
  storage.deleted = [];
});

describe("whiteboard files", () => {
  it("refuses non-images unless the upload is a file", async () => {
    await expect(
      createWhiteboardAssetUpload(board, {
        contentType: "application/pdf",
        size: 10,
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createWhiteboardAssetUpload(board, {
        kind: "file",
        contentType: "application/pdf",
        size: 10,
      }),
    ).resolves.toMatchObject({ upload: { uploadUrl: expect.any(String) } });
  });

  it("keeps a file with its declared type, unread", async () => {
    const asset = await finalizeWhiteboardAsset(
      board,
      "abcdefgh12",
      { kind: "file", contentType: "application/pdf", size: 10 },
      "user1",
    );
    expect(asset.mimeType).toBe("application/pdf");
    expect(storage.inserted[0]).toMatchObject({ width: null, height: null });
  });

  it("keeps a file that only claims to be an image as an opaque download", async () => {
    storage.head = new TextEncoder().encode("<html><script></script>");
    const asset = await finalizeWhiteboardAsset(
      board,
      "abcdefgh13",
      { kind: "file", contentType: "image/png", size: 10 },
      "user1",
    );
    expect(asset.mimeType).toBe("application/octet-stream");
    expect(storage.deleted).toEqual([]);
  });

  it("still refuses an image whose bytes are not one", async () => {
    storage.head = new TextEncoder().encode("<svg/>");
    await expect(
      finalizeWhiteboardAsset(
        board,
        "abcdefgh14",
        { contentType: "image/png", size: 10 },
        "user1",
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(storage.deleted).toHaveLength(1);
  });

  it("reads a real image sent as a file as an image", async () => {
    storage.head = PNG;
    const asset = await finalizeWhiteboardAsset(
      board,
      "abcdefgh15",
      { kind: "file", contentType: "image/png", size: 10 },
      "user1",
    );
    expect(asset.mimeType).toBe("image/png");
  });

  it("serves images inline and everything else as a download", async () => {
    const image = await streamBoardAsset(
      { objectKey: "k", mimeType: "image/png" },
      "private",
    );
    expect(image.headers.get("Content-Type")).toBe("image/png");
    expect(image.headers.get("Content-Disposition")).toBe("inline");
    for (const mimeType of ["text/html", "image/svg+xml", "application/pdf"]) {
      const file = await streamBoardAsset(
        { objectKey: "k", mimeType },
        "private",
      );
      expect(file.headers.get("Content-Type")).toBe("application/octet-stream");
      expect(file.headers.get("Content-Disposition")).toBe("attachment");
      expect(file.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(file.headers.get("Content-Security-Policy")).toBe(
        "default-src 'none'",
      );
    }
  });
});
