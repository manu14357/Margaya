import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetClosedProjectSockets,
  useProjectWebSocket,
} from "./use-project-websocket";
import { useUserWebSocket } from "./use-user-websocket";

// Access and membership changes refresh my project roles (what the UI lets me
// do in each project) and each project's people (whom pickers offer).

const { client } = vi.hoisted(() => ({
  client: { invalidateQueries: vi.fn(), removeQueries: vi.fn() },
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => client }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "user-a" } } }) },
}));
vi.mock("@margaya/libs", async (original) => ({
  ...(await original<typeof import("@margaya/libs")>()),
  windowId: "this-tab",
}));

class TestSocket {
  static OPEN = 1;
  static instances: TestSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(public url: string) {
    TestSocket.instances.push(this);
  }
}

function deliver(message: Record<string, unknown>) {
  const socket = TestSocket.instances[TestSocket.instances.length - 1];
  act(() => socket?.onmessage?.({ data: JSON.stringify(message) }));
}

const invalidated = () =>
  client.invalidateQueries.mock.calls.map(([options]) => options.queryKey);

describe("access changes over WebSockets", () => {
  beforeEach(() => {
    vi.stubGlobal("WebSocket", TestSocket);
    vi.stubEnv("VITE_API_URL", "http://localhost:1337");
    TestSocket.instances = [];
    client.invalidateQueries.mockClear();
    forgetClosedProjectSockets();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("refreshes my project roles and the pickers' people when my access changes", () => {
    renderHook(useUserWebSocket);
    deliver({
      type: "PROJECT_ACCESS_CHANGED",
      workspaceId: "ws-1",
      projectId: "project-1",
    });
    expect(invalidated()).toEqual(
      expect.arrayContaining([["project-rights"], ["project-audience"]]),
    );
  });

  it("refreshes them when members join, leave or change role", () => {
    renderHook(useUserWebSocket);
    deliver({ type: "WORKSPACE_MEMBERS_UPDATED", workspaceId: "ws-1" });
    expect(invalidated()).toEqual(
      expect.arrayContaining([
        ["workspace-capabilities"],
        ["project-rights"],
        ["project-audience"],
      ]),
    );
  });

  it("reloads a board that lost access once access changes again", () => {
    renderHook(useUserWebSocket);
    deliver({
      type: "PROJECT_ACCESS_CHANGED",
      workspaceId: "ws-1",
      projectId: "project-1",
    });
    const board = client.invalidateQueries.mock.calls
      .map(([options]) => options)
      .find((options) => options.queryKey?.[0] === "tasks");
    expect(board?.queryKey).toEqual(["tasks", "project-1"]);
    // Only an errored board reloads; a healthy one is left alone.
    const error = new Error("no access");
    expect(board?.predicate({ state: { status: "error", error } })).toBe(true);
    // One that kept its rows after a failed refresh counts as errored, too.
    expect(board?.predicate({ state: { status: "success", error } })).toBe(
      true,
    );
    expect(
      board?.predicate({ state: { status: "success", error: null } }),
    ).toBe(false);
  });

  it("refreshes a project's people and my roles from its own socket", () => {
    renderHook(() => useProjectWebSocket("project-1"));
    deliver({ type: "PROJECT_ACCESS_CHANGED", projectId: "project-1" });
    expect(invalidated()).toEqual(
      expect.arrayContaining([
        ["project-access", "project-1"],
        ["project-audience", "project-1"],
        ["project-rights"],
      ]),
    );
  });
});
