import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

const { readObject } = vi.hoisted(() => ({
  readObject: vi.fn(async () => ({
    body: new Uint8Array([37, 80, 68, 70]),
    contentType: "application/pdf",
    contentLength: 4,
  })),
}));
vi.mock("../../apps/api/src/storage/s3", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPrivateObject: readObject,
}));

const FILES = "https://files.margaya-download.test";
const originalDownloadUrl = process.env.MARGAYA_DOWNLOAD_URL;

describe("API integration: optional download origin for inline files", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    readObject.mockClear();
    process.env.MARGAYA_DOWNLOAD_URL = FILES;
  });

  afterEach(() => {
    if (originalDownloadUrl === undefined) {
      delete process.env.MARGAYA_DOWNLOAD_URL;
    } else {
      process.env.MARGAYA_DOWNLOAD_URL = originalDownloadUrl;
    }
  });

  async function pdfWithKey() {
    const member = await createWorkspaceMember();
    const { project } = await createProjectFixture({
      workspaceId: member.workspace.id,
    });
    const [asset] = await db
      .insert(schema.assetTable)
      .values({
        workspaceId: member.workspace.id,
        projectId: project.id,
        objectKey: randomUUID(),
        filename: "plan.pdf",
        mimeType: "application/pdf",
        size: 4,
        surface: "attachment",
        createdBy: member.user.id,
      })
      .returning();
    if (!asset) throw new Error("no asset");
    const key = await createApiKey(member.user);
    mockAnonymousSession();
    return { asset, headers: key.headers };
  }

  it("redirects a page request to a signed link and serves it there without credentials", async () => {
    const { asset, headers } = await pdfWithKey();
    const { app } = createApp();

    const opened = await app.request(`/api/asset/${asset.id}`, {
      headers: { ...headers, "sec-fetch-dest": "document" },
    });
    expect(opened.status).toBe(302);
    expect(opened.headers.get("cache-control")).toBe("no-store");
    expect(opened.headers.get("vary")).toContain("Sec-Fetch-Dest");
    const location = opened.headers.get("location") ?? "";
    expect(location.startsWith(`${FILES}/api/asset/${asset.id}/inline?`)).toBe(
      true,
    );

    // No session and no key: the link is the credential.
    const served = await app.request(location);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("application/pdf");
    expect(served.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(served.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(served.headers.get("x-frame-options")).toBe("DENY");

    // The same link on the app's own address only downloads.
    const elsewhere = await app.request(location.replace(FILES, ""));
    expect(elsewhere.status).toBe(200);
    expect(elsewhere.headers.get("content-type")).toBe(
      "application/octet-stream",
    );
    expect(elsewhere.headers.get("content-disposition")).toMatch(
      /^attachment;/,
    );
  });

  it("treats a request without Sec-Fetch-Dest as a page", async () => {
    const { asset, headers } = await pdfWithKey();
    const { app } = createApp();
    const response = await app.request(`/api/asset/${asset.id}`, { headers });
    expect(response.status).toBe(302);
  });

  it("keeps reads by the web app and downloads on the app's address", async () => {
    const { asset, headers } = await pdfWithKey();
    const { app } = createApp();

    for (const dest of ["empty", "image", "video", "audio"]) {
      const response = await app.request(`/api/asset/${asset.id}`, {
        headers: { ...headers, "sec-fetch-dest": dest },
      });
      expect(response.status, dest).toBe(200);
      expect(response.headers.get("vary")).toContain("Sec-Fetch-Dest");
    }

    const download = await app.request(`/api/asset/${asset.id}?download=1`, {
      headers: { ...headers, "sec-fetch-dest": "document" },
    });
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toMatch(/^attachment;/);
  });

  it("checks access before redirecting", async () => {
    const { asset } = await pdfWithKey();
    const { app } = createApp();
    const response = await app.request(`/api/asset/${asset.id}`, {
      headers: { "sec-fetch-dest": "document" },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("location")).toBeNull();
  });

  it("refuses tampered, foreign and expired links", async () => {
    const { asset, headers } = await pdfWithKey();
    const { app } = createApp();
    const location =
      (
        await app.request(`/api/asset/${asset.id}`, {
          headers: { ...headers, "sec-fetch-dest": "document" },
        })
      ).headers.get("location") ?? "";
    const link = new URL(location);

    const tampered = new URL(link);
    tampered.searchParams.set("signature", "A".repeat(43));
    expect((await app.request(tampered.toString())).status).toBe(404);

    const otherFile = new URL(link);
    otherFile.pathname = `/api/asset/${randomUUID()}/inline`;
    expect((await app.request(otherFile.toString())).status).toBe(404);

    const extended = new URL(link);
    extended.searchParams.set(
      "expires",
      String(Number(link.searchParams.get("expires")) + 300),
    );
    expect((await app.request(extended.toString())).status).toBe(404);

    const unsigned = new URL(link);
    unsigned.search = "";
    expect((await app.request(unsigned.toString())).status).toBe(404);

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 11 * 60_000);
      expect((await app.request(location)).status).toBe(404);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers nothing but signed links on the download address", async () => {
    const { asset, headers } = await pdfWithKey();
    const { app } = createApp();
    for (const path of [
      `/api/asset/${asset.id}`,
      "/api/project",
      "/api/config",
      "/api/auth/get-session",
    ]) {
      const response = await app.request(`${FILES}${path}`, { headers });
      expect(response.status, path).toBe(404);
    }
    expect((await app.request(`${FILES}/api/health`)).status).toBe(200);
  });

  it("changes nothing while MARGAYA_DOWNLOAD_URL is unset", async () => {
    delete process.env.MARGAYA_DOWNLOAD_URL;
    const { asset, headers } = await pdfWithKey();
    const { app } = createApp();
    const response = await app.request(`/api/asset/${asset.id}`, {
      headers: { ...headers, "sec-fetch-dest": "document" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(response.headers.get("vary") ?? "").not.toContain("Sec-Fetch-Dest");

    const signed = await app.request(
      `/api/asset/${asset.id}/inline?expires=9999999999&signature=x`,
    );
    expect(signed.status).toBe(404);
  });
});
