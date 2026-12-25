import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestsTab } from "./requests-tab";

type Props = ComponentProps<typeof RequestsTab>;

const m = vi.hoisted(() => ({
  moves: false,
  cancel: vi.fn(),
  deliver: vi.fn(),
  bins: [] as { id: string; onHand: string | null }[],
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  default: () => ({ user: { id: "mia" } }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canMoveStock: () => m.moves,
    canReportWorkOrders: () => true,
  }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => true }),
}));
vi.mock("./explain-posting", () => ({ useExplainPosting: () => () => "" }));
const request = (id: string, requestedBy: string) => ({
  id,
  number: `MR-${id}`,
  status: "open",
  siteId: "site",
  toBinId: "line",
  quantity: "2.000000",
  requestedBy,
  requestedAt: new Date().toISOString(),
  item: {
    id: "i",
    number: "S-1",
    name: "Pump",
    unit: "EA",
    tracking: "quantity",
  },
});
vi.mock("@/hooks/queries/inventory/use-stock-options", () => ({
  useStockBinOptions: () => ({ data: { bins: m.bins } }),
}));
vi.mock("@/components/inventory/pickers", () => ({
  BinPicker: ({ id, value }: { id: string; value: string | null }) => (
    <input id={id} readOnly value={value ?? ""} />
  ),
  QuantityInput: ({ id, value }: { id: string; value: string }) => (
    <input id={id} readOnly value={value} />
  ),
}));
vi.mock("@/hooks/queries/production/use-extras", () => ({
  useMaterialRequests: () => ({
    data: { requests: [request("1", "mia"), request("2", "ben")] },
  }),
}));
vi.mock("@/hooks/mutations/production/use-extras-mutations", () => ({
  useCancelMaterialRequest: () => ({ mutate: m.cancel, isPending: false }),
  useDeliverMaterialRequest: () => ({ mutate: m.deliver, isPending: false }),
}));

const cancels = () =>
  screen.queryAllByRole("button", { name: "production:requests.cancel" });

beforeEach(() => {
  vi.clearAllMocks();
  m.moves = false;
});
afterEach(cleanup);

describe("cancelling a material request", () => {
  it("is offered to who asked, and to the warehouse for all", () => {
    render(<RequestsTab {...({ workspaceId: "w1" } as Props)} />);
    expect(cancels()).toHaveLength(1);
    cleanup();
    m.moves = true;
    render(<RequestsTab {...({ workspaceId: "w1" } as Props)} />);
    expect(cancels()).toHaveLength(2);
  });

  it("asks first", () => {
    render(<RequestsTab {...({ workspaceId: "w1" } as Props)} />);
    fireEvent.click(cancels()[0] as HTMLElement);
    expect(m.cancel).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "production:requests.cancelAction",
      }),
    );
    expect(m.cancel.mock.calls[0]?.[0]).toEqual({
      requestId: "1",
      reason: null,
    });
  });
});

describe("delivering a material request", () => {
  const open = (bins: typeof m.bins) => {
    m.moves = true;
    m.bins = bins;
    render(<RequestsTab {...({ workspaceId: "w1" } as Props)} />);
    fireEvent.click(
      screen.getAllByRole("button", {
        name: "production:requests.deliver",
      })[0] as HTMLElement,
    );
    return within(screen.getByRole("dialog"));
  };

  it("opens on what was asked for, from the one place that has it", () => {
    const dialog = open([
      { id: "line", onHand: "5" },
      { id: "shelf", onHand: "40" },
      { id: "empty", onHand: "0" },
    ]);
    fireEvent.click(
      dialog.getByRole("button", { name: "production:requests.deliver" }),
    );
    expect(m.deliver.mock.calls[0]?.[0]).toMatchObject({
      fromBinId: "shelf",
      toBinId: "line",
      quantity: "2",
    });
  });

  it("asks where from when several places have it", () => {
    const dialog = open([
      { id: "a", onHand: "5" },
      { id: "b", onHand: "40" },
    ]);
    const deliver = dialog.getByRole("button", {
      name: "production:requests.deliver",
    });
    expect((deliver as HTMLButtonElement).disabled).toBe(true);
  });
});
