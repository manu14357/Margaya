import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDesktopHistoryStore } from "@/lib/desktop-history";
import { DesktopHistoryButtons } from "./desktop-history-buttons";

const go = vi.hoisted(() => vi.fn());
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/desktop-history", async (original) => ({
  ...(await original<object>()),
  goInHistory: go,
}));

const place = (name: string) => ({
  path: `/dashboard/workspace/w1/${name}`,
  title: name,
});

afterEach(() => {
  cleanup();
  go.mockReset();
  Reflect.deleteProperty(window, "__MARGAYA_DESKTOP__");
  useDesktopHistoryStore.setState({ index: 0, places: {} }, true);
});

function enterDesktopApp() {
  Object.defineProperty(window, "__MARGAYA_DESKTOP__", {
    configurable: true,
    value: { version: "1.6.0", platform: "windows" },
  });
}

describe("DesktopHistoryButtons", () => {
  it("renders nothing in a browser", () => {
    const { container } = render(<DesktopHistoryButtons />);
    expect(container.innerHTML).toBe("");
  });

  it("goes back, and says when there is no way forward", () => {
    enterDesktopApp();
    useDesktopHistoryStore.setState({
      index: 1,
      places: { 0: place("Inbox"), 1: place("Items") },
    });
    render(<DesktopHistoryButtons />);
    const back = screen.getByRole("button", {
      name: "navigation:desktopWindow.back",
    });
    fireEvent.click(back);
    expect(go).toHaveBeenCalledWith(-1);
    expect(back.getAttribute("aria-disabled")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "navigation:desktopWindow.forward" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("lists the last places on a right-click", async () => {
    enterDesktopApp();
    useDesktopHistoryStore.setState({
      index: 2,
      places: {
        0: place("Inbox"),
        // Left before it had loaded.
        1: { ...place("Items"), title: "" },
        2: place("Lots"),
      },
    });
    render(<DesktopHistoryButtons />);
    fireEvent.contextMenu(
      screen.getByRole("button", { name: "navigation:desktopWindow.back" }),
    );
    expect(await screen.findAllByRole("menuitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("menuitem", { name: "Inbox" }));
    expect(go).toHaveBeenCalledWith(-2);
  });
});
