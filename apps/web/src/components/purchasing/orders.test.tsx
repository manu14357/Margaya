import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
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
  Order,
  OrderLine,
  OrderSummary,
  PurchasingDashboard,
} from "@/fetchers/purchasing/orders";
import { useOrderMutations } from "@/hooks/mutations/purchasing/use-order-mutations";
import { HttpError } from "@/lib/http-error";
import { getPurchaseOrderTarget } from "@/lib/notification-text";
import { DashboardTab, spendCurrencies } from "./dashboard-tab";
import { orderPatch } from "./order-edit-dialog";
import { OrderEmailDialog, readAddresses } from "./order-email-dialog";
import { nextDue, OrderPage } from "./order-page";
import { OrderReceiveDialog } from "./order-receive-dialog";
import { OrdersTab, orderFilters } from "./orders-tab";

const m = vi.hoisted(() => ({
  streamAiHelp: vi.fn(),
  can: {} as Record<string, boolean>,
  navigate: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
  orders: {
    listOrders: vi.fn(),
    getOrder: vi.fn(),
    checkRelease: vi.fn(),
    releaseOrder: vi.fn(),
    addOrderLines: vi.fn(),
    getEmailDraft: vi.fn(),
    getPurchasingDashboard: vi.fn(),
  },
  apps: [] as string[],
  listItemLots: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({
    children,
    className,
    to,
    params = {},
    search,
    "aria-label": label,
  }: {
    children?: ReactNode;
    className?: string;
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
    "aria-label"?: string;
  }) => (
    <a
      className={className}
      aria-label={label}
      href={`${to.replace(/\$(\w+)/g, (_, key) => params[key] ?? "")}${
        search ? `?${new URLSearchParams(search)}` : ""
      }`}
    >
      {children}
    </a>
  ),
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
    new Proxy(
      { isCheckingPermissions: false },
      {
        get: (target, key: string) =>
          key in target
            ? target[key as keyof typeof target]
            : () => m.can[key] ?? false,
      },
    ),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/version-display", () => ({ APP_VERSION: "1.0.0" }));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/ai/commercial", () => ({ streamAiHelp: m.streamAiHelp }));
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => ({ available: true }),
}));
vi.mock("@/components/editor/ai/use-ai-locale", () => ({
  useAiLocale: () => "en-US",
}));
vi.mock("@/fetchers/purchasing/orders", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...m.orders,
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/common/layout", () => ({
  default: Object.assign(
    ({ children }: { children: ReactNode }) => <>{children}</>,
    {
      TopBar: () => null,
      Content: ({ children }: { children: ReactNode }) => <>{children}</>,
    },
  ),
}));
vi.mock("@/components/common/header/top-bar-back", () => ({
  TopBarBack: () => null,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/app-record/record-favorite-button", () => ({
  default: () => null,
}));
vi.mock("@/components/app-record/record-history", () => ({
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
vi.mock("./order-properties", () => ({ OrderProperties: () => null }));
vi.mock("./supplier-picker", () => ({ SupplierPicker: () => null }));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({
    data: [{ id: "site1", name: "Main", archivedAt: null }],
  }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/fetchers/lot/settings", () => ({ listItemLots: m.listItemLots }));
vi.mock("@/components/inventory/pickers", () => ({
  SearchSelect: () => null,
  stateOf: () => "ready",
  SitePicker: () => null,
  BinPicker: () => null,
  QuantityInput: (props: {
    label: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label={props.label}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));
vi.mock("@/components/charts/bar-chart", () => ({
  default: ({ ariaLabel }: { ariaLabel: string }) => (
    <div role="img" aria-label={ariaLabel} />
  ),
}));
// The page's shell has its own tests.
vi.mock("@/components/record-page/record-page-shell", () => ({
  RecordPrimaryAction: (props: {
    label: string;
    disabled?: boolean;
    onClick: () => void;
  }) => (
    <button type="button" disabled={props.disabled} onClick={props.onClick}>
      {props.label}
    </button>
  ),
  RecordPageShell: (props: {
    title: string;
    primaryAction: ReactNode;
    moreActions: { id: string; label: string; onSelect: () => void }[];
    banner: ReactNode;
    tabs: { value: string }[];
    children: ReactNode;
  }) => (
    <main>
      <h1>{props.title}</h1>
      <div data-testid="primary">{props.primaryAction}</div>
      <div data-testid="more">
        {props.moreActions.map((action) => (
          <button key={action.id} type="button" onClick={action.onSelect}>
            {action.id}
          </button>
        ))}
      </div>
      <div data-testid="tabs">{props.tabs.map((tab) => tab.value).join()}</div>
      {props.banner}
      {props.children}
    </main>
  ),
}));

const line = (over: Partial<OrderLine> = {}): OrderLine =>
  ({
    id: "l1",
    kind: "item",
    item: {
      id: "i1",
      number: "IT-1",
      name: "Bolt",
      unitCode: "EA",
      tracking: "none",
    },
    description: "Bolt",
    supplierPartNumber: null,
    quantity: "10",
    unitId: "u1",
    unitCode: "BOX",
    conversionFactor: "12",
    unitPrice: "2.5",
    setupPrice: "0",
    amount: "25",
    requiredDate: null,
    promisedDate: null,
    dueDate: "2026-12-20",
    late: false,
    receivedQuantity: "4",
    outstandingQuantity: "6",
    complete: false,
    shortClosedAt: null,
    shortClosedBy: null,
    lastReceivedAt: null,
    task: null,
    note: null,
    taxCodeId: null,
    taxCode: null,
    taxRate: null,
    ...over,
  }) as OrderLine;

const order = (over: Partial<Order> = {}): Order =>
  ({
    id: "po1",
    number: "PO-00001",
    status: "released",
    amending: false,
    changeReason: null,
    revision: 1,
    supplier: { id: "s1", name: "Acme", status: "active" },
    contact: { id: "c1", name: "Mia", email: "mia@acme.test", phone: null },
    location: null,
    currency: "USD",
    orderDate: "2026-12-01",
    requiredDate: null,
    promisedDate: null,
    supplierReference: null,
    shipToSite: { id: "site1", name: "Main" },
    shipToText: null,
    paymentTerms: null,
    internalNotes: null,
    supplierNotes: null,
    subtotal: "25",
    shippingCost: "0",
    taxAmount: "0",
    taxFromCodes: false,
    taxes: [],
    total: "25",
    approvedTotal: "25",
    pricesHidden: false,
    project: null,
    buyer: null,
    createdBy: { id: "u1", name: "Ana" },
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    releasedBy: null,
    releasedAt: "2026-12-01T00:00:00.000Z",
    closedBy: null,
    closedAt: null,
    closeReason: null,
    sentAt: null,
    sentTo: null,
    acknowledgedAt: null,
    acknowledgedBy: null,
    acknowledgementNote: null,
    approval: null,
    approvalTask: null,
    requestTask: null,
    supplierQuote: null,
    inventoryOn: true,
    allowedActions: ["receive", "send", "amend", "confirm", "close"],
    lines: [line()],
    receipts: [],
    ...over,
  }) as Order;

const summary = (over: Partial<OrderSummary> = {}): OrderSummary =>
  ({
    id: "po1",
    number: "PO-00001",
    status: "partially_received",
    amending: false,
    revision: 1,
    supplier: { id: "s1", name: "Acme" },
    buyer: null,
    project: null,
    orderDate: null,
    requiredDate: null,
    promisedDate: null,
    dueDate: "2026-12-01",
    late: true,
    currency: "USD",
    total: "1234.5",
    lineCount: 2,
    completeLineCount: 1,
    sentAt: null,
    acknowledgedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as OrderSummary;

const show = (node: ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {node}
    </QueryClientProvider>,
  );

beforeEach(() => {
  m.can = {
    canReadSuppliers: true,
    canReadItems: true,
    canCreatePurchaseOrders: true,
    canUpdatePurchaseOrders: true,
    canReleasePurchaseOrders: true,
    canUpdateSuppliers: true,
    canMoveStock: true,
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("small rules", () => {
  it("reads the list's filters from the address and drops made-up ones", () => {
    expect(
      orderFilters({ q: "bolt", status: "open,nope,late", supplierId: "s1" }),
    ).toEqual({ q: "bolt", status: "open,late", supplierId: "s1" });
    expect(orderFilters({ status: "nope", view: "x" })).toEqual({});
  });

  it("sends only the details that changed, without the old supplier's contact", () => {
    const before = {
      supplierId: "s1" as string | null,
      contactId: "c1" as string | null,
      locationId: null as string | null,
      currency: "USD",
      orderDate: "",
      requiredDate: "2026-12-20",
      promisedDate: "",
      supplierReference: "",
      shipToSiteId: null as string | null,
      shipToText: "",
      paymentTerms: "30 days",
      shippingMethod: "",
      incoterm: null,
      carrier: "",
      shippingCost: "0",
      taxAmount: "0",
      projectId: null as string | null,
      buyerId: null as string | null,
      supplierNotes: "",
      internalNotes: "",
    };
    expect(orderPatch(before, before)).toEqual({});
    expect(
      orderPatch(before, {
        ...before,
        requiredDate: "",
        currency: "eur",
        shippingCost: "",
        paymentTerms: "  ",
      }),
    ).toEqual({
      requiredDate: null,
      currency: "EUR",
      paymentTerms: null,
      shippingCost: "0",
    });
    expect(
      orderPatch(before, { ...before, supplierId: "s2", contactId: "c9" }),
    ).toEqual({ supplierId: "s2" });
  });

  it("splits typed addresses and keeps each once", () => {
    expect(readAddresses(" a@x.test; b@x.test,a@x.test\nc@x.test ")).toEqual([
      "a@x.test",
      "b@x.test",
      "c@x.test",
    ]);
  });

  it("finds the next day something still to come is due", () => {
    expect(
      nextDue({
        lines: [
          line({ dueDate: "2026-12-01", complete: true }),
          line({ dueDate: "2026-12-09", late: true }),
          line({ dueDate: "2026-12-20" }),
          line({ dueDate: null }),
        ],
      }),
    ).toEqual({ dueDate: "2026-12-09", late: true });
    expect(nextDue({ lines: [line({ complete: true })] })).toBeNull();
  });

  it("puts the currency with the most orders first", () => {
    expect(
      spendCurrencies({
        openValue: [{ currency: "GBP", total: "1" }],
        spendByMonth: [
          { month: "2026-11", currency: "EUR", orders: 1, total: "9000" },
          { month: "2026-11", currency: "USD", orders: 2, total: "5" },
        ],
      }),
    ).toEqual(["USD", "EUR", "GBP"]);
    expect(spendCurrencies({ openValue: null, spendByMonth: null })).toEqual(
      [],
    );
  });

  it("opens the order behind a notification", () => {
    const told = {
      title: null,
      content: null,
      eventData: { purchaseOrderId: "po1", workspaceId: "w1" },
    };
    expect(
      getPurchaseOrderTarget({ type: "purchase_order_late", ...told }),
    ).toEqual({ orderId: "po1" });
    expect(
      getPurchaseOrderTarget({ type: "task_assigned", ...told }),
    ).toBeNull();
  });
});

describe("the list", () => {
  const list = () =>
    show(<OrdersTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);

  it("shows what is late and how many lines arrived", async () => {
    m.orders.listOrders.mockResolvedValue({ orders: [summary()], total: 1 });
    list();
    await screen.findByText("Acme");
    expect(screen.getByText("$1,234.50")).toBeTruthy();
    expect(
      screen.getByText(/list\.linesDone \{"done":1,"count":2\}/),
    ).toBeTruthy();
  });

  it("never prints a hidden price as zero", async () => {
    m.orders.listOrders.mockResolvedValue({
      orders: [summary({ total: null })],
      total: 1,
    });
    list();
    await screen.findByText("Acme");
    expect(document.body.textContent).not.toMatch(/\$|0\.00/);
  });

  it("offers no new order to someone who only reads", async () => {
    m.can = { canReadSuppliers: true };
    m.orders.listOrders.mockResolvedValue({ orders: [], total: 0 });
    list();
    await screen.findByText("purchasing:orders.list.emptyTitle");
    expect(screen.queryByText("purchasing:orders.new")).toBeNull();
  });
});

describe("the order page", () => {
  const open = async (value: Order) => {
    m.orders.getOrder.mockResolvedValue(value);
    show(<OrderPage workspaceId="w1" orderId="po1" search={{}} />);
    await screen.findByText("Acme");
    return {
      primary: () => screen.getByTestId("primary").textContent,
      more: () => screen.getByTestId("more").textContent,
    };
  };

  it("leads with sending and receiving once released", async () => {
    const page = await open(order());
    expect(page.primary()).toBe(
      "purchasing:orders.actions.sendpurchasing:orders.actions.receive",
    );
    expect(page.more()).toContain("amend");
    expect(page.more()).not.toContain("delete");
  });

  it("doesn't offer receiving into stock without stock:move", async () => {
    m.can = { ...m.can, canMoveStock: false };
    const page = await open(order());
    expect(page.primary()).toContain("purchasing:orders.actions.send");
    expect(page.primary()).not.toContain("actions.receive");
  });

  it("shows a reader the order and nothing to press", async () => {
    m.can = {};
    const page = await open(
      order({
        allowedActions: [],
        pricesHidden: true,
        total: null,
        subtotal: null,
        shippingCost: null,
        taxAmount: null,
        lines: [line({ unitPrice: null, setupPrice: null, amount: null })],
      }),
    );
    expect(page.primary()).toBe("");
    expect(page.more()).toBe("pdf");
    expect(document.body.textContent).not.toContain("$");
  });

  it("shows the tax code of a line", async () => {
    await open(
      order({
        lines: [line({ taxCodeId: "t1", taxCode: "VAT", taxRate: "20.000" })],
      }),
    );
    expect(document.body.textContent).toContain("sales:taxes.row");
  });

  it("has receipts and revisions only after a release", async () => {
    await open(
      order({
        status: "draft",
        revision: 0,
        allowedActions: ["release", "edit", "delete", "cancel"],
      }),
    );
    expect(screen.getByTestId("tabs").textContent).toBe("order,files,history");
  });

  it("names the approval before asking for it, and agrees to what it listed", async () => {
    m.orders.checkRelease.mockResolvedValue({
      problems: [{ code: "no_price", severity: "warn", message: "No price" }],
      approval: { policyName: "Over 1000" },
    });
    m.orders.releaseOrder.mockResolvedValue({ outcome: "in_approval" });
    await open(
      order({ status: "draft", revision: 0, allowedActions: ["release"] }),
    );
    fireEvent.click(screen.getByText("purchasing:orders.actions.release"));
    await screen.findByText(/release\.needsWhy \{"policy":"Over 1000"\}/);
    fireEvent.click(screen.getByText("purchasing:orders.release.ask"));
    await waitFor(() =>
      expect(m.orders.releaseOrder).toHaveBeenCalledWith(
        { workspaceId: "w1", orderId: "po1" },
        { acknowledgedWarnings: ["no_price"] },
      ),
    );
  });

  it("can't release while something stops it", async () => {
    m.orders.checkRelease.mockResolvedValue({
      problems: [{ code: "x", severity: "block", message: "Stopped" }],
      approval: null,
    });
    await open(
      order({ status: "draft", revision: 0, allowedActions: ["release"] }),
    );
    fireEvent.click(screen.getByText("purchasing:orders.actions.release"));
    await screen.findByText("purchasing:orders.release.blocked");
    const submit = screen
      .getByText("purchasing:orders.release.submit")
      .closest("button");
    expect(submit?.hasAttribute("disabled")).toBe(true);
  });
});

describe("receiving", () => {
  it("starts with everything still to come and uses one key per content", async () => {
    const mutateAsync = vi
      .fn()
      .mockRejectedValueOnce(new HttpError(500, "down"))
      .mockResolvedValue({ documentId: "d1", number: "RC-1" });
    show(
      <OrderReceiveDialog
        workspaceId="w1"
        order={order({
          lines: [line(), line({ id: "l2", complete: true })],
        })}
        receive={{ mutateAsync, isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />,
    );
    const box = screen.getByLabelText(
      /receive\.quantityOf/,
    ) as HTMLInputElement;
    expect(box.value).toBe("6");
    fireEvent.change(box, { target: { value: "2.5" } });
    fireEvent.click(screen.getByText("purchasing:orders.receive.submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(m.toast.success).not.toHaveBeenCalled());
    fireEvent.click(screen.getByText("purchasing:orders.receive.submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
    const [first, second] = mutateAsync.mock.calls.map(([input]) => input);
    expect(first).toMatchObject({
      siteId: "site1",
      lines: [{ lineId: "l1", quantity: "2.5", binId: null }],
    });
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
  });

  it("splits a line into parts, each sent as its own receipt line", async () => {
    const mutateAsync = vi
      .fn()
      .mockResolvedValue({ documentId: "d1", number: "RC-1" });
    show(
      <OrderReceiveDialog
        workspaceId="w1"
        order={order({ lines: [line()] })}
        receive={{ mutateAsync, isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText(/receive\.quantityOf/), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByText("purchasing:orders.receive.split"));
    fireEvent.change(screen.getByLabelText(/receive\.partQuantityOf/), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByText("purchasing:orders.receive.submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync.mock.calls[0]?.[0].lines).toEqual([
      { lineId: "l1", quantity: "4", binId: null },
      { lineId: "l1", quantity: "2", binId: null },
    ]);
  });

  it("asks which batch arrived, counted in the item's own unit", async () => {
    m.apps = ["lots"];
    m.listItemLots.mockResolvedValue({
      tracking: "batch",
      unit: { code: "EA", decimals: 0 },
      shelfLifeMode: "none",
      expiredPolicy: "block",
      properties: [],
      lots: [],
      more: false,
    });
    const mutateAsync = vi
      .fn()
      .mockResolvedValue({ documentId: "d1", number: "RC-1" });
    const tracked = line();
    show(
      <OrderReceiveDialog
        workspaceId="w1"
        order={order({
          lines: [
            {
              ...tracked,
              item: { ...tracked.item, tracking: "batch" },
            } as OrderLine,
          ],
        })}
        receive={{ mutateAsync, isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.change(await screen.findByLabelText("lots:fields.number"), {
      target: { value: "H-1" },
    });
    fireEvent.click(screen.getByText("purchasing:orders.receive.submit"));
    // 6 boxes of 12.
    await waitFor(() =>
      expect(mutateAsync.mock.calls[0]?.[0].lines).toEqual([
        {
          lineId: "l1",
          quantity: "6",
          binId: null,
          lots: [{ number: "H-1", quantity: "72" }],
        },
      ]),
    );
    m.apps = [];
  });

  it("saves prices to the supplier only when ticked, and only for who may", async () => {
    const mutateAsync = vi
      .fn()
      .mockResolvedValue({ documentId: "d1", number: "RC-1" });
    const dialog = (
      <OrderReceiveDialog
        workspaceId="w1"
        order={order({ lines: [line()] })}
        receive={{ mutateAsync, isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />
    );
    const { unmount } = show(dialog);
    const box = screen.getByRole("checkbox", {
      name: "purchasing:orders.receive.savePrices",
    });
    expect(box.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByText("purchasing:orders.receive.submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync.mock.calls[0]?.[0].savePrices).toBeUndefined();
    unmount();

    mutateAsync.mockClear();
    const again = show(dialog);
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "purchasing:orders.receive.savePrices",
      }),
    );
    fireEvent.click(screen.getByText("purchasing:orders.receive.submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync.mock.calls[0]?.[0].savePrices).toBe(true);
    again.unmount();

    m.can.canUpdateSuppliers = false;
    show(dialog);
    expect(
      screen.queryByRole("checkbox", {
        name: "purchasing:orders.receive.savePrices",
      }),
    ).toBeNull();
  });

  it("books a changed quantity under a key of its own", async () => {
    const mutateAsync = vi.fn().mockRejectedValue(new HttpError(500, "down"));
    show(
      <OrderReceiveDialog
        workspaceId="w1"
        order={order({ lines: [line()] })}
        receive={{ mutateAsync, isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />,
    );
    const send = async (quantity: string, times: number) => {
      fireEvent.change(screen.getByLabelText(/receive\.quantityOf/), {
        target: { value: quantity },
      });
      fireEvent.click(screen.getByText("purchasing:orders.receive.submit"));
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(times));
    };
    await send("2", 1);
    await send("3", 2);
    const keys = mutateAsync.mock.calls.map(([input]) => input.idempotencyKey);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).not.toBe(keys[0]);
  });
});

describe("a fast second press", () => {
  function AddTwice() {
    const { addLines } = useOrderMutations("w1", "po1");
    const add = (quantity: string) =>
      addLines.mutate([{ itemId: "i1", quantity }]);
    return (
      <>
        <button type="button" onClick={() => add("1")}>
          one
        </button>
        <button type="button" onClick={() => add("2")}>
          two
        </button>
      </>
    );
  }

  it("adds a line once, and again after the first is done", async () => {
    let finish = (_: Order) => {};
    m.orders.addOrderLines.mockImplementation(
      () =>
        new Promise<Order>((resolve) => {
          finish = resolve;
        }),
    );
    show(<AddTwice />);
    fireEvent.click(screen.getByText("one"));
    fireEvent.click(screen.getByText("one"));
    await waitFor(() => expect(m.orders.addOrderLines).toHaveBeenCalled());
    await act(async () => {});
    expect(m.orders.addOrderLines).toHaveBeenCalledTimes(1);
    // Another line is another write.
    fireEvent.click(screen.getByText("two"));
    await waitFor(() =>
      expect(m.orders.addOrderLines).toHaveBeenCalledTimes(2),
    );
    await act(async () => finish(order()));
    fireEvent.click(screen.getByText("two"));
    await waitFor(() =>
      expect(m.orders.addOrderLines).toHaveBeenCalledTimes(3),
    );
  });
});

describe("sending", () => {
  it("sends the written draft with one key, however often it is pressed", async () => {
    m.orders.getEmailDraft.mockResolvedValue({
      available: true,
      to: ["mia@acme.test"],
      subject: "Order PO-00001",
      message: "Hello",
      sentAt: null,
      sentTo: null,
    });
    const mutate = vi.fn();
    show(
      <OrderEmailDialog
        workspaceId="w1"
        order={order()}
        email={{ mutate, mutateAsync: mutate, isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />,
    );
    await screen.findByDisplayValue("mia@acme.test");
    const send = screen.getByText("purchasing:orders.send.submit");
    fireEvent.click(send);
    fireEvent.click(send);
    await waitFor(() => expect(mutate).toHaveBeenCalled());
    const keys = new Set(
      mutate.mock.calls.map(([input]) => input.idempotencyKey),
    );
    expect(keys.size).toBe(1);
  });
});

describe("a message about late lines", () => {
  const text = "Hello Mia,\n\nPO-00001 was due on 2026-12-05.\n\nAna";
  const open = async (available: boolean) => {
    m.streamAiHelp.mockImplementation(
      async (_id: string, _topic: unknown, _locale: unknown, on) => {
        on.onDelta?.(text);
        on.onDone?.({});
        return text;
      },
    );
    m.orders.getEmailDraft.mockResolvedValue({
      available,
      to: ["mia@acme.test"],
      subject: "Order PO-00001",
      message: "Hello",
      sentAt: null,
      sentTo: null,
    });
    show(
      <OrderEmailDialog
        workspaceId="w1"
        order={order({ lines: [line({ late: true })] })}
        email={{ mutateAsync: vi.fn(), isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByText("ai:commercial.draftLate"));
    await screen.findByText(/PO-00001 was due/);
  };

  it("goes into the email when the server sends one", async () => {
    await open(true);
    fireEvent.click(screen.getByText("ai:commercial.use"));
    expect(
      screen.getByLabelText<HTMLTextAreaElement>(
        "purchasing:orders.send.message",
      ).value,
    ).toBe(text);
  });

  it("is there to copy when the server has no email", async () => {
    await open(false);
    expect(screen.getByText("ai:commercial.copy")).toBeTruthy();
    expect(screen.queryByText("ai:commercial.use")).toBeNull();
  });
});

describe("the dashboard", () => {
  const dashboard = (over: Partial<PurchasingDashboard> = {}) =>
    ({
      today: "2026-12-10",
      counts: {
        open: 3,
        late: 1,
        dueSoon: 1,
        unconfirmed: 2,
        draft: 0,
        inApproval: 0,
      },
      pricesHidden: false,
      openValue: [{ currency: "USD", total: "100" }],
      months: ["2026-11", "2026-12"],
      spendByMonth: [
        { month: "2026-12", currency: "USD", orders: 1, total: "100" },
      ],
      spendBySupplier: [
        {
          supplierId: "s1",
          name: "Acme",
          currency: "USD",
          orders: 1,
          total: "100",
        },
      ],
      lateLines: [],
      moreLateLines: false,
      ...over,
    }) as PurchasingDashboard;
  const open = (data: PurchasingDashboard) => {
    m.orders.getPurchasingDashboard.mockResolvedValue(data);
    show(
      <DashboardTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />,
    );
  };

  it("opens the orders behind a figure", async () => {
    open(dashboard());
    const link = await screen.findByRole("link", {
      name: "purchasing:dashboard.late: 1",
    });
    expect(link.getAttribute("href")).toContain("status=late");
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("says the amounts are hidden instead of drawing empty charts", async () => {
    open(
      dashboard({
        pricesHidden: true,
        openValue: null,
        spendByMonth: null,
        spendBySupplier: null,
      }),
    );
    await screen.findByText("purchasing:dashboard.pricesHidden");
    expect(screen.queryByRole("img")).toBeNull();
    expect(within(document.body).queryByText(/openValue/)).toBeNull();
  });
});
