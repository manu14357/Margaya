import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProjectCostsPage from "./project-costs-page";

const m = vi.hoisted(() => ({
  canBudget: true,
  canManageRates: true,
  priceTime: vi.fn(),
  summary: {} as Record<string, unknown>,
  entries: [] as Record<string, unknown>[],
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("@/components/common/header/top-bar-back", () => ({
  TopBarBack: () => null,
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({
    headerActions,
    children,
  }: {
    headerActions?: ReactNode;
    children: ReactNode;
  }) => (
    <div>
      <header>{headerActions}</header>
      {children}
    </div>
  ),
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/queries/project/use-get-project", () => ({
  default: () => ({ data: { name: "Press line" } }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadCosts: () => true,
    canManageCostRates: () => m.canManageRates,
    canUpdateBudgets: () => m.canBudget,
    canReadBudgets: () => true,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/costing/use-costing", () => ({
  useProjectCosts: () => ({
    isPending: false,
    isError: false,
    data: m.summary,
  }),
  useProjectCostEntries: () => ({
    isPending: false,
    isError: false,
    data: { currency: "USD", entries: m.entries, total: m.entries.length },
  }),
}));
vi.mock("@/hooks/mutations/costing/use-costing-mutations", () => ({
  usePriceProjectTime: () => ({ isPending: false, mutate: m.priceTime }),
}));
vi.mock("./budget-dialog", () => ({ BudgetDialog: () => null }));

afterEach(cleanup);
beforeEach(() => {
  m.canBudget = true;
  m.canManageRates = true;
  m.priceTime.mockClear();
  m.entries = [];
  m.summary = {
    projectId: "p1",
    currency: "USD",
    totalMinor: 6750,
    billableMinor: 13500,
    seconds: 5400,
    unpricedSeconds: 0,
    purchases: { committedMinor: 0, receivedMinor: 0, unconverted: 0 },
    budgets: [],
    byKind: [],
    byPerson: [],
    byMonth: [],
    byTask: [
      {
        taskId: "t1",
        number: 1,
        title: "Fit the press",
        key: "BL-1",
        amountMinor: 6750,
        seconds: 5400,
      },
      {
        taskId: "t2",
        number: null,
        title: null,
        key: null,
        amountMinor: 500,
        seconds: null,
      },
      {
        taskId: null,
        number: null,
        title: null,
        key: null,
        amountMinor: 100,
        seconds: 0,
      },
    ],
  };
});

describe("ProjectCostsPage", () => {
  it("names tasks by their key, never by a bare number", () => {
    render(<ProjectCostsPage workspaceId="w1" projectId="p1" />);
    const table = screen
      .getByRole("heading", { name: "costing:project.byTask" })
      .closest("section") as HTMLElement;
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("BL-1Fit the press");
    expect(rows[1]).not.toHaveTextContent("#1");
    // A task now in a project the reader can't see: no key, no title.
    expect(rows[2]).toHaveTextContent("costing:project.hiddenTask");
    expect(rows[3]).toHaveTextContent("costing:project.noTask");
  });

  it("offers to cost time without a cost to people who manage rates", () => {
    m.summary = { ...m.summary, unpricedSeconds: 3600 };
    const { rerender } = render(
      <ProjectCostsPage workspaceId="w1" projectId="p1" />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "costing:project.priceTime" }),
    );
    expect(m.priceTime).toHaveBeenCalledOnce();
    m.canManageRates = false;
    rerender(<ProjectCostsPage workspaceId="w1" projectId="p1" />);
    expect(screen.getByText("costing:project.unpriced")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "costing:project.priceTime" }),
    ).not.toBeInTheDocument();
  });

  it('shows "No rate" for billable time with no cost rate, never a cost of 0', () => {
    const entry = {
      id: "e1",
      projectId: "p1",
      taskId: "t1",
      taskNumber: 1,
      taskTitle: "Fit the press",
      taskKey: "BL-1",
      kind: "labour",
      sourceType: "time_entry",
      sourceId: "te1",
      userId: "u1",
      userName: "Ann",
      entryDate: "2026-12-01",
      seconds: 3600,
      billable: true,
      billAmountMinor: 9000,
      description: null,
      reversesId: null,
      reversedBy: null,
      createdAt: "2026-12-01T10:00:00.000Z",
    };
    m.entries = [
      { ...entry, amountMinor: 0, noRate: true },
      { ...entry, id: "e2", amountMinor: 4500, noRate: false },
    ];
    render(<ProjectCostsPage workspaceId="w1" projectId="p1" />);
    expect(screen.getAllByText("costing:ledger.noRate")).toHaveLength(1);
  });

  it("offers Edit budget in the top bar only to people who may", () => {
    const { rerender } = render(
      <ProjectCostsPage workspaceId="w1" projectId="p1" />,
    );
    expect(
      screen.getByRole("button", { name: "costing:budget.edit" }),
    ).toBeInTheDocument();
    m.canBudget = false;
    rerender(<ProjectCostsPage workspaceId="w1" projectId="p1" />);
    expect(
      screen.queryByRole("button", { name: "costing:budget.edit" }),
    ).not.toBeInTheDocument();
  });
});
