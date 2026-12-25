import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetClosedProjectSockets,
  useProjectWebSocket,
} from "./use-project-websocket";

// A checklist or an inspection changed in another tab: the inspection
// screens refetch, and the task's history picks up the new activity row.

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

describe("inspection hints over the project WebSocket", () => {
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

  it("refreshes inspections and the task's activity", () => {
    renderHook(() => useProjectWebSocket("p1"));
    deliver({ type: "INSPECTIONS_CHANGED", projectId: "p1", taskId: "t1" });
    expect(invalidated()).toEqual([["inspections"], ["activities", "t1"]]);
  });

  it("refreshes only inspections for a checklist change", () => {
    renderHook(() => useProjectWebSocket("p1"));
    deliver({ type: "INSPECTIONS_CHANGED", projectId: "p1", taskId: "" });
    expect(invalidated()).toEqual([["inspections"]]);
  });
});
