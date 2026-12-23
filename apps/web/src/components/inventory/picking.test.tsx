import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StockDocument } from "@/fetchers/inventory/documents";
import type { PickingListSummary } from "@/fetchers/inventory/picking";
import { PickingSummary, PickLineMarks } from "./picking-parts";
import { PickingTab } from "./picking-tab";

const m = vi.hoisted(() => ({
  can: { canMoveStock: true, canReadWorkOrders: true } as Record<
    string,
    boolean
  >,
  listPickingLists: vi.fn(),
  setPickingLine: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children?: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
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
  useWorkspacePermission: () =>
    new Proxy({}, { get: (_, key: string) => () => m.can[key] ?? false }),
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/people/person-picker", () => ({
  MemberPicker: () => <div data-testid="member-picker" />,
}));
vi.mock("./list-parts", () => ({ SiteFilter: () => null }));
vi.mock("@/fetchers/inventory/picking", async (original) => ({
  ...(await original<object>()),
  listPickingLists: m.listPickingLists,
  setPickingLine: m.setPickingLine,
}));

function renderWith(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

const list = (patch: Partial<PickingListSummary>): PickingListSummary => ({
  id: "d1",
  number: "TR-00001",
  status: "draft",
  state: "to_pick",
  site: { id: "s1", code: "MAIN", name: "Main" },
  assignee: null,
  task: { id: "t1", key: "OPS-1", title: "Assemble frame" },
  workOrder: null,
  lines: 3,
  toPick: 3,
  picked: 0,
  short: 0,
  noStock: 0,
  createdAt: "2026-12-22T10:00:00.000Z",
  updatedAt: "2026-12-22T10:00:00.000Z",
  ...patch,
});

const document = (patch: Partial<StockDocument> = {}) =>
  ({
    id: "d1",
    number: "TR-00001",
    status: "in_transit",
    purpose: "picking",
    picking: {
      assignee: { id: "u1", name: "Ana" },
      workOrder: { id: "w1", number: "WO-00007" },
      toPick: 1,
      picked: 1,
      short: 1,
      noStock: 0,
    },
    lines: [],
    ...patch,
  }) as unknown as StockDocument;

afterEach(() => {
  cleanup();
  m.listPickingLists.mockReset();
  m.setPickingLine.mockReset();
  m.can.canMoveStock = true;
});

describe("PickingTab", () => {
  it("puts open lists in their columns", async () => {
    m.listPickingLists.mockResolvedValue({
      lists: [
        list({}),
        list({
          id: "d2",
          number: "TR-00002",
          state: "picking",
          status: "in_transit",
          toPick: 0,
          picked: 2,
          noStock: 1,
          assignee: { id: "u1", name: "Ana" },
        }),
      ],
      more: false,
    });
    renderWith(
      <PickingTab workspaceId="ws" search={{}} onSearchChange={vi.fn()} />,
    );
    expect(await screen.findByText("TR-00001")).toBeTruthy();
    const picking = screen.getByRole("region", {
      name: "inventory:picking.columns.picking",
    });
    expect(picking.textContent).toContain("TR-00002");
    expect(picking.textContent).toContain("inventory:picking.readyToFinish");
    expect(picking.textContent).toContain("inventory:picking.noStockCount");
    expect(m.listPickingLists).toHaveBeenCalledWith("ws", { state: "open" });
  });

  it("asks for finished lists and mine", async () => {
    m.listPickingLists.mockResolvedValue({ lists: [], more: false });
    renderWith(
      <PickingTab
        workspaceId="ws"
        search={{ status: "done", userId: "me" }}
        onSearchChange={vi.fn()}
      />,
    );
    expect(
      await screen.findByText("inventory:picking.noMatchTitle"),
    ).toBeTruthy();
    expect(m.listPickingLists).toHaveBeenCalledWith("ws", {
      state: "done",
      assignee: "me",
    });
  });
});

describe("picking on the document", () => {
  it("shows the picker, the counts and the work order", () => {
    renderWith(<PickingSummary workspaceId="ws" document={document()} />);
    expect(screen.getByTestId("member-picker")).toBeTruthy();
    expect(screen.getByText(/inventory:picking\.shortCount/)).toBeTruthy();
    expect(screen.getByText(/WO-00007/)).toBeTruthy();
  });

  it("offers not found on an open line, nothing without stock:move", () => {
    const line = {
      id: "l1",
      moved: false,
      pickState: "to_pick",
    } as unknown as StockDocument["lines"][number];
    const view = renderWith(
      <PickLineMarks workspaceId="ws" document={document()} line={line} />,
    );
    expect(screen.getByText("inventory:picking.notFound")).toBeTruthy();
    view.unmount();
    m.can.canMoveStock = false;
    renderWith(
      <PickLineMarks
        workspaceId="ws"
        document={document()}
        line={{ ...line, pickState: "no_stock" }}
      />,
    );
    expect(screen.getByText("inventory:picking.state.no_stock")).toBeTruthy();
    expect(screen.queryByText("inventory:picking.clearMark")).toBeNull();
  });
});
