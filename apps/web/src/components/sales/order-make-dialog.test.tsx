import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SalesOrder, SalesOrderLine } from "@/fetchers/sales/orders";
import { SalesOrderMakeDialog } from "./order-make-dialog";

const m = vi.hoisted(() => ({
  production: undefined as
    | { defaultProject: { id: string } | null }
    | undefined,
}));

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("@/components/inventory/pickers", () => ({
  QuantityInput: () => null,
}));
vi.mock("@/components/app-record/preflight-dialog", () => ({
  PreflightDialog: () => null,
}));
vi.mock("@/components/customers/customer-ui", () => ({
  useAskedSave: () => ({ save: vi.fn(), dialogProps: {} }),
}));
vi.mock("./order-ui", () => ({
  lineName: () => "Bracket",
  useSalesOrderError: () => String,
  useSalesOrderProblem: () => String,
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [{ id: "p1", name: "Shop floor" }] }),
}));
vi.mock("@/hooks/queries/task-template/use-task-templates", () => ({
  useTaskTemplates: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/production/use-work-orders", () => ({
  useProductionSettings: () => ({ data: m.production }),
}));
vi.mock("@/hooks/queries/sales/use-sales-setup", () => ({
  useSalesSettings: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canCreateWorkOrders: () => true,
    canCreateTasks: () => true,
    canReadPurchaseOrders: () => true,
  }),
}));

const show = () =>
  render(
    <SalesOrderMakeDialog
      workspaceId="w"
      order={{ productionOn: true, purchasingOn: false } as SalesOrder}
      line={
        {
          id: "l1",
          item: { id: "i1" },
          work: [],
          toShipQuantity: "5",
        } as unknown as SalesOrderLine
      }
      make={{ isPending: false, mutateAsync: vi.fn() } as never}
      open
      onOpenChange={() => {}}
    />,
  );
const submit = () =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: "sales:orders.make.submit",
  });

afterEach(cleanup);

describe("the project of the work", () => {
  it("asks for one when the settings have none", () => {
    m.production = { defaultProject: null };
    show();
    expect(
      screen.getByText("production:orders.create.chooseProject"),
    ).toBeTruthy();
    expect(screen.queryByText("sales:orders.make.usualProject")).toBeNull();
    expect(submit().disabled).toBe(true);
  });

  it("offers the usual one when it is set, or not known", () => {
    for (const production of [{ defaultProject: { id: "p1" } }, undefined]) {
      m.production = production;
      show();
      expect(screen.getByText("sales:orders.make.usualProject")).toBeTruthy();
      expect(submit().disabled).toBe(false);
      cleanup();
    }
  });
});
