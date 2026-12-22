import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { OrderEditDialog } from "./order-edit-dialog";

const m = vi.hoisted(() => ({ mutate: vi.fn(), customers: true }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/mutations/production/use-work-order-mutations", () => ({
  useWorkOrderMutations: () => ({
    update: { mutate: m.mutate, isPending: false },
  }),
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canReadCustomers: () => m.customers }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: (app: string) => app === "sales" }),
}));
vi.mock("@/components/customers/customer-picker", () => ({
  CustomerPicker: ({
    onChange,
  }: {
    onChange: (id: string | null, customer: { name: string } | null) => void;
  }) => (
    <button
      type="button"
      onClick={() => onChange("c1", { name: "Studio North" })}
    >
      pick customer
    </button>
  ),
}));
vi.mock("./order-ui", () => ({
  orNull: (value: string) => value.trim() || null,
  PRIORITIES: ["low", "normal", "high", "urgent"],
  plain: (value: string) => value,
  useOrderError: () => () => "error",
  usePriorityLabels: () => ({}),
}));

const order = {
  id: "wo1",
  number: "WO-1",
  quantity: "2",
  scrapAllowance: "0",
  startDate: null,
  dueDate: "2027-01-10",
  priority: "normal",
  deadlineType: "soft",
  site: null,
  outputBin: null,
  customerName: "Walk-in",
  customerId: null,
  reference: null,
  notes: null,
  inventoryOn: false,
  item: { id: "i1", unit: "EA", decimals: 0 },
} as unknown as WorkOrder;

describe("editing a work order's customer and due date kind", () => {
  afterEach(() => {
    cleanup();
    m.mutate.mockReset();
    m.customers = true;
  });

  it("sends a picked customer and a fixed due date", () => {
    render(
      <OrderEditDialog
        workspaceId="w1"
        order={order}
        open
        onOpenChange={vi.fn()}
      />,
    );
    // Typed name first; a picked customer replaces the box.
    expect(
      screen.getByLabelText("production:orders.edit.customerName"),
    ).toBeTruthy();
    fireEvent.click(screen.getByText("pick customer"));
    expect(
      screen.queryByLabelText("production:orders.edit.customerName"),
    ).toBeNull();
    fireEvent.click(screen.getByText("production:orders.edit.submit"));
    expect(m.mutate.mock.calls[0]?.[0]).toMatchObject({
      customerId: "c1",
      customerName: "Studio North",
      deadlineType: "soft",
    });
  });

  it("leaves the link alone for someone who can't read customers", () => {
    m.customers = false;
    render(
      <OrderEditDialog
        workspaceId="w1"
        order={order}
        open
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.queryByText("pick customer")).toBeNull();
    fireEvent.click(screen.getByText("production:orders.edit.submit"));
    expect(m.mutate.mock.calls[0]?.[0]).not.toHaveProperty("customerId");
    expect(m.mutate.mock.calls[0]?.[0]).toMatchObject({
      customerName: "Walk-in",
    });
  });
});
