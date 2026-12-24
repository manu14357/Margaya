import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  SalesDashboard,
  SalesOrder,
  SalesOrderLine,
  SalesOrderSummary,
} from "@/fetchers/sales/orders";
import type { PublicSalesOrder } from "@/fetchers/sales/public-order";
import { HttpError } from "@/lib/http-error";
import { getSalesOrderTarget } from "@/lib/notification-text";
import { DashboardTab, dashboardCsv, salesCurrencies } from "./dashboard-tab";
import { SalesDemandSection } from "./order-demand";
import { salesOrderPatch } from "./order-edit-dialog";
import { SalesOrderLineDialog } from "./order-line-dialog";
import { SalesOrderLinkDialog } from "./order-link-dialog";
import { stillToMake, waysToMake } from "./order-make-dialog";
import { SalesOrderPage } from "./order-page";
import { SalesOrderShipDialog } from "./order-ship-dialog";
import { useSalesOrderHistory } from "./order-ui";
import { OrdersTab, orderFilters } from "./orders-tab";
import { PublicOrderStatusPage } from "./public-order-status-page";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: ["sales"] as string[],
  navigate: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
  orders: {
    listSalesOrders: vi.fn(),
    getSalesOrder: vi.fn(),
    checkSalesOrder: vi.fn(),
    confirmSalesOrder: vi.fn(),
    getSalesDashboard: vi.fn(),
    getSalesItemDemand: vi.fn(),
  },
  links: {
    listShareLinks: vi.fn(),
    createShareLink: vi.fn(),
    revokeShareLink: vi.fn(),
  },
  publicOrder: { getPublicSalesOrder: vi.fn(), getPublicOrderFile: vi.fn() },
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
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/version-display", () => ({ APP_VERSION: "1.0.0" }));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/sales/orders", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...m.orders,
}));
vi.mock("@/fetchers/purchasing/share-links", () => m.links);
vi.mock("@/fetchers/sales/public-order", () => m.publicOrder);
vi.mock("@/fetchers/sales/invoices", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listInvoices: vi.fn().mockResolvedValue({ invoices: [], total: 0 }),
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
vi.mock("@/components/public-project/margaya-branding", () => ({
  MargayaBranding: () => null,
}));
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
vi.mock("@/components/customers/customer-files", () => ({
  CustomerFiles: () => null,
}));
vi.mock("./order-properties", () => ({ SalesOrderProperties: () => null }));
vi.mock("./invoice-create-dialog", () => ({ InvoiceCreateDialog: () => null }));
vi.mock("@/components/customers/customer-picker", () => ({
  CustomerPicker: () => null,
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({
    data: [{ id: "site1", name: "Main", archivedAt: null }],
  }),
}));
vi.mock("@/components/inventory/pickers", () => ({
  SearchSelect: () => null,
  stateOf: () => "ready",
  stockItemCode: (item: { number: string }) => item.number,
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

const line = (over: Partial<SalesOrderLine> = {}): SalesOrderLine =>
  ({
    id: "l1",
    kind: "item",
    item: {
      id: "i1",
      number: "BOLT",
      name: "Bolt",
      unitCode: "EA",
      tracking: "none",
    },
    description: "Bolt",
    customerPartNumber: null,
    unitId: null,
    unitCode: "EA",
    quantity: "10",
    shippedQuantity: "4",
    invoicedQuantity: "0",
    toShipQuantity: "6",
    toInvoiceQuantity: "10",
    availableQuantity: "8",
    unitPrice: "2",
    discountPercent: "0",
    priceSource: "price_list",
    amount: "20",
    promisedDate: null,
    dueDate: "2026-12-20",
    late: false,
    shipped: false,
    fulfilment: "stock",
    closedShortAt: null,
    closedShortReason: null,
    note: null,
    taxCodeId: null,
    taxCode: null,
    taxRate: null,
    priceTrace: null,
    work: [],
    ...over,
  }) as SalesOrderLine;

const order = (over: Partial<SalesOrder> = {}): SalesOrder =>
  ({
    id: "so1",
    number: "SO-00001",
    status: "partly_shipped",
    customer: {
      id: "c1",
      name: "Studio North",
      number: "C-1",
      status: "active",
    },
    contact: null,
    quote: null,
    customerPo: "PO-9",
    owner: null,
    shipTo: null,
    billTo: null,
    site: { id: "site1", name: "Main" },
    orderDate: "2026-12-01",
    promisedDate: null,
    terms: null,
    shippingMethod: null,
    incoterm: null,
    carrier: null,
    customerNotes: null,
    internalNotes: null,
    currency: "USD",
    taxPercent: "0",
    subtotal: "20",
    tax: "0",
    taxes: [],
    total: "20",
    exchangeRate: null,
    companyCurrency: "USD",
    companyTotal: "20",
    pricesHidden: false,
    needsApproval: false,
    approval: null,
    createdBy: { id: "u1", name: "Ana" },
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    confirmedBy: null,
    confirmedAt: "2026-12-01T00:00:00.000Z",
    closedBy: null,
    closedAt: null,
    cancelledBy: null,
    cancelledAt: null,
    cancelReason: null,
    emailedAt: null,
    emailedTo: null,
    inventoryOn: true,
    productionOn: false,
    purchasingOn: false,
    allowedActions: ["ship", "invoice", "send", "share", "close", "set_dates"],
    lines: [line()],
    shipments: [],
    invoices: null,
    ...over,
  }) as SalesOrder;

const summary = (over: Partial<SalesOrderSummary> = {}): SalesOrderSummary =>
  ({
    id: "so1",
    number: "SO-00001",
    status: "partly_shipped",
    customer: { id: "c1", name: "Studio North" },
    customerPo: "PO-9",
    owner: null,
    orderDate: "2026-12-01",
    dueDate: "2026-12-02",
    late: true,
    currency: "USD",
    total: "1234.5",
    lineCount: 3,
    shippedLineCount: 1,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as SalesOrderSummary;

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
  m.apps = ["sales"];
  m.can = {
    canReadCustomers: true,
    canReadItems: true,
    canReadSalesOrders: true,
    canCreateSalesOrders: true,
    canUpdateSalesOrders: true,
    canReadSalesPrices: true,
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("two people changing the same line", () => {
  it("tells the second one, keeps both changes, and saves on the next press", async () => {
    const updateLine = { mutateAsync: vi.fn(), isPending: false };
    updateLine.mutateAsync.mockResolvedValue(order());
    const mine = order({
      status: "draft",
      allowedActions: ["edit"],
      lines: [line({ item: null, note: "Red box" })],
    });
    show(
      <SalesOrderLineDialog
        workspaceId="w1"
        order={mine}
        line={mine.lines[0]}
        mutations={
          {
            updateLine,
            addLines: { isPending: false },
          } as unknown as Parameters<
            typeof SalesOrderLineDialog
          >[0]["mutations"]
        }
        open
        onOpenChange={vi.fn()}
      />,
    );
    // Meanwhile somebody else changed the amount and the note.
    m.orders.getSalesOrder.mockResolvedValue({
      ...mine,
      lines: [{ ...mine.lines[0], quantity: "25", note: "Blue box" }],
    });
    fireEvent.change(screen.getByLabelText("sales:orders.lines.note"), {
      target: { value: "Green box" },
    });
    const save = screen.getByRole("button", {
      name: "sales:orders.lines.save",
    });
    fireEvent.click(save);
    expect(
      await screen.findByText(/records:editConflict\.clash.*Blue box/),
    ).toBeInTheDocument();
    expect(updateLine.mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("25")).toBeInTheDocument();
    expect(screen.getByLabelText("sales:orders.lines.note")).toHaveValue(
      "Green box",
    );

    // Somebody saves the promised day between our look and our save: the API
    // says so, and the form shows it instead of writing over it.
    const later = "2026-12-02T08:00:00.000Z";
    updateLine.mutateAsync.mockImplementationOnce(async () => {
      m.orders.getSalesOrder.mockResolvedValue({
        ...mine,
        updatedAt: later,
        lines: [
          {
            ...mine.lines[0],
            quantity: "25",
            note: "Blue box",
            promisedDate: "2026-12-30",
          },
        ],
      });
      throw new HttpError(409, '{"code":"CHANGED_SINCE_READ","message":"x"}');
    });
    fireEvent.click(save);
    expect(
      await screen.findByText("records:editConflict.merged"),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue("2026-12-30")).toBeInTheDocument();
    expect(updateLine.mutateAsync).toHaveBeenCalledTimes(1);

    fireEvent.click(save);
    await waitFor(() =>
      expect(updateLine.mutateAsync).toHaveBeenLastCalledWith({
        lineId: "l1",
        input: expect.objectContaining({
          quantity: "25",
          note: "Green box",
          promisedDate: "2026-12-30",
          readAt: later,
        }),
      }),
    );
  });
});

describe("small rules", () => {
  it("reads the list's filters from the address and drops made-up ones", () => {
    expect(
      orderFilters({ q: "bolt", status: "late", customerId: "c1", page: "2" }),
    ).toEqual({ q: "bolt", status: "late", customerId: "c1" });
    expect(orderFilters({ status: "lost" })).toEqual({});
  });

  it("sends only what changed, clearing with null", () => {
    const before = {
      customerId: "c1",
      contactId: "k1",
      shipToId: null,
      billToId: null,
      customerPo: "PO-1",
      ownerId: null,
      currency: "USD",
      taxPercent: "10",
      orderDate: "2026-12-01",
      promisedDate: "",
      siteId: null,
      terms: "",
      shippingMethod: "Road",
      incoterm: "FCA" as const,
      carrier: "North Haulage",
      customerNotes: "",
      internalNotes: "",
    };
    expect(
      salesOrderPatch(before, {
        ...before,
        customerPo: " ",
        currency: "eur",
        taxPercent: "7,5",
        promisedDate: "2026-12-24",
        incoterm: null,
        carrier: " ",
      }),
    ).toEqual({
      customerPo: null,
      currency: "EUR",
      taxPercent: "7.5",
      promisedDate: "2026-12-24",
      incoterm: null,
      carrier: null,
    });
    expect(salesOrderPatch(before, before)).toEqual({});
  });

  it("offers only the ways the apps and the role allow, the likeliest first", () => {
    const apps = { productionOn: true, purchasingOn: true };
    expect(
      waysToMake(apps, { item: line().item, fulfilment: "stock" }),
    ).toEqual(["work_order", "task", "purchase_request"]);
    expect(waysToMake(apps, { item: line().item, fulfilment: "buy" })).toEqual([
      "purchase_request",
      "work_order",
      "task",
    ]);
    expect(
      waysToMake(apps, { item: line().item, fulfilment: "stock" }, false),
    ).toEqual(["task", "purchase_request"]);
    expect(
      waysToMake(apps, { item: line().item, fulfilment: "buy" }, true, false),
    ).toEqual(["purchase_request", "work_order"]);
    expect(
      waysToMake(
        apps,
        { item: line().item, fulfilment: "buy" },
        false,
        true,
        false,
      ),
    ).toEqual(["task"]);
    expect(
      waysToMake(
        { productionOn: false, purchasingOn: false },
        { item: null, fulfilment: "make" },
      ),
    ).toEqual(["task"]);
  });

  it("suggests what nobody works on yet", () => {
    const work = (quantity: string, cancelled = false) =>
      ({ id: quantity, quantity, cancelled }) as SalesOrderLine["work"][number];
    expect(stillToMake(line({ work: [work("2"), work("3", true)] }))).toBe("4");
    expect(stillToMake(line({ work: [work("6")] }))).toBe("");
    expect(
      stillToMake(line({ toShipQuantity: "0.3", work: [work("0.1")] })),
    ).toBe("0.2");
  });

  it("puts the currency with the most months first", () => {
    expect(
      salesCurrencies({
        openValue: [{ currency: "EUR", total: "5", companyTotal: null }],
        shippedByMonth: [
          { month: "2026-11", currency: "USD", total: "1", companyTotal: "1" },
          { month: "2026-12", currency: "USD", total: "1", companyTotal: "1" },
        ],
        invoicedByMonth: null,
      }),
    ).toEqual(["USD", "EUR"]);
  });

  it("opens the order behind a late notice", () => {
    const eventData = { salesOrderId: "so1", orderNumber: "SO-1" };
    expect(
      getSalesOrderTarget({
        type: "sales_order_late",
        eventData,
        title: "",
        content: "",
      }),
    ).toEqual({ orderId: "so1" });
    expect(
      getSalesOrderTarget({
        type: "task_assigned",
        eventData,
        title: "",
        content: "",
      }),
    ).toBe(null);
  });

  it("tells the order's own steps in the history", () => {
    let history: ReturnType<typeof useSalesOrderHistory> | undefined;
    function Probe() {
      history = useSalesOrderHistory();
      return null;
    }
    render(<Probe />);
    expect(history?.describeAction("shipped", { shipment: "SH-1" })).toBe(
      'sales:orders.history.shipped {"shipment":"SH-1"}',
    );
    expect(
      history?.describeAction("line_closed_short", {
        line: "Bolt",
        reason: "Gone",
      }),
    ).toContain('"reason":"Gone"');
    expect(history?.describeWarning("short_stock")).toBe(
      "sales:orders.warnings.shortStock",
    );
    expect(history?.describeValue?.("status", "partly_shipped")).toBe(
      "sales:orders.status.partly_shipped",
    );
    expect(history?.describeAction("something_new", {})).toBe(null);
  });
});

describe("the list", () => {
  const list = async (rows: SalesOrderSummary[]) => {
    m.orders.listSalesOrders.mockResolvedValue({
      orders: rows,
      total: rows.length,
    });
    show(<OrdersTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);
    await screen.findByText("Studio North");
  };

  it("shows what is late and how much shipped", async () => {
    await list([summary()]);
    expect(document.body.textContent).toContain("sales:orders.lateSince");
    expect(document.body.textContent).toContain(
      'sales:orders.list.linesShipped {"count":3,"done":1}',
    );
    expect(document.body.textContent).toContain("$1,234.50");
  });

  it("never prints a hidden price as zero", async () => {
    await list([summary({ total: null })]);
    expect(screen.getByText("sales:prices.hidden")).toBeTruthy();
    expect(document.body.textContent).not.toContain("$");
  });

  it("offers no new order to someone who only reads", async () => {
    m.can = { canReadSalesOrders: true, canReadCustomers: true };
    await list([summary()]);
    expect(screen.queryByText("sales:orders.new")).toBe(null);
  });

  it("says when nothing is there, and offers to start", async () => {
    m.orders.listSalesOrders.mockResolvedValue({ orders: [], total: 0 });
    show(<OrdersTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);
    await screen.findByText("sales:orders.list.emptyTitle");
    expect(screen.getAllByText("sales:orders.new").length).toBeGreaterThan(0);
  });

  it("offers to try again when the list fails", async () => {
    m.orders.listSalesOrders.mockRejectedValue(new HttpError(500, "down"));
    show(<OrdersTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);
    await waitFor(() =>
      expect(m.orders.listSalesOrders).toHaveBeenCalledTimes(1),
    );
    await screen.findByRole("button", { name: /retry|again/i });
  });
});

describe("the order page", () => {
  const open = async (value: SalesOrder) => {
    m.orders.getSalesOrder.mockResolvedValue(value);
    show(<SalesOrderPage workspaceId="w1" orderId="so1" search={{}} />);
    await screen.findByText("Studio North");
    return {
      primary: () => screen.getByTestId("primary").textContent,
      more: () => screen.getByTestId("more").textContent,
    };
  };

  it("leads with confirming a draft", async () => {
    const page = await open(
      order({
        status: "draft",
        confirmedAt: null,
        allowedActions: ["edit", "confirm", "delete", "add_lines"],
      }),
    );
    expect(page.primary()).toBe("sales:orders.actions.confirm");
    expect(page.more()).toContain("delete");
    expect(page.more()).not.toContain("cancel");
  });

  it("leads with shipping once confirmed", async () => {
    const page = await open(order());
    expect(page.primary()).toBe("sales:orders.actions.ship");
    expect(page.more()).toContain("email");
    expect(page.more()).toContain("links");
    expect(screen.getByTestId("tabs").textContent).toBe(
      "order,shipments,files,history",
    );
  });

  it("offers shipping only with stock:move while Inventory is on", async () => {
    m.apps = ["sales", "inventory"];
    m.can = { ...m.can, canMoveStock: false };
    const page = await open(order());
    expect(page.primary()).not.toBe("sales:orders.actions.ship");
    expect(screen.queryByText("sales:orders.actions.ship")).toBeNull();
  });

  it("ships with stock:move while Inventory is on", async () => {
    m.apps = ["sales", "inventory"];
    m.can = { ...m.can, canMoveStock: true };
    const page = await open(order());
    expect(page.primary()).toBe("sales:orders.actions.ship");
  });

  it("shows a reader the order and nothing to press", async () => {
    m.can = { canReadSalesOrders: true };
    const page = await open(
      order({
        allowedActions: [],
        pricesHidden: true,
        total: null,
        subtotal: null,
        tax: null,
        lines: [line({ unitPrice: null, amount: null, discountPercent: null })],
      }),
    );
    expect(page.primary()).toBe("");
    expect(page.more()).toBe("pdf");
    expect(document.body.textContent).not.toContain("$");
    expect(screen.getAllByText("sales:prices.hidden").length).toBeGreaterThan(
      0,
    );
  });

  it("says when the order needs approval again", async () => {
    await open(order({ needsApproval: true, allowedActions: ["confirm"] }));
    expect(screen.getByText("sales:orders.banner.grownTitle")).toBeTruthy();
  });

  it("says the order isn't there, not that something broke", async () => {
    m.orders.getSalesOrder.mockRejectedValue(new HttpError(404, "Not found"));
    show(<SalesOrderPage workspaceId="w1" orderId="so1" search={{}} />);
    await screen.findByText("sales:orders.notFoundTitle");
  });

  it("names the approval before asking for it, and agrees to what it listed", async () => {
    m.orders.checkSalesOrder.mockResolvedValue({
      problems: [{ code: "short_stock", severity: "warn", message: "Short" }],
      approval: { policyName: "Over 1000" },
    });
    m.orders.confirmSalesOrder.mockResolvedValue({ outcome: "in_approval" });
    await open(
      order({
        status: "draft",
        confirmedAt: null,
        allowedActions: ["confirm", "edit"],
      }),
    );
    fireEvent.click(screen.getByText("sales:orders.actions.confirm"));
    await screen.findByText(/confirm\.needsWhy \{"policy":"Over 1000"\}/);
    fireEvent.click(screen.getByText("sales:orders.confirm.ask"));
    await waitFor(() =>
      expect(m.orders.confirmSalesOrder).toHaveBeenCalledWith(
        { workspaceId: "w1", orderId: "so1" },
        ["short_stock"],
      ),
    );
    await waitFor(() =>
      expect(m.toast.success).toHaveBeenCalledWith(
        "sales:orders.toast.sentForApproval",
      ),
    );
  });

  it("can't confirm while something stops it", async () => {
    m.orders.checkSalesOrder.mockResolvedValue({
      problems: [{ code: "no_lines", severity: "block", message: "None" }],
      approval: null,
    });
    await open(
      order({
        status: "draft",
        confirmedAt: null,
        allowedActions: ["confirm"],
      }),
    );
    fireEvent.click(screen.getByText("sales:orders.actions.confirm"));
    await screen.findByText("sales:orders.problems.noLines");
    expect(
      (screen.getByText("sales:orders.confirm.submit") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("shipping", () => {
  it("starts with everything still to ship and keeps one key per content", async () => {
    const mutateAsync = vi
      .fn()
      .mockRejectedValueOnce(new HttpError(500, "down"))
      .mockResolvedValue({ documentId: "d1", number: "SH-1" });
    show(
      <SalesOrderShipDialog
        workspaceId="w1"
        order={order({
          lines: [line(), line({ id: "l2", shipped: true })],
        })}
        ship={{ mutateAsync, isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />,
    );
    const boxes = screen.getAllByLabelText(/ship\.quantityOf/);
    expect(boxes).toHaveLength(1);
    const box = boxes[0] as HTMLInputElement;
    expect(box.value).toBe("6");
    fireEvent.change(box, { target: { value: "2" } });
    fireEvent.click(screen.getByText("sales:orders.ship.submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("sales:orders.ship.submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
    const [first, second] = mutateAsync.mock.calls.map(([input]) => input);
    expect(first).toMatchObject({
      siteId: "site1",
      lines: [{ lineId: "l1", quantity: "2", binId: null }],
    });
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    fireEvent.change(box, { target: { value: "3" } });
    fireEvent.click(screen.getByText("sales:orders.ship.submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(3));
    expect(mutateAsync.mock.calls[2]?.[0].idempotencyKey).not.toBe(
      first.idempotencyKey,
    );
  });

  it("starts with the order's shipping terms, which the shipment may change", async () => {
    const mutateAsync = vi
      .fn()
      .mockResolvedValue({ documentId: "d1", number: "SH-1" });
    show(
      <SalesOrderShipDialog
        workspaceId="w1"
        order={order({
          shippingMethod: "Road",
          incoterm: "DAP",
          carrier: "North Haulage",
          lines: [line()],
        })}
        ship={{ mutateAsync, isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />,
    );
    const method = screen.getByLabelText(
      "purchasing:shipping.method",
    ) as HTMLInputElement;
    expect(method.value).toBe("Road");
    expect(
      (screen.getByLabelText("sales:orders.ship.carrier") as HTMLInputElement)
        .value,
    ).toBe("North Haulage");
    fireEvent.change(method, { target: { value: "Air" } });
    fireEvent.click(screen.getByText("sales:orders.ship.submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({
      shippingMethod: "Air",
      incoterm: "DAP",
      carrier: "North Haulage",
    });
  });

  it("suggests no more than the site has, and nothing from an empty shelf", () => {
    show(
      <SalesOrderShipDialog
        workspaceId="w1"
        order={order({
          lines: [
            line({ availableQuantity: "2.5" }),
            line({ id: "l2", availableQuantity: "0" }),
            line({ id: "l3", availableQuantity: null }),
          ],
        })}
        ship={{ mutateAsync: vi.fn(), isPending: false } as never}
        open
        onOpenChange={vi.fn()}
      />,
    );
    const values = screen
      .getAllByLabelText(/ship\.quantityOf/)
      .map((box) => (box as HTMLInputElement).value);
    expect(values).toEqual(["2.5", "", "6"]);
    // "All" still means everything still to ship.
    fireEvent.click(screen.getByText("sales:orders.ship.all"));
    expect(
      screen
        .getAllByLabelText(/ship\.quantityOf/)
        .map((box) => (box as HTMLInputElement).value),
    ).toEqual(["6", "6", "6"]);
  });
});

describe("customer links", () => {
  const dialog = (canShowPrices: boolean) => {
    m.links.listShareLinks.mockResolvedValue({ links: [] });
    m.links.createShareLink.mockResolvedValue({
      id: "k1",
      url: "https://example.test/order-status/abc",
      expiresAt: "2027-01-01T00:00:00.000Z",
    });
    show(
      <SalesOrderLinkDialog
        workspaceId="w1"
        orderId="so1"
        canShowPrices={canShowPrices}
        open
        onOpenChange={vi.fn()}
      />,
    );
  };

  it("makes a link without prices unless asked", async () => {
    dialog(true);
    await screen.findByText("purchasing:links.empty");
    fireEvent.click(screen.getByText("purchasing:links.create"));
    await waitFor(() =>
      expect(m.links.createShareLink).toHaveBeenCalledWith("w1", {
        recordType: "sales_order",
        recordId: "so1",
        showPrices: false,
      }),
    );
  });

  it("offers prices only to someone who sees them", async () => {
    dialog(false);
    await screen.findByText("sales:orders.links.withoutPrices");
    expect(screen.queryByText("sales:orders.links.showPrices")).toBe(null);
  });
});

describe("the dashboard", () => {
  const data = (over: Partial<SalesDashboard> = {}): SalesDashboard =>
    ({
      today: "2026-12-12",
      counts: {
        toShip: 3,
        lateLines: 1,
        toInvoice: 2,
        draft: 1,
        inApproval: 0,
      },
      funnel: {
        quotes: { opportunities: 4, waiting: 2, won: 1, lost: 1 },
        orders: 5,
      },
      pricesHidden: false,
      companyCurrency: "USD",
      openValue: [{ currency: "USD", total: "120", companyTotal: "120" }],
      months: ["2026-11", "2026-12"],
      shippedByMonth: [
        { month: "2026-12", currency: "USD", total: "80", companyTotal: "80" },
      ],
      invoicedByMonth: [],
      lateLines: [
        {
          id: "l1",
          order: { id: "so1", number: "SO-1" },
          customer: { id: "c1", name: "Studio North" },
          ownerName: null,
          item: "BOLT",
          description: "Bolt",
          toShipQuantity: "6",
          unitCode: "EA",
          dueDate: "2026-12-10",
        },
      ],
      moreLateLines: false,
      recentOrders: [
        {
          id: "so9",
          number: "SO-9",
          status: "draft",
          customer: { id: "c1", name: "Studio North" },
          promisedDate: null,
          createdAt: "2026-12-11T10:00:00.000Z",
        },
      ],
      myOrders: [],
      ...over,
    }) as SalesDashboard;

  it("opens the orders behind a figure and shows the money", async () => {
    m.orders.getSalesDashboard.mockResolvedValue(data());
    show(
      <DashboardTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />,
    );
    const late = await screen.findByLabelText("sales:dashboard.lateLines: 1");
    expect(late.getAttribute("href")).toContain("status=late");
    expect(
      screen.getByRole("img", { name: "sales:dashboard.shipped" }),
    ).toBeTruthy();
    expect(document.body.textContent).toContain("$120.00");
    // The newest orders and "Assigned to me" open each order.
    expect(
      screen.getByText("SO-9").closest("a")?.getAttribute("href"),
    ).toContain("so9");
    expect(screen.getByText("sales:dashboard.noMyOrders")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "sales:dashboard.csv.download" }),
    ).toBeTruthy();
  });

  it("asks for one customer's figures", async () => {
    m.orders.getSalesDashboard.mockResolvedValue(data());
    show(
      <DashboardTab
        workspaceId="w1"
        search={{ customerId: "c1", view: "6" }}
        onSearchChange={vi.fn()}
      />,
    );
    await screen.findByText("sales:dashboard.recentOrders");
    expect(m.orders.getSalesDashboard).toHaveBeenCalledWith("w1", 6, "c1");
  });

  it("writes the month figures as CSV, every currency in every month", () => {
    expect(
      dashboardCsv(
        {
          months: ["2026-11", "2026-12"],
          shippedByMonth: [
            {
              month: "2026-12",
              currency: "USD",
              total: "80",
              companyTotal: "80",
            },
          ],
          invoicedByMonth: [
            {
              month: "2026-11",
              currency: "EUR",
              total: "1,5",
              companyTotal: null,
            },
          ],
        },
        ["Month", "Currency", "Shipped", "Invoiced"],
      ).split("\r\n"),
    ).toEqual([
      "Month,Currency,Shipped,Invoiced",
      '2026-11,EUR,0,"1,5"',
      "2026-11,USD,0,0",
      "2026-12,EUR,0,0",
      "2026-12,USD,80,0",
    ]);
  });

  it("says the amounts are hidden instead of drawing empty charts", async () => {
    m.orders.getSalesDashboard.mockResolvedValue(
      data({
        pricesHidden: true,
        openValue: null,
        shippedByMonth: null,
        invoicedByMonth: null,
        counts: {
          toShip: 3,
          lateLines: 0,
          toInvoice: null,
          draft: 0,
          inApproval: 0,
        },
      }),
    );
    show(
      <DashboardTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />,
    );
    await screen.findByText("sales:dashboard.pricesHidden");
    expect(screen.queryByRole("img")).toBe(null);
    expect(screen.queryByText("sales:dashboard.toInvoice")).toBe(null);
    expect(document.body.textContent).not.toContain("$");
  });
});

describe("the customer's page", () => {
  const page = (over: Partial<PublicSalesOrder> = {}): PublicSalesOrder =>
    ({
      company: {
        name: "Acme Works",
        address: [],
        phone: null,
        email: null,
        website: null,
      },
      customerName: "Studio North",
      number: "SO-00001",
      status: "partly_shipped",
      customerPo: "PO-9",
      orderDate: "2026-12-01",
      promisedDate: "2026-12-20",
      shipTo: [],
      customerNotes: null,
      pricesShown: false,
      currency: null,
      currencyDigits: 2,
      subtotal: null,
      tax: null,
      total: null,
      lines: [
        {
          kind: "item",
          itemNumber: "BOLT",
          description: "Bolt",
          customerPartNumber: null,
          unitCode: "EA",
          quantity: "10",
          shippedQuantity: "4",
          closedShort: false,
          promisedDate: null,
          amount: null,
        },
      ],
      shipments: [
        {
          number: "SH-1",
          shippedOn: "2026-12-05",
          carrier: "Post",
          trackingNumber: "T-1",
        },
      ],
      files: [],
      ...over,
    }) as PublicSalesOrder;

  it("shows what left and what is to come, without prices", async () => {
    m.publicOrder.getPublicSalesOrder.mockResolvedValue(page());
    show(<PublicOrderStatusPage token="tok" />);
    await screen.findByText("SO-00001");
    expect(m.publicOrder.getPublicSalesOrder).toHaveBeenCalledWith("tok");
    expect(document.body.textContent).toContain(
      "publicOrder:status.partly_shipped",
    );
    expect(document.body.textContent).toContain('"number":"T-1"');
    expect(document.body.textContent).not.toContain("$");
    expect(screen.queryByText("publicOrder:total")).toBe(null);
  });

  it("shows prices when the link has them", async () => {
    m.publicOrder.getPublicSalesOrder.mockResolvedValue(
      page({
        pricesShown: true,
        currency: "USD",
        subtotal: "20",
        tax: "0",
        total: "20",
        lines: [{ ...page().lines[0], amount: "20" } as never],
      }),
    );
    show(<PublicOrderStatusPage token="tok" />);
    await screen.findByText("publicOrder:total");
    expect(document.body.textContent).toContain("$20.00");
  });

  it("says the same thing for every link that doesn't open", async () => {
    m.publicOrder.getPublicSalesOrder.mockRejectedValue(
      new HttpError(404, "gone"),
    );
    show(<PublicOrderStatusPage token="tok" />);
    await screen.findByText("purchasing:public.unavailableTitle");
  });
});

describe("demand on an item", () => {
  it("lists the open orders that still need the item", async () => {
    m.orders.getSalesItemDemand.mockResolvedValue({
      total: "6",
      orders: [
        {
          id: "so1",
          number: "SO-1",
          status: "open",
          customerName: "Studio North",
          quantity: "6",
          dueDate: "2026-12-10",
          late: true,
        },
      ],
      more: 2,
    });
    show(<SalesDemandSection workspaceId="w1" itemId="i1" unitCode="EA" />);
    await screen.findByText("Studio North");
    expect(document.body.textContent).toContain(
      'sales:orders.demand.more {"count":2}',
    );
  });

  it("shows nothing while Sales is off", async () => {
    m.apps = [];
    show(<SalesDemandSection workspaceId="w1" itemId="i1" unitCode="EA" />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(m.orders.getSalesItemDemand).not.toHaveBeenCalled();
    expect(document.body.textContent).toBe("");
  });
});
