import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUserPreferencesStore } from "@/store/user-preferences";
import { TipsHost } from "./tips-host";
import { requestPageTips } from "./tips-store";

const state = vi.hoisted(() => ({
  pathname: "/dashboard/workspace/ws1/project/p1/board",
  toast: { info: vi.fn(), success: vi.fn() },
}));

vi.mock("@tanstack/react-router", () => ({
  useLocation: ({ select }: { select: (location: unknown) => unknown }) =>
    select({ pathname: state.pathname, searchStr: "" }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key}:${JSON.stringify(values)}` : key,
  }),
  Trans: ({ i18nKey }: { i18nKey: string }) => <>{i18nKey}</>,
}));
vi.mock("framer-motion", () => ({
  motion: {
    div: ({
      initial: _i,
      animate: _a,
      transition: _t,
      ...rest
    }: Record<string, unknown>) => <div {...rest} />,
  },
  useReducedMotion: () => true,
}));
vi.mock("@/lib/toast", () => ({ toast: state.toast }));

/** Board controls with a size, as jsdom lays nothing out. */
function mountBoard() {
  document.body.innerHTML = "";
  for (const tip of ["page.tabs", "board.addTask", "board.filters"]) {
    const element = document.createElement("button");
    element.dataset.tip = tip;
    element.textContent = tip;
    element.getBoundingClientRect = () =>
      ({ top: 10, left: 10, width: 40, height: 20 }) as DOMRect;
    element.scrollIntoView = () => {};
    document.body.append(element);
  }
}

function resetPreferences() {
  useUserPreferencesStore.setState({ seenTips: [], tipsOff: false });
}

async function wait(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    callback();
    return 1;
  });
  Object.defineProperty(navigator, "webdriver", {
    configurable: true,
    value: false,
  });
  state.toast.info.mockReset();
  resetPreferences();
  mountBoard();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("TipsHost", () => {
  it("starts a new page's tour once and marks it seen on the server", async () => {
    render(<TipsHost />);
    expect(screen.queryByRole("dialog")).toBeNull();
    await wait(1300);
    const card = screen.getByRole("dialog");
    expect(card.textContent).toContain("tips:sets.board.views");
    expect(useUserPreferencesStore.getState().seenTips).toEqual(["board"]);
    // Keyboard: the primary button has focus, the arrow moves on.
    expect(document.activeElement?.textContent).toBe("tips:card.next");
    fireEvent.keyDown(card, { key: "ArrowRight" });
    expect(screen.getByRole("dialog").textContent).toContain(
      "tips:sets.board.add",
    );
    fireEvent.click(screen.getByText("tips:card.back"));
    expect(screen.getByRole("dialog").textContent).toContain(
      "tips:sets.board.views",
    );
  });

  it("does not start again once seen", async () => {
    useUserPreferencesStore.setState({ seenTips: ["board"] });
    render(<TipsHost />);
    await wait(6000);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves out steps whose control is not on the screen", async () => {
    document.querySelector('[data-tip="board.addTask"]')?.remove();
    render(<TipsHost />);
    await wait(1300);
    expect(screen.getByRole("dialog").textContent).toContain(
      `tips:card.counter:${JSON.stringify({ current: 1, total: 2 })}`,
    );
  });

  it("skips with Skip or Escape and finishes with Done", async () => {
    render(<TipsHost />);
    await wait(1300);
    fireEvent.click(screen.getAllByText("tips:card.skip")[0]);
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => requestPageTips());
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => requestPageTips());
    fireEvent.click(screen.getByText("tips:card.next"));
    fireEvent.click(screen.getByText("tips:card.next"));
    fireEvent.click(screen.getByText("tips:card.done"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("turns tours off with Don't show again", async () => {
    render(<TipsHost />);
    await wait(1300);
    fireEvent.click(screen.getByText("tips:card.never"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useUserPreferencesStore.getState().tipsOff).toBe(true);
    expect(state.toast.info).toHaveBeenCalledWith("tips:card.offToast");
  });

  it("opens a seen tour from Help, also when tours are off", async () => {
    useUserPreferencesStore.setState({ seenTips: ["board"], tipsOff: true });
    render(<TipsHost />);
    await wait(3000);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => requestPageTips());
    expect(screen.getByRole("dialog").textContent).toContain(
      "tips:sets.board.views",
    );
  });

  it("says so when a page has no tips", async () => {
    state.pathname = "/dashboard/workspace/ws1/search";
    try {
      render(<TipsHost />);
      act(() => requestPageTips());
      expect(state.toast.info).toHaveBeenCalledWith("tips:none");
    } finally {
      state.pathname = "/dashboard/workspace/ws1/project/p1/board";
    }
  });

  it("never starts by itself in an automated browser", async () => {
    Object.defineProperty(navigator, "webdriver", {
      configurable: true,
      value: true,
    });
    render(<TipsHost />);
    await wait(6000);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useUserPreferencesStore.getState().seenTips).toEqual([]);
  });

  it("waits while a dialog is open", async () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    render(<TipsHost />);
    await wait(1300);
    expect(screen.queryByText("tips:card.next")).toBeNull();
    dialog.remove();
    await wait(700);
    expect(screen.getByText("tips:card.next")).toBeTruthy();
  });
});
