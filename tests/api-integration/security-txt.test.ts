import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../apps/api/src/index";
import { mockAnonymousSession } from "./helpers/auth";

describe("API integration: /.well-known/security.txt", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("is served at the root to anyone, signed in or not", async () => {
    mockAnonymousSession();
    const { app } = createApp();

    const response = await app.request("/.well-known/security.txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
    const text = await response.text();
    expect(text).toContain(
      "Contact: https://github.com/manu14357/Margaya/security/advisories/new\n",
    );
    expect(text).toContain(
      "Policy: https://github.com/manu14357/Margaya/blob/main/SECURITY.md\n",
    );
    expect(text).toContain("Preferred-Languages: en\n");
    const expires = /^Expires: (.+)$/m.exec(text)?.[1] as string;
    expect(new Date(expires).getTime()).toBeGreaterThan(Date.now());

    // Not under /api, and nothing else is served next to it.
    expect((await app.request("/api/.well-known/security.txt")).status).toBe(
      404,
    );
    expect((await app.request("/.well-known/security")).status).toBe(404);
  });

  it("names the operator's contact when one is set", async () => {
    vi.stubEnv("MARGAYA_SECURITY_CONTACT", "mailto:security@example.org");
    const { app } = createApp();

    const text = await (await app.request("/.well-known/security.txt")).text();
    expect(text).toContain("Contact: mailto:security@example.org\n");
    expect(text).not.toContain("github.com");
    expect(text).not.toContain("Policy:");
  });
});
