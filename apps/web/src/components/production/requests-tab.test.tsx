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

const m = vi.hoisted(() => ({ moves: false, cancel: vi.fn() }));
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
  quantity: "2",
  requestedBy,
  requestedAt: new Date().toISOString(),
  item: {
    id: "i",
    number: "S-1",
    name: "Pump",
    unit: "EA",
    tracking: "serial",
  },
});
vi.mock("@/hooks/queries/production/use-extras", () => ({
  useMaterialRequests: () => ({
    data: { requests: [request("1", "mia"), request("2", "ben")] },
  }),
}));
vi.mock("@/hooks/mutations/production/use-extras-mutations", () => ({
  useCancelMaterialRequest: () => ({ mutate: m.cancel, isPending: false }),
  useDeliverMaterialRequest: () => ({ mutate: vi.fn(), isPending: false }),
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
