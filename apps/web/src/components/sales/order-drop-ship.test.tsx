import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SalesOrderDropShips } from "@/fetchers/drop-ship";
import type { SalesOrder } from "@/fetchers/sales/orders";
import { SalesOrderDropShipSection } from "./order-drop-ship";

const m = vi.hoisted(() => ({
  data: null as unknown,
  create: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: vi.fn() },
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
}));
vi.mock("@/hooks/queries/use-drop-ships", () => ({
  useSalesOrderDropShips: () => ({ data: m.data }),
  useCreateDropShip: () => ({ mutate: m.create, isPending: false }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => true }),
}));
vi.mock("@/components/purchasing/supplier-picker", () => ({
  SupplierPicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange("sup1")}>
      pick supplier
    </button>
  ),
}));

const order = (quantity: string, shippedQuantity: string) =>
  ({
    id: "so1",
    customer: { name: "Acme" },
    allowedActions: ["ship"],
    lines: [
      {
        id: "l1",
        kind: "item",
        description: "Oil",
        item: {
          id: "i1",
          number: "OIL",
          name: "Oil",
          tracking: "none",
          unitCode: "L",
        },
        quantity,
        shippedQuantity,
        closedShortAt: null,
      },
    ],
  }) as unknown as SalesOrder;

const answer = (lines: SalesOrderDropShips["lines"], mayRead = true) => {
  m.data = { lines, canCreate: true, canReadPurchaseOrders: mayRead };
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ship from supplier", () => {
  it("fills in the exact quantity left, and sends it", async () => {
    answer([]);
    render(
      <SalesOrderDropShipSection
        workspaceId="w1"
        order={order("0.3", "0.1")}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "sales:orders.dropShip.action" }),
    );
    fireEvent.click(await screen.findByText("pick supplier"));
    fireEvent.click(
      screen.getByRole("button", { name: "sales:orders.dropShip.submit" }),
    );
    await waitFor(() => expect(m.create).toHaveBeenCalled());
    expect(m.create.mock.calls[0]?.[0]).toEqual({
      supplierId: "sup1",
      lines: [{ lineId: "l1", quantity: "0.2" }],
    });
  });

  it("offers nothing once drop shipments cover the rest", () => {
    const rest = (outstanding: string) => ({
      salesLineId: "l1",
      orderId: "po1",
      orderNumber: "PO-1",
      orderStatus: "released",
      outstanding,
    });
    answer([rest("0.1"), rest("0.2")]);
    render(
      <SalesOrderDropShipSection workspaceId="w1" order={order("0.3", "0")} />,
    );
    expect(screen.getAllByText("PO-1")).toHaveLength(2);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says a purchase order is hidden instead of naming it", () => {
    answer(
      [
        {
          salesLineId: "l1",
          orderId: null,
          orderNumber: null,
          orderStatus: null,
          outstanding: "0.3",
        },
      ],
      false,
    );
    render(
      <SalesOrderDropShipSection workspaceId="w1" order={order("0.3", "0")} />,
    );
    expect(screen.getByText("sales:orders.dropShip.orderHidden")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
