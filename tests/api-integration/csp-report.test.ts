import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../apps/api/src/index";
import { mockAnonymousSession } from "./helpers/auth";

// Browsers post policy reports signed out; the API logs one short line and
// always answers 204, refusing only oversized bodies.

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CSP report endpoint", () => {
  it("takes a report signed out and logs no query string", async () => {
    mockAnonymousSession();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { app } = createApp();
    const response = await app.request("/api/csp-report", {
      method: "POST",
      headers: { "content-type": "application/csp-report" },
      body: JSON.stringify({
        "csp-report": {
          "document-uri": "https://plant.example.test/dashboard?token=secret",
          "effective-directive": "img-src",
          "blocked-uri": "https://images.example.test/a.png?sig=hidden",
        },
      }),
    });
    expect(response.status).toBe(204);
    const logged = warn.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain(
      "img-src blocked https://images.example.test on /dashboard",
    );
    expect(logged).not.toMatch(/secret|hidden/);
  });

  it("refuses a body over the limit", async () => {
    mockAnonymousSession();
    const { app } = createApp();
    const response = await app.request("/api/csp-report", {
      method: "POST",
      headers: { "content-type": "application/reports+json" },
      body: "x".repeat(20 * 1024),
    });
    expect(response.status).toBe(413);
  });
});
