import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Task from "@/types/task";
import TaskCostCard from "./task-cost-card";

const m = vi.hoisted(() => ({
  appOn: true,
  canRead: false,
  canCreate: false,
  useTaskCosts: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { resolvedLanguage: "en-US" },
  }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => m.appOn }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadCosts: () => m.canRead,
    canCreateExpenses: () => m.canCreate,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/costing/use-costing", () => ({
  useTaskCosts: m.useTaskCosts,
  useCostingSettings: () => ({ data: undefined }),
}));
vi.mock("./expense-form-dialog", () => ({ ExpenseFormDialog: () => null }));

const props = {
  task: { id: "t1", projectId: "p1" } as Task,
  layout: "stack" as const,
  projectId: "p1",
  workspaceId: "w1",
};

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  m.appOn = true;
  m.canRead = false;
  m.canCreate = false;
  m.useTaskCosts.mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      taskId: "t1",
      currency: "USD",
      totalMinor: 123450,
      productionMinor: 0,
      ownMinor: 123450,
      billableMinor: 0,
      seconds: 3600,
      subtaskCount: 0,
      byKind: [],
    },
  });
});

describe("TaskCostCard", () => {
  it("shows nothing while Costing is off", () => {
    m.appOn = false;
    m.canRead = true;
    const { container } = render(<TaskCostCard {...props} />);
    expect(container).toBeEmptyDOMElement();
    expect(m.useTaskCosts).not.toHaveBeenCalled();
  });

  it("never asks for or shows amounts without cost:read", () => {
    const { container } = render(<TaskCostCard {...props} />);
    expect(container).toBeEmptyDOMElement();
    expect(m.useTaskCosts).not.toHaveBeenCalled();
  });

  it("offers only Add expense to someone who may submit but not see costs", () => {
    m.canCreate = true;
    render(<TaskCostCard {...props} />);
    expect(
      screen.getByRole("button", { name: "costing:expenses.add" }),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("1,234.50");
    expect(m.useTaskCosts).not.toHaveBeenCalled();
  });

  it("names production time from the work order's ledger in the breakdown", async () => {
    m.canRead = true;
    m.useTaskCosts.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        taskId: "t1",
        currency: "USD",
        totalMinor: 5000,
        productionMinor: 4000,
        ownMinor: 5000,
        billableMinor: 0,
        seconds: 0,
        subtaskCount: 0,
        byKind: [],
      },
    });
    render(<TaskCostCard {...props} />);
    screen.getByRole("button").click();
    expect(
      await screen.findByText("costing:task.production"),
    ).toBeInTheDocument();
    expect(screen.getByText("$40.00")).toBeInTheDocument();
  });

  it("shows the task's cost with cost:read", () => {
    m.canRead = true;
    render(<TaskCostCard {...props} />);
    expect(screen.getByRole("button")).toHaveTextContent("$1,234.50");
  });
});
