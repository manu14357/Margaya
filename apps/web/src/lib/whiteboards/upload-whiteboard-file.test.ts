import { beforeEach, describe, expect, it, vi } from "vitest";
import { fileMediaType, uploadWhiteboardFile } from "./upload-whiteboard-file";

const m = vi.hoisted(() => ({
  createUpload: vi.fn(),
  finalize: vi.fn(),
}));

vi.mock("@/fetchers/whiteboard/whiteboard-assets", () => ({
  createWhiteboardAssetUpload: m.createUpload,
  finalizeWhiteboardAsset: m.finalize,
}));

beforeEach(() => {
  m.createUpload.mockReset();
  m.finalize.mockReset();
});

describe("uploadWhiteboardFile", () => {
  it("uploads any file as a board file and finalizes it", async () => {
    m.createUpload.mockResolvedValue({
      assetId: "f1",
      upload: {
        uploadUrl: "https://storage.test/put",
        headers: { "Content-Type": "application/pdf" },
      },
    });
    m.finalize.mockResolvedValue({ mimeType: "application/pdf", size: 3 });
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null));
    const file = new File(["abc"], "Plan.pdf", { type: "application/pdf" });
    await expect(
      uploadWhiteboardFile("wb1", file, { fetchImpl }),
    ).resolves.toEqual({ assetId: "f1", mimeType: "application/pdf", size: 3 });
    expect(m.createUpload).toHaveBeenCalledWith("wb1", {
      kind: "file",
      filename: "Plan.pdf",
      contentType: "application/pdf",
      size: 3,
    });
    expect(fetchImpl).toHaveBeenCalledWith("https://storage.test/put", {
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: file,
    });
    expect(m.finalize).toHaveBeenCalledWith("wb1", "f1", {
      kind: "file",
      contentType: "application/pdf",
      size: 3,
    });
  });

  it("stops when storage refuses the bytes", async () => {
    m.createUpload.mockResolvedValue({
      assetId: "f1",
      upload: { uploadUrl: "https://storage.test/put", headers: {} },
    });
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 500 }));
    await expect(
      uploadWhiteboardFile("wb1", new File(["a"], "a.txt"), { fetchImpl }),
    ).rejects.toThrow();
    expect(m.finalize).not.toHaveBeenCalled();
  });

  it("gives files without a usable type a generic one", () => {
    expect(fileMediaType({ type: "" })).toBe("application/octet-stream");
    expect(fileMediaType({ type: "Text/Plain; charset=utf-8" })).toBe(
      "text/plain",
    );
    expect(fileMediaType({ type: "not a type" })).toBe(
      "application/octet-stream",
    );
  });
});
