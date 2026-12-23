import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { securityHeaders } from "../../../apps/api/src/utils/security-headers";

afterEach(() => vi.unstubAllEnvs());

function app() {
  const hono = new Hono();
  hono.use("*", securityHeaders());
  hono.get("/api/thing", (c) => c.json({ ok: true }));
  hono.get("/api/broken", () => {
    throw new Error("boom");
  });
  hono.onError((_error, c) => c.json({ message: "failed" }, 500));
  return hono;
}

describe("securityHeaders", () => {
  it("forbids framing and content on API responses", async () => {
    vi.stubEnv("MARGAYA_API_URL", "http://localhost:1337");
    const response = await app().request("/api/thing");
    expect(response.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(response.headers.get("content-security-policy")).toContain(
      "default-src 'none'",
    );
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
  });

  it("keeps a download's sandbox on top of the API policy, and nothing else of it", async () => {
    const hono = new Hono();
    hono.use("*", securityHeaders());
    hono.get("/api/public-customer/file", (c) =>
      c.body("%PDF", 200, {
        "content-security-policy": "default-src 'none'; sandbox",
      }),
    );
    hono.get("/api/loose", (c) =>
      c.body("x", 200, { "content-security-policy": "default-src *" }),
    );
    const file = await hono.request("/api/public-customer/file");
    expect(file.headers.get("content-security-policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox",
    );
    const loose = await hono.request("/api/loose");
    expect(loose.headers.get("content-security-policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
  });

  it("sends HSTS only when the API is served over HTTPS", async () => {
    vi.stubEnv("MARGAYA_API_URL", "http://localhost:1337");
    const plain = await app().request("/api/thing");
    expect(plain.headers.get("strict-transport-security")).toBeNull();

    vi.stubEnv("MARGAYA_API_URL", "https://api.example.com");
    const secure = await app().request("/api/thing");
    expect(secure.headers.get("strict-transport-security")).toBe(
      "max-age=15552000",
    );
  });

  it("keeps the SAML re-post page's own policy, and only that one", async () => {
    const own = "default-src 'none'; script-src 'self'";
    const hono = new Hono();
    hono.use("*", securityHeaders());
    const page = (c: { body: (b: string, s: 200, h: object) => Response }) =>
      c.body("<form></form>", 200, { "content-security-policy": own });
    hono.post("/api/auth/sso/saml2/sp/acs/:id", (c) =>
      c.req.query("page") ? page(c) : c.redirect("/elsewhere"),
    );
    hono.get("/api/files/thing", (c) => page(c));

    const repost = await hono.request("/api/auth/sso/saml2/sp/acs/x?page=1", {
      method: "POST",
    });
    expect(repost.headers.get("content-security-policy")).toBe(own);
    const redirect = await hono.request("/api/auth/sso/saml2/sp/acs/x", {
      method: "POST",
    });
    expect(redirect.headers.get("content-security-policy")).toContain(
      "form-action 'none'",
    );
    const elsewhere = await hono.request("/api/files/thing");
    expect(elsewhere.headers.get("content-security-policy")).toContain(
      "form-action 'none'",
    );
  });

  it("keeps an inline PDF's own frame policy, and only on assets", async () => {
    const own =
      "default-src 'none'; frame-ancestors 'self' https://app.example; base-uri 'none'; form-action 'none'";
    const pdf = (c: { body: (b: string, s: 200, h: object) => Response }) =>
      c.body("%PDF", 200, {
        "content-security-policy": own,
        "x-frame-options": "SAMEORIGIN",
      });
    const hono = new Hono();
    hono.use("*", securityHeaders());
    hono.get("/api/asset/:id", (c) =>
      c.req.query("plain") ? c.body("x") : pdf(c),
    );
    hono.get("/api/other/:id", (c) => pdf(c));

    const framable = await hono.request("/api/asset/a1");
    expect(framable.headers.get("content-security-policy")).toBe(own);
    expect(framable.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(framable.headers.get("x-content-type-options")).toBe("nosniff");

    const plain = await hono.request("/api/asset/a1?plain=1");
    expect(plain.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(plain.headers.get("x-frame-options")).toBe("DENY");

    const elsewhere = await hono.request("/api/other/a1");
    expect(elsewhere.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(elsewhere.headers.get("x-frame-options")).toBe("DENY");
  });

  it("covers error responses too", async () => {
    const response = await app().request("/api/broken");
    expect(response.status).toBe(500);
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });
});
