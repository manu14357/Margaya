import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeyboardShortcutsProvider } from "@/hooks/use-keyboard-shortcuts";
import { useUserPreferencesStore } from "@/store/user-preferences";
import { HintsLayer } from "./hints-layer";
import { setHints, toggleHints, useHintsStore } from "./hints-store";

const state = vi.hoisted(() => ({
  pathname: "",
  /** The address of a page that is still loading. */
  next: null as string | null,
  user: { id: "u1" } as { id: string },
  info: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({
      location: { pathname: state.next ?? state.pathname },
      resolvedLocation: { pathname: state.pathname },
    }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key}:${JSON.stringify(values)}` : key,
  }),
  Trans: ({ i18nKey }: { i18nKey: string }) => <>{i18nKey}</>,
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  useAuth: () => ({ user: state.user }),
}));

vi.mock("@/lib/toast", () => ({ toast: { info: state.info } }));

const WS = "/dashboard/workspace/ws1";
let page: HTMLElement;

/** Controls with a size, as jsdom lays nothing out. */
function control(tip: string, label: string) {
  const element = document.createElement("button");
  element.dataset.tip = tip;
  element.textContent = label;
  element.getBoundingClientRect = () => new DOMRect(100, 60, 80, 28);
  page.append(element);
  return element;
}

const marker = (tip: string) =>
  document.querySelector<HTMLElement>(
    `[data-slot="hints-marker"][data-for="${tip}"]`,
  );

/** Lets the layer notice a changed page. */
const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 200));
  });

const layer = () => (
  <KeyboardShortcutsProvider>
    <HintsLayer />
  </KeyboardShortcutsProvider>
);

beforeEach(() => {
  state.pathname = `${WS}/project/p1/board`;
  state.next = null;
  state.user = { id: "u1" };
  useHintsStore.setState({ on: [], tab: "view:board", current: null });
  useUserPreferencesStore.setState({ seenTips: [], tipsOff: false });
  page = document.createElement("main");
  document.body.append(page);
  control("page.tabs", "Tabs");
  control("board.addTask", "+");
});

afterEach(() => {
  cleanup();
  page.remove();
});

describe("HintsLayer", () => {
  it("shows nothing until the bulb is lit", async () => {
    render(layer());
    await settle();
    expect(document.querySelector("[data-slot='hints']")).toBeNull();
    expect(useHintsStore.getState().current).toBe("u1:board");
  });

  it("numbers the controls on the screen and opens the first hint", () => {
    render(layer());
    act(() => setHints(true));
    expect(marker("page.tabs")).toHaveTextContent("1");
    expect(marker("board.addTask")).toHaveTextContent("2");
    // Its control is not on this page.
    expect(marker("board.filters")).toBeNull();
    const card = screen.getByRole("dialog", { name: "tips:names.sections" });
    expect(card).toHaveTextContent("tips:sets.board.views");
    expect(
      screen.getByRole("button", { name: "tips:card.next" }),
    ).toHaveFocus();
    expect(useUserPreferencesStore.getState().seenTips).toEqual(["hints"]);
  });

  it("goes back and forth, then closes and leaves the markers", () => {
    render(layer());
    act(() => setHints(true));
    fireEvent.click(screen.getByRole("button", { name: "tips:card.next" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("tips:sets.board.add");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowLeft" });
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "tips:sets.board.views",
    );
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(marker("page.tabs")).not.toBeNull();
  });

  it("opens a hint from its marker and gives the focus back", () => {
    render(layer());
    act(() => setHints(true, { card: false }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const second = marker("board.addTask") as HTMLElement;
    second.focus();
    fireEvent.click(second);
    expect(second).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "tips:card.done" }));
    expect(second).toHaveFocus();
  });

  it("is on for one screen only, and still on when you come back", () => {
    const { rerender } = render(layer());
    act(() => setHints(true));
    state.pathname = `${WS}/project/p1/backlog`;
    rerender(layer());
    expect(document.querySelector("[data-slot='hints']")).toBeNull();

    // The list has the board's address: its tab makes it a screen of its own.
    state.pathname = `${WS}/project/p1/board`;
    act(() => useHintsStore.setState({ tab: "view:list" }));
    rerender(layer());
    expect(document.querySelector("[data-slot='hints']")).toBeNull();

    act(() => useHintsStore.setState({ tab: "view:board" }));
    expect(marker("page.tabs")).not.toBeNull();
    // Coming back shows the markers and never opens a card by itself.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps to the page that is drawn while the next one loads", () => {
    state.next = `${WS}/project/p1/backlog`;
    render(layer());
    expect(useHintsStore.getState().current).toBe("u1:board");
  });

  it("keeps people apart on the same browser", () => {
    const { rerender } = render(layer());
    act(() => setHints(true));
    state.user = { id: "u2" };
    rerender(layer());
    expect(document.querySelector("[data-slot='hints']")).toBeNull();
  });

  it("follows the page as controls come and go", async () => {
    render(layer());
    act(() => setHints(true, { card: false }));
    control("board.filters", "Filter");
    await settle();
    expect(marker("board.filters")).toHaveTextContent("3");
    // A dialog over the page takes it out of reach.
    page.setAttribute("aria-hidden", "true");
    await settle();
    expect(
      document.querySelectorAll("[data-slot='hints-marker']"),
    ).toHaveLength(0);
  });

  it("turns on and off with v h", () => {
    render(layer());
    const press = (key: string) => fireEvent.keyDown(document.body, { key });
    press("v");
    press("h");
    expect(useHintsStore.getState().on).toEqual(["u1:board"]);
    act(() => toggleHints());
    expect(useHintsStore.getState().on).toEqual([]);
  });

  it("goes out and says so when the page shows none of its controls", () => {
    page.replaceChildren();
    vi.useFakeTimers();
    render(layer());
    act(() => setHints(true));
    act(() => vi.advanceTimersByTime(3000));
    vi.useRealTimers();
    expect(useHintsStore.getState().on).toEqual([]);
    expect(state.info).toHaveBeenCalledWith("tips:bulb.nothing");
  });

  it("does nothing on a screen without hints", () => {
    state.pathname = "/dashboard/workspace/create";
    render(layer());
    act(() => toggleHints());
    expect(useHintsStore.getState()).toMatchObject({ current: null, on: [] });
  });
});
