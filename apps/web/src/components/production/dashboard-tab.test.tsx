import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProductionDashboard } from "@/fetchers/production/costs";
import { DashboardTab } from "./dashboard-tab";

const m = vi.hoisted(() => ({
  data: undefined as unknown,
  days: 0,
  exported: vi.fn(),
  saved: vi.fn(),
}));

vi.mock("@/components/ai-plant/shift-handover", () => ({
  ShiftHandover: () => null,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    search,
    params,
    to: _to,
    ...props
  }: {
    children: ReactNode;
    search?: unknown;
    params?: unknown;
    to?: string;
  }) => (
    <a href={`#${JSON.stringify(search ?? params)}`} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/fetchers/production/costs", () => ({
  exportWorkInProgress: m.exported,
}));
vi.mock("@/lib/save-file", () => ({ saveFile: m.saved }));
vi.mock("@/hooks/use-element-size", () => ({
  useElementSize: () => ({ ref: () => {}, width: 600, height: 300 }),
}));
vi.mock("@/hooks/queries/production/use-costs", () => ({
  useProductionDashboard: (_: string, days: number) => {
    m.days = days;
    return { isPending: false, isError: false, data: m.data };
  },
  useWorkInProgress: () => ({
    isPending: false,
    isError: false,
    hasNextPage: false,
    data: {
      pages: [
        {
          more: false,
          orders: [
            {
              id: "o1",
              number: "WO-1",
              status: "in_progress",
              item: "Bracket",
              itemNumber: "BR",
              itemRevision: "",
              unit: "EA",
              quantity: "10",
              completed: "4",
              received: "4",
              dueDate: null,
              currency: "USD",
              labour: "60",
              machine: "0",
              overhead: "12",
              material: "100",
              other: "0",
              outside: "0",
              movedToStock: "40",
              inProgress: "132",
            },
          ],
        },
      ],
    },
  }),
}));

const board = (
  values: Partial<ProductionDashboard> = {},
): ProductionDashboard => ({
  today: "2026-12-11",
  from: "2026-12-10",
  bucketUnit: "day",
  buckets: ["2026-12-10", "2026-12-11"],
  counts: {
    draft: 1,
    open: 3,
    running: 1,
    late: 1,
    dueSoon: 2,
    toClose: 1,
  },
  lateOrders: [
    {
      id: "o1",
      number: "WO-1",
      status: "in_progress",
      dueDate: "2026-12-01",
      quantity: "10",
      completed: "4",
      item: "Bracket",
      unit: "EA",
    },
  ],
  moreLateOrders: false,
  finished: [{ bucket: "2026-12-11", onTime: 2, late: 1 }],
  units: ["EA", "M"],
  output: [
    { bucket: "2026-12-11", unit: "EA", quantity: "7" },
    { bucket: "2026-12-11", unit: "M", quantity: "99" },
  ],
  scrapByReason: [
    { reasonId: "r1", reason: "Cracked", unit: "EA", quantity: "3" },
    { reasonId: null, reason: null, unit: "M", quantity: "4" },
  ],
  stopsByReason: [
    { reason: "No material", stops: 2, seconds: 5400 },
    { reason: null, stops: 1, seconds: 600 },
  ],
  hoursByWorkCenter: [
    {
      workCenterId: null,
      name: null,
      labourSeconds: 5400,
      machineSeconds: 1800,
    },
  ],
  moreWorkCenters: false,
  costs: null,
  ...values,
});

const show = (search = {}) => {
  const onSearchChange = vi.fn();
  render(
    <DashboardTab
      workspaceId="ws"
      search={search}
      onSearchChange={onSearchChange}
    />,
  );
  return onSearchChange;
};

beforeEach(() => {
  m.data = board();
  m.exported.mockReset();
  m.saved.mockReset();
});
afterEach(cleanup);

describe("DashboardTab", () => {
  it("links the counts people act on to the list behind them", () => {
    show();
    expect(m.days).toBe(30);
    const late = screen.getByRole("link", {
      name: "production:dashboard.late: 1",
    });
    expect(late.getAttribute("href")).toContain('"status":"late"');
    expect(screen.getByRole("link", { name: /WO-1/ })).toBeTruthy();
    expect(screen.getByText("production:dashboard.noWorkCenter")).toBeTruthy();
  });

  it("shows one unit at a time and never adds two", () => {
    show();
    expect(screen.getByText("Cracked")).toBeTruthy();
    expect(screen.queryByText("production:dashboard.noReason")).toBeNull();
    cleanup();
    show({ kind: "M" });
    expect(screen.queryByText("Cracked")).toBeNull();
    expect(screen.getByText("production:dashboard.noReason")).toBeTruthy();
  });

  it("names why work stopped, also when nobody said", () => {
    show();
    expect(screen.getByText(/stopsOf No material 2/)).toBeTruthy();
    expect(
      screen.getByText(/stopsOf production:dashboard.noReason 1/),
    ).toBeTruthy();
  });

  it("has no word about costs without cost:read", () => {
    show();
    expect(screen.queryByText("production:dashboard.costs")).toBeNull();
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it("shows costs in one currency, and exports the list", async () => {
    m.data = board({
      costs: {
        inProgress: [
          { currency: "USD", amount: "132", orders: 1 },
          { currency: "EUR", amount: "5", orders: 1 },
        ],
        byKind: [
          { currency: "USD", kind: "labour", amount: "60" },
          { currency: "USD", kind: "material", amount: "112" },
          { currency: "USD", kind: "output", amount: "-40" },
          { currency: "USD", kind: "variance", amount: "3" },
          { currency: "EUR", kind: "labour", amount: "5" },
        ],
      },
    });
    show();
    expect(screen.getByText("$172.00")).toBeTruthy();
    expect(screen.getByText("$40.00")).toBeTruthy();
    expect(screen.getByText("-$3.00")).toBeTruthy();
    expect(screen.queryByText(/€/)).toBeNull();
    m.exported.mockResolvedValue({
      blob: new Blob(["x"]),
      fileName: "wip.csv",
      truncated: false,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "production:dashboard.export" }),
    );
    await vi.waitFor(() =>
      expect(m.saved).toHaveBeenCalledWith(expect.any(Blob), "wip.csv"),
    );
  });

  it("says what to do before anything was made", () => {
    m.data = board({
      counts: {
        draft: 0,
        open: 0,
        running: 0,
        late: 0,
        dueSoon: 0,
        toClose: 0,
      },
      finished: [],
      output: [],
      hoursByWorkCenter: [],
    });
    show();
    expect(screen.getByText("production:dashboard.emptyTitle")).toBeTruthy();
  });
});
