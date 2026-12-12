import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ItemDemand,
  MaterialMatch,
  OrderMaterial,
  OrderMaterials,
  OrderOutput,
} from "@/fetchers/production/materials";
import { HttpError } from "@/lib/http-error";
import { ItemDemandSection } from "./item-demand";
import type { MaterialOrder } from "./material-ui";
import { OrderMaterialsSection } from "./order-materials-section";
import { OrderOutputSection } from "./order-output-section";
import { openUnits } from "./output-receive-dialog";
import { ScanIssue } from "./scan-issue";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: ["production", "inventory", "lots"] as string[],
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  voidDocument: vi.fn(),
  api: {
    getOrderMaterials: vi.fn(),
    getOrderOutput: vi.fn(),
    issueMaterial: vi.fn(),
    returnMaterial: vi.fn(),
    addOrderMaterial: vi.fn(),
    updateOrderMaterial: vi.fn(),
    removeOrderMaterial: vi.fn(),
    scanOrderMaterial: vi.fn(),
    createPickingList: vi.fn(),
    receiveOrderOutput: vi.fn(),
    getItemDemand: vi.fn(),
    undoOwnIssue: vi.fn(),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
    to,
    params = {},
  }: {
    children?: ReactNode;
    className?: string;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a
      className={className}
      href={to.replace(/\$(\w+)/g, (_, key) => params[key] ?? "")}
    >
      {children}
    </a>
  ),
}));
vi.mock("react-i18next", () => {
  // One `t` for the whole run, as the real hook keeps it.
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key;
  return {
    useTranslation: () => ({
      t,
      i18n: { language: "en-US", resolvedLanguage: "en-US" },
    }),
    initReactI18next: { type: "3rdParty", init: vi.fn() },
  };
});
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy({}, { get: (_, key: string) => () => m.can[key] ?? false }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/production/materials", () => m.api);
vi.mock("@/fetchers/inventory/documents", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  voidDocument: m.voidDocument,
}));
vi.mock("@/components/inventory/pickers", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  BinPicker: () => null,
}));
vi.mock("@/components/item-method/item-picker", () => ({
  ItemPicker: ({ onChange }: { onChange: (item: unknown) => void }) => (
    <button
      type="button"
      onClick={() => onChange({ id: "i9", unit: { code: "EA" } })}
    >
      choose item
    </button>
  ),
}));
vi.mock("@/components/lots/lot-fields", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  LotLinesField: ({
    quantity,
    onChange,
  }: {
    quantity: string;
    onChange: (lots: unknown[]) => void;
  }) => (
    <button
      type="button"
      onClick={() => onChange([{ lotId: "lot1", number: "L-1", quantity }])}
    >
      choose lot
    </button>
  ),
}));

const item = (over: Partial<OrderMaterial["item"]> = {}) => ({
  id: "i1",
  number: "STEEL",
  revision: "",
  name: "Steel plate",
  tracking: "quantity" as const,
  unit: "kg",
  decimals: 3,
  ...over,
});
const material = (over: Partial<OrderMaterial> = {}): OrderMaterial => ({
  id: "m1",
  item: item(),
  operation: { id: "op1", name: "Cut" },
  bin: null,
  quantityPer: "2",
  scrapPercent: "10",
  required: "20",
  issued: "5",
  remaining: "15",
  consume: "manual",
  note: null,
  stock: { available: "8", promised: "0", short: true },
  lots: [],
  ...over,
});
const materials = (over: Partial<OrderMaterials> = {}): OrderMaterials => ({
  inventory: true,
  requireTrackedScan: false,
  materials: [
    material(),
    material({
      id: "m2",
      item: item({
        id: "i2",
        number: "RESIN",
        name: "Resin",
        tracking: "batch",
      }),
      required: "4",
      issued: "1",
      remaining: "3",
      scrapPercent: "0",
      stock: { available: "50", promised: "0", short: false },
      lots: [{ lotId: "lot1", number: "L-1", quantity: "1" }],
    }),
  ],
  documents: [
    {
      id: "d1",
      number: "ISS-1",
      kind: "issue",
      status: "posted",
      postingDate: "2026-12-11",
      reference: null,
      stockPosted: true,
      direction: "out",
      quantity: "6",
      lines: 2,
      createdAt: "2026-12-11T10:00:00.000Z",
      undoUntil: null,
    },
  ],
  pickingLists: [],
  ...over,
});
const output = (over: Partial<OrderOutput> = {}): OrderOutput => ({
  inventory: true,
  tracking: "quantity",
  unit: "EA",
  decimals: 0,
  quantity: "10",
  completed: "6",
  received: "2",
  waiting: "4",
  bin: null,
  units: [],
  documents: [],
  ...over,
});
const unit = (
  id: string,
  over: Partial<OrderOutput["units"][number]> = {},
): OrderOutput["units"][number] => ({
  lotId: id,
  number: `SN-${id}`,
  lotStatus: "available",
  status: "planned",
  received: "0",
  ...over,
});
const order = (over: Partial<MaterialOrder> = {}): MaterialOrder => ({
  id: "wo1",
  number: "WO-1",
  status: "in_progress",
  item: { id: "made", number: "BRK", revision: "A", name: "Bracket" },
  site: { id: "site1", name: "Main" },
  operations: [{ id: "op1", name: "Cut" }],
  ...over,
});

const show = (element: ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      {element}
    </QueryClientProvider>,
  );
const showMaterials = (over?: Partial<MaterialOrder>) =>
  show(<OrderMaterialsSection workspaceId="ws1" order={order(over)} />);
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const press = async (name: string | RegExp) =>
  fireEvent.click(await button(name));
const choose = async (menu: string | RegExp, entry: string) => {
  await press(menu);
  fireEvent.click(await screen.findByRole("menuitem", { name: entry }));
};
const type = async (label: string | RegExp, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const blocked = (code: string, severity: "block" | "warn") =>
  new HttpError(
    severity === "block" ? 422 : 409,
    JSON.stringify({
      code: severity === "block" ? "PREFLIGHT_BLOCKED" : "PREFLIGHT_WARNINGS",
      problems: [
        {
          code,
          severity,
          message: "server words",
          values: { item: "STEEL", total: "21", required: "20", unit: "kg" },
        },
      ],
    }),
  );
const KEY = { idempotencyKey: expect.any(String), acknowledgedWarnings: [] };
const FOR_STEEL = 'production:materials.actionsFor {"name":"Steel plate"}';

beforeEach(() => {
  vi.clearAllMocks();
  m.apps = ["production", "inventory", "lots"];
  m.can = {
    canReadWorkOrders: true,
    canReportWorkOrders: true,
    canUpdateWorkOrders: true,
    canCompleteWorkOrders: true,
    canMoveStock: true,
    canReadStock: true,
    canAdjustStock: true,
    canReadLots: true,
  };
  m.api.getOrderMaterials.mockResolvedValue(materials());
  m.api.getOrderOutput.mockResolvedValue(output());
  m.voidDocument.mockResolvedValue({});
  m.api.issueMaterial.mockResolvedValue({ documentId: "d2", number: "ISS-2" });
  m.api.returnMaterial.mockResolvedValue({ documentId: "d3", number: "ISS-3" });
  m.api.receiveOrderOutput.mockResolvedValue({
    documentId: "d4",
    quantity: "4",
  });
});
afterEach(cleanup);

describe("the materials of an order", () => {
  it("shows what is issued, what is short and the lots on the order", async () => {
    showMaterials();
    const row = (await screen.findByText("Steel plate")).closest("li");
    expect(row?.textContent).toContain('{"issued":"5","required":"20 kg"}');
    expect(row?.textContent).toContain("production:materials.short");
    const resin = screen.getByText("Resin").closest("li");
    expect(resin?.textContent).toContain("L-1");
    expect(resin?.textContent).toContain("production:materials.available");
    expect(
      screen.getByRole("link", { name: "ISS-1" }).getAttribute("href"),
    ).toBe("/dashboard/workspace/ws1/inventory/documents/d1");
  });

  it("offers a reader no action", async () => {
    m.can = { canReadWorkOrders: true };
    showMaterials();
    await screen.findByText("Steel plate");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "ISS-1" })).toBeNull();
  });

  it("only changes the list while the order is a draft", async () => {
    showMaterials({ status: "draft" });
    await button("production:materials.form.addTitle");
    expect(
      screen.queryByRole("button", { name: "production:materials.issue" }),
    ).toBeNull();
  });

  it("changes nothing on a closed order", async () => {
    showMaterials({ status: "closed" });
    await screen.findByText("Steel plate");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("issues everything needed; a batch waits until its lot is named", async () => {
    showMaterials();
    await press("production:materials.issue");
    const dialog = within(await screen.findByRole("dialog"));
    const submit = dialog.getByRole("button", {
      name: "production:materials.issue",
    });
    // What is needed is filled in; the stand-in field names no lot itself.
    fireEvent.change(dialog.getByLabelText(/quantityOf.*Resin/), {
      target: { value: "2" },
    });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(dialog.getByRole("button", { name: "choose lot" }));
    fireEvent.click(submit);
    await waitFor(() =>
      expect(m.api.issueMaterial).toHaveBeenCalledWith(
        { workspaceId: "ws1", orderId: "wo1" },
        {
          lines: [
            { materialId: "m1", quantity: "15", binId: null },
            {
              materialId: "m2",
              quantity: "2",
              binId: null,
              lots: [{ lotId: "lot1", quantity: "2" }],
            },
          ],
          ...KEY,
        },
      ),
    );
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
  });

  it("asks before issuing too much, then sends the same key again", async () => {
    m.api.issueMaterial.mockRejectedValueOnce(blocked("over_issue", "warn"));
    showMaterials();
    await choose(FOR_STEEL, "production:materials.issue");
    await type(/quantityOf/, "16");
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(
      dialog.getByRole("button", { name: "production:materials.issue" }),
    );
    await screen.findByText(/production:materials.problems.overIssue/);
    await press("records:preflight.acknowledge");
    await waitFor(() => expect(m.api.issueMaterial).toHaveBeenCalledTimes(2));
    const [first, second] = m.api.issueMaterial.mock.calls.map(
      (call) => call[1],
    );
    expect(second).toEqual({ ...first, acknowledgedWarnings: ["over_issue"] });
  });

  it("returns a part of the batch on the order", async () => {
    showMaterials();
    await choose(
      'production:materials.actionsFor {"name":"Resin"}',
      "production:materials.return",
    );
    await type(/quantityOf/, "0.5");
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(
      dialog.getByRole("button", { name: "production:materials.return" }),
    );
    await waitFor(() =>
      expect(m.api.returnMaterial).toHaveBeenCalledWith(expect.anything(), {
        lines: [
          {
            materialId: "m2",
            quantity: "0.5",
            binId: null,
            lots: [{ lotId: "lot1", quantity: "0.5" }],
          },
        ],
        ...KEY,
      }),
    );
  });

  it("takes a move back with a reason, and shows why it can't", async () => {
    m.voidDocument.mockRejectedValueOnce(blocked("over_issue", "block"));
    showMaterials();
    await press(/takeBackOne/);
    await type("purchasing:orders.reason", "wrong plate");
    const dialog = within(await screen.findByRole("dialog"));
    const submit = dialog.getByRole("button", {
      name: "production:materials.moves.takeBack",
    });
    fireEvent.click(submit);
    await dialog.findByText(/problems.overIssue/);
    await waitFor(() =>
      expect((submit as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(submit);
    await waitFor(() => expect(m.voidDocument).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.voidDocument).toHaveBeenLastCalledWith("ws1", "d1", {
      reason: "wrong plate",
    });
  });

  it("lets someone without stock:adjust undo only their own issue of the hour", async () => {
    m.can.canAdjustStock = false;
    m.api.undoOwnIssue.mockResolvedValue({ documentId: "d1", number: "ISS-1" });
    const own = materials();
    showMaterials();
    await screen.findByText("Steel plate");
    // Not their own, or older than an hour: nothing to press.
    expect(
      screen.queryByRole("button", { name: /takeBackOne|undoOne/ }),
    ).toBeNull();
    cleanup();
    m.api.getOrderMaterials.mockResolvedValue({
      ...own,
      documents: own.documents.map((document) => ({
        ...document,
        undoUntil: "2026-12-11T11:00:00.000Z",
      })),
    });
    showMaterials();
    await press(/undoOne/);
    expect(screen.queryByRole("button", { name: /takeBackOne/ })).toBeNull();
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(
      dialog.getByRole("button", { name: "production:materials.moves.undo" }),
    );
    await waitFor(() =>
      expect(m.api.undoOwnIssue).toHaveBeenCalledWith(
        { workspaceId: "ws1", orderId: expect.any(String) },
        "d1",
        undefined,
      ),
    );
    expect(m.voidDocument).not.toHaveBeenCalled();
  });

  it("adds a material", async () => {
    m.api.addOrderMaterial.mockResolvedValue({ id: "m9" });
    showMaterials({ status: "draft" });
    await press("production:materials.form.addTitle");
    await press("choose item");
    await type("production:materials.form.quantityPer", "0.5");
    await type("production:materials.form.loss", "5");
    await press("production:materials.form.add");
    await waitFor(() =>
      expect(m.api.addOrderMaterial).toHaveBeenCalledWith(expect.anything(), {
        itemId: "i9",
        quantityPer: "0.5",
        scrapPercent: "5",
        operationId: null,
        binId: null,
        consume: "manual",
        note: null,
      }),
    );
  });

  it("removes only what was never issued", async () => {
    m.api.getOrderMaterials.mockResolvedValue(
      materials({
        materials: [material(), material({ id: "m3", issued: "0" })],
      }),
    );
    showMaterials();
    const menus = await screen.findAllByRole("button", { name: FOR_STEEL });
    fireEvent.click(menus[0] as HTMLElement);
    await screen.findByRole("menuitem", { name: "production:materials.edit" });
    expect(
      screen.queryByRole("menuitem", { name: "production:materials.remove" }),
    ).toBeNull();
  });

  it("makes a picking list and names what is missing", async () => {
    m.api.createPickingList.mockResolvedValue({
      documentId: "t1",
      number: "TR-1",
      short: [{ item: "STEEL" }],
    });
    showMaterials();
    await choose(
      "production:materials.more",
      "production:materials.picking.action",
    );
    await press("production:materials.picking.submit");
    await waitFor(() =>
      expect(m.toast.warning).toHaveBeenCalledWith(
        expect.stringContaining("STEEL"),
      ),
    );
    expect(m.api.createPickingList).toHaveBeenCalledWith(expect.anything(), {
      toBinId: null,
      idempotencyKey: expect.any(String),
    });
  });
});

describe("scan to issue", () => {
  const match = (over: Partial<MaterialMatch> = {}): MaterialMatch => ({
    materialId: "m2",
    item: item({ id: "i2", number: "RESIN", name: "Resin", tracking: "batch" }),
    lot: { id: "lot1", number: "L-1", expiresOn: null },
    bin: { id: "b1", code: "A-1" },
    quantity: "3",
    needsLot: false,
    problems: [],
    ...over,
  });
  const scan = async (matches: MaterialMatch[]) => {
    m.api.scanOrderMaterial.mockResolvedValue({ matches });
    show(<ScanIssue workspaceId="ws1" orderId="wo1" operationId="op1" />);
    await type("production:materials.scan.label", "L-1");
    await press("inventory:scan.field.find");
  };

  it("only looks for someone who may not report work", async () => {
    m.can.canReportWorkOrders = false;
    await scan([match()]);
    expect((await screen.findAllByText(/Resin/)).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: /production:materials.scan.take/ }),
    ).toBeNull();
    expect(m.api.issueMaterial).not.toHaveBeenCalled();
  });

  it("proposes what is needed and issues it with one tap", async () => {
    await scan([match()]);
    await press('production:materials.scan.take {"quantity":"3 kg"}');
    await waitFor(() =>
      expect(m.api.issueMaterial).toHaveBeenCalledWith(expect.anything(), {
        lines: [
          {
            materialId: "m2",
            quantity: "3",
            binId: "b1",
            lots: [{ lotId: "lot1", quantity: "3" }],
            scanned: true,
          },
        ],
        ...KEY,
      }),
    );
    expect(m.api.scanOrderMaterial).toHaveBeenCalledWith(expect.anything(), {
      code: "L-1",
      operationId: "op1",
    });
    await screen.findByText(/scan.done/);
  });

  it("asks for the lot when an item label was scanned", async () => {
    await scan([match({ lot: null, needsLot: true })]);
    await screen.findByText(/scan.needsLot/);
    expect(m.api.issueMaterial).not.toHaveBeenCalled();
  });

  it("says when a label is not on the order, and when a lot is blocked", async () => {
    await scan([]);
    await screen.findByText(/scan.notOnOrder/);
    m.api.scanOrderMaterial.mockResolvedValue({
      matches: [
        match({
          problems: [
            { code: "lot_on_hold", severity: "block", message: "On hold" },
          ],
        }),
      ],
    });
    await type("production:materials.scan.label", "L-1");
    await press("inventory:scan.field.find");
    await screen.findByText(/lotOnHold/);
    expect(screen.queryByRole("button", { name: /scan.take/ })).toBeNull();
  });
});

describe("finished goods", () => {
  const showOutput = (over?: Partial<MaterialOrder>) =>
    show(<OrderOutputSection workspaceId="ws1" order={order(over)} />);
  const submit = async () => {
    const dialog = within(await screen.findByRole("dialog"));
    const send = dialog.getByRole("button", {
      name: "production:output.receive",
    });
    return send as HTMLButtonElement;
  };

  it("receives what waits, and never more", async () => {
    showOutput();
    await press("production:output.receive");
    await type("production:output.quantity", "5");
    expect((await submit()).disabled).toBe(true);
    await type("production:output.quantity", "3");
    fireEvent.click(await submit());
    await waitFor(() =>
      expect(m.api.receiveOrderOutput).toHaveBeenCalledWith(expect.anything(), {
        quantity: "3",
        binId: null,
        ...KEY,
      }),
    );
  });

  it("receives the chosen serial numbers", async () => {
    m.api.getOrderOutput.mockResolvedValue(
      output({
        tracking: "serial",
        waiting: "2",
        units: [unit("1", { received: "1" }), unit("2"), unit("3"), unit("4")],
      }),
    );
    showOutput();
    await press("production:output.receive");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^SN-2/ }));
    fireEvent.click(await submit());
    await waitFor(() =>
      expect(m.api.receiveOrderOutput).toHaveBeenCalledWith(expect.anything(), {
        quantity: "1",
        binId: null,
        lots: [{ lotId: "3", quantity: "1" }],
        ...KEY,
      }),
    );
  });

  it("has no Receive without waiting pieces or the permission", async () => {
    m.can = { canReadWorkOrders: true };
    showOutput();
    await screen.findByText(/receivedOf/);
    expect(
      screen.queryByRole("button", { name: "production:output.receive" }),
    ).toBeNull();
  });

  it("offers finished units first, never scrapped or received ones", () => {
    expect(
      openUnits([
        unit("1", { status: "scrapped" }),
        unit("2", { received: "1" }),
        unit("3", { status: "in_progress" }),
        unit("4", { status: "completed" }),
      ]).map((entry) => entry.lotId),
    ).toEqual(["4", "3"]);
  });
});

describe("open demand of an item", () => {
  const demand: ItemDemand = {
    total: "15",
    sites: [{ siteId: "site1", quantity: "15" }],
    orders: [
      {
        id: "wo1",
        number: "WO-1",
        status: "released",
        dueDate: "2026-12-20",
        siteId: "site1",
        makes: { number: "BRK", revision: "A", name: "Bracket" },
        required: "20",
        needed: "15",
      },
    ],
    more: 1,
  };
  const section = (
    <ItemDemandSection workspaceId="ws1" itemId="i1" unitCode="kg" />
  );

  it("lists the orders that still need it", async () => {
    m.api.getItemDemand.mockResolvedValue(demand);
    show(section);
    const link = await screen.findByRole("link", { name: /Bracket/ });
    expect(link.getAttribute("href")).toContain("/production/orders/wo1");
    expect(link.textContent).toContain("15 kg");
    expect(screen.getByText(/demand.more/)).toBeTruthy();
  });

  it("asks nothing while Production is off", () => {
    m.apps = ["inventory"];
    const { container } = show(section);
    expect(container.textContent).toBe("");
    expect(m.api.getItemDemand).not.toHaveBeenCalled();
  });
});
