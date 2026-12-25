import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { HttpError } from "@/lib/http-error";
import { seriesCount } from "./order-create-dialog";
import { missingPieces } from "./order-dialogs";
import { movedIds } from "./order-operations";
import { OrderPage } from "./order-page";

const m = vi.hoisted(() => ({
  order: undefined as unknown,
  error: null as unknown,
  costs: true,
  create: true,
  inProject: true,
  lots: [] as unknown[],
  lotsAsked: vi.fn(),
  move: vi.fn(),
  copy: vi.fn(),
  navigate: vi.fn(),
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
  Link: ({ children }: { children?: ReactNode }) => (
    <a href="#there">{children}</a>
  ),
  useNavigate: () => m.navigate,
}));
vi.mock("@/components/printing/print-label-button", () => ({
  useLabelPrinting: () => ({ action: null, dialog: null }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadCosts: () => m.costs,
    canReadItems: () => true,
    canUpdateWorkOrders: () => true,
    canCreateWorkOrders: () => m.create,
    canInProject: () => m.inProject,
    canDeleteTasks: () => true,
    canReadInspectionPlans: () => true,
    canReadWorkInstructions: () => false,
    canReadPrinting: () => false,
    canUpdateItemMethods: () => false,
    canUpdateSchedule: () => false,
  }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => true }),
}));
vi.mock("@/hooks/queries/quality/use-inspection", () => ({
  useInspectionLots: (_ws: string, _query: unknown, enabled: boolean) => {
    m.lotsAsked(enabled);
    return { data: enabled ? { lots: m.lots } : undefined };
  },
}));
vi.mock("./order-expedite-dialog", () => ({ OrderExpediteDialog: () => null }));
vi.mock("./order-save-method-dialog", () => ({
  OrderSaveMethodDialog: () => null,
}));
vi.mock("@/hooks/queries/production/use-work-orders", () => ({
  useWorkOrder: () => ({
    data: m.order,
    error: m.error,
    isPending: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/mutations/production/use-work-order-mutations", () => {
  const idle = () => ({ mutate: vi.fn(), mutateAsync: vi.fn() });
  return {
    useWorkOrderMutations: () => ({
      update: idle(),
      duplicate: idle(),
      remove: idle(),
      move: { mutateAsync: m.move, isPending: false },
      copyMethod: { mutate: m.copy, isPending: false },
    }),
  };
});
// Declared as functions: the mocks above the imports already need them.
function plain({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}
function named(name: string) {
  return () => <div data-testid={name} />;
}
vi.mock("@/components/workspace-apps/app-gate", () => ({ AppGate: plain }));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/common/header/top-bar-back", () => ({
  TopBarBack: () => null,
}));
vi.mock("@/components/common/layout", () => ({
  default: Object.assign(
    ({ children }: { children?: ReactNode }) => <>{children}</>,
    { TopBar: () => null, Content: plain },
  ),
}));
vi.mock("@/components/app-record/record-favorite-button", () => ({
  default: () => null,
}));
vi.mock("@/components/app-record/record-history", () => ({
  default: named("history"),
}));
vi.mock("@/components/record-page/record-files", () => ({
  RecordFiles: named("files"),
}));
vi.mock("@/components/record-page/record-comments", () => ({
  RecordComments: named("comments"),
}));
vi.mock("@/components/record-page/record-page-shell", () => ({
  RecordPageShell: (props: {
    title: string;
    primaryAction: ReactNode;
    moreActions: { id: string; label: string; onSelect: () => void }[];
    banner: ReactNode;
    tabs: { value: string }[];
    onTabChange: (tab: string) => void;
    children: ReactNode;
  }) => (
    <main>
      <h1>{props.title}</h1>
      {props.primaryAction}
      {props.moreActions.map((action) => (
        <button key={action.id} type="button" onClick={action.onSelect}>
          more {action.id}
        </button>
      ))}
      {props.banner}
      {props.tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          onClick={() => props.onTabChange(tab.value)}
        >
          tab {tab.value}
        </button>
      ))}
      {props.children}
    </main>
  ),
  RecordPrimaryAction: (props: { label: string; onClick: () => void }) => (
    <button type="button" data-testid="primary" onClick={props.onClick}>
      {props.label}
    </button>
  ),
}));
vi.mock("@/components/configurator/order-configurator-sections", () => ({
  OrderByProductsSection: () => null,
  OrderConfigurationSection: () => null,
}));
vi.mock("./order-extras-section", () => ({
  OrderOutsideSection: () => null,
}));
vi.mock("./order-cost-section", () => ({ OrderCostSection: named("costs") }));
vi.mock("./order-record-section", () => ({
  OrderRecordSection: named("record"),
}));
vi.mock("./order-materials-section", () => ({
  OrderMaterialsSection: named("materials"),
}));
vi.mock("./order-output-section", () => ({
  OrderOutputSection: named("output"),
}));
vi.mock("./order-operations", async (original) => ({
  ...(await original<typeof import("./order-operations")>()),
  OrderOperationsSection: named("operations"),
}));
vi.mock("./order-stops-section", () => ({
  OrderStopsSection: named("stops"),
  StopReasonFields: named("reason"),
}));
vi.mock("./order-parts", () => ({ OrderPartsSection: named("parts") }));
vi.mock("@/components/people/order-skill-passes", () => ({
  OrderSkillPasses: () => null,
}));
vi.mock("./order-properties", () => ({ OrderProperties: named("facts") }));
vi.mock("./order-edit-dialog", () => ({ OrderEditDialog: () => null }));

const order = (values: Partial<WorkOrder> = {}) =>
  ({
    id: "o1",
    number: "WO-1",
    status: "draft",
    priority: "normal",
    item: { id: "i", number: "BR", revision: "A", name: "Bracket", unit: "EA" },
    task: { id: "t", key: "BL-1", title: "WO-1 Bracket", status: "to-do" },
    project: { id: "p", name: "Bracket line" },
    quantity: "10",
    completedQuantity: "0",
    scrappedQuantity: "0",
    dueDate: null,
    late: false,
    notes: null,
    createdAt: "2026-12-01T08:00:00.000Z",
    createdBy: null,
    newerMethodVersion: null,
    operations: [{ id: "a" }],
    children: [],
    allowedActions: ["release", "update", "copy_method", "delete", "cancel"],
    ...values,
  }) as unknown as WorkOrder;

const show = (search = {}) =>
  render(<OrderPage workspaceId="ws" orderId="o1" search={search} />);
const more = () =>
  screen
    .queryAllByRole("button")
    .map((button) => button.textContent ?? "")
    .filter((text) => text.startsWith("more "))
    .map((text) => text.slice(5));

beforeEach(() => {
  m.order = order();
  m.error = null;
  m.costs = true;
  m.create = true;
  m.inProject = true;
  m.lots = [];
  m.lotsAsked.mockReset();
  m.move.mockReset().mockResolvedValue(order({ status: "released" }));
  m.copy.mockReset();
  m.navigate.mockReset();
});
afterEach(cleanup);

describe("OrderPage", () => {
  it("releases a draft with one button and offers what a draft allows", async () => {
    show();
    expect(screen.getByTestId("primary").textContent).toBe(
      "production:orders.actions.release",
    );
    expect(more()).toEqual([
      "edit",
      "traveler",
      "traveler-note",
      "method",
      "cancel",
      "delete",
    ]);
    fireEvent.click(screen.getByTestId("primary"));
    await vi.waitFor(() => expect(m.move).toHaveBeenCalledTimes(1));
    expect(m.move.mock.calls[0]?.[0]).toMatchObject({ action: "release" });
    // A draft has no production record yet.
    expect(screen.queryByText("tab record")).toBeNull();
  });

  it("offers the newer method in a banner instead of the menu", () => {
    m.order = order({ newerMethodVersion: 3 });
    show();
    expect(more()).not.toContain("method");
    fireEvent.click(
      screen.getByRole("button", {
        name: "production:orders.actions.copyMethod",
      }),
    );
    expect(m.copy).toHaveBeenCalledTimes(1);
  });

  it("asks before it completes and never shows what the role can't do", () => {
    m.order = order({
      status: "in_progress",
      allowedActions: ["complete"],
    } as Partial<WorkOrder>);
    show();
    expect(more()).toEqual(["traveler", "traveler-note"]);
    fireEvent.click(screen.getByTestId("primary"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(m.move).not.toHaveBeenCalled();
  });

  it("duplicates only for someone who may create orders and tasks there", () => {
    m.order = order({
      status: "released",
      allowedActions: ["duplicate"],
    } as Partial<WorkOrder>);
    show();
    expect(more()).toEqual(["traveler", "traveler-note", "duplicate"]);
    cleanup();
    m.create = false;
    show();
    expect(more()).toEqual(["traveler", "traveler-note"]);
    cleanup();
    m.create = true;
    m.inProject = false;
    show();
    expect(more()).toEqual(["traveler", "traveler-note"]);
  });

  it("is read-only without any allowed action", () => {
    m.order = order({ status: "released", allowedActions: [] });
    show();
    expect(screen.queryByTestId("primary")).toBeNull();
    expect(more()).toEqual(["traveler", "traveler-note"]);
  });

  it("keeps costs from people who may not see them", () => {
    m.costs = false;
    show({ view: "costs" });
    expect(screen.queryByText("tab costs")).toBeNull();
    expect(screen.queryByTestId("costs")).toBeNull();
    expect(screen.getByTestId("operations")).toBeTruthy();
  });

  it("opens the tab of the link and keeps it in the address", () => {
    show({ view: "materials" });
    expect(screen.getByTestId("materials")).toBeTruthy();
    expect(screen.getByTestId("output")).toBeTruthy();
    fireEvent.click(screen.getByText("tab history"));
    expect(m.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { view: "history" } }),
    );
  });

  it("says that the goods of a closed order still wait for inspection", () => {
    const title = "production:orders.finalInspection.openTitle";
    const lot = { id: "l1", number: "IL-7", workOrder: { id: "o1" } };
    m.lots = [{ ...lot, status: "in_progress" }];
    show();
    // A draft has no final inspection: nothing is asked.
    expect(m.lotsAsked).not.toHaveBeenCalledWith(true);
    expect(screen.queryByText(title)).toBeNull();
    cleanup();
    m.order = order({ status: "closed", allowedActions: [] });
    show();
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(/openDescription IL-7/)).toBeTruthy();
    cleanup();
    m.lots = [{ ...lot, status: "accepted" }];
    show();
    expect(screen.queryByText(title)).toBeNull();
  });

  it("says so when the order is gone", () => {
    m.order = undefined;
    m.error = new HttpError(404, "Work order not found");
    show();
    expect(screen.getByText("production:orders.notFoundTitle")).toBeTruthy();
  });
});

describe("the sums of the order screens", () => {
  it("counts a series, what is missing and a moved operation", () => {
    expect(seriesCount("25", "10")).toBe(3);
    expect(seriesCount("", "10")).toBeNull();
    expect(seriesCount("10", "0")).toBeNull();
    expect(
      missingPieces({ quantity: "10.000000", completedQuantity: "2.500000" }),
    ).toBe("7.5");
    expect(missingPieces({ quantity: "10", completedQuantity: "12" })).toBe(
      "0",
    );
    expect(movedIds(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(movedIds(["a", "b", "c"], "c", 1)).toBeNull();
  });
});
