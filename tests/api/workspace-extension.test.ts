import { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../apps/api/src/events", () => ({ publishEvent: vi.fn() }));
vi.mock("../../apps/api/src/audit-log/record", () => ({
  recordAudit: vi.fn(),
}));
vi.mock("../../apps/api/src/utils/desktop-config", () => ({
  publicWebUrl: () => "https://margaya.example.test",
  publicApiUrl: () => "https://api.margaya.example.test",
}));

const { checkExtensionPermission, checkExtensionUrl } = await import(
  "../../apps/api/src/workspace-extension/service"
);
const {
  signExtensionToken,
  verifyExtensionToken,
  EXTENSION_TOKEN_TTL_SECONDS,
} = await import("../../apps/api/src/workspace-extension/token");
const { coreSections, isManualStep } = await import(
  "../../apps/api/src/implementation/steps"
);

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(HTTPException);
    expect((error as HTTPException).status).toBe(400);
    return (error as HTTPException).message;
  }
  throw new Error("expected a refusal");
}

describe("extension URL check", () => {
  it("keeps https addresses and http on this computer", () => {
    expect(checkExtensionUrl(" https://apps.example.test/handover ")).toBe(
      "https://apps.example.test/handover",
    );
    expect(checkExtensionUrl("http://localhost:4000/x")).toBe(
      "http://localhost:4000/x",
    );
    expect(checkExtensionUrl("http://127.0.0.1:4000/")).toBe(
      "http://127.0.0.1:4000/",
    );
  });

  it("refuses plain http elsewhere, other schemes and non-URLs", () => {
    refusal(() => checkExtensionUrl("http://apps.example.test/"));
    refusal(() => checkExtensionUrl("javascript:alert(1)"));
    refusal(() => checkExtensionUrl("data:text/html,<p>x</p>"));
    refusal(() => checkExtensionUrl("not a url"));
  });

  it("refuses credentials in the address", () => {
    refusal(() => checkExtensionUrl("https://user:pw@apps.example.test/"));
  });

  it("refuses this Margaya's own web and API origins", () => {
    refusal(() => checkExtensionUrl("https://margaya.example.test/dashboard"));
    refusal(() => checkExtensionUrl("https://api.margaya.example.test/api"));
  });
});

describe("extension permission check", () => {
  it("accepts null and known permissions, refuses unknown ones", () => {
    expect(checkExtensionPermission(null)).toBeNull();
    expect(checkExtensionPermission("task:update")).toBe("task:update");
    refusal(() => checkExtensionPermission("task:fly"));
    refusal(() => checkExtensionPermission("nothing:read"));
  });
});

describe("extension context token", () => {
  const claims = {
    iss: "https://api.margaya.example.test",
    aud: "margaya-extension:ext1",
    sub: "user1",
    workspace_id: "ws1",
    project_id: "p1",
    task_id: null,
    placement: "project_tab",
  };
  const secret = "mgyx_test-secret";

  it("verifies with the right secret and holds ids only", () => {
    const now = new Date("2026-12-12T10:00:00Z");
    const { token, claims: signed } = signExtensionToken(claims, secret, now);
    const header = JSON.parse(
      Buffer.from(token.split(".")[0] ?? "", "base64url").toString(),
    );
    expect(header).toEqual({ alg: "HS256", typ: "JWT" });
    expect(signed.exp - signed.iat).toBe(EXTENSION_TOKEN_TTL_SECONDS);
    const checked = verifyExtensionToken(token, secret, now);
    expect(checked).toMatchObject(claims);
    expect(Object.keys(checked ?? {}).sort()).toEqual(
      [
        "aud",
        "exp",
        "iat",
        "iss",
        "jti",
        "placement",
        "project_id",
        "sub",
        "task_id",
        "workspace_id",
      ].sort(),
    );
  });

  it("fails with another secret, a changed body or after it expires", () => {
    const now = new Date("2026-12-12T10:00:00Z");
    const { token } = signExtensionToken(claims, secret, now);
    expect(verifyExtensionToken(token, "other", now)).toBeNull();
    const [head, , signature] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...claims, sub: "admin" }),
    ).toString("base64url");
    expect(
      verifyExtensionToken(`${head}.${forged}.${signature}`, secret, now),
    ).toBeNull();
    const later = new Date(now.getTime() + EXTENSION_TOKEN_TTL_SECONDS * 1000);
    expect(verifyExtensionToken(token, secret, later)).toBeNull();
  });
});

describe("implementation hub core steps", () => {
  it("fits the steps to the workspace type", () => {
    const keys = (kind: "projects" | "manufacturing" | "both") =>
      coreSections(kind).map((section) => [
        section.key,
        section.steps.map((step) => step.key),
      ]);
    expect(keys("projects")).toEqual([
      ["workspace", ["invitePeople", "reviewRoles"]],
      ["work", ["firstProject", "firstTask", "firstPage"]],
      ["golive", ["trainPeople", "goLive"]],
    ]);
    expect(keys("manufacturing")).toEqual([
      ["workspace", ["companyProfile", "invitePeople", "reviewRoles"]],
      ["plant", ["site", "apps"]],
      ["golive", ["trainPeople", "goLive"]],
    ]);
    expect(keys("both").map(([key]) => key)).toEqual([
      "workspace",
      "work",
      "plant",
      "golive",
    ]);
  });

  it("knows which steps are ticked by hand", () => {
    expect(isManualStep("goLive")).toBe(true);
    expect(isManualStep("firstProject")).toBe(false);
  });
});
