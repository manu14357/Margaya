import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnitTraveler } from "@/fetchers/production/floor";
import { UnitPage } from "./unit-page";

// A finished unit's label, opened at someone's own computer: scrap it or turn
// it into another item, only with stock:adjust and never on a shared device.

const m = vi.hoisted(() => ({
  traveler: null as unknown,
  onDevice: false,
  adjust: true,
  updateOrders: true,
  inventory: true,
}));

vi.mock("@/hooks/queries/production/use-floor", () => ({
  floorKeys: {
    unit: (workspaceId: string, lotId: string) => [
      "production",
      workspaceId,
      "floor",
      "unit",
      lotId,
    ],
  },
  useUnitTraveler: () => ({ data: m.traveler, isError: false, error: null }),
}));
vi.mock("@/lib/shared-device", () => ({
  useSharedDeviceMode: () => m.onDevice,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canAdjustStock: () => m.adjust,
    canUpdateWorkOrders: () => m.updateOrders,
  }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => key !== "inventory" || m.inventory,
  }),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/common/header/top-bar-back", () => ({
  TopBarBack: () => null,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/printing/print-label-button", () => ({
  PrintLabelButton: () => null,
}));
vi.mock("./floor-page", () => ({ FloorScan: () => null }));
vi.mock("@/components/inventory/stock-dialogs", () => ({
  AdjustStockDialog: ({
    open,
    defaults,
  }: {
    open: boolean;
    defaults?: Record<string, string | null | undefined>;
  }) =>
    open ? (
      <p>
        adjust {defaults?.itemId} {defaults?.lotId} at {defaults?.siteId}{" "}
        {defaults?.binId} {defaults?.quantity}
      </p>
    ) : null,
}));
vi.mock("@/components/lots/convert-unit-dialog", () => ({
  ConvertUnitDialog: ({
    open,
    lot,
  }: {
    open: boolean;
    lot: { number: string };
  }) => (open ? <p>convert {lot.number}</p> : null),
}));
vi.mock("@/components/lots/lot-status", () => ({
  LotStatusBadge: ({ status }: { status: string }) => <p>badge {status}</p>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

function traveler(values: Partial<UnitTraveler> = {}): UnitTraveler {
  return {
    lot: {
      id: "lot1",
      number: "SN-7",
      kind: "serial",
      status: "available",
      quantity: "1",
    },
    unitStatus: "completed",
    inStock: true,
    stockPlace: { siteId: "s1", binId: "b1" },
    position: 1,
    unitCount: 1,
    order: {
      id: "o1",
      number: "WO-1",
      status: "completed",
      dueDate: null,
      customerName: null,
    },
    item: {
      id: "item1",
      number: "IT-1",
      revision: "",
      name: "Frame",
      unit: "EA",
    },
    operations: [],
    nextOperationId: null,
    history: [],
    parts: [],
    builtInto: [],
    ...values,
  } as UnitTraveler;
}

function show() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <UnitPage workspaceId="ws1" lotId="lot1" search={{}} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  m.traveler = traveler();
  m.onDevice = false;
  m.adjust = true;
  m.updateOrders = true;
  m.inventory = true;
});
afterEach(cleanup);

describe("the unit it went into", () => {
  it("links each unit this one was built into", () => {
    m.traveler = traveler({
      inStock: false,
      builtInto: [
        {
          lotId: "lot9",
          number: "SN-90",
          item: { number: "IT-9", name: "Pump" },
        },
      ],
    });
    show();
    expect(
      screen.getByText("production:floor.unit.builtInto"),
    ).toBeInTheDocument();
    expect(screen.getByText("SN-90").closest("a")).not.toBeNull();
    expect(screen.getByText("Pump · IT-9")).toBeInTheDocument();
  });

  it("no longer calls a unit available once it is built in or left stock", () => {
    let view = show();
    expect(screen.getByText("badge available")).toBeInTheDocument();
    view.unmount();
    const into = {
      lotId: "lot9",
      number: "SN-90",
      item: { number: "IT-9", name: "Pump" },
    };
    for (const values of [
      { inStock: false },
      // The operator isn't told about stock, but sees where it went.
      { inStock: null, builtInto: [into] },
    ]) {
      m.traveler = traveler(values);
      view = show();
      expect(screen.queryByText("badge available")).toBeNull();
      view.unmount();
    }
  });
});

describe("a finished unit in stock", () => {
  it("scraps it or turns it into another item", () => {
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "production:floor.unit.scrap" }),
    );
    expect(
      screen.getByText("adjust item1 lot1 at s1 b1 1"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "production:floor.unit.convert" }),
    );
    expect(screen.getByText("convert SN-7")).toBeInTheDocument();
  });

  it("only turns a serial unit into another item, and only with work_order:update", () => {
    m.traveler = traveler({
      lot: {
        id: "lot1",
        number: "B-1",
        kind: "batch",
        status: "available",
        quantity: "10",
      },
    });
    const { unmount } = show();
    expect(
      screen.getByRole("button", { name: "production:floor.unit.scrap" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "production:floor.unit.convert" }),
    ).toBeNull();
    unmount();
    m.traveler = traveler();
    m.updateOrders = false;
    show();
    expect(
      screen.queryByRole("button", { name: "production:floor.unit.convert" }),
    ).toBeNull();
  });

  it("offers nothing without stock:adjust, on a device, with Inventory off or out of stock", () => {
    const none = () =>
      expect(screen.queryByText("production:floor.unit.stock")).toBeNull();
    m.adjust = false;
    let view = show();
    none();
    view.unmount();
    m.adjust = true;
    m.onDevice = true;
    view = show();
    none();
    view.unmount();
    m.onDevice = false;
    m.inventory = false;
    view = show();
    none();
    view.unmount();
    m.inventory = true;
    m.traveler = traveler({ inStock: null });
    view = show();
    none();
    view.unmount();
  });

  it("says a finished unit is gone, and offers nothing, once it left stock", () => {
    m.traveler = traveler({ inStock: false, stockPlace: null });
    show();
    expect(screen.getByText("lots:page.stock.none")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "production:floor.unit.scrap" }),
    ).toBeNull();
  });
});
