import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReturnDetail, ReturnLine } from "@/fetchers/service/returns";
import { ReturnReceiveDialog } from "./return-receive-dialog";
import { DecideLineDialog } from "./return-step-dialogs";

// With Inventory on, goods that go into or out of stock need the stock
// rights the API asks for (service-return/index.ts): a choice the API would
// refuse is never offered.

const m = vi.hoisted(() => ({ can: {} as Record<string, boolean> }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy({}, { get: (_, key: string) => () => m.can[key] ?? false }),
}));
vi.mock("@/components/version-display", () => ({ APP_VERSION: "1.0.0" }));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/queries/inventory/use-documents", () => ({
  useStockReasons: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [] }),
}));
vi.mock("./repair-project", () => ({
  useRepairProject: () => ({ ready: true, input: {}, field: null }),
}));
vi.mock("@/components/purchasing/quote-forms", async (original) => ({
  ...(await original<object>()),
  FormDialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div>{children}</div> : null,
}));
vi.mock("@/components/maintenance/maintenance-common", async (original) => ({
  ...(await original<object>()),
  OptionSelect: ({ options }: { options: { label: string }[] }) => (
    <ul>
      {options.map(({ label }) => (
        <li key={label}>{label}</li>
      ))}
    </ul>
  ),
}));
vi.mock("@/components/inventory/pickers", async (original) => ({
  ...(await original<object>()),
  BinPicker: () => null,
  QuantityInput: () => null,
}));

const line = (patch: Partial<ReturnLine> = {}): ReturnLine => ({
  id: "l1",
  description: "Dosing pump",
  serialNumber: "SN-1",
  quantity: "1",
  receivedQuantity: "0",
  reason: "Leaks",
  item: null,
  unit: null,
  disposition: null,
  dispositionNote: null,
  job: null,
  creditNote: null,
  replacementOrder: null,
  onHold: "0",
  allowedActions: ["decide"],
  goodsChoices: [],
  ...patch,
});
const returned = (inventoryOn: boolean, lines = [line()]) =>
  ({ id: "r1", inventoryOn, site: null, lines }) as unknown as ReturnDetail;
const mutation = { mutateAsync: vi.fn(), isPending: false } as never;

beforeEach(() => {
  m.can = {};
});
afterEach(cleanup);

const offered = (prefix: string) =>
  screen
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "")
    .filter((text) => text.startsWith(prefix));

describe("deciding on a returned line", () => {
  const decide = (inventoryOn: boolean) =>
    render(
      <DecideLineDialog
        workspaceId="w"
        row={returned(inventoryOn)}
        line={line()}
        decide={mutation}
        onClose={vi.fn()}
      />,
    );

  it("leaves out scrap without stock:adjust, and stock answers without stock:move", () => {
    m.can = { canCreateServiceJobs: true, canMoveStock: true };
    decide(true);
    const moving = offered("service:returns.disposition.");
    expect(moving).toContain("service:returns.disposition.repair");
    expect(moving).toContain("service:returns.disposition.restock");
    expect(moving).not.toContain("service:returns.disposition.scrap");
    cleanup();

    m.can = { canCreateServiceJobs: true, canAdjustStock: true };
    decide(true);
    expect(offered("service:returns.disposition.")).toEqual([
      "service:returns.disposition.repair",
      "service:returns.disposition.scrap",
    ]);
  });

  it("offers every answer but repair while Inventory is off", () => {
    decide(false);
    const all = offered("service:returns.disposition.");
    expect(all).not.toContain("service:returns.disposition.repair");
    expect(all).toContain("service:returns.disposition.scrap");
    expect(all).toContain("service:returns.disposition.restock");
  });
});

describe("receiving a return", () => {
  const receive = (inventoryOn: boolean) =>
    render(
      <ReturnReceiveDialog
        workspaceId="w"
        row={returned(inventoryOn)}
        receive={mutation}
        open
        onOpenChange={vi.fn()}
      />,
    );

  it("offers to hold goods only with stock:move while Inventory is on", () => {
    m.can = { canCreateServiceJobs: true };
    receive(true);
    expect(screen.queryByText("service:returns.receive.hold")).toBeNull();
    cleanup();

    m.can = { canCreateServiceJobs: true, canMoveStock: true };
    receive(true);
    expect(screen.getByText("service:returns.receive.hold")).toBeTruthy();
    expect(screen.getByText("service:returns.receive.repair")).toBeTruthy();
  });

  it("offers holding to anyone while Inventory is off", () => {
    m.can = { canCreateServiceJobs: true };
    receive(false);
    expect(screen.getByText("service:returns.receive.hold")).toBeTruthy();
  });
});
