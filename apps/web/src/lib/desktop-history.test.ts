import { createMemoryHistory } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  goInHistory,
  historySteps,
  installDesktopHistory,
  useDesktopHistoryStore,
} from "./desktop-history";

const W = "/dashboard/workspace/w1";

function enterDesktopApp() {
  Object.defineProperty(window, "__MARGAYA_DESKTOP__", {
    configurable: true,
    value: { version: "1.6.0", platform: "windows" },
  });
}

/** Names of the places on one side, nearest first. */
const names = (direction: "back" | "forward") =>
  historySteps(useDesktopHistoryStore.getState(), direction).map(
    (step) => step.title,
  );

/** The page's title settles once the record has loaded. */
async function visit(history: { push(path: string): void }, path: string) {
  history.push(path);
  document.title = `${path.split("/").pop()} · Margaya`;
  await Promise.resolve();
}

let uninstall = () => {};

beforeEach(() => {
  document.head.innerHTML = "<title>Margaya</title>";
  sessionStorage.clear();
});

afterEach(() => {
  uninstall();
  uninstall = () => {};
  Reflect.deleteProperty(window, "__MARGAYA_DESKTOP__");
  useDesktopHistoryStore.setState({ index: 0, places: {} }, true);
  vi.useRealTimers();
});

describe("the desktop app's back and forward", () => {
  it("keeps no list in a browser", async () => {
    const history = createMemoryHistory({ initialEntries: [`${W}/inbox`] });
    uninstall = installDesktopHistory(history);
    await visit(history, `${W}/projects`);
    expect(useDesktopHistoryStore.getState().places).toEqual({});
    expect(goInHistory(-1)).toBe(false);
  });

  it("names the places behind and ahead, nearest first", async () => {
    enterDesktopApp();
    const history = createMemoryHistory({ initialEntries: [`${W}/inbox`] });
    uninstall = installDesktopHistory(history);
    document.title = "Inbox · Margaya";
    await Promise.resolve();
    await visit(history, `${W}/projects`);
    await visit(history, `${W}/items`);
    expect(names("back")).toEqual(["projects", "Inbox"]);
    expect(names("forward")).toEqual([]);
    expect(goInHistory(1)).toBe(false);

    expect(goInHistory(-2)).toBe(true);
    expect(history.location.pathname).toBe(`${W}/inbox`);
    expect(names("back")).toEqual([]);
    expect(names("forward")).toEqual(["projects", "items"]);

    // A new place drops what was ahead.
    await visit(history, `${W}/stickies`);
    expect(names("back")).toEqual(["Inbox"]);
    expect(names("forward")).toEqual([]);
  });

  it("never goes back out of the app to a sign-in page", async () => {
    enterDesktopApp();
    const history = createMemoryHistory({ initialEntries: ["/auth/sign-in"] });
    uninstall = installDesktopHistory(history);
    await visit(history, "/dashboard");
    expect(names("back")).toEqual([]);
    expect(goInHistory(-1)).toBe(false);
    expect(history.location.pathname).toBe("/dashboard");
  });

  it("keeps the list through a reload, not for another visit", async () => {
    enterDesktopApp();
    const history = createMemoryHistory({ initialEntries: [`${W}/inbox`] });
    uninstall = installDesktopHistory(history);
    await visit(history, `${W}/projects`);
    uninstall();
    useDesktopHistoryStore.setState({ index: 0, places: {} }, true);

    // The same page and place in the history: a reload.
    uninstall = installDesktopHistory(history);
    expect(
      historySteps(useDesktopHistoryStore.getState(), "back"),
    ).toHaveLength(1);
    uninstall();

    uninstall = installDesktopHistory(
      createMemoryHistory({ initialEntries: [`${W}/members`] }),
    );
    expect(names("back")).toEqual([]);
    expect(names("forward")).toEqual([]);
  });

  it("names a page whose title is the one before it", async () => {
    vi.useFakeTimers();
    enterDesktopApp();
    const history = createMemoryHistory({ initialEntries: [`${W}/a`] });
    uninstall = installDesktopHistory(history);
    document.title = "Items · Margaya";
    history.push(`${W}/b`);
    vi.advanceTimersByTime(2000);
    history.push(`${W}/c`);
    expect(names("back")[0]).toBe("Items");
  });
});
