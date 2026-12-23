import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MaintenancePartList } from "@/fetchers/maintenance/parts";
import { SparePartsSection } from "./spare-parts-section";

// Bringing spare parts back: with several batches or serial numbers out,
// some of them can only come back when the person says which.

const m = vi.hoisted(() => ({
  listMaintenanceParts: vi.fn(),
  returnMaintenancePart: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/fetchers/maintenance/parts", async (original) => ({
  ...(await original<typeof import("@/fetchers/maintenance/parts")>()),
  listMaintenanceParts: m.listMaintenanceParts,
  returnMaintenancePart: m.returnMaintenancePart,
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("@/components/inventory/pickers", async (original) => ({
  ...(await original<typeof import("@/components/inventory/pickers")>()),
  BinPicker: () => null,
  SitePicker: () => null,
}));
vi.mock("@/components/item-method/item-picker", () => ({
  ItemPicker: () => null,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canReadStock: () => true }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

type Part = MaintenancePartList["parts"][number];
const part = (
  tracking: Part["item"]["tracking"],
  issuedLots: Part["issuedLots"],
): Part => ({
  id: "p1",
  item: {
    id: "i1",
    number: "PUMP",
    revision: "",
    name: "Pump",
    unitCode: "ea",
    unitDecimals: 0,
    tracking,
  },
  quantity: "3",
  issuedQuantity: "3",
  issuedLots,
  reservedQuantity: "0",
  site: null,
  bin: null,
  note: null,
  stocked: true,
  unitCost: null,
});

async function bringBack(one: Part, quantity?: string) {
  m.listMaintenanceParts.mockResolvedValue({
    parts: [one],
    documents: [],
    issuedValue: null,
    currency: null,
    canEdit: true,
    canIssue: true,
    open: true,
  } satisfies MaintenancePartList);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SparePartsSection
        workspaceId="ws1"
        owner={{ kind: "order", id: "o1" }}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: /maintenance:spareParts.actionsFor/,
    }),
  );
  fireEvent.click(
    await screen.findByRole("menuitem", {
      name: "maintenance:spareParts.bringBack",
    }),
  );
  await screen.findByRole("dialog");
  if (quantity) {
    fireEvent.change(screen.getByLabelText("maintenance:spareParts.quantity"), {
      target: { value: quantity },
    });
  }
}
const submit = () =>
  screen.getByRole("button", { name: "maintenance:spareParts.bringBack" });
const sent = async () => {
  await waitFor(() => expect(m.returnMaintenancePart).toHaveBeenCalled());
  return m.returnMaintenancePart.mock.calls[0]?.[2];
};

beforeEach(() => {
  m.returnMaintenancePart.mockResolvedValue({ documentId: "d", number: "1" });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const serials = ["P1", "P2", "P3"].map((number) => ({
  id: `lot-${number}`,
  number,
  quantity: "1",
}));

describe("bringing spare parts back", () => {
  it("asks which serial numbers come back, and sends them", async () => {
    await bringBack(part("serial", serials), "1");
    expect(submit()).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "P2" }));
    await waitFor(() => expect(submit()).toBeEnabled());
    fireEvent.click(submit());
    expect(await sent()).toMatchObject({
      quantity: "1",
      lots: [{ lotId: "lot-P2", quantity: "1" }],
    });
  });

  it("asks nothing when all of it comes back", async () => {
    await bringBack(part("serial", serials));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(submit());
    expect(await sent()).not.toHaveProperty("lots");
  });

  it("names the only batch by itself", async () => {
    await bringBack(
      part("batch", [{ id: "lot-B", number: "B", quantity: "3" }]),
      "2",
    );
    fireEvent.click(submit());
    expect(await sent()).toMatchObject({
      quantity: "2",
      lots: [{ lotId: "lot-B", quantity: "2" }],
    });
  });
});
