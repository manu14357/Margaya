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
import type {
  ItemStock,
  KanbanCard,
  LocationDetail,
  OpeningImportReport,
  StockRow,
  StockSupplyList,
} from "@/fetchers/inventory/stock";
import { HttpError } from "@/lib/http-error";
import { DeleteLocationDialog } from "./delete-location-dialog";
import { ItemPlanningDialog } from "./item-planning-dialog";
import { KanbanCardDialog } from "./kanban-card-dialog";
import { OpeningImportDialog } from "./opening-import-dialog";
import { formatQuantity, isQuantity } from "./quantity";
import { StockTab } from "./stock-tab";

// The stock screens over a pretend API: what they ask for and send, and what
// they never do without being told to.

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  toast: { success: vi.fn(), error: vi.fn() },
  api: {
    listStock: vi.fn(),
    updateStockSettings: vi.fn(),
    importOpeningStock: vi.fn(),
    getKanban: vi.fn(),
    requestRefill: vi.fn(),
    updateKanban: vi.fn(),
    deleteKanban: vi.fn(),
    deleteLocation: vi.fn(),
    listBinOptions: vi.fn(async () => ({ bins: [], nextCursor: null })),
    listStockSupply: vi.fn(
      async (): Promise<StockSupplyList> => ({
        today: "2026-12-22",
        items: [],
      }),
    ),
    SUPPLY_BATCH: 250,
  },
}));

vi.mock("@/fetchers/inventory/stock", () => m.api);
// AI help needs a workspace and an AI provider; these tests are about the import.
vi.mock("@/components/ai-people/import-match", () => ({
  ImportMatch: () => null,
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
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
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [{ id: "s1", code: "MAIN", name: "Main" }] }),
}));
vi.mock("@/hooks/queries/item/use-items", () => ({
  useItemCategories: () => ({
    data: { categories: [{ id: "c1", name: "Fasteners" }] },
  }),
}));
vi.mock("@/hooks/queries/inspection/use-inspections", () => ({
  useInspectionChecklists: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [{ id: "p1", name: "Buying" }] }),
}));
vi.mock("@/components/items/item-labels-dialog", () => ({
  ItemLabelsDialog: () => null,
}));
vi.mock("@/components/app-record/export-csv-button", () => ({
  default: ({ recordType, query }: { recordType: string; query: object }) => (
    <button type="button">
      export {JSON.stringify({ recordType, query })}
    </button>
  ),
}));
vi.mock("./document-form-dialog", () => ({ DocumentFormDialog: () => null }));
vi.mock("./stock-dialogs", () => ({
  MoveStockDialog: () => null,
  AdjustStockDialog: () => null,
}));
vi.mock("./stock-labels", () => ({ KanbanLabelsDialog: () => null }));

const row = (over: Partial<StockRow> = {}): StockRow =>
  ({
    id: "i1",
    number: "P-1",
    revision: "B",
    name: "Bracket",
    unit: { id: "u1", code: "EA", name: "Each", decimals: 0 },
    category: null,
    onHand: "1200",
    available: "1200",
    expired: "0",
    minQuantity: null,
    siteCount: 1,
    belowSites: [],
    negative: false,
    ...over,
  }) as StockRow;

const card = (over: Partial<KanbanCard> = {}): KanbanCard =>
  ({
    id: "k1",
    number: "KB-00001",
    item: {
      id: "i1",
      number: "P-1",
      revision: "",
      name: "Bracket",
      unitCode: "EA",
    },
    site: { id: "s1", code: "MAIN", name: "Main" },
    bin: { id: "b1", code: "A-01", name: "Shelf" },
    fromBin: null,
    quantity: "50",
    levelQuantity: null,
    action: "task",
    project: { id: "p1", name: "Buying" },
    active: true,
    lastScannedAt: null,
    openRefill: null,
    ...over,
  }) as KanbanCard;

beforeEach(() => {
  m.can = {
    canMoveStock: true,
    canAdjustStock: true,
    canReadItems: true,
    canReadStock: true,
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function show(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  );
}

describe("stock list", () => {
  it("starts with what is in stock and marks what needs attention", async () => {
    m.api.listStock.mockResolvedValue({
      items: [
        row({
          available: "1000",
          negative: true,
          belowSites: [{ id: "s1", name: "Main" }] as StockRow["belowSites"],
        }),
      ],
      nextCursor: null,
    });
    show(<StockTab workspaceId="ws" search={{}} onSearchChange={vi.fn()} />);

    expect(await screen.findByText("1,200 EA")).toBeTruthy();
    expect(m.api.listStock.mock.calls[0]?.[1]).toMatchObject({
      view: "in_stock",
    });
    expect(screen.getByText("inventory:stock.negative")).toBeTruthy();
    expect(screen.getByText("inventory:stock.below")).toBeTruthy();
    expect(screen.getByText(/stock\.availableOf .*1,000/)).toBeTruthy();
  });

  it("shows expired stock apart from what is available", async () => {
    m.api.listStock.mockResolvedValue({
      items: [row({ available: "1000", expired: "200" })],
      nextCursor: null,
    });
    show(<StockTab workspaceId="ws" search={{}} onSearchChange={vi.fn()} />);
    expect(await screen.findByText(/stock\.expiredOf .*200/)).toBeTruthy();
  });

  it("exports the list as it is filtered", async () => {
    m.can = { canReadStock: true };
    m.api.listStock.mockResolvedValue({ items: [row()], nextCursor: null });
    show(
      <StockTab
        workspaceId="ws"
        search={{ siteId: "s1", q: "bolt" }}
        onSearchChange={vi.fn()}
      />,
    );
    const button = await screen.findByText(/^export /);
    expect(JSON.parse(button.textContent?.slice(7) ?? "")).toEqual({
      recordType: "inventory_stock",
      query: { q: "bolt", siteId: "s1", view: "in_stock" },
    });
  });

  it("adds use, cover and orders to each row, asked once per page", async () => {
    m.api.listStock.mockResolvedValue({
      items: [row(), row({ id: "i2", number: "P-2" })],
      nextCursor: null,
    });
    m.api.listStockSupply.mockResolvedValue({
      today: "2026-12-22",
      items: [
        {
          itemId: "i1",
          available: "1200",
          used30: "300",
          used90: "900",
          perDay30: "10",
          perDay90: "10",
          daysOfCover: 120,
          onOrder: "500",
          onWorkOrders: "0",
          onSalesOrders: null,
          forecast: null,
        },
      ],
    });
    show(
      <StockTab
        workspaceId="ws"
        search={{ siteId: "s1" }}
        onSearchChange={vi.fn()}
      />,
    );
    expect(
      await screen.findByText('inventory:stock.supply.cover {"count":120}'),
    ).toBeTruthy();
    expect(screen.getByText(/stock\.supply\.onOrder .*500/)).toBeTruthy();
    // Zero and withheld figures say nothing.
    expect(screen.queryByText(/stock\.supply\.onWorkOrders/)).toBeNull();
    expect(screen.queryByText(/stock\.supply\.onSalesOrders/)).toBeNull();
    expect(m.api.listStockSupply).toHaveBeenCalledTimes(1);
    expect(m.api.listStockSupply).toHaveBeenCalledWith(
      "ws",
      ["i1", "i2"],
      "s1",
    );
  });

  it("offers no posting to people who only read stock", async () => {
    m.can = { canReadStock: true };
    m.api.listStock.mockResolvedValue({ items: [], nextCursor: null });
    show(<StockTab workspaceId="ws" search={{}} onSearchChange={vi.fn()} />);

    expect(await screen.findByText("inventory:stock.emptyTitle")).toBeTruthy();
    expect(screen.queryByText("inventory:stock.receive")).toBeNull();
    expect(screen.queryByText("inventory:stock.import.title")).toBeNull();
  });
});

describe("opening stock import", () => {
  const report = (over: Partial<OpeningImportReport>): OpeningImportReport =>
    ({
      dryRun: true,
      committed: false,
      total: 2,
      created: 2,
      problems: [],
      warnings: [],
      ignoredColumns: [],
      documents: [],
      ...over,
    }) as unknown as OpeningImportReport;

  async function check() {
    show(<OpeningImportDialog workspaceId="ws" open onOpenChange={vi.fn()} />);
    const file = new File(["item,quantity\nP-1,5\n"], "start.csv");
    Object.defineProperty(file, "text", {
      value: async () => "item,quantity\nP-1,5\n",
    });
    fireEvent.change(
      screen.getByLabelText("inventory:stock.import.chooseFile"),
      { target: { files: [file] } },
    );
    await screen.findByText("start.csv");
    fireEvent.click(screen.getByText("inventory:stock.import.check"));
    await waitFor(() => expect(m.api.importOpeningStock).toHaveBeenCalled());
    expect(m.api.importOpeningStock.mock.calls[0]?.[1]).toMatchObject({
      dryRun: true,
    });
  }

  it("shows the rows to fix and offers no import", async () => {
    m.api.importOpeningStock.mockResolvedValue(
      report({
        problems: [{ row: 3, column: "item", message: "No item P-9" }],
      } as Partial<OpeningImportReport>),
    );
    await check();

    expect(await screen.findByText(/No item P-9/)).toBeTruthy();
    expect(screen.queryByText(/stock\.import\.run/)).toBeNull();
  });

  it("asks before adding to stock that is there already", async () => {
    m.api.importOpeningStock.mockResolvedValue(
      report({
        warnings: [
          {
            code: "opening_stock_exists",
            severity: "warn",
            message: "",
            values: { count: 1, items: "P-1" },
          },
        ],
      } as Partial<OpeningImportReport>),
    );
    await check();
    const run = (await screen.findByText(/stock\.import\.run/)).closest(
      "button",
    ) as HTMLButtonElement;
    expect(run.disabled).toBe(true);

    m.api.importOpeningStock.mockResolvedValue(
      report({ dryRun: false, committed: true }),
    );
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(run.disabled).toBe(false));
    fireEvent.click(run);
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    const sent = m.api.importOpeningStock.mock.calls[1]?.[1];
    expect(sent).toMatchObject({
      dryRun: false,
      acknowledgedWarnings: ["opening_stock_exists"],
    });
    expect(String(sent?.idempotencyKey).length).toBeGreaterThanOrEqual(8);
  });

  it("shows the server's reason when the file was imported already", async () => {
    m.api.importOpeningStock.mockRejectedValue(
      new HttpError(
        422,
        JSON.stringify({ message: "This file was imported already" }),
      ),
    );
    await check();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/stock\.import\.run/)).toBeNull();
  });
});

describe("kanban card", () => {
  const open = () =>
    show(
      <KanbanCardDialog
        workspaceId="ws"
        cardId="k1"
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

  it("asks for a refill only when the button is pressed", async () => {
    m.api.getKanban.mockResolvedValue(card());
    m.api.requestRefill.mockResolvedValue({ created: true, card: card() });
    open();

    const ask = await screen.findByText("inventory:kanban.ask");
    expect(m.api.requestRefill).not.toHaveBeenCalled();
    fireEvent.click(ask);
    await waitFor(() =>
      expect(m.toast.success).toHaveBeenCalledWith(
        "inventory:kanban.taskCreated",
      ),
    );
    expect(m.api.requestRefill).toHaveBeenCalledOnce();
  });

  it("offers no second refill while one is under way", async () => {
    m.api.getKanban.mockResolvedValue(
      card({
        openRefill: {
          type: "task",
          id: "t1",
          projectId: "p1",
          label: "BUY-7",
          state: "open",
        },
      } as Partial<KanbanCard>),
    );
    open();

    expect(await screen.findByText("BUY-7")).toBeTruthy();
    expect(screen.queryByText("inventory:kanban.ask")).toBeNull();
  });

  it("says when a printed card is gone", async () => {
    m.api.getKanban.mockRejectedValue(new HttpError(404, "Not found"));
    open();
    expect(
      await screen.findByText("inventory:kanban.missingTitle"),
    ).toBeTruthy();
  });
});

describe("deleting a location", () => {
  const location = (deleteBlockedBy: string | null) =>
    ({
      id: "b1",
      code: "A-01",
      active: true,
      deleteBlockedBy,
    }) as unknown as LocationDetail;
  const open = (blocked: string | null) =>
    show(
      <DeleteLocationDialog
        workspaceId="ws"
        location={location(blocked)}
        open
        onOpenChange={vi.fn()}
        onTurnOff={vi.fn()}
      />,
    );

  it("explains why it must stay and offers to turn it off", () => {
    open("history");
    expect(
      screen.getByText("inventory:locations.delete.blocked.history"),
    ).toBeTruthy();
    expect(screen.queryByText("inventory:locations.delete.action")).toBeNull();
    expect(screen.getByText("inventory:locations.turnOff")).toBeTruthy();
  });

  it("can keep the place in the asset register", async () => {
    m.api.deleteLocation.mockResolvedValue({ id: "b1" });
    open(null);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByText("inventory:locations.delete.action"));
    await waitFor(() => expect(m.api.deleteLocation).toHaveBeenCalled());
    expect(m.api.deleteLocation.mock.calls[0]).toContain(true);
  });
});

describe("planning of an item", () => {
  const item = {
    id: "i1",
    number: "P-1",
    revision: "",
    name: "Bracket",
    unitCode: "EA",
    unitDecimals: 2,
  } as unknown as ItemStock["item"];

  it("refuses a maximum under the minimum, then saves", async () => {
    m.api.updateStockSettings.mockResolvedValue({});
    show(
      <ItemPlanningDialog
        workspaceId="ws"
        item={item}
        target={{ site: { id: "s1", name: "Main" }, settings: null }}
        open
        onOpenChange={vi.fn()}
      />,
    );
    const field = (name: string) =>
      screen.getByLabelText(new RegExp(`planning\\.${name}`));
    fireEvent.change(field("minLabel"), { target: { value: "10" } });
    fireEvent.change(field("maxLabel"), { target: { value: "9" } });
    fireEvent.click(screen.getByText("inventory:stock.planning.save"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "maxBelowMin",
    );
    expect(m.api.updateStockSettings).not.toHaveBeenCalled();

    fireEvent.change(field("maxLabel"), { target: { value: "40" } });
    fireEvent.click(screen.getByText("inventory:stock.planning.save"));
    await waitFor(() => expect(m.api.updateStockSettings).toHaveBeenCalled());
    expect(m.api.updateStockSettings.mock.calls[0]?.slice(0, 3)).toEqual([
      "ws",
      "i1",
      "s1",
    ]);
    expect(m.api.updateStockSettings.mock.calls[0]?.[3]).toMatchObject({
      minQuantity: "10",
      maxQuantity: "40",
      reorderQuantity: null,
      leadTimeDays: null,
    });
  });
});

describe("quantities", () => {
  it("keep every digit and the reader's number format", () => {
    expect(formatQuantity("1234567.123456", "en-US", "kg")).toBe(
      "1,234,567.123456 kg",
    );
    expect(formatQuantity("12.500000", "de-DE")).toBe("12,5");
    expect(formatQuantity("-3", "en-US")).toBe("−3");
    expect(formatQuantity("-0.000000", "en-US")).toBe("0");
  });

  it("are decimal text above zero, or from zero where asked", () => {
    expect(isQuantity("0.5")).toBe(true);
    expect(isQuantity("0")).toBe(false);
    expect(isQuantity("0", true)).toBe(true);
    for (const bad of ["", "-1", "1e3", "1,5", "1.1234567"]) {
      expect(isQuantity(bad, true), bad).toBe(false);
    }
  });
});
