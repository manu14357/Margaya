import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", async () => ({
  default: {},
  schema: await import("../../../apps/api/src/database/schema"),
}));

const { appRouteAllowed } = await import(
  "../../../apps/api/src/workspace-security/app-token"
);
const { normalizeDomain, txtProves, recordNameOf, recordValueOf } =
  await import("../../../apps/api/src/workspace-security/domains");

describe("appRouteAllowed", () => {
  it.each([
    "/api/project",
    "/api/project/p1",
    "/api/task/t1",
    "/api/workspace/w1/members",
    "/api/oauth/app-session",
    "/api/production/w1/orders",
  ])("lets an app use %s", (path) => {
    expect(appRouteAllowed(path, "POST")).toBe(true);
  });

  it.each([
    "/api/workspace",
    "/api/project-template",
    "/api/project-update/x",
    "/api/workspace-backup/w1",
    "/api/workspace/w1/security",
    "/api/workspace/w1/domains/d1/verify",
    "/api/workspace/w1/oauth-apps",
    "/api/workspace/w1/deletion",
    "/api/workspace/w1/roles",
    "/api/workspace/w1/webhooks",
    "/api/user/security",
    "/api/api-key",
    "/api/oauth/userinfo",
  ])("keeps an app out of %s", (path) => {
    expect(appRouteAllowed(path, "GET")).toBe(false);
  });

  it.each([
    "/api/workspace/w1/settings",
    "/api/workspace/w1/approval-policies",
    "/api/workspace/w1/approval-policies/p1",
    "/api/workspace/w1/apps/quality",
    "/api/workspace/w1/apps/quality/settings",
    "/api/workspace/w1/numbering/item",
    "/api/workspace/w1/groups/g1/members",
  ])("lets an app read %s but not change it", (path) => {
    expect(appRouteAllowed(path, "GET")).toBe(true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(appRouteAllowed(path, method)).toBe(false);
    }
  });
});

describe("email domain proof", () => {
  it("normalizes domains and refuses what isn't one", () => {
    expect(normalizeDomain(" @Example.COM. ")).toBe("example.com");
    expect(normalizeDomain("bücher.example")).toBe("xn--bcher-kva.example");
    for (const bad of ["localhost", "a b.com", "-x.com", "example.123", ""]) {
      expect(normalizeDomain(bad)).toBeNull();
    }
  });

  it("matches the TXT value, joining split chunks", () => {
    expect(recordNameOf("example.com")).toBe("_margaya-challenge.example.com");
    const value = recordValueOf("tok123");
    expect(txtProves([[value.slice(0, 10), value.slice(10)]], "tok123")).toBe(
      true,
    );
    expect(txtProves([["something else"]], "tok123")).toBe(false);
  });
});
