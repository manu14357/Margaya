import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Launcher } from "./launcher";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));
const listeners = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (
    event: string,
    handler: (event: { payload: unknown }) => void,
  ) => {
    listeners.set(event, handler);
    return () => listeners.delete(event);
  },
}));

const server = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  label: `Server ${id}`,
  webUrl: `https://${id}.example`,
  apiUrl: `https://${id}.example`,
  serverVersion: "1.0.0",
  signedIn: true,
  unread: 0,
  insecure: false,
  lastUsedAt: null,
  ...over,
});

function answer(replies: Record<string, unknown>) {
  invoke.mockImplementation(async (command: string) => {
    const reply = replies[command];
    return typeof reply === "function" ? reply() : (reply ?? null);
  });
}

describe("Launcher", () => {
  beforeEach(() => {
    invoke.mockReset();
    listeners.clear();
    answer({
      list_servers: [server("a"), server("b", { signedIn: false })],
      server_status: { online: true, serverVersion: "1.7.0", errorKind: null },
      get_shortcuts: [],
    });
  });
  afterEach(cleanup);

  it("shows whether each server answers and the version it runs now", async () => {
    render(<Launcher />);
    expect(await screen.findByText("Server a")).toBeTruthy();
    expect(await screen.findAllByText("servers.online")).toHaveLength(2);
    expect(invoke).toHaveBeenCalledWith("server_status", { id: "a" });
    cleanup();

    answer({
      list_servers: [server("a")],
      server_status: {
        online: false,
        serverVersion: null,
        errorKind: "unreachable",
      },
    });
    render(<Launcher />);
    expect(await screen.findByText("servers.offline")).toBeTruthy();
  });

  it("opens a server by its place in the list", async () => {
    render(<Launcher />);
    await screen.findByText("Server b");
    fireEvent.keyDown(window, { code: "Digit2", ctrlKey: true });
    expect(invoke).toHaveBeenCalledWith("open_server", { id: "b" });
    // Without Ctrl it is a digit, and there is no ninth server.
    invoke.mockClear();
    fireEvent.keyDown(window, { code: "Digit1" });
    fireEvent.keyDown(window, { code: "Digit9", ctrlKey: true });
    expect(invoke).not.toHaveBeenCalledWith("open_server", expect.anything());
  });

  it("keeps rename, sign out and remove in the server's menu", async () => {
    render(<Launcher />);
    await screen.findByText("Server a");
    const [more] = screen.getAllByRole("button", { name: "servers.more" });
    fireEvent.click(more as HTMLElement);
    fireEvent.click(screen.getByRole("menuitem", { name: "servers.signOut" }));
    expect(invoke).toHaveBeenCalledWith("sign_out", { id: "a" });

    fireEvent.click(more as HTMLElement);
    fireEvent.click(screen.getByRole("menuitem", { name: "servers.remove" }));
    // Removing asks first.
    expect(invoke).not.toHaveBeenCalledWith("remove_server", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "servers.remove" }));
    expect(invoke).toHaveBeenCalledWith("remove_server", { id: "a" });
  });

  it("welcomes a first start with the address field, not a list", async () => {
    answer({ list_servers: [] });
    render(<Launcher />);
    expect(await screen.findByText("welcome.title")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "add.urlLabel" })).toBeTruthy();
  });

  it("keeps one more server behind a button once there is one", async () => {
    render(<Launcher />);
    await screen.findByText("Server a");
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /add\.heading/ }));
    expect(screen.getByRole("textbox", { name: "add.urlLabel" })).toBeTruthy();
  });

  it("opens settings from the tray and moves between tabs with the arrows", async () => {
    render(<Launcher />);
    await screen.findByText("Server a");
    await vi.waitFor(() => expect(listeners.has("show-settings")).toBe(true));
    act(() => listeners.get("show-settings")?.({ payload: null }));
    const settings = screen.getByRole("tab", { name: "settings.heading" });
    expect(settings.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(settings, { key: "ArrowRight" });
    expect(
      screen
        .getByRole("tab", { name: "settings.shortcutsHeading" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByText("sheet.commandMenu")).toBeTruthy();
  });

  it("opens the app's own windows", async () => {
    render(<Launcher />);
    fireEvent.click(await screen.findByRole("button", { name: "timer.title" }));
    expect(invoke).toHaveBeenCalledWith("run_action", { action: "timer" });
  });
});
