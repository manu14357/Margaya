import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { normalizeScanCode, workspacePathOf } = await import(
  "../../../apps/api/src/scan/resolve"
);

const origins = ["https://pm.example.test"];

describe("scan codes", () => {
  it("strips what wedge scanners add", () => {
    expect(normalizeScanCode("  QI-0042\r\n")).toBe("QI-0042");
    expect(normalizeScanCode("\u0002GA-0001\u0003")).toBe("GA-0001");
  });

  it("opens links to this workspace's pages only", () => {
    expect(
      workspacePathOf(
        "https://pm.example.test/dashboard/workspace/ws1/quality/issues/abc?x=1",
        "ws1",
        origins,
      ),
    ).toBe("quality/issues/abc");
    expect(
      workspacePathOf("/dashboard/workspace/ws1/assets/", "ws1", origins),
    ).toBe("assets");
    // Another workspace, another site, or not a page link.
    expect(
      workspacePathOf("/dashboard/workspace/ws2/assets", "ws1", origins),
    ).toBeNull();
    expect(
      workspacePathOf(
        "https://elsewhere.test/dashboard/workspace/ws1/assets",
        "ws1",
        origins,
      ),
    ).toBeNull();
    expect(workspacePathOf("javascript:alert(1)", "ws1", origins)).toBeNull();
    expect(workspacePathOf("QI-0042", "ws1", origins)).toBeNull();
  });

  it("keeps the part of the page a label opens, and nothing else", () => {
    const at = (search: string) =>
      workspacePathOf(
        `/dashboard/workspace/ws1/inventory${search}`,
        "ws1",
        origins,
      );
    expect(at("?tab=kanban&view=card-1&next=evil")).toBe(
      "inventory?tab=kanban&view=card-1",
    );
    expect(at("?tab=%2F%2Felsewhere.test")).toBe("inventory");
    expect(at("?view=a%26b")).toBe("inventory");
  });

  it("refuses dot segments", () => {
    expect(
      workspacePathOf("/dashboard/workspace/ws1/../ws2/assets", "ws1", origins),
    ).toBeNull();
    expect(
      workspacePathOf("/dashboard/workspace/ws1/./assets", "ws1", origins),
    ).toBeNull();
  });
});
