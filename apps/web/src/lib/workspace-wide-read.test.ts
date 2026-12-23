import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceWideRead } from "./workspace-wide-read";

const m = vi.hoisted(() => ({
  session: { user: { id: "u1" } } as unknown,
  permissions: vi.fn(),
}));

vi.mock("@/lib/route-session", () => ({ heldSession: () => m.session }));
vi.mock("@/hooks/queries/workspace/use-my-workspace-permissions", () => ({
  myWorkspacePermissionsQuery: (workspaceId: string, userId: string) => ({
    queryKey: ["workspace-capabilities", workspaceId, userId],
    queryFn: m.permissions,
    retry: false,
  }),
}));

beforeEach(() => {
  m.session = { user: { id: "u1" } };
  m.permissions.mockReset();
});

function run() {
  const read = vi.fn(async () => ["label"]);
  const answer = workspaceWideRead(new QueryClient(), "w1", read, []);
  return { read, answer };
}

describe("workspaceWideRead", () => {
  it("does not ask for what a guest may not see", async () => {
    m.permissions.mockResolvedValue({ role: "guest" });
    const { read, answer } = run();
    expect(await answer).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("asks for a member", async () => {
    m.permissions.mockResolvedValue({ role: "viewer" });
    expect(await run().answer).toEqual(["label"]);
  });

  it("leaves it to the API when the role is not known", async () => {
    m.permissions.mockRejectedValue(new Error("offline"));
    expect(await run().answer).toEqual(["label"]);
    m.session = null;
    expect(await run().answer).toEqual(["label"]);
  });
});
