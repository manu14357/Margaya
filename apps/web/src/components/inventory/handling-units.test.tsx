import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  HandlingUnit,
  HandlingUnitSummary,
} from "@/fetchers/inventory/handling-units";
import { NestDialog, ShipmentUnits } from "./handling-unit-dialogs";
import { HandlingUnitNumbering } from "./handling-unit-settings";

const m = vi.hoisted(() => ({
  mayMove: true,
  toast: { success: vi.fn(), error: vi.fn() },
  listHandlingUnits: vi.fn(),
  listUnitsForShipment: vi.fn(),
  setHandlingUnitShipment: vi.fn(),
  getHandlingUnitSettings: vi.fn(),
  updateHandlingUnitSettings: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canMoveStock: () => m.mayMove }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/inventory/handling-units", () => m);

const unit = (id: string): HandlingUnitSummary =>
  ({
    id,
    number: `00000000000000000${id}`,
    kind: "box",
    status: "closed",
    siteName: "Main",
    binCode: "DOCK",
    lineCount: 1,
    childCount: 0,
    parentNumber: null,
  }) as HandlingUnitSummary;

const show = (children: ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {children}
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  m.mayMove = true;
});

const shipment = (status: string) => (
  <ShipmentUnits workspaceId="w" documentId="d" siteId="s" status={status} />
);

describe("ShipmentUnits", () => {
  it("stays out of the way until someone adds a unit", async () => {
    m.listHandlingUnits.mockResolvedValue({ units: [], hasMore: false });
    m.listUnitsForShipment.mockResolvedValue({
      units: [unit("1")],
      hasMore: false,
    });
    m.setHandlingUnitShipment.mockResolvedValue({});
    show(shipment("draft"));
    const add = await screen.findByRole("button", {
      name: "inventory:units.addToShipment",
    });
    expect(screen.queryByText("inventory:units.onShipment")).toBeNull();
    fireEvent.click(add);
    fireEvent.click(
      await screen.findByRole("button", { name: "inventory:units.add" }),
    );
    await waitFor(() =>
      expect(m.setHandlingUnitShipment).toHaveBeenCalledWith("w", "1", "d"),
    );
  });

  it("shows nothing to people who can't move stock, or the units only", async () => {
    m.mayMove = false;
    m.listHandlingUnits.mockResolvedValue({ units: [], hasMore: false });
    const { container } = show(shipment("draft"));
    await waitFor(() => expect(m.listHandlingUnits).toHaveBeenCalled());
    await waitFor(() => expect(container.textContent).toBe(""));
    cleanup();
    m.listHandlingUnits.mockResolvedValue({
      units: [unit("1")],
      hasMore: false,
    });
    show(shipment("draft"));
    expect(await screen.findByText(unit("1").number)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("loads the next page of the shipment's units and of the free ones", async () => {
    const paged = (first: string, second: string) =>
      vi.fn(async (_: string, query: { offset: string }) =>
        query.offset === "0"
          ? { units: [unit(first)], hasMore: true }
          : { units: [unit(second)], hasMore: false },
      );
    m.listHandlingUnits.mockImplementation(paged("1", "2"));
    m.listUnitsForShipment.mockImplementation(paged("3", "4"));
    show(shipment("draft"));
    await screen.findByText(unit("1").number);
    fireEvent.click(
      screen.getByRole("button", { name: "inventory:stock.more" }),
    );
    expect(await screen.findByText(unit("2").number)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "inventory:stock.more" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "inventory:units.addToShipment" }),
    );
    await screen.findByText(unit("3").number);
    fireEvent.click(
      screen.getByRole("button", { name: "inventory:stock.more" }),
    );
    expect(await screen.findByText(unit("4").number)).toBeTruthy();
    expect(m.listUnitsForShipment).toHaveBeenLastCalledWith("w", {
      siteId: "s",
      limit: "50",
      offset: "50",
    });
  });

  it("keeps units on a posted shipment", async () => {
    m.listHandlingUnits.mockResolvedValue({
      units: [unit("1")],
      hasMore: false,
    });
    show(shipment("posted"));
    await screen.findByText(unit("1").number);
    expect(screen.queryByRole("button", { name: /units\.takeOff/ })).toBeNull();
  });
});

describe("NestDialog", () => {
  it("asks for the units this one fits in, with the next page", async () => {
    m.listHandlingUnits.mockResolvedValue({
      units: [unit("2")],
      hasMore: true,
    });
    show(
      <NestDialog
        workspaceId="w"
        unit={{ ...unit("1"), siteId: "s", binId: "b" } as HandlingUnit}
        open
        onOpenChange={() => {}}
      />,
    );
    expect(
      await screen.findByRole("button", { name: "inventory:stock.more" }),
    ).toBeTruthy();
    expect(m.listHandlingUnits).toHaveBeenCalledWith("w", {
      outerFor: "1",
      limit: "50",
      offset: "0",
    });
  });
});

describe("HandlingUnitNumbering", () => {
  it("saves a good prefix and puts a bad one back", async () => {
    m.getHandlingUnitSettings.mockResolvedValue({
      companyPrefix: "0614141",
      nextSerial: 1,
    });
    m.updateHandlingUnitSettings.mockResolvedValue({});
    show(<HandlingUnitNumbering workspaceId="w" />);
    const input = (await screen.findByLabelText(
      "inventory:units.settings.prefix",
    )) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe("0614141"));
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.blur(input);
    expect(m.toast.error).toHaveBeenCalled();
    expect(input.value).toBe("0614141");
    expect(m.updateHandlingUnitSettings).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "061414a123" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(m.updateHandlingUnitSettings).toHaveBeenCalledWith(
        "w",
        "061414123",
      ),
    );
  });
});
