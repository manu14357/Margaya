import { Hono } from "hono";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  downloadHostGuard,
  downloadOrigin,
  SIGNED_LINK_SECONDS,
  showsAsPage,
  signedAssetUrl,
  verifyAssetSignature,
} from "../../../apps/api/src/utils/download-origin";

const app = {
  MARGAYA_API_URL: "https://api.margaya.example",
  MARGAYA_CLIENT_URL: "https://margaya.example",
};

beforeAll(() => {
  process.env.AUTH_SECRET ??= ["unit", "test", "secret", "x".repeat(32)].join(
    "-",
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("downloadOrigin", () => {
  it("is off unless set", () => {
    expect(downloadOrigin({ ...app })).toBeNull();
    expect(downloadOrigin({ ...app, MARGAYA_DOWNLOAD_URL: " " })).toBeNull();
  });

  it("keeps only the origin of a valid address", () => {
    expect(
      downloadOrigin({
        ...app,
        MARGAYA_DOWNLOAD_URL: "https://files.margaya-usercontent.example/x/",
      })?.toString(),
    ).toBe("https://files.margaya-usercontent.example/");
  });

  it("stays off for unusable addresses, with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const value of [
      "not a url",
      "ftp://files.example",
      // The app's own hosts would make the guard swallow the API.
      "https://api.margaya.example",
      "https://margaya.example/files",
    ]) {
      expect(
        downloadOrigin({ ...app, MARGAYA_DOWNLOAD_URL: value }),
        value,
      ).toBeNull();
    }
    expect(
      downloadOrigin({ MARGAYA_DOWNLOAD_URL: "http://localhost:5173" }),
    ).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it("stays off when the session cookie's domain covers it", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const COOKIE_DOMAIN of [".margaya.example", "margaya.example"]) {
      expect(
        downloadOrigin({
          ...app,
          COOKIE_DOMAIN,
          MARGAYA_DOWNLOAD_URL: "https://files.margaya.example",
        }),
      ).toBeNull();
    }
    expect(
      downloadOrigin({
        ...app,
        COOKIE_DOMAIN: ".margaya.example",
        MARGAYA_DOWNLOAD_URL: "https://files.margaya-usercontent.example",
      }),
    ).not.toBeNull();
  });
});

describe("showsAsPage", () => {
  it.each(["document", "iframe", "frame", "embed", "object", undefined, ""])(
    "moves %s requests",
    (dest) => {
      expect(showsAsPage(dest)).toBe(true);
    },
  );

  it.each(["empty", "image", "audio", "video", "track", "IMAGE"])(
    "keeps %s requests",
    (dest) => {
      expect(showsAsPage(dest)).toBe(false);
    },
  );
});

describe("signed links", () => {
  const origin = new URL("https://files.example");
  const now = 1_800_000_123;

  function parts(url: string) {
    const link = new URL(url);
    return {
      path: link.pathname,
      expires: link.searchParams.get("expires") ?? undefined,
      signature: link.searchParams.get("signature") ?? undefined,
    };
  }

  it("signs one file for five to ten minutes", () => {
    const link = parts(signedAssetUrl(origin, "asset-1", now));
    expect(link.path).toBe("/api/asset/asset-1/inline");
    const lifetime = Number(link.expires) - now;
    expect(lifetime).toBeGreaterThanOrEqual(SIGNED_LINK_SECONDS);
    expect(lifetime).toBeLessThanOrEqual(2 * SIGNED_LINK_SECONDS);
    expect(
      verifyAssetSignature("asset-1", link.expires, link.signature, now),
    ).toBe(true);
  });

  it("gives the same link within one window", () => {
    const start = Math.floor(now / SIGNED_LINK_SECONDS) * SIGNED_LINK_SECONDS;
    expect(signedAssetUrl(origin, "a", start)).toBe(
      signedAssetUrl(origin, "a", start + SIGNED_LINK_SECONDS - 1),
    );
  });

  it("refuses other files, changed expiries, expired and malformed links", () => {
    const link = parts(signedAssetUrl(origin, "asset-1", now));
    const expires = Number(link.expires);
    expect(
      verifyAssetSignature("asset-2", link.expires, link.signature, now),
    ).toBe(false);
    expect(
      verifyAssetSignature("asset-1", String(expires + 1), link.signature, now),
    ).toBe(false);
    expect(
      verifyAssetSignature(
        "asset-1",
        link.expires,
        link.signature,
        expires + 1,
      ),
    ).toBe(false);
    expect(verifyAssetSignature("asset-1", undefined, link.signature)).toBe(
      false,
    );
    expect(verifyAssetSignature("asset-1", link.expires, undefined)).toBe(
      false,
    );
    expect(verifyAssetSignature("asset-1", "1e12", link.signature, now)).toBe(
      false,
    );
    expect(verifyAssetSignature("asset-1", link.expires, "short", now)).toBe(
      false,
    );
  });
});

describe("downloadHostGuard", () => {
  const files = "https://files.margaya-usercontent.example";

  function guarded() {
    const server = new Hono();
    server.use("*", downloadHostGuard());
    server.get("*", (c) => c.text("reached"));
    return server;
  }

  afterEach(() => {
    delete process.env.MARGAYA_DOWNLOAD_URL;
  });

  it("lets everything through while no download address is set", async () => {
    delete process.env.MARGAYA_DOWNLOAD_URL;
    const response = await guarded().request(`${files}/api/project`);
    expect(response.status).toBe(200);
  });

  it("answers only signed file links and health checks on the download host", async () => {
    process.env.MARGAYA_DOWNLOAD_URL = files;
    const server = guarded();
    for (const path of [
      "/api/asset/abc/inline?expires=1&signature=x",
      "/api/health",
      "/api/health/ready",
    ]) {
      expect((await server.request(`${files}${path}`)).status, path).toBe(200);
    }
    for (const path of [
      "/api/asset/abc",
      "/api/asset/abc/inline/more",
      "/api/project",
      "/api/auth/get-session",
      "/",
    ]) {
      expect((await server.request(`${files}${path}`)).status, path).toBe(404);
    }
    expect(
      (
        await server.request(`${files}/api/asset/abc/inline`, {
          method: "POST",
        })
      ).status,
    ).toBe(404);
  });

  it("leaves the app's own host alone", async () => {
    process.env.MARGAYA_DOWNLOAD_URL = files;
    const response = await guarded().request(
      "https://api.margaya.example/api/project",
    );
    expect(response.status).toBe(200);
  });
});
