import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/redis", () => ({
  getRedisPub: () => null,
  isRedisConfigured: () => false,
}));

const { blockedOf, pageOf, parseReports } = await import(
  "../../../apps/api/src/csp-report"
);

describe("CSP reports", () => {
  it("reads the report-uri form and keeps fixed fields only", () => {
    const reports = parseReports(
      JSON.stringify({
        "csp-report": {
          "document-uri": "https://plant.example.test/dashboard?token=secret#x",
          "violated-directive": "script-src-elem",
          "effective-directive": "script-src-elem",
          "blocked-uri": "https://cdn.example.test/lib.js?key=hidden",
          "script-sample": "alert('page text')",
        },
      }),
    );
    expect(reports).toEqual([
      {
        directive: "script-src-elem",
        blocked: "https://cdn.example.test",
        page: "/dashboard",
        disposition: "enforce",
      },
    ]);
    expect(JSON.stringify(reports)).not.toMatch(/secret|hidden|page text/);
  });

  it("reads the Reporting API list and skips other report types", () => {
    const reports = parseReports(
      JSON.stringify([
        {
          type: "csp-violation",
          body: {
            documentURL: "https://plant.example.test/a",
            effectiveDirective: "frame-src",
            blockedURL: "inline",
            disposition: "report",
          },
        },
        { type: "deprecation", body: { id: "x" } },
      ]),
    );
    expect(reports).toEqual([
      {
        directive: "frame-src",
        blocked: "inline",
        page: "/a",
        disposition: "report",
      },
    ]);
  });

  it("ignores junk and strips line breaks", () => {
    expect(parseReports("not json")).toEqual([]);
    expect(parseReports(JSON.stringify({ other: 1 }))).toEqual([]);
    expect(blockedOf("eval\nFAKE LOG LINE")).toBe("eval");
    expect(blockedOf("data:image/png;base64,xx")).toBe("data");
    expect(pageOf("not a url")).toBe("");
  });
});
