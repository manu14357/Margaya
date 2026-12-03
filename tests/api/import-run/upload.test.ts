import { existsSync, readFileSync } from "node:fs";
import type { Context } from "hono";
import { describe, expect, it } from "vitest";
import { receiveUpload } from "../../../apps/api/src/import-run/upload";

function contextOf(
  body: BodyInit | null,
  headers: Record<string, string> = {},
): Context {
  const raw = new Request("http://localhost/api/import-run/pages/p1", {
    method: "POST",
    body,
    headers,
    duplex: "half",
  } as RequestInit);
  return {
    req: {
      raw,
      header: (name: string) => raw.headers.get(name) ?? undefined,
    },
  } as unknown as Context;
}

function chunks(sizes: number[]) {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const size = sizes[index];
      index += 1;
      if (size === undefined) controller.close();
      else controller.enqueue(new Uint8Array(size).fill(7));
    },
  });
}

describe("receiveUpload", () => {
  it("writes the body to a private temp file and removes it on dispose", async () => {
    const upload = await receiveUpload(contextOf(chunks([1000, 24])), 2048);
    expect(upload.size).toBe(1024);
    expect(readFileSync(upload.path).length).toBe(1024);
    await upload.dispose();
    expect(existsSync(upload.path)).toBe(false);
    await expect(upload.dispose()).resolves.toBeUndefined();
  });

  it("refuses a declared size over the limit without reading", async () => {
    await expect(
      receiveUpload(
        contextOf(chunks([10]), { "content-length": "999999" }),
        1024,
      ),
    ).rejects.toMatchObject({ status: 413 });
  });

  it("stops a body that grows past the limit and leaves no file", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(512));
      },
    });
    await expect(receiveUpload(contextOf(endless), 2048)).rejects.toMatchObject(
      { status: 413 },
    );
    expect(pulled).toBeLessThan(20);
  });

  it("refuses a missing or empty body", async () => {
    await expect(receiveUpload(contextOf(null), 1024)).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      receiveUpload(contextOf(chunks([])), 1024),
    ).rejects.toMatchObject({ status: 400 });
  });
});
