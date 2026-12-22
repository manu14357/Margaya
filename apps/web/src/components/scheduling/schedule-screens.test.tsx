import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Capacity,
  FloorSchedule as FloorScheduleData,
  OperationWhy,
  PlanOperation,
  PlanOrder,
  SchedulePlan,
  StaffingBoard,
} from "@/fetchers/scheduling/schedule";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { BoardTab } from "./board-tab";
import { CapacityTab } from "./capacity-tab";
import { FloorSchedule } from "./floor-schedule";
import { StaffingTab } from "./staffing-tab";
import { TimelineTab } from "./timeline-tab";

// The screens of the schedule as a person uses them: what they show, what a
// press sends, and what someone who may only look is spared.

const m = vi.hoisted(() => ({
  may: { updateSchedule: true, updateOrders: true },
  toast: { success: vi.fn(), error: vi.fn() },
  api: {
    getPlan: vi.fn(),
    runPlan: vi.fn(),
    publishPlan: vi.fn(),
    getOperationWhy: vi.fn(),
    updatePlanOperation: vi.fn(),
    updatePlanOrder: vi.fn(),
    getWhatIf: vi.fn(),
    getCapacity: vi.fn(),
    getStaffing: vi.fn(),
    createAssignment: vi.fn(),
    updateAssignment: vi.fn(),
    deleteAssignment: vi.fn(),
    copyStaffing: vi.fn(),
    getFloorSchedule: vi.fn(),
  },
  updateWorkOrder: vi.fn(),
}));

vi.mock("@/fetchers/scheduling/schedule", () => m.api);
vi.mock("@/fetchers/production/work-orders", async (original) => ({
  ...(await original<object>()),
  updateWorkOrder: m.updateWorkOrder,
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateSchedule: () => m.may.updateSchedule,
    canUpdateWorkOrders: () => m.may.updateOrders,
  }),
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ workspaceId: "w1" }),
  Link: ({
    children,
    to,
    params = {},
    search = {},
  }: {
    children?: ReactNode;
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
  }) => (
    <a
      href={`${to.replace(/\$(\w+)/g, (_, key) => params[key] ?? "")}?${new URLSearchParams(search)}`}
    >
      {children}
    </a>
  ),
}));
vi.mock("react-i18next", () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key;
  return {
    useTranslation: () => ({
      t,
      i18n: { language: "en-US", resolvedLanguage: "en-US" },
    }),
    initReactI18next: { type: "3rdParty", init: vi.fn() },
  };
});

// A Tuesday, 10:00 in the plan's zone.
const NOW = Date.parse("2026-12-15T10:00:00Z");
const DAYS = ["14", "15", "16", "17", "18"].map((day) => `2026-12-${day}`);
const site = { id: "s1", name: "Main" };
const open = DAYS.map((day) => ({
  start: `${day}T07:00:00.000Z`,
  end: `${day}T15:00:00.000Z`,
}));

const order = (id: string, values: Partial<PlanOrder> = {}): PlanOrder =>
  ({
    id,
    number: `WO-${id}`,
    item: {
      id: "i1",
      number: "P-1",
      revision: "A",
      name: "Bracket",
      unit: "pcs",
    },
    quantity: "10",
    completedQuantity: "0",
    status: "released",
    priority: "normal",
    site,
    project: { id: "p1", name: "Floor" },
    taskId: "t1",
    customerName: null,
    startDate: null,
    dueDate: "2026-12-16",
    deadline: "soft",
    projectedStart: "2026-12-15T11:00:00.000Z",
    projectedEnd: "2026-12-15T13:00:00.000Z",
    late: false,
    lateSince: null,
    stale: false,
    staleReason: null,
    ...values,
  }) as unknown as PlanOrder;

const operation = (
  id: string,
  orderId: string,
  values: Partial<PlanOperation> = {},
): PlanOperation =>
  ({
    id,
    orderId,
    name: `Cut ${id}`,
    position: 0,
    status: "ready",
    process: null,
    workCenterId: "saw",
    ownWorkCenterId: "saw",
    assignee: null,
    dependsOn: [],
    start: "2026-12-15T11:00:00.000Z",
    end: "2026-12-15T13:00:00.000Z",
    remainingMinutes: 120,
    needBy: null,
    needByPinned: false,
    behindTarget: false,
    pinnedStart: null,
    delay: null,
    rank: null,
    suggestedRank: 1,
    bars: [],
    ...values,
  }) as unknown as PlanOperation;

const plan = (values: Partial<SchedulePlan> = {}): SchedulePlan =>
  ({
    planning: false,
    run: {
      id: "r1",
      outcome: "done",
      trigger: "auto",
      startedAt: "2026-12-15T09:00:00.000Z",
      finishedAt: "2026-12-15T09:00:05.000Z",
      orders: 2,
      operations: 2,
      late: 1,
    },
    staleOrders: 0,
    autoPlan: true,
    timeZone: "UTC",
    now: new Date(NOW).toISOString(),
    workCenters: [
      {
        id: "saw",
        name: "Saw",
        site,
        timeZone: "UTC",
        down: false,
        hoursFrom: "own_shifts",
        windows: open,
        closures: [],
        busy: [],
      },
    ],
    orders: [order("1"), order("2", { late: true, dueDate: "2026-12-14" })],
    operations: [operation("a", "1"), operation("b", "2")],
    people: [],
    truncated: false,
    ...values,
  }) as unknown as SchedulePlan;

const why = (values: Partial<OperationWhy> = {}): OperationWhy =>
  ({
    ...operation("a", "1"),
    order: order("1"),
    workCenter: {
      id: "saw",
      name: "Saw",
      hoursFrom: "own_shifts",
      hours: [],
    },
    setupMinutes: 0,
    runMinutes: 120,
    workMinutes: 120,
    before: [],
    qualified: null,
    material: [],
    delay: {
      code: "queued_behind",
      until: "2026-12-15T11:00:00.000Z",
      order: { id: "2", number: "WO-2" },
      operation: null,
      workCenter: { id: "saw", name: "Saw" },
      count: null,
    },
    ...values,
  }) as unknown as OperationWhy;

const staffing = (values: Partial<StaffingBoard> = {}): StaffingBoard =>
  ({
    timeZone: "UTC",
    days: DAYS.map((day) => ({ day, closed: false })),
    workCenters: [
      {
        id: "saw",
        name: "Saw",
        site,
        days: DAYS.map((day) => ({
          day,
          openMinutes: 480,
          bookedMinutes: 120,
        })),
      },
    ],
    shifts: [],
    people: ["Ana", "Ben"].map((name) => ({
      id: name.toLowerCase(),
      name,
      image: null,
      departmentName: null,
      shiftId: null,
      workCenterId: null,
      away: [],
    })),
    assignments: [
      {
        id: "x1",
        userId: "ana",
        workCenterId: "saw",
        day: "2026-12-15",
        shiftId: null,
        hours: null,
        overtime: false,
        note: null,
        warnings: ["no_skill"],
      },
    ],
    ...values,
  }) as unknown as StaffingBoard;

const capacity = (values: Partial<Capacity> = {}): Capacity =>
  ({
    timeZone: "UTC",
    staffingRequired: false,
    weeks: [{ start: "2026-12-14", end: "2026-12-20" }],
    workCenters: [
      {
        id: "saw",
        name: "Saw",
        site,
        cells: [
          {
            week: "2026-12-14",
            availableMinutes: 2400,
            bookedMinutes: 3000,
            staffedMinutes: null,
          },
        ],
      },
    ],
    ...values,
  }) as unknown as Capacity;

const onSearchChange = vi.fn();

async function show(
  Tab: (props: ModuleTabProps) => ReactNode,
  search: ModuleSearch = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Tab workspaceId="w1" search={search} onSearchChange={onSearchChange} />
    </QueryClientProvider>,
  );
}
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const bar = (id: string) =>
  document.querySelector(`[data-bar="${id}"]`) as HTMLElement;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Element.prototype.scrollTo = vi.fn() as never;
  Element.prototype.scrollIntoView = vi.fn();
  m.may.updateSchedule = true;
  m.may.updateOrders = true;
  m.api.getPlan.mockResolvedValue(plan());
  m.api.getOperationWhy.mockResolvedValue(why());
  m.api.getStaffing.mockResolvedValue(staffing());
  m.api.getCapacity.mockResolvedValue(capacity());
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the timeline", () => {
  it("names each bar, and says which orders are late", async () => {
    await show(TimelineTab);
    await waitFor(() => expect(bar("a")).toBeTruthy());
    expect(bar("a").getAttribute("aria-label")).toContain("WO-1");
    expect(bar("a").getAttribute("aria-label")).not.toContain("parts.late");
    expect(bar("b").getAttribute("aria-label")).toContain("parts.late");
    press(/timeline.late/);
    expect(onSearchChange).toHaveBeenCalledWith({ status: "late" });
  });

  it("goes from bar to bar with the arrow keys; one is in the tab order", async () => {
    await show(TimelineTab, { view: "orders" });
    await waitFor(() => expect(bar("a")).toBeTruthy());
    const bars = [bar("a"), bar("b")];
    expect(bars.filter(({ tabIndex }) => tabIndex === 0)).toHaveLength(1);
    const first = bars.find(({ tabIndex }) => tabIndex === 0) as HTMLElement;
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).not.toBe(first);
    expect((document.activeElement as HTMLElement).dataset.bar).toBeTruthy();
  });

  it("says why, and keeps a start time a planner chooses", async () => {
    m.api.updatePlanOperation.mockResolvedValue({});
    await show(TimelineTab);
    await waitFor(() => expect(bar("a")).toBeTruthy());
    fireEvent.click(bar("a"));
    const sheet = await screen.findByRole("dialog");
    await within(sheet).findByText(/reasons.*WO-2/);
    fireEvent.click(within(sheet).getByText("scheduling:why.pin"));
    fireEvent.change(within(sheet).getByLabelText("scheduling:why.pinned"), {
      target: { value: "2026-12-16T08:30" },
    });
    fireEvent.click(within(sheet).getByText("scheduling:why.save"));
    await waitFor(() =>
      expect(m.api.updatePlanOperation).toHaveBeenCalledWith("w1", "a", {
        pinnedStart: "2026-12-16T08:30:00.000Z",
      }),
    );
  });

  it("tries an order first, and says who pays for it", async () => {
    m.api.getWhatIf.mockResolvedValue({
      start: "2026-12-15T10:00:00.000Z",
      finish: "2026-12-15T12:00:00.000Z",
      currentFinish: "2026-12-15T13:00:00.000Z",
      dueDate: "2026-12-16",
      late: false,
      operations: [],
      displaced: [
        {
          orderId: "2",
          number: "WO-2",
          dueDate: "2026-12-14",
          from: "2026-12-15T13:00:00.000Z",
          to: "2026-12-15T15:00:00.000Z",
          late: true,
          becomesLate: true,
        },
      ],
      hiddenDisplaced: 1,
    });
    await show(TimelineTab);
    await waitFor(() => expect(bar("a")).toBeTruthy());
    fireEvent.click(bar("a"));
    fireEvent.click(await screen.findByText("scheduling:why.tryIt"));
    expect(await screen.findByText("WO-2")).toBeTruthy();
    expect(screen.getByText(/why.hiddenDisplaced/)).toBeTruthy();
    expect(m.api.getWhatIf).toHaveBeenCalledWith("w1", "1");
  });

  it("only shows things to someone who may not plan", async () => {
    m.may.updateSchedule = false;
    m.may.updateOrders = false;
    await show(TimelineTab);
    await waitFor(() => expect(bar("a")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /timeline.run/ })).toBeNull();
    fireEvent.click(bar("a"));
    await screen.findByText(/reasons.*WO-2/);
    for (const key of ["change", "pin", "tryIt"]) {
      expect(screen.queryByText(`scheduling:why.${key}`)).toBeNull();
    }
  });

  it("lists what has no place in the plan, with the reason", async () => {
    m.api.getPlan.mockResolvedValue(
      plan({
        operations: [
          operation("a", "1"),
          operation("z", "2", {
            start: null,
            end: null,
            delay: { code: "no_work_center" } as PlanOperation["delay"],
          }),
        ],
      }),
    );
    await show(TimelineTab);
    fireEvent.click(await screen.findByRole("button", { name: /unplaced/ }));
    expect(await screen.findByText(/Cut z/)).toBeTruthy();
  });

  it("offers the first plan, and what to do without work or work centers", async () => {
    m.api.getPlan.mockResolvedValue(plan({ run: null }));
    m.api.runPlan.mockResolvedValue({});
    await show(TimelineTab);
    await screen.findByText("scheduling:timeline.noPlan.title");
    const [first] = screen.getAllByRole("button", { name: /timeline.run$/ });
    fireEvent.click(first as HTMLElement);
    await waitFor(() => expect(m.api.runPlan).toHaveBeenCalledWith("w1"));
    cleanup();
    m.api.getPlan.mockResolvedValue(plan({ orders: [], operations: [] }));
    await show(TimelineTab);
    await screen.findByText("scheduling:timeline.empty.title");
    cleanup();
    m.api.getPlan.mockResolvedValue(
      plan({ orders: [], operations: [], workCenters: [] }),
    );
    await show(TimelineTab);
    await screen.findByText("scheduling:timeline.noCenters.title");
  });

  it("can be tried again when it doesn't load", async () => {
    m.api.getPlan.mockRejectedValueOnce(new HttpError(500, "broken"));
    await show(TimelineTab);
    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button"));
    await waitFor(() => expect(bar("a")).toBeTruthy());
  });
});

const column = (day: string) =>
  document.querySelector(`[data-day="${day}"]`) as HTMLElement;

describe("the board", () => {
  it("puts orders in the column of their due date", async () => {
    m.api.getPlan.mockResolvedValue(
      plan({
        orders: [
          order("1"),
          order("2", { late: true, dueDate: "2026-12-14" }),
          order("3", { dueDate: null }),
          order("4", { dueDate: "2027-02-01" }),
        ],
      }),
    );
    await show(BoardTab);
    await waitFor(() => expect(column("2026-12-16")).toBeTruthy());
    expect(column("2026-12-16").textContent).toContain("WO-1");
    expect(column("earlier").textContent).toContain("WO-2");
    expect(column("later").textContent).toContain("WO-4");
    const undated = [...document.querySelectorAll("[data-day]")].find((one) =>
      one.textContent?.includes("WO-3"),
    );
    expect(undated?.textContent).toContain("board.noDate");
  });

  it("has no grips or menus that change dates for readers", async () => {
    m.may.updateOrders = false;
    await show(BoardTab);
    await waitFor(() => expect(column("2026-12-16")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /board.drag/ })).toBeNull();
  });

  it("says so when a search finds nothing", async () => {
    await show(BoardTab, { q: "nothing like it" });
    await screen.findByText("scheduling:board.noMatch.title");
    press("scheduling:parts.clear");
    expect(onSearchChange).toHaveBeenCalledWith({
      q: "",
      status: "",
      siteId: "",
    });
  });
});

describe("staffing", () => {
  it("shows who works where, and what speaks against it", async () => {
    await show(StaffingTab);
    const cell = await waitFor(() => {
      const found = [...document.querySelectorAll("[data-cell]")].find((one) =>
        one.textContent?.includes("Ana"),
      );
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    expect(cell.textContent).toMatch(/warning.*noSkill|no_skill/i);
  });

  it("asks before putting someone where a warning speaks against it", async () => {
    m.api.createAssignment
      .mockRejectedValueOnce(
        new HttpError(
          409,
          JSON.stringify({
            code: "PREFLIGHT_WARNINGS",
            problems: [{ code: "away", severity: "warn", message: "Away" }],
          }),
        ),
      )
      .mockResolvedValue({});
    await show(StaffingTab);
    const [add] = await screen.findAllByTitle(/staffing.add/);
    fireEvent.click(add as HTMLElement);
    fireEvent.click(await screen.findByRole("option", { name: /Ben/ }));
    await waitFor(() =>
      expect(m.api.createAssignment.mock.calls[0]).toEqual([
        "w1",
        {
          userId: "ben",
          workCenterId: "saw",
          day: "2026-12-14",
          acknowledgedWarnings: [],
        },
      ]),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "records:preflight.acknowledge",
      }),
    );
    await waitFor(() =>
      expect(m.api.createAssignment.mock.calls[1]?.[1]).toMatchObject({
        acknowledgedWarnings: ["away"],
      }),
    );
  });

  it("copies last week and says what stayed behind", async () => {
    m.api.copyStaffing.mockResolvedValue({ created: 2, skipped: 1 });
    await show(StaffingTab);
    fireEvent.click(await screen.findByRole("button", { name: /copy/ }));
    await waitFor(() =>
      expect(m.api.copyStaffing.mock.calls[0]?.[1]).toMatchObject({ days: 7 }),
    );
    await waitFor(() =>
      expect(m.toast.success.mock.calls[0]?.[0]).toMatch(/copied.*skipped/),
    );
  });

  it("is a plain table for someone who may not plan", async () => {
    m.may.updateSchedule = false;
    await show(StaffingTab);
    await screen.findByText("Ana");
    expect(screen.queryAllByTitle(/staffing.add/)).toEqual([]);
    expect(screen.queryByRole("button", { name: /copy/ })).toBeNull();
    expect(screen.queryByText("Ben")).toBeNull();
  });
});

describe("capacity", () => {
  it("leads from an overfull week to the timeline of that week", async () => {
    await show(CapacityTab);
    const link = await screen.findByRole("link", { name: /Saw|125/ });
    expect(link.getAttribute("href")).toContain("from=2026-12-14");
    expect(m.api.getCapacity.mock.calls[0]?.[1]).toMatchObject({
      from: "2026-12-14",
      weeks: "8",
    });
  });

  it("has the same numbers as a table", async () => {
    await show(CapacityTab, { view: "table" });
    const table = await screen.findByRole("table");
    expect(table.textContent).toContain("Saw");
    expect(table.textContent).toMatch(/125/);
  });
});

describe("the floor's schedule", () => {
  const card = (id: string, start: string | null, late = false) => ({
    id,
    name: `Cut ${id}`,
    status: "ready",
    order: { id: `o${id}`, number: `WO-${id}`, dueDate: null, late: false },
    item: { name: "Bracket", number: "P-1", unit: "pcs" },
    plannedStart: start,
    plannedEnd: null,
    plannedLate: late,
  });
  const floor = (stationId: string | null) =>
    ({
      now: new Date(NOW).toISOString(),
      plannedAt: "2026-12-15T09:00:00.000Z",
      stationId,
      workCenters: [
        {
          id: "saw",
          name: "Saw",
          site,
          timeZone: "UTC",
          down: false,
          maintained: false,
          running: [],
          next: [
            card("1", "2026-12-15T11:00:00.000Z"),
            card("2", "2026-12-16T07:00:00.000Z", true),
          ],
          waitingCount: 5,
        },
        {
          id: "weld",
          name: "Weld",
          site,
          timeZone: "UTC",
          down: true,
          maintained: false,
          running: [],
          next: [],
          waitingCount: 0,
        },
      ],
    }) as unknown as FloorScheduleData;

  const open = async (stationId: string | null) => {
    m.api.getFloorSchedule.mockResolvedValue(floor(stationId));
    await show(({ workspaceId }) => (
      <FloorSchedule workspaceId={workspaceId} />
    ));
  };

  it("opens at the person's own place, with the rest a press away", async () => {
    await open("saw");
    await screen.findByText("Saw");
    expect(screen.getByText("scheduling:floor.yours")).toBeTruthy();
    expect(screen.queryByText("Weld")).toBeNull();
    press("scheduling:floor.all");
    expect(screen.getByText("Weld")).toBeTruthy();
    expect(screen.getByText("production:floor.station.down")).toBeTruthy();
  });

  it("says when the next work starts, which is late and how much follows", async () => {
    await open(null);
    const rows = await screen.findAllByRole("link");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toMatch(/11:00/);
    expect(rows[1]?.textContent).toContain("scheduling:floor.tomorrow");
    expect(rows[1]?.textContent).toContain("scheduling:parts.late");
    expect(screen.getByText('scheduling:floor.more {"count":3}')).toBeTruthy();
  });
});
