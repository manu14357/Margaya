import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clock, TIMER_REFRESH_MS, Timer } from "./timer";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));
const listeners = new Map<string, () => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (event: string, handler: () => void) => {
    listeners.set(event, handler);
    return () => {
      if (listeners.get(event) === handler) listeners.delete(event);
    };
  },
}));

const timer = (id: string, canStop: boolean) => ({
  serverId: "a",
  serverLabel: "Server a",
  workspaceId: "w1",
  id,
  number: "WEB-12",
  title: `Work ${id}`,
  detail: null,
  startedAt: new Date(Date.now() - 65_000).toISOString(),
  canStop,
  path: `/dashboard/workspace/w1/${id}`,
});

let timers: unknown = { timers: [], unavailable: [] };
let signedIn = true;
const lists = () => invoke.mock.calls.filter(([name]) => name === "timers");

describe("Timer", () => {
  beforeEach(() => {
    signedIn = true;
    invoke.mockReset();
    invoke.mockImplementation(async (command: string) => {
      if (command === "list_servers") return [{ id: "a", signedIn }];
      if (command === "timers") return timers;
      return undefined;
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("writes elapsed time as hours, minutes and seconds", () => {
    const start = "2026-12-24T08:00:00.000Z";
    const at = (iso: string) => clock(start, Date.parse(iso));
    expect(at("2026-12-24T08:24:05.900Z")).toBe("0:24:05");
    expect(at("2026-12-25T10:00:00.000Z")).toBe("26:00:00");
    // The server's clock may be a little ahead.
    expect(at("2026-12-24T07:59:58.000Z")).toBe("0:00:00");
    expect(clock("soon", Date.now())).toBe("0:00:00");
  });

  it("stops a task's timer", async () => {
    timers = { timers: [timer("e1", true)], unavailable: [] };
    render(<Timer />);
    expect(await screen.findByText("0:01:05")).toBeTruthy();
    timers = { timers: [], unavailable: [] };
    fireEvent.click(screen.getByRole("button", { name: "timer.stop" }));
    expect(invoke).toHaveBeenCalledWith("timer_stop", {
      serverId: "a",
      id: "e1",
    });
    expect(await screen.findByText("timer.none")).toBeTruthy();
  });

  it("keeps the timer and says so when it can't be stopped", async () => {
    timers = { timers: [timer("e1", true)], unavailable: [] };
    invoke.mockImplementation(async (command: string) => {
      if (command === "timer_stop") throw { kind: "internal", message: "403" };
      return command === "list_servers" ? [{ id: "a", signedIn }] : timers;
    });
    render(<Timer />);
    fireEvent.click(await screen.findByRole("button", { name: "timer.stop" }));
    expect(await screen.findByText("timer.stopFailed")).toBeTruthy();
    expect(screen.getByText("Work e1")).toBeTruthy();
  });

  it("opens an operation's floor screen instead of stopping it", async () => {
    timers = { timers: [timer("o1", false)], unavailable: [] };
    render(<Timer />);
    fireEvent.click(
      await screen.findByRole("button", { name: "timer.onFloor" }),
    );
    expect(screen.queryByRole("button", { name: "timer.stop" })).toBeNull();
    expect(invoke).toHaveBeenCalledWith("timer_open", {
      serverId: "a",
      path: "/dashboard/workspace/w1/o1",
    });
  });

  it("asks nobody while signed out or hidden", async () => {
    signedIn = false;
    render(<Timer />);
    expect(await screen.findByText("timer.noServers")).toBeTruthy();
    expect(lists()).toHaveLength(0);
    cleanup();

    signedIn = true;
    timers = { timers: [], unavailable: [] };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Timer />);
    await screen.findByText("timer.none");
    await vi.waitFor(() => expect(listeners.has("timer-hidden")).toBe(true));
    act(() => listeners.get("timer-hidden")?.());
    const before = lists().length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TIMER_REFRESH_MS * 3);
    });
    expect(lists()).toHaveLength(before);
  });
});
