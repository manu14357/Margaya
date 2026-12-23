import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  FloorBin,
  FloorItem,
  StockCount,
  StockCountLine,
} from "@/fetchers/inventory/counts";
import { HttpError } from "@/lib/http-error";
import { CountPage } from "./count-page";
import { CountsTab } from "./counts-tab";
import { pressPadKey } from "./quantity-pad";
import { ScanPage } from "./scan-page";

// The count screens over a pretend API: what they ask for, what they show,
// and what they never show.

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  onDevice: false,
  navigate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  api: {
    listCounts: vi.fn(),
    getCount: vi.fn(),
    listCountLines: vi.fn(),
    updateCountLine: vi.fn(),
    recordCountEntry: vi.fn(),
    reopenCount: vi.fn(),
    confirmCount: vi.fn(),
    postCount: vi.fn(),
    scanFloorCode: vi.fn(),
    getFloorBin: vi.fn(),
    getFloorItem: vi.fn(),
    moveStock: vi.fn(),
  },
}));

vi.mock("@/fetchers/inventory/counts", () => m.api);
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
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({
    children,
    headerActions,
  }: {
    children: ReactNode;
    headerActions?: ReactNode;
  }) => (
    <main>
      {headerActions}
      {children}
    </main>
  ),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/app-record/record-history", () => ({
  default: () => <p>history</p>,
}));
vi.mock("@/components/app-record/export-csv-button", () => ({
  default: () => <button type="button">export</button>,
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [{ id: "s1", code: "MAIN", name: "Main" }] }),
}));
vi.mock("@/lib/shared-device", async (importOriginal) => ({
  ...((await importOriginal()) as object),
  useSharedDeviceMode: () => m.onDevice,
}));
vi.mock("./stock-dialogs", () => ({
  AdjustStockDialog: ({
    open,
    defaults,
  }: {
    open: boolean;
    defaults?: object;
  }) => (open ? <p>adjust {JSON.stringify(defaults)}</p> : null),
}));
vi.mock("./count-form-dialog", () => ({
  CountFormDialog: ({ open }: { open: boolean }) =>
    open ? <p>form open</p> : null,
}));

const lot = {
  id: "l7",
  number: "H-7",
  status: "available" as const,
  expiresOn: null,
};
const item: FloorItem = {
  id: "i1",
  number: "P-1",
  revision: "",
  name: "Bracket",
  unit: "EA",
  decimals: 0,
  stocked: true,
  tracking: "quantity",
};
const bin = (id: string, code: string): FloorBin => ({
  id,
  code,
  name: code,
  site: { id: "s1", name: "Main" },
  active: true,
  nettable: true,
});
const line = (over: Partial<StockCountLine> = {}): StockCountLine => ({
  id: "l1",
  item,
  lot: null,
  bin: { id: "b1", code: "A-01", name: "A-01" },
  found: false,
  countedQuantity: null,
  countedBy: null,
  countedAt: null,
  note: null,
  systemQuantity: null,
  expectedQuantity: null,
  difference: null,
  onHand: null,
  ...over,
});
const count = (over: Partial<StockCount> = {}): StockCount =>
  ({
    id: "c1",
    number: "CT-00001",
    name: "Aisle A",
    status: "counting",
    blind: true,
    site: { id: "s1", code: "MAIN", name: "Main" },
    snapshotAt: "2026-12-10T08:00:00.000Z",
    postedAt: null,
    createdAt: "2026-12-10T07:00:00.000Z",
    createdBy: { id: "u1", name: "Ada" },
    progress: { lines: 1, counted: 0, found: 0, different: null },
    scope: { bins: [], items: [], categories: [], includeZero: false },
    notes: null,
    task: null,
    approval: null,
    confirmedBy: null,
    confirmedAt: null,
    postedBy: null,
    expectedVisible: false,
    allowedActions: ["confirm", "cancel"],
    ...over,
  }) as StockCount;

function show(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

const member = { canReadStock: true, canMoveStock: true, canCountStock: true };

beforeEach(() => {
  m.can = { ...member };
  m.onDevice = false;
  m.api.listCounts.mockResolvedValue({ counts: [count()], nextCursor: null });
  m.api.getCount.mockResolvedValue(count());
  m.api.listCountLines.mockResolvedValue({ lines: [line()], nextCursor: null });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("the Counts tab", () => {
  const tab = (
    <CountsTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />
  );

  it("lists counts with their progress, and plans a new one", async () => {
    show(tab);
    expect(await screen.findByText("Aisle A")).toBeInTheDocument();
    expect(
      screen.getByText('inventory:counts.progress {"counted":0,"count":1}'),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "inventory:counts.new" }),
    );
    expect(screen.getByText("form open")).toBeInTheDocument();
  });

  it("offers no new count and no file to someone who may only count", async () => {
    m.can = { canCountStock: true };
    show(tab);
    await screen.findByText("Aisle A");
    expect(
      screen.queryByRole("button", { name: "inventory:counts.new" }),
    ).toBeNull();
    expect(screen.queryByText("export")).toBeNull();
  });
});

describe("a count's page", () => {
  const page = (view?: string) => (
    <CountPage workspaceId="w1" countId="c1" search={view ? { view } : {}} />
  );
  const field = () =>
    screen.findByLabelText(
      'inventory:counts.lines.resultFor {"name":"P-1, A-01"}',
    );

  it("keeps the history, which names quantities, for people who may read stock", async () => {
    show(page());
    await field();
    expect(screen.getByText("history")).toBeInTheDocument();
    cleanup();
    m.can = { canCountStock: true };
    show(page());
    await field();
    expect(screen.queryByText("history")).toBeNull();
  });

  it("takes a result on leaving the field and shows nothing of the books while blind", async () => {
    m.api.updateCountLine.mockResolvedValue(line({ countedQuantity: "5" }));
    show(page());
    const input = await field();
    expect(screen.queryByText("inventory:counts.lines.expected")).toBeNull();
    expect(screen.queryByText("inventory:counts.lines.difference")).toBeNull();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "5" } });
    expect(m.api.updateCountLine).not.toHaveBeenCalled();
    fireEvent.blur(input);
    await waitFor(() =>
      expect(m.api.updateCountLine).toHaveBeenCalledExactlyOnceWith(
        "w1",
        "c1",
        "l1",
        { quantity: "5", previous: null },
      ),
    );
  });

  it("says who changed a result in the meantime and shows theirs", async () => {
    m.api.updateCountLine.mockRejectedValue(
      new HttpError(
        409,
        JSON.stringify({
          code: "ALREADY_COUNTED",
          message: "x",
          countedQuantity: "7",
          countedBy: { id: "u2", name: "Bo" },
          countedAt: "2026-12-10T09:00:00.000Z",
        }),
      ),
    );
    show(page());
    const input = await field();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith(
        'inventory:counts.lines.changedBy {"name":"Bo","quantity":"7 EA"}',
      ),
    );
    expect(input).toHaveValue("7");
  });

  it("asks where a scanned item lies before it takes a number", async () => {
    m.api.scanFloorCode.mockResolvedValue({
      exact: true,
      bins: [],
      items: [item],
      lots: [],
    });
    show(page());
    await field();
    fireEvent.change(
      screen.getByPlaceholderText("inventory:scan.field.placeholder"),
      { target: { value: "P-1" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "inventory:scan.field.find" }),
    );
    const none = await screen.findByRole("button", {
      name: "inventory:counts.entry.noBin",
    });
    expect(
      screen.queryByLabelText("inventory:counts.entry.quantity"),
    ).toBeNull();
    fireEvent.click(none);
    expect(
      await screen.findByLabelText("inventory:counts.entry.quantity"),
    ).toBeInTheDocument();
  });

  it("opens the review on what differs and sends chosen places back", async () => {
    m.api.getCount.mockResolvedValue(
      count({
        status: "confirmed",
        expectedVisible: true,
        allowedActions: ["reopen", "post", "cancel"],
        progress: { lines: 1, counted: 1, found: 0, different: 1 },
      }),
    );
    m.api.listCountLines.mockResolvedValue({
      lines: [
        line({
          countedQuantity: "5",
          systemQuantity: "8",
          expectedQuantity: "8",
          difference: "-3",
          onHand: "6",
        }),
      ],
      nextCursor: null,
    });
    m.api.reopenCount.mockResolvedValue(count());
    show(page());
    const pick = await screen.findByRole("checkbox");
    expect(m.api.listCountLines.mock.calls[0]?.[2]).toMatchObject({
      view: "different",
    });
    expect(screen.getAllByText("−3 EA")).not.toHaveLength(0);
    expect(
      screen.getByText('inventory:counts.lines.movedSince {"quantity":"6 EA"}'),
    ).toBeInTheDocument();
    fireEvent.click(pick);
    fireEvent.click(
      screen.getByRole("button", {
        name: 'inventory:counts.lead.recount {"count":1}',
      }),
    );
    await waitFor(() =>
      expect(m.api.reopenCount).toHaveBeenCalledWith("w1", "c1", ["l1"]),
    );
  });
});

describe("the number pad", () => {
  it("allows what the unit allows", () => {
    expect(pressPadKey("", "7", 0)).toBe("7");
    expect(pressPadKey("0", "7", 0)).toBe("7");
    expect(pressPadKey("7", ".", 0)).toBeNull();
    expect(pressPadKey("", ".", 2)).toBe("0.");
    expect(pressPadKey("0.25", "1", 2)).toBeNull();
    expect(pressPadKey("12", "back", 0)).toBe("1");
    expect(pressPadKey("", "back", 0)).toBeNull();
  });
});

describe("the Scan page", () => {
  const codes: Record<string, object> = {
    "A-01": { exact: true, bins: [bin("b1", "A-01")], items: [], lots: [] },
    "B-01": { exact: true, bins: [bin("b2", "B-01")], items: [], lots: [] },
    "P-1": { exact: true, bins: [], items: [item], lots: [] },
  };
  beforeEach(() => {
    m.api.scanFloorCode.mockImplementation(
      async (_workspaceId: string, code: string) =>
        codes[code] ?? { exact: false, bins: [], items: [], lots: [] },
    );
    m.api.getFloorBin.mockResolvedValue({
      bin: bin("b1", "A-01"),
      stock: [{ item, lot: null, onHand: "10" }],
      more: false,
    });
    m.api.getFloorItem.mockResolvedValue({
      item,
      places: [
        {
          site: { id: "s1", name: "Main" },
          bin: bin("b1", "A-01"),
          lot: null,
          onHand: "10",
        },
      ],
      more: false,
    });
  });
  const enter = (code: string) => {
    const field = screen.getByPlaceholderText(
      "inventory:scan.field.placeholder",
    );
    fireEvent.change(field, { target: { value: code } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
  };
  const tap = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));

  it("offers the jobs the role allows", async () => {
    m.can = { canReadStock: true };
    show(<ScanPage workspaceId="w1" search={{}} />);
    expect(
      screen.queryByRole("button", { name: "inventory:scan.jobs.move" }),
    ).toBeNull();
    expect(screen.getByText("inventory:scan.lookup.start")).toBeInTheDocument();
  });

  it("adjusts what a place holds, only with stock:adjust and never on a device", async () => {
    m.can = { ...member, canAdjustStock: true };
    const view = show(
      <ScanPage workspaceId="w1" search={{ view: "lookup", binId: "b1" }} />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "inventory:scan.lookup.adjustHere",
      }),
    );
    expect(
      screen.getByText('adjust {"siteId":"s1","binId":"b1"}'),
    ).toBeInTheDocument();
    view.unmount();

    show(
      <ScanPage workspaceId="w1" search={{ view: "lookup", itemId: "i1" }} />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "inventory:scan.lookup.adjustItem",
      }),
    );
    expect(
      screen.getByText(
        'adjust {"itemId":"i1","siteId":"s1","binId":"b1","lotId":null}',
      ),
    ).toBeInTheDocument();
    cleanup();

    m.onDevice = true;
    show(
      <ScanPage workspaceId="w1" search={{ view: "lookup", binId: "b1" }} />,
    );
    await screen.findByText("Bracket");
    expect(
      screen.queryByRole("button", {
        name: "inventory:scan.lookup.adjustHere",
      }),
    ).toBeNull();
    cleanup();

    m.onDevice = false;
    m.can = member;
    show(
      <ScanPage workspaceId="w1" search={{ view: "lookup", binId: "b1" }} />,
    );
    await screen.findByText("Bracket");
    expect(
      screen.queryByRole("button", {
        name: "inventory:scan.lookup.adjustHere",
      }),
    ).toBeNull();
  });

  it("says when a code is unknown", async () => {
    show(<ScanPage workspaceId="w1" search={{}} />);
    enter("NOPE");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      'inventory:scan.choices.none {"code":"NOPE"}',
    );
  });

  it("moves stock in three scans, and repeats the same key after a warning", async () => {
    m.api.moveStock
      .mockRejectedValueOnce(
        new HttpError(
          409,
          JSON.stringify({
            code: "PREFLIGHT_WARNINGS",
            problems: [
              { code: "negative_stock", severity: "warn", message: "short" },
            ],
          }),
        ),
      )
      .mockResolvedValue({ id: "d1", number: "TR-00001" });
    show(<ScanPage workspaceId="w1" search={{ view: "move" }} />);
    enter("A-01");
    await screen.findByLabelText("inventory:scan.move.scanItem");
    enter("P-1");
    await screen.findByLabelText("inventory:scan.move.scanTo");
    enter("B-01");
    await screen.findByLabelText("inventory:scan.move.quantity");
    tap('inventory:scan.move.all {"quantity":"10 EA"}');
    tap('inventory:scan.move.submitQuantity {"quantity":"10 EA"}');
    fireEvent.click(
      await screen.findByRole("button", {
        name: "records:preflight.acknowledge",
      }),
    );
    expect(
      await screen.findByText(/inventory:scan\.move\.done .*TR-00001/),
    ).toBeInTheDocument();
    const [first, second] = m.api.moveStock.mock.calls.map((call) => call[1]);
    expect(first).toMatchObject({
      itemId: "i1",
      siteId: "s1",
      fromBinId: "b1",
      toBinId: "b2",
      quantity: "10",
      acknowledgedWarnings: [],
    });
    expect(second.acknowledgedWarnings).toEqual(["negative_stock"]);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
  });

  it("asks for the whole place again when stock moved before an addition", async () => {
    m.api.getFloorBin.mockResolvedValue({ bin: bin("b1", "A-01"), stock: [] });
    m.api.recordCountEntry
      .mockRejectedValueOnce(
        new HttpError(
          409,
          JSON.stringify({
            code: "ALREADY_COUNTED",
            message: "x",
            countedQuantity: "48",
            countedBy: null,
            countedAt: null,
          }),
        ),
      )
      .mockRejectedValueOnce(new HttpError(409, "Stock moved here"));
    show(<ScanPage workspaceId="w1" search={{ view: "count" }} />);
    await screen.findByLabelText("inventory:scan.count.scanBin");
    enter("A-01");
    await screen.findByLabelText("inventory:scan.count.scanItem");
    enter("P-1");
    const input = await screen.findByLabelText(
      "inventory:counts.entry.quantity",
    );
    tap("2");
    tap('inventory:counts.entry.saveQuantity {"quantity":"2 EA"}');
    fireEvent.click(
      await screen.findByRole("button", { name: /counts\.entry\.add / }),
    );
    expect(await screen.findByText("Stock moved here")).toBeInTheDocument();
    expect(input).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: /counts\.entry\.replace/ }),
    ).toBeNull();
  });

  it("sends a move whose answer was lost again under the same key", async () => {
    m.api.moveStock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ id: "d1", number: "TR-00001" });
    show(<ScanPage workspaceId="w1" search={{ view: "move" }} />);
    enter("A-01");
    await screen.findByLabelText("inventory:scan.move.scanItem");
    enter("P-1");
    await screen.findByLabelText("inventory:scan.move.scanTo");
    enter("B-01");
    await screen.findByLabelText("inventory:scan.move.quantity");
    tap("3");
    const go = 'inventory:scan.move.submitQuantity {"quantity":"3 EA"}';
    tap(go);
    await screen.findByText("inventory:scan.move.failed");
    tap(go);
    await waitFor(() => expect(m.api.moveStock).toHaveBeenCalledTimes(2));
    const keys = m.api.moveStock.mock.calls.map(
      ([, input]) => input.idempotencyKey,
    );
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it("asks before a count makes a batch that nobody knows", async () => {
    codes["B-1"] = {
      exact: true,
      bins: [],
      items: [{ ...item, tracking: "batch" }],
      lots: [],
    };
    m.api.recordCountEntry
      .mockRejectedValueOnce(
        new HttpError(
          409,
          JSON.stringify({
            code: "LOT_UNKNOWN",
            message: "x",
            lotNumber: "H-7",
          }),
        ),
      )
      .mockResolvedValue({
        line: line({ lot, countedQuantity: "3" }),
        added: true,
      });
    show(<ScanPage workspaceId="w1" search={{ view: "count" }} />);
    await screen.findByLabelText("inventory:scan.count.scanBin");
    enter("A-01");
    await screen.findByLabelText("inventory:scan.count.scanItem");
    enter("B-1");
    fireEvent.change(await screen.findByLabelText("lots:fields.number"), {
      target: { value: "H-7" },
    });
    tap("3");
    tap('inventory:counts.entry.saveQuantity {"quantity":"3 EA"}');
    fireEvent.change(
      await screen.findByLabelText("inventory:counts.entry.expiresOn"),
      { target: { value: "2027-01-31" } },
    );
    expect(m.api.recordCountEntry.mock.calls[0]?.[2]).toMatchObject({
      quantity: "3",
      lot: { lotNumber: "H-7" },
    });
    tap("inventory:counts.entry.addNew");
    await waitFor(() =>
      expect(m.api.recordCountEntry).toHaveBeenLastCalledWith(
        "w1",
        "c1",
        expect.objectContaining({
          lot: { lotNumber: "H-7", newLot: true, expiresOn: "2027-01-31" },
        }),
      ),
    );
  });

  it("moves the batch whose label was scanned", async () => {
    const batch = { ...item, tracking: "batch" as const };
    codes["H-7"] = {
      exact: true,
      bins: [],
      items: [],
      lots: [{ ...lot, item: batch }],
    };
    m.api.getFloorItem.mockResolvedValue({
      item: batch,
      places: [
        {
          site: { id: "s1", name: "Main" },
          bin: bin("b1", "A-01"),
          lot,
          onHand: "4",
        },
      ],
      more: false,
    });
    m.api.moveStock.mockResolvedValue({ id: "d1", number: "TR-00001" });
    show(<ScanPage workspaceId="w1" search={{ view: "move" }} />);
    // It lies in one place, so nobody has to say where it comes from.
    enter("H-7");
    await screen.findByLabelText("inventory:scan.move.scanTo");
    enter("B-01");
    await screen.findByLabelText("inventory:scan.move.quantity");
    tap("2");
    tap('inventory:scan.move.submitQuantity {"quantity":"2 EA"}');
    await waitFor(() =>
      expect(m.api.moveStock.mock.calls[0]?.[1]).toMatchObject({
        quantity: "2",
        lots: [{ lotId: "l7", quantity: "2" }],
      }),
    );
  });

  it("takes serial numbers one after the other, only from where they are", async () => {
    const serial = { ...item, tracking: "serial" as const };
    const place = (number: string, at: FloorBin) => ({
      site: { id: "s1", name: "Main" },
      bin: at,
      lot: { ...lot, id: number, number },
      onHand: "1",
    });
    for (const number of ["S-1", "S-2", "S-3"]) {
      codes[number] = {
        exact: true,
        bins: [],
        items: [],
        lots: [{ ...lot, id: number, number, item: serial }],
      };
    }
    m.api.getFloorItem.mockResolvedValue({
      item: serial,
      places: [
        place("S-1", bin("b1", "A-01")),
        place("S-2", bin("b1", "A-01")),
        place("S-3", bin("b2", "B-01")),
      ],
      more: false,
    });
    m.api.moveStock.mockResolvedValue({ id: "d1", number: "TR-00001" });
    show(<ScanPage workspaceId="w1" search={{ view: "move" }} />);
    enter("S-1");
    await screen.findByLabelText("inventory:scan.move.scanTo");
    enter("S-2");
    expect(await screen.findByText("S-1, S-2")).toBeInTheDocument();
    enter("S-3");
    expect(
      await screen.findByText(
        'inventory:scan.move.notThere {"number":"S-3","place":"A-01"}',
      ),
    ).toBeInTheDocument();
    enter("B-01");
    fireEvent.click(
      await screen.findByRole("button", {
        name: 'inventory:scan.move.submitQuantity {"quantity":"2 EA"}',
      }),
    );
    await waitFor(() =>
      expect(m.api.moveStock.mock.calls[0]?.[1]).toMatchObject({
        fromBinId: "b1",
        toBinId: "b2",
        quantity: "2",
        lots: [
          { lotId: "S-1", quantity: "1" },
          { lotId: "S-2", quantity: "1" },
        ],
      }),
    );
  });

  it("counts a location item by item and never drops a typed number", async () => {
    m.api.recordCountEntry.mockResolvedValue({
      line: line({ countedQuantity: "12" }),
      added: false,
    });
    show(<ScanPage workspaceId="w1" search={{ view: "count" }} />);
    // The only open count is chosen on its own.
    await screen.findByLabelText("inventory:scan.count.scanBin");
    enter("P-1");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "inventory:scan.count.binFirst",
    );
    enter("A-01");
    await screen.findByLabelText("inventory:scan.count.scanItem");
    enter("P-1");
    const pad = await screen.findByLabelText("inventory:counts.entry.quantity");
    tap("1");
    tap("2");
    expect(pad).toHaveValue("12");
    enter("B-01");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "inventory:scan.unsaved",
    );
    expect(pad).toHaveValue("12");
    tap('inventory:counts.entry.saveQuantity {"quantity":"12 EA"}');
    await waitFor(() =>
      expect(m.api.recordCountEntry).toHaveBeenCalledWith(
        "w1",
        "c1",
        expect.objectContaining({
          itemId: "i1",
          binId: "b1",
          quantity: "12",
          mode: "first",
        }),
      ),
    );
    expect(
      await screen.findByText(/inventory:scan\.count\.saved/),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("main")).queryByText(/expected/i),
    ).toBeNull();
  });
});
