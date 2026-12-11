import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  WallboardScreen as ScreenData,
  WallboardSlideContent,
} from "@/fetchers/wallboard/wallboards";
import { HttpError } from "@/lib/http-error";
import WallboardScreen from "./wallboard-screen";

const m = vi.hoisted(() => ({
  online: true,
  screen: {} as Record<string, unknown>,
  slideCalls: [] as (number | null)[],
  content: null as unknown,
  refetch: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: vi.fn() },
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-GB" },
  }),
}));
vi.mock("@/hooks/use-is-online", () => ({ useIsOnline: () => m.online }));
vi.mock("@/hooks/queries/wallboard/use-wallboards", async () => {
  const { HttpError: Http } = await import("@/lib/http-error");
  return {
    isGoneError: (error: unknown) =>
      error instanceof Http && error.status === 404,
    useWallboardScreen: () => m.screen,
    useWallboardSlide: (_token: string, index: number | null) => {
      m.slideCalls.push(index);
      return {
        data: index === null ? undefined : (m.content ?? content(index)),
        isError: false,
        error: null,
      };
    },
  };
});

const DATA: ScreenData = {
  name: "Line 2",
  project: { name: "Assembly" },
  theme: "dark",
  showClock: true,
  timeZone: "UTC",
  refreshSeconds: 30,
  generatedAt: "2026-12-04T10:00:00.000Z",
  slides: [
    {
      index: 0,
      source: "board",
      name: null,
      layout: "board",
      dwellSeconds: 10,
    },
    {
      index: 1,
      source: "view",
      name: "Late jobs",
      layout: "list",
      dwellSeconds: 20,
    },
  ],
  tiles: [
    {
      label: "Units today",
      kind: "manual",
      value: 120,
      unit: "pcs",
      target: 150,
      status: "warn",
      valueUpdatedAt: null,
    },
  ],
} as unknown as ScreenData;

function content(index: number): WallboardSlideContent {
  return {
    index,
    name: index === 0 ? null : "Late jobs",
    layout: index === 0 ? "board" : "list",
    groupBy: index === 0 ? "status" : null,
    today: "2026-12-04",
    totalCount: 1,
    columns: ["key", "dueDate"],
    groups: [
      {
        key: index === 0 ? "todo" : "all",
        name: index === 0 ? "To do" : null,
        color: null,
        count: 1,
        tasks: [
          {
            key: "ASM-1",
            title: `Task on slide ${index}`,
            statusGroup: "unstarted",
            overdue: false,
          },
        ],
      },
    ],
  } as WallboardSlideContent;
}

function setScreen(overrides: Record<string, unknown> = {}) {
  m.screen = {
    data: DATA,
    isError: false,
    error: null,
    isFetching: false,
    dataUpdatedAt: Date.parse("2026-12-04T10:00:00Z"),
    refetch: m.refetch,
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
    ],
  });
  vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
  m.online = true;
  m.slideCalls = [];
  m.content = null;
  setScreen();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.documentElement.classList.remove("dark", "light");
});

describe("WallboardScreen", () => {
  it("shows a work center: its state, what runs, and what comes next", () => {
    const card = {
      order: "WO-7",
      operation: "Cut",
      item: "P-1",
      itemName: "Bracket",
      unit: "EA",
      good: "4.000000",
      target: "10.000000",
      dueDate: "2026-12-01",
      late: true,
      priority: "urgent",
    };
    m.content = {
      ...content(0),
      layout: "queue",
      totalCount: 0,
      groups: [],
      queue: {
        down: true,
        maintained: false,
        running: [
          { ...card, since: "2026-12-04T08:30:00.000Z", people: ["Ben"] },
        ],
        next: [{ ...card, operation: "Weld", late: false, ready: false }],
        waitingCount: 4,
      },
    } as unknown as WallboardSlideContent;
    render(<WallboardScreen token="t" />);
    expect(screen.getByText("wallboard:screen.queue.down")).toBeInTheDocument();
    expect(
      screen.getAllByText(
        'wallboard:screen.queue.pieces {"good":"4","target":"10","unit":"EA"}',
      ),
    ).toHaveLength(2);
    expect(screen.getByText("Ben")).toBeInTheDocument();
    expect(
      screen.getByText("wallboard:screen.queue.waits"),
    ).toBeInTheDocument();
    expect(
      screen.getByText('wallboard:screen.more {"count":3}'),
    ).toBeInTheDocument();
  });

  it("rotates to the next slide after its dwell time and wraps round", () => {
    render(<WallboardScreen token="mgwb_x" />);
    expect(screen.getByText("Task on slide 0")).toBeTruthy();
    expect(screen.getByText(/wallboard:screen\.projectBoard/)).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(9_000);
    });
    expect(screen.getByText("Task on slide 0")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText("Task on slide 1")).toBeTruthy();
    expect(screen.getByText(/Late jobs/)).toBeTruthy();
    expect(m.slideCalls).toContain(1);

    // The second slide stays 20 seconds, then the first comes back.
    act(() => {
      vi.advanceTimersByTime(19_000);
    });
    expect(screen.getByText("Task on slide 1")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText("Task on slide 0")).toBeTruthy();
  });

  it("keeps showing the same slide when the list is reordered", () => {
    const { rerender } = render(<WallboardScreen token="mgwb_x" />);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByText("Task on slide 1")).toBeTruthy();
    const [first, second] = DATA.slides;
    setScreen({ data: { ...DATA, slides: [second, first] } });
    rerender(<WallboardScreen token="mgwb_x" />);
    expect(screen.getByText("Task on slide 1")).toBeTruthy();
    // Its own dwell time then hands over to the other slide.
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByText("Task on slide 0")).toBeTruthy();
  });

  it("does not rotate a single slide", () => {
    setScreen({ data: { ...DATA, slides: [DATA.slides[1]] } });
    render(<WallboardScreen token="mgwb_x" />);
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(screen.getByText("Task on slide 1")).toBeTruthy();
    expect(m.slideCalls.every((index) => index === 1)).toBe(true);
  });

  it("shows tiles with a written status, the clock and the update time", () => {
    render(<WallboardScreen token="mgwb_x" />);
    expect(screen.getByText("Units today")).toBeTruthy();
    expect(screen.getByText("wallboard:screen.status.warn")).toBeTruthy();
    expect(screen.getByText("10:00")).toBeTruthy();
    expect(screen.getByText(/wallboard:screen\.updated/)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("gives board columns a readable minimum width that scrolls", () => {
    render(<WallboardScreen token="mgwb_x" />);
    const columns = document.querySelector<HTMLElement>(
      '[data-slot="wallboard-columns"]',
    );
    expect(columns?.className).toContain("overflow-x-auto");
    expect(columns?.style.gridTemplateColumns).toBe(
      "repeat(1, minmax(var(--wallboard-column), 1fr))",
    );
  });

  it("applies the wallboard's theme to the page and restores it", () => {
    document.documentElement.classList.add("light");
    const { unmount } = render(<WallboardScreen token="mgwb_x" />);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);
    unmount();
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("keeps the last data and shows the offline badge without a network", () => {
    m.online = false;
    render(<WallboardScreen token="mgwb_x" />);
    expect(screen.getByRole("status").textContent).toContain(
      "wallboard:screen.offline",
    );
    expect(screen.getByText("Task on slide 0")).toBeTruthy();
  });

  it("shows the offline badge when a refresh fails", () => {
    setScreen({ isError: true, error: new Error("network") });
    render(<WallboardScreen token="mgwb_x" />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByTestId("wallboard-screen")).toBeTruthy();
  });

  it("explains a link that no longer works", () => {
    setScreen({
      data: undefined,
      isError: true,
      error: new HttpError(404, ""),
    });
    render(<WallboardScreen token="mgwb_x" />);
    expect(screen.getByText("wallboard:screen.goneTitle")).toBeTruthy();
    expect(screen.queryByTestId("wallboard-screen")).toBeNull();
  });
});
