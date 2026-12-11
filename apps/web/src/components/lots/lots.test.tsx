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
import type { LotDetail, LotSummary } from "@/fetchers/lots/lots";
import type { Recall, TracedLots } from "@/fetchers/lots/recalls";
import { lotChanges } from "./lot-dialogs";
import { LotPage } from "./lot-page";
import { LotListTab } from "./lots-tab";
import { RecallPage } from "./recall-page";
import { RecallsTab } from "./recalls-tab";
import { LotTraceView, viaOf } from "./trace";

// The Lots screens over a pretend API: what they ask for, what they offer
// to whom, and what they send.

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  navigate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  lots: {
    listLots: vi.fn(),
    getLot: vi.fn(),
    updateLot: vi.fn(),
    holdLot: vi.fn(),
    releaseLotHold: vi.fn(),
    rejectLot: vi.fn(),
    acceptLot: vi.fn(),
    splitLot: vi.fn(),
    mergeLots: vi.fn(),
    exportLots: vi.fn(),
  },
  recalls: {
    traceLot: vi.fn(),
    exportTrace: vi.fn(),
    previewRecall: vi.fn(),
    openRecall: vi.fn(),
    listRecalls: vi.fn(),
    getRecall: vi.fn(),
    updateRecall: vi.fn(),
    lookAgain: vi.fn(),
    holdRecallLots: vi.fn(),
    closeRecall: vi.fn(),
    reopenRecall: vi.fn(),
    exportRecall: vi.fn(),
  },
}));

vi.mock("@/fetchers/lots/lots", () => m.lots);
vi.mock("@/fetchers/lots/recalls", () => m.recalls);
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({ children }: { children?: ReactNode }) => <a href="#x">{children}</a>,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy(
      { isCheckingPermissions: false },
      {
        get: (target, key: string) =>
          key in target ? target[key as keyof typeof target] : () => m.can[key],
      },
    ),
}));
vi.mock("@/components/common/layout", () => {
  const Layout = ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  );
  Layout.TopBar = () => null;
  Layout.Content = ({ children }: { children: ReactNode }) => children;
  return { default: Layout };
});
vi.mock("@/components/common/header/top-bar-back", () => ({
  TopBarBack: () => null,
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
// The page frame, flat: every action is a button.
vi.mock("@/components/record-page/record-page-shell", () => ({
  RecordPrimaryAction: ({
    label,
    onClick,
  }: {
    label: string;
    onClick: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  RecordPageShell: ({
    title,
    number,
    status,
    banner,
    primaryAction,
    moreActions,
    children,
  }: {
    title: string;
    number: string;
    status: ReactNode;
    banner?: ReactNode;
    primaryAction: ReactNode;
    moreActions: { id: string; label: string; onSelect: () => void }[];
    children: ReactNode;
  }) => (
    <main>
      <h1>
        {title} {number}
      </h1>
      {status}
      {banner}
      {primaryAction}
      {moreActions.map((action) => (
        <button key={action.id} type="button" onClick={action.onSelect}>
          {action.label}
        </button>
      ))}
      {children}
    </main>
  ),
}));
vi.mock("@/components/app-record/record-history", () => ({
  default: () => <p>history</p>,
}));
vi.mock("@/components/app-record/record-favorite-button", () => ({
  default: () => null,
}));
vi.mock("@/components/app-record/record-tasks-panel", () => ({
  default: () => null,
}));
vi.mock("@/components/record-page/record-comments", () => ({
  RecordComments: () => null,
}));
vi.mock("@/components/record-page/record-files", () => ({
  RecordFiles: () => null,
}));
vi.mock("@/components/inventory/pickers", () => ({
  StockItemPicker: () => null,
  QuantityInput: () => null,
  stockItemCode: (item: { number: string }) => item.number,
}));
vi.mock("@/components/inventory/adjust-stock-dialog", () => ({
  AdjustStockDialog: () => null,
}));
vi.mock("@/hooks/queries/lot/use-lot-settings", () => ({
  useLotSettings: () => ({ data: { recallProject: null } }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [{ id: "s1", code: "MAIN", name: "Main" }] }),
}));
vi.mock("./lot-labels", () => ({ LotLabelsDialog: () => null }));

const item = {
  id: "i1",
  number: "STEEL",
  revision: "",
  name: "Steel bar",
  unitCode: "EA",
};
const lot = (over: Partial<LotSummary> = {}): LotSummary => ({
  id: "l1",
  number: "HEAT-1",
  kind: "batch",
  status: "available",
  item,
  expiresOn: "2027-03-01",
  expiry: null,
  manufacturedOn: null,
  supplierLot: "SUP-7",
  supplierName: "Acme",
  createdAt: "2026-12-01T08:00:00.000Z",
  onHand: "10",
  available: "10",
  places: 1,
  ...over,
});
const detail = (over: Partial<LotDetail> = {}): LotDetail => ({
  ...lot(),
  notes: null,
  createdBy: "Ann",
  expiredPolicy: "warn",
  properties: [
    {
      id: "p1",
      label: "Grade",
      type: "text",
      options: [],
      required: false,
      value: "S235",
    },
  ],
  stock: [
    {
      site: { id: "s1", code: "MAIN", name: "Main" },
      bin: { id: "b1", code: "A-01", name: "A-01" },
      onHand: "10",
      available: true,
    },
  ],
  holds: [],
  sourceDocument: null,
  workOrder: null,
  recalls: [],
  allowedActions: [
    "edit",
    "split",
    "merge",
    "hold",
    "reject",
    "recall",
  ] as LotDetail["allowedActions"],
  ...over,
});
const hold = (over: Partial<LotDetail["holds"][number]> = {}) => ({
  id: "h1",
  source: "manual" as const,
  sourceId: null,
  sourceNumber: null,
  reason: "Certificate missing",
  createdAt: "2026-12-02T08:00:00.000Z",
  createdBy: "Ann",
  releasedAt: null,
  releasedBy: null,
  releaseNote: null,
  ...over,
});
const recall = (over: Partial<Recall> = {}): Recall => ({
  id: "r1",
  number: "RC-1",
  title: "Brittle steel",
  reason: "Failed the test",
  status: "open",
  createdAt: "2026-12-03T08:00:00.000Z",
  createdBy: "Ann",
  closedAt: null,
  closedBy: null,
  task: null,
  totals: { lots: 2, inStock: 1, unavailable: 2, shipped: 1 },
  partners: [{ name: "Pedal Shop", lots: 1 }],
  orders: [],
  documents: [],
  stopped: null,
  cut: false,
  lots: [
    { ...lot(), depth: 0, root: true, held: true },
    { ...lot({ id: "l2", number: "BK-1" }), depth: 1, root: false, held: true },
  ],
  held: 2,
  stock: [
    {
      lotId: "l1",
      site: { id: "s1", name: "Main" },
      bin: { id: "b1", code: "A-01" },
      onHand: "10",
    },
  ],
  newLots: 0,
  allowedActions: ["edit", "look_again", "close"],
  ...over,
});

function show(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  m.can = {
    canReadLots: true,
    canReadStock: true,
    canUpdateLots: true,
    canHoldLots: true,
    canRecallLots: true,
    canCreateTasks: true,
  };
  m.recalls.listRecalls.mockResolvedValue({ recalls: [], nextCursor: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the lots list", () => {
  const tab = (search = {}) => (
    <LotListTab
      workspaceId="w1"
      search={search}
      onSearchChange={onSearchChange}
    />
  );
  const onSearchChange = vi.fn();

  it("starts with what is in stock and marks only lots that can't be used", async () => {
    m.lots.listLots.mockResolvedValue({
      lots: [
        lot(),
        lot({ id: "l2", number: "HEAT-2", status: "on_hold", expiry: "soon" }),
      ],
      nextCursor: null,
      hasAny: true,
    });
    show(tab());
    expect(await screen.findByText("HEAT-1")).toBeTruthy();
    expect(m.lots.listLots.mock.calls[0]?.[1]).toMatchObject({
      view: "in_stock",
    });
    expect(screen.queryByText("lots:list.status.available")).toBeNull();
    expect(screen.getAllByText("lots:list.status.on_hold")).toHaveLength(1);
  });

  it("offers every lot when nothing in stock matches", async () => {
    m.lots.listLots.mockResolvedValue({
      lots: [],
      nextCursor: null,
      hasAny: true,
    });
    show(tab({ q: "old" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "lots:list.lookInAll" }),
    );
    expect(onSearchChange).toHaveBeenCalledWith({ view: "all" });
  });

  it("lists all lots and no stock filters without stock rights", async () => {
    m.can.canReadStock = false;
    m.can.canRecallLots = false;
    m.lots.listLots.mockResolvedValue({
      lots: [lot({ onHand: null, available: null, places: null })],
      nextCursor: null,
      hasAny: true,
    });
    show(tab());
    await screen.findByText("HEAT-1");
    expect(m.lots.listLots.mock.calls[0]?.[1]).toMatchObject({ view: "all" });
    expect(screen.queryByLabelText("lots:list.view.label")).toBeNull();
    expect(screen.queryByText("lots:recalls.open.action")).toBeNull();
  });
});

describe("a lot's page", () => {
  const page = <LotPage workspaceId="w1" lotId="l1" search={{}} />;

  it("puts a lot on hold with a reason", async () => {
    m.lots.getLot.mockResolvedValue(detail());
    m.lots.holdLot.mockResolvedValue(detail({ status: "on_hold" }));
    show(page);
    await screen.findByText(/HEAT-1/);
    fireEvent.click(button("lots:page.actions.hold"));
    const submit = button("lots:page.hold.submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("lots:page.reason"), {
      target: { value: "Wrong label" },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(m.lots.holdLot).toHaveBeenCalledWith(
        { workspaceId: "w1", lotId: "l1" },
        { reason: "Wrong label", idempotencyKey: expect.any(String) },
      ),
    );
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
  });

  it("offers only what the API allows", async () => {
    m.lots.getLot.mockResolvedValue(detail({ allowedActions: [] }));
    show(page);
    await screen.findByText(/HEAT-1/);
    for (const name of ["edit", "hold", "reject", "split", "merge", "recall"]) {
      expect(screen.queryByText(`lots:page.actions.${name}`)).toBeNull();
    }
  });

  it("leaves an inspection's hold to the inspection", async () => {
    m.lots.getLot.mockResolvedValue(
      detail({
        status: "on_hold",
        holds: [hold({ source: "inspection", sourceNumber: "GR-1" })],
        allowedActions: ["release"] as LotDetail["allowedActions"],
      }),
    );
    show(page);
    expect(
      await screen.findByText(/lots:page.holds.inspectionDecides/),
    ).toBeTruthy();
    expect(screen.queryByText("lots:page.actions.release")).toBeNull();
  });

  it("names only the kind of hold when its NCR is hidden", async () => {
    m.lots.getLot.mockResolvedValue(
      detail({
        status: "on_hold",
        holds: [hold({ source: "quality", reason: null })],
      }),
    );
    show(page);
    expect(
      await screen.findAllByText(/lots:page.holds.sources.quality/),
    ).toHaveLength(1);
  });

  it("sends only what changed, and a reason with a new expiry date", () => {
    const before = detail();
    const draft = {
      number: "HEAT-1",
      expiresOn: "2027-03-01",
      manufacturedOn: "",
      supplierLot: "SUP-7",
      supplierName: "Acme",
      notes: "",
      reason: "",
      properties: { p1: "S235" },
    };
    expect(lotChanges(before, draft)).toEqual({});
    expect(
      lotChanges(before, {
        ...draft,
        expiresOn: "2027-09-01",
        reason: " Retested ",
        supplierName: "",
        properties: { p1: "S355" },
      }),
    ).toEqual({
      expiresOn: "2027-09-01",
      reason: "Retested",
      supplierName: null,
      properties: { p1: "S355" },
    });
  });
});

describe("the trace", () => {
  it("says through what each lot was reached, per direction", () => {
    const links = [
      { kind: "issued", orderId: "o1", lotId: "steel", quantity: "5" },
      { kind: "made", orderId: "o1", lotId: "frame", quantity: "4" },
      {
        kind: "split",
        fromLotId: "frame",
        toLotId: "part",
        quantity: "1",
      },
    ] as TracedLots["links"];
    const down = viaOf({ links }, "down");
    expect(down.get("frame")?.orders).toEqual(["o1"]);
    expect([...(down.get("part")?.kinds ?? [])]).toEqual(["split"]);
    expect(down.has("steel")).toBe(false);
    const up = viaOf({ links }, "up");
    expect(up.get("steel")?.orders).toEqual(["o1"]);
    expect([...(up.get("frame")?.kinds ?? [])]).toEqual(["split"]);
  });

  it("names the order that took some and has nothing in stock yet", async () => {
    const root = { ...lot({ id: "steel" }), depth: 0 };
    const item = { id: "i2", number: "IT-2", revision: "A", name: "Frame" };
    m.recalls.traceLot.mockResolvedValue({
      down: {
        lots: [root],
        orders: [
          {
            id: "o1",
            number: "WO-1",
            status: "in_progress",
            item: { ...item, unitCode: "EA", tracked: true },
          },
        ],
        links: [
          { kind: "issued", orderId: "o1", lotId: "steel", quantity: "5" },
        ],
        stopped: null,
        documents: [],
        documentsCut: false,
      },
      up: null,
    });
    show(<LotTraceView workspaceId="w1" lot={{ id: "steel", number: "S" }} />);
    expect(await screen.findByText(/WO-1/)).toBeTruthy();
    expect(screen.getByText("lots:trace.inProgress")).toBeTruthy();
    expect(screen.queryByText("lots:trace.downEmpty")).toBeNull();
  });
});

describe("recalls", () => {
  it("shows suspect lots, where they are, and what was made from them", async () => {
    m.recalls.getRecall.mockResolvedValue(recall());
    show(<RecallPage workspaceId="w1" recallId="r1" search={{}} />);
    expect(await screen.findByText(/Brittle steel/)).toBeTruthy();
    expect(screen.getByText("Main / A-01")).toBeTruthy();
    expect(screen.getByText("BK-1")).toBeTruthy();
    // Nothing new was made and every lot is held already.
    expect(screen.queryByText("lots:recalls.actions.addNew")).toBeNull();
    expect(screen.queryByText("lots:recalls.actions.holdAll")).toBeNull();
  });

  it("adds the lots made since", async () => {
    m.recalls.getRecall.mockResolvedValue(recall({ newLots: 2 }));
    m.recalls.lookAgain.mockResolvedValue({ lots: 2 });
    show(<RecallPage workspaceId="w1" recallId="r1" search={{}} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "lots:recalls.actions.addNew",
      }),
    );
    await waitFor(() =>
      expect(m.toast.success).toHaveBeenCalledWith(
        'lots:recalls.toast.added {"count":2}',
      ),
    );
  });

  it("closes and keeps the holds unless asked to release them", async () => {
    m.recalls.getRecall.mockResolvedValue(recall());
    m.recalls.closeRecall.mockResolvedValue(recall({ status: "closed" }));
    show(<RecallPage workspaceId="w1" recallId="r1" search={{}} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "lots:recalls.actions.close" }),
    );
    fireEvent.click(button("lots:recalls.close.submit"));
    await waitFor(() =>
      expect(m.recalls.closeRecall).toHaveBeenCalledWith(
        { workspaceId: "w1", recallId: "r1" },
        { release: false, note: null },
      ),
    );
  });

  it("shows how far a recall goes before it is opened", async () => {
    m.lots.getLot.mockResolvedValue(detail());
    m.recalls.previewRecall.mockResolvedValue({
      ...recall(),
      totals: { lots: 3, inStock: 2, unavailable: 0, shipped: 1 },
    });
    m.recalls.openRecall.mockResolvedValue({
      id: "r9",
      number: "RC-9",
      taskCreated: false,
    });
    show(<LotPage workspaceId="w1" lotId="l1" search={{}} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "lots:page.actions.recall" }),
    );
    expect(
      await screen.findByText(/lots:recalls.reach.lots {"count":3}/),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("lots:recalls.fields.reason"), {
      target: { value: "Cracked" },
    });
    fireEvent.click(button("lots:recalls.open.submit"));
    await waitFor(() =>
      expect(m.recalls.openRecall).toHaveBeenCalledWith(
        "w1",
        expect.objectContaining({
          lotIds: ["l1"],
          reason: "Cracked",
          hold: true,
        }),
      ),
    );
    // Left to the settings, so nothing is said about the project.
    expect(m.recalls.openRecall.mock.calls[0]?.[1]).not.toHaveProperty(
      "projectId",
    );
    await waitFor(() => expect(m.navigate).toHaveBeenCalled());
  });

  it("explains the empty list", async () => {
    show(<RecallsTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);
    expect(
      await screen.findByText("lots:recalls.list.emptyTitle"),
    ).toBeTruthy();
  });
});
