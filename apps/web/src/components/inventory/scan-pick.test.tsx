import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  StockDocument,
  StockDocumentLine,
} from "@/fetchers/inventory/documents";
import { HttpError } from "@/lib/http-error";
import { ScanPick } from "./scan-pick";

// The floor's picking over a pretend API: which list, which line, and what
// a scan or a tap sends.

const m = vi.hoisted(() => ({
  picking: {
    listPickingLists: vi.fn(),
    getPickingList: vi.fn(),
    setPickingLine: vi.fn(),
    createPickingList: vi.fn(),
    assignPickingList: vi.fn(),
  },
  counts: { scanFloorCode: vi.fn() },
  send: vi.fn(),
}));

vi.mock("@/fetchers/inventory/picking", () => m.picking);
vi.mock("@/fetchers/inventory/counts", () => m.counts);
vi.mock("@/lib/offline-tasks/stock", () => ({ sendStockOrQueue: m.send }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

const item = {
  id: "i1",
  number: "P-1",
  revision: "",
  name: "Bolt",
  tracking: "none",
  unitId: "u1",
  unit: "EA",
  decimals: 0,
};
const floorItem = { ...item, stocked: true, tracking: "none" as const };
const site = { id: "s1", code: "S1", name: "Plant" };
const binA = { id: "b1", code: "A-01", name: "A-01" };
const binB = { id: "b2", code: "B-02", name: "B-02" };

function line(over: Partial<StockDocumentLine>): StockDocumentLine {
  return {
    id: "l1",
    item,
    description: null,
    quantity: "4",
    correctedQuantity: null,
    entered: null,
    direction: null,
    fromBin: binA,
    toBin: { id: "b9", code: "LINE-1", name: "Line 1" },
    onHand: null,
    reason: null,
    note: null,
    moved: false,
    pickState: "to_pick",
    arrived: null,
    inTransit: null,
    lots: null,
    ...over,
  } as StockDocumentLine;
}

function document(over: Partial<StockDocument> = {}): StockDocument {
  return {
    id: "d1",
    number: "TR-7",
    status: "draft",
    site,
    lines: [
      line({ id: "l2", fromBin: binB }),
      line({ id: "l1" }),
      line({ id: "l3", pickState: "picked", moved: true }),
    ],
    ...over,
  } as StockDocument;
}

const list = {
  id: "d1",
  number: "TR-7",
  status: "draft",
  state: "to_pick",
  site,
  assignee: { id: "u1", name: "Ana" },
  task: null,
  workOrder: { id: "wo1", number: "WO-3" },
  lines: 3,
  toPick: 2,
  picked: 1,
  short: 0,
  noStock: 0,
};

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ScanPick workspaceId="w1" />
    </QueryClientProvider>,
  );
}

async function openList() {
  show();
  fireEvent.click(await screen.findByText("TR-7"));
  await screen.findByText("inventory:picking.columns.toPick");
}

async function scan(code: string) {
  fireEvent.change(
    screen.getByPlaceholderText("inventory:scan.field.placeholder"),
    { target: { value: code } },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "inventory:scan.field.find" }),
  );
}

beforeEach(() => {
  m.picking.listPickingLists.mockResolvedValue({ lists: [list], more: false });
  m.picking.getPickingList.mockResolvedValue(document());
  m.send.mockResolvedValue({ queued: false, data: document() });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("floor picking", () => {
  it("lists the lists given to me first, and everyone's on asking", async () => {
    show();
    await screen.findByText("TR-7");
    expect(m.picking.listPickingLists).toHaveBeenCalledWith("w1", {
      state: "open",
      assignee: "me",
    });
    fireEvent.click(
      screen.getByRole("button", { name: "inventory:picking.everyone" }),
    );
    await waitFor(() =>
      expect(m.picking.listPickingLists).toHaveBeenLastCalledWith("w1", {
        state: "open",
      }),
    );
  });

  it("shows what is left to pick in walking order", async () => {
    await openList();
    expect(m.picking.getPickingList).toHaveBeenCalledWith("w1", "d1");
    const rows = screen
      .getAllByRole("button")
      .filter((button) => button.textContent?.includes("Bolt"));
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("A-01");
    expect(rows[1].textContent).toContain("B-02");
  });

  it("picks a scanned item from the scanned location with the outbox", async () => {
    await openList();
    m.counts.scanFloorCode.mockResolvedValueOnce({
      exact: true,
      bins: [
        {
          ...binB,
          site: { id: "s1", name: "Plant" },
          active: true,
          nettable: true,
        },
      ],
      items: [],
      lots: [],
    });
    await scan("B-02");
    // One line at B-02: it opens by itself.
    const all = await screen.findByRole("button", {
      name: /inventory:scan\.pick\.pickedAll/,
    });
    fireEvent.click(all);
    await waitFor(() => expect(m.send).toHaveBeenCalledTimes(1));
    const call = m.send.mock.calls[0][0];
    expect(call.kind).toBe("stock.pick");
    expect(call.payload).toMatchObject({
      workspaceId: "w1",
      documentId: "d1",
      lineId: "l2",
      input: { result: "picked" },
    });
    expect(call.payload.input.fromBinId).toBeUndefined();
    expect(call.idempotencyKey).toEqual(expect.any(String));
    expect(
      await screen.findByText(/inventory:scan\.pick\.done/),
    ).toBeInTheDocument();
  });

  it("sends where it was really taken from when the location differs", async () => {
    await openList();
    m.counts.scanFloorCode
      .mockResolvedValueOnce({
        exact: true,
        bins: [
          {
            id: "b5",
            code: "C-05",
            name: "C-05",
            site: { id: "s1", name: "Plant" },
            active: true,
            nettable: true,
          },
        ],
        items: [],
        lots: [],
      })
      .mockResolvedValueOnce({
        exact: true,
        bins: [],
        items: [floorItem],
        lots: [],
      });
    await scan("C-05");
    await screen.findByText(/inventory:scan\.pick\.nothingHere/);
    await scan("P-1");
    expect(
      await screen.findByText(/inventory:scan\.pick\.takenFrom/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /inventory:scan\.pick\.pickedAll/ }),
    );
    await waitFor(() => expect(m.send).toHaveBeenCalled());
    expect(m.send.mock.calls[0][0].payload.input).toMatchObject({
      result: "picked",
      fromBinId: "b5",
    });
  });

  it("refuses a location of another site", async () => {
    await openList();
    m.counts.scanFloorCode.mockResolvedValueOnce({
      exact: true,
      bins: [
        {
          id: "b8",
          code: "Z-1",
          name: "Z-1",
          site: { id: "s2", name: "Depot" },
          active: true,
          nettable: true,
        },
      ],
      items: [],
      lots: [],
    });
    await scan("Z-1");
    expect(
      await screen.findByText(/inventory:scan\.pick\.otherSite/),
    ).toBeInTheDocument();
  });

  it("saves a short line with the quantity found", async () => {
    await openList();
    fireEvent.click(screen.getAllByText("Bolt")[0]);
    fireEvent.click(
      await screen.findByRole("button", { name: "inventory:scan.pick.short" }),
    );
    fireEvent.change(screen.getByLabelText("inventory:scan.pick.found"), {
      target: { value: "3" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "inventory:scan.pick.saveShort" }),
    );
    await waitFor(() => expect(m.send).toHaveBeenCalled());
    expect(m.send.mock.calls[0][0].payload).toMatchObject({
      lineId: "l1",
      input: { result: "short", quantity: "3" },
    });
  });

  it("marks none here, and keeps a line saved offline off the list", async () => {
    m.send.mockResolvedValue({ queued: true, data: null });
    await openList();
    fireEvent.click(screen.getAllByText("Bolt")[0]);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "inventory:scan.pick.noneHere",
      }),
    );
    await waitFor(() => expect(m.send).toHaveBeenCalled());
    const { input } = m.send.mock.calls[0][0].payload;
    expect(input).toMatchObject({ result: "no_stock" });
    expect(input.fromBinId).toBeUndefined();
    expect(input.lots).toBeUndefined();
    expect(
      await screen.findByText(/inventory:savedOnDevice/),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Bolt")).toHaveLength(1);
  });

  it("says why a line was refused", async () => {
    m.send.mockRejectedValue(
      new HttpError(400, JSON.stringify({ message: "Not enough stock" })),
    );
    await openList();
    fireEvent.click(screen.getAllByText("Bolt")[0]);
    fireEvent.click(
      await screen.findByRole("button", {
        name: /inventory:scan\.pick\.pickedAll/,
      }),
    );
    expect(await screen.findByText(/Not enough stock/)).toBeInTheDocument();
  });

  it("says a finished list is done", async () => {
    m.picking.getPickingList.mockResolvedValue(document({ status: "posted" }));
    show();
    fireEvent.click(await screen.findByText("TR-7"));
    expect(
      await screen.findByText(/inventory:scan\.pick\.finished/),
    ).toBeInTheDocument();
  });
});
