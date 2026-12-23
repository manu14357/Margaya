import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUserWebSocket } from "./use-user-websocket";

const { client, auth, stillSignedIn } = vi.hoisted(() => ({
  client: { invalidateQueries: vi.fn() },
  auth: { userId: "user-a" as string | null },
  stillSignedIn: vi.fn(async () => true),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => client }));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({
      data: auth.userId ? { user: { id: auth.userId } } : null,
    }),
  },
}));
vi.mock("@margaya/libs", async (original) => ({
  ...(await original<typeof import("@margaya/libs")>()),
  windowId: "local-test",
}));
vi.mock("@/lib/realtime-session", () => ({
  SESSION_ENDED_CLOSE_CODE: 4401,
  stillSignedIn,
}));

// Browsers always pass a CloseEvent; 1006 is a dropped connection.
const ABNORMAL_CLOSE = { code: 1006 };
const SESSION_ENDED = { code: 4401 };
class TestSocket {
  static OPEN = 1;
  static instances: TestSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  send = vi.fn();
  close = vi.fn(() => {
    this.readyState = 3;
  });
  constructor(public url: string) {
    TestSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
}
describe("user WebSocket lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", TestSocket);
    vi.stubEnv("VITE_API_URL", "http://localhost:1337");
    TestSocket.instances = [];
    auth.userId = "user-a";
    client.invalidateQueries.mockClear();
    stillSignedIn.mockReset().mockResolvedValue(true);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it("ignores events from an old account without stopping the new account's keepalive", () => {
    const { rerender, unmount } = renderHook(useUserWebSocket);
    const old = TestSocket.instances[0];
    act(() => old.open());
    auth.userId = "user-b";
    rerender();
    const current = TestSocket.instances[1];
    act(() => {
      current.open();
      old.onclose?.(ABNORMAL_CLOSE);
      old.onopen?.();
      old.onmessage?.({
        data: JSON.stringify({ type: "NOTIFICATION_CREATED" }),
      });
      vi.advanceTimersByTime(30_000);
    });
    expect(TestSocket.instances).toHaveLength(2);
    expect(old.close).toHaveBeenCalledOnce();
    expect(old.send).not.toHaveBeenCalled();
    expect(current.send).toHaveBeenCalledWith('{"type":"ping"}');
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    act(() =>
      current.onmessage?.({
        data: JSON.stringify({ type: "NOTIFICATION_CREATED" }),
      }),
    );
    expect(client.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["notifications"],
    });
    unmount();
    act(() => current.onclose?.(ABNORMAL_CLOSE));
    expect(current.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels reconnects on logout and rejects stale messages from a closed socket", () => {
    const { rerender, unmount } = renderHook(useUserWebSocket);
    const old = TestSocket.instances[0];
    act(() => {
      old.onclose?.(ABNORMAL_CLOSE);
      old.onmessage?.({
        data: JSON.stringify({ type: "NOTIFICATION_CREATED" }),
      });
    });
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    auth.userId = null;
    rerender();
    act(() => vi.advanceTimersByTime(60_000));
    expect(TestSocket.instances).toHaveLength(1);
    auth.userId = "user-b";
    rerender();
    expect(TestSocket.instances).toHaveLength(2);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("keeps reconnecting with a backoff capped at 30 s, without duplicate retries", () => {
    const { unmount } = renderHook(useUserWebSocket);
    // An outage longer than the old five retries (about 31 s) still recovers.
    for (let retry = 0; retry < 8; retry++) {
      act(() => {
        const current = TestSocket.instances.at(-1);
        current?.onclose?.(ABNORMAL_CLOSE);
        current?.onclose?.(ABNORMAL_CLOSE);
        vi.advanceTimersByTime(Math.min(1000 * 2 ** retry, 30_000));
      });
      expect(TestSocket.instances).toHaveLength(retry + 2);
    }
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("catches up on everything on screen when a dropped socket opens again", () => {
    const { unmount } = renderHook(useUserWebSocket);
    act(() => TestSocket.instances[0]?.open());
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    act(() => {
      TestSocket.instances[0]?.onclose?.(ABNORMAL_CLOSE);
      vi.advanceTimersByTime(1000);
    });
    act(() => TestSocket.instances[1]?.open());
    expect(client.invalidateQueries).toHaveBeenCalledWith();
    unmount();
  });

  it("reconnects at once when the tab becomes visible during a backoff", () => {
    const { unmount } = renderHook(useUserWebSocket);
    act(() => {
      TestSocket.instances[0]?.onclose?.(ABNORMAL_CLOSE);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(TestSocket.instances).toHaveLength(2);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("stays closed when its session ended and the tab is signed out", async () => {
    stillSignedIn.mockResolvedValue(false);
    const { unmount } = renderHook(useUserWebSocket);
    act(() => TestSocket.instances[0]?.open());
    await act(async () => {
      TestSocket.instances[0]?.onclose?.(SESSION_ENDED);
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(stillSignedIn).toHaveBeenCalledOnce();
    expect(TestSocket.instances).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    unmount();
  });

  it("reconnects after its session ended when the tab is still signed in", async () => {
    const { unmount } = renderHook(useUserWebSocket);
    act(() => TestSocket.instances[0]?.open());
    await act(async () => {
      TestSocket.instances[0]?.onclose?.(SESSION_ENDED);
      // Nothing reconnects before the server has answered.
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(TestSocket.instances).toHaveLength(2);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not reconnect when the hook stopped while the session was read", async () => {
    let answer: (signedIn: boolean) => void = () => {};
    stillSignedIn.mockReturnValue(
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
    );
    const { unmount } = renderHook(useUserWebSocket);
    act(() => TestSocket.instances[0]?.onclose?.(SESSION_ENDED));
    unmount();
    await act(async () => {
      answer(true);
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(TestSocket.instances).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refetches the workspace's favorites on FAVORITES_UPDATED", () => {
    const { unmount } = renderHook(useUserWebSocket);
    const socket = TestSocket.instances[0];
    act(() => {
      socket.open();
      socket.onmessage?.({
        data: JSON.stringify({
          type: "FAVORITES_UPDATED",
          workspaceId: "workspace-a",
        }),
      });
    });
    expect(client.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["favorites", "workspace-a"],
    });
    unmount();
  });
});
