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
  Invoice,
  InvoiceLine,
  InvoiceSummary,
  OrderLinesToInvoice,
} from "@/fetchers/sales/invoices";
import { HttpError } from "@/lib/http-error";
import { InvoiceCreateDialog } from "./invoice-create-dialog";
import { InvoicePage } from "./invoice-page";
import { InvoicesOwedStrip } from "./invoices-owed";
import { InvoicesTab } from "./invoices-tab";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: [] as string[],
  navigate: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
  api: {
    listInvoices: vi.fn(),
    getInvoice: vi.fn(),
    getInvoicesOwed: vi.fn(),
    listOrdersToInvoice: vi.fn(),
    getOrderLinesToInvoice: vi.fn(),
    createInvoice: vi.fn(),
    markInvoiceSent: vi.fn(),
    markInvoicePaid: vi.fn(),
    voidInvoice: vi.fn(),
    copyInvoice: vi.fn(),
    getInvoiceEmailDraft: vi.fn(),
    sendInvoiceEmail: vi.fn(),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({
    children,
    to,
    params = {},
  }: {
    children?: ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a href={to.replace(/\$(\w+)/g, (_, key) => params[key] ?? "")}>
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
    new Proxy({}, { get: (_, key: string) => () => m.can[key] ?? false }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isPending: false,
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/version-display", () => ({ APP_VERSION: "1.0.0" }));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/sales/invoices", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...m.api,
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
vi.mock("@/components/record-page/record-comments", () => ({
  RecordComments: () => null,
}));
vi.mock("@/components/customers/customer-files", () => ({
  CustomerFiles: () => null,
}));
vi.mock("@/components/customers/customer-picker", () => ({
  CustomerPicker: () => null,
}));
vi.mock("@/components/inventory/pickers", () => ({
  SearchSelect: () => null,
  stateOf: () => "ready",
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
    moreActions: { id: string; onSelect: () => void }[];
    banner: ReactNode;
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
      {props.banner}
      {props.children}
    </main>
  ),
}));

const line = (over: Partial<InvoiceLine> = {}): InvoiceLine => ({
  id: "l1",
  item: { id: "i1", number: "IT-1", name: "Bracket" },
  description: "Bracket",
  customerPartNumber: null,
  quantity: "4",
  unitId: "u1",
  unitCode: "EA",
  unitPrice: "2.5",
  discountPercent: null,
  amount: "10",
  orderLine: null,
  taxCodeId: null,
  taxCode: null,
  taxRate: null,
  ...over,
});

const invoice = (over: Partial<Invoice> = {}): Invoice => ({
  id: "inv1",
  number: "INV-00001",
  kind: "invoice",
  status: "draft",
  overdue: false,
  customer: { id: "c1", name: "Globex", number: "C-1", status: "active" },
  contact: null,
  billToId: null,
  billTo: [],
  order: { id: "so1", number: "SO-00001" },
  serviceJob: null,
  customerPo: null,
  currency: "USD",
  taxPercent: "0",
  invoiceDate: "2026-12-01",
  dueDate: "2026-12-31",
  terms: null,
  customerNotes: null,
  subtotal: "10",
  tax: "0",
  taxes: [],
  total: "10",
  exchangeRate: null,
  companyCurrency: "USD",
  companyTotal: "10",
  pricesHidden: false,
  createdBy: { id: "u1", name: "Ana" },
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  sentBy: null,
  sentAt: null,
  emailedAt: null,
  emailedTo: null,
  paidOn: null,
  paidNote: null,
  voidedBy: null,
  voidedAt: null,
  voidReason: null,
  allowedActions: ["edit", "send", "email", "delete"],
  lines: [line()],
  ...over,
});

const summary = (over: Partial<InvoiceSummary> = {}): InvoiceSummary => ({
  id: "inv1",
  number: "INV-00001",
  kind: "invoice",
  status: "sent",
  overdue: true,
  customer: { id: "c1", name: "Globex" },
  order: { id: "so1", number: "SO-00001" },
  serviceJob: null,
  customerPo: null,
  invoiceDate: "2026-11-01",
  dueDate: "2026-12-01",
  paidOn: null,
  currency: "USD",
  total: "1234.5",
  createdAt: "2026-11-01T00:00:00.000Z",
  ...over,
});

const orderLine = (
  over: Partial<OrderLinesToInvoice["lines"][number]> = {},
) => ({
  orderLineId: "ol1",
  kind: "item",
  itemNumber: "IT-1",
  description: "Bracket",
  unitCode: "EA",
  quantity: "10",
  shippedQuantity: "4",
  invoicedQuantity: "0",
  remainingQuantity: "10",
  suggestedQuantity: "4",
  ...over,
});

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

const conflict = (code: string) =>
  new HttpError(
    409,
    JSON.stringify({
      code: "PREFLIGHT_WARNINGS",
      message: "A warning",
      problems: [{ code, severity: "warn", message: "More" }],
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  m.apps = ["sales"];
  m.can = {
    canReadSalesInvoices: true,
    canCreateSalesInvoices: true,
    canUpdateSalesInvoices: true,
    canSendSalesInvoices: true,
    canReadSalesPrices: true,
    canReadCustomers: true,
    canReadSalesOrders: true,
  };
  m.api.getInvoicesOwed.mockResolvedValue({
    pricesHidden: false,
    currencies: [],
  });
});
afterEach(cleanup);

describe("the invoices list", () => {
  const tab = (search = {}) => (
    <InvoicesTab workspaceId="w1" search={search} onSearchChange={vi.fn()} />
  );

  it("shows what is overdue and asks the API with the address's filters", async () => {
    m.api.listInvoices.mockResolvedValue({ invoices: [summary()], total: 1 });
    show(tab({ status: "overdue", customerId: "c1" }));
    expect((await screen.findAllByText("$1,234.50")).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/sales:invoices.overdue/).length,
    ).toBeGreaterThan(0);
    expect(m.api.listInvoices.mock.calls[0]?.[1]).toMatchObject({
      status: "overdue",
      customerId: "c1",
      offset: "0",
    });
  });

  it("says Hidden to someone who may not see prices", async () => {
    m.can.canReadSalesPrices = false;
    m.api.listInvoices.mockResolvedValue({
      invoices: [summary({ total: null })],
      total: 1,
    });
    show(tab());
    await screen.findAllByText("INV-00001");
    expect(document.body.textContent).not.toMatch(/\$|1,?234/);
    expect(document.body.textContent).toMatch(/hidden/i);
  });

  it("tells an empty list from one that matches nothing", async () => {
    m.api.listInvoices.mockResolvedValue({ invoices: [], total: 0 });
    const first = show(tab());
    expect(
      await screen.findByText("sales:invoices.list.emptyTitle"),
    ).toBeTruthy();
    first.unmount();
    show(tab({ q: "zzz" }));
    expect(
      await screen.findByText("sales:invoices.list.noMatchTitle"),
    ).toBeTruthy();
  });

  it("offers no new invoice without the right", async () => {
    m.can.canCreateSalesInvoices = false;
    m.api.listInvoices.mockResolvedValue({ invoices: [], total: 0 });
    show(tab());
    await screen.findByText("sales:invoices.list.emptyTitle");
    expect(screen.queryByText("sales:invoices.new")).toBeNull();
  });
});

describe("invoicing an order", () => {
  const dialog = (onCreated = vi.fn()) => (
    <InvoiceCreateDialog
      workspaceId="w1"
      orderId="so1"
      open
      onOpenChange={vi.fn()}
      onCreated={onCreated}
    />
  );
  const submit = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "sales:invoices.create.submit" }),
    );

  it("starts with what left, and sends what was typed", async () => {
    m.api.getOrderLinesToInvoice.mockResolvedValue({
      orderId: "so1",
      orderNumber: "SO-00001",
      canInvoice: true,
      lines: [
        orderLine(),
        orderLine({
          orderLineId: "ol2",
          description: "Plate",
          suggestedQuantity: "0",
        }),
        orderLine({
          orderLineId: "ol3",
          description: "Done",
          remainingQuantity: "0",
        }),
      ],
    });
    m.api.createInvoice.mockResolvedValue({ id: "inv9", number: "INV-00009" });
    const created = vi.fn();
    show(dialog(created));
    const bracket = await screen.findByLabelText(/quantityOf.*Bracket/);
    expect(bracket).toHaveProperty("value", "4");
    expect(screen.getByLabelText(/quantityOf.*Plate/)).toHaveProperty(
      "value",
      "",
    );
    expect(screen.queryByLabelText(/quantityOf.*Done/)).toBeNull();
    fireEvent.change(bracket, { target: { value: "3" } });
    submit();
    await waitFor(() => expect(created).toHaveBeenCalled());
    expect(m.api.createInvoice.mock.calls[0]?.[1]).toMatchObject({
      orderId: "so1",
      orderLines: [{ orderLineId: "ol1", quantity: "3" }],
    });
  });

  it("asks before it bills more than was ordered, with the same key", async () => {
    m.api.getOrderLinesToInvoice.mockResolvedValue({
      orderId: "so1",
      orderNumber: "SO-00001",
      canInvoice: true,
      lines: [orderLine()],
    });
    m.api.createInvoice
      .mockRejectedValueOnce(conflict("over_invoice"))
      .mockResolvedValue({ id: "inv9", number: "INV-00009" });
    show(dialog());
    await screen.findByLabelText(/quantityOf/);
    submit();
    const ask = await screen.findByRole("alertdialog");
    const buttons = within(ask).getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
    await waitFor(() => expect(m.api.createInvoice).toHaveBeenCalledTimes(2));
    const [first, second] = m.api.createInvoice.mock.calls;
    expect(second?.[1].acknowledgedWarnings).toEqual(["over_invoice"]);
    expect(second?.[1].idempotencyKey).toBe(first?.[1].idempotencyKey);
  });

  it("says so when everything is billed", async () => {
    m.api.getOrderLinesToInvoice.mockResolvedValue({
      orderId: "so1",
      orderNumber: "SO-00001",
      canInvoice: true,
      lines: [orderLine({ remainingQuantity: "0", suggestedQuantity: "0" })],
    });
    show(dialog());
    expect(
      await screen.findByText("sales:invoices.create.allBilled"),
    ).toBeTruthy();
  });
});

describe("the invoice page", () => {
  const page = (
    <InvoicePage workspaceId="w1" invoiceId="inv1" search={{}} app="sales" />
  );
  const more = () =>
    within(screen.getByTestId("more"))
      .queryAllByRole("button")
      .map((button) => button.textContent);

  it("offers what the API allows, emailing first", async () => {
    m.api.getInvoice.mockResolvedValue(invoice());
    show(page);
    await screen.findByText("Globex", { selector: "h1" });
    expect(screen.getByTestId("primary").textContent).toContain(
      "sales:invoices.actions.email",
    );
    expect(more()).toEqual(["edit", "send", "pdf", "copy", "delete"]);
  });

  it("marks a sent one as paid with the day", async () => {
    const sent = invoice({
      status: "sent",
      allowedActions: ["email", "pay", "void"],
    });
    m.api.getInvoice.mockResolvedValue(sent);
    m.api.markInvoicePaid.mockResolvedValue(
      invoice({
        status: "paid",
        paidOn: "2026-12-05",
        allowedActions: ["unpay"],
      }),
    );
    show(page);
    fireEvent.click(await screen.findByText("sales:invoices.actions.pay"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("sales:invoices.pay.day"), {
      target: { value: "2026-12-05" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "sales:invoices.actions.pay",
      }),
    );
    await waitFor(() =>
      expect(m.api.markInvoicePaid.mock.calls[0]?.[1]).toEqual({
        paidOn: "2026-12-05",
        note: null,
      }),
    );
  });

  it("hides every amount, and emailing, without the price right", async () => {
    m.can.canReadSalesPrices = false;
    m.api.getInvoice.mockResolvedValue(
      invoice({
        pricesHidden: true,
        subtotal: null,
        tax: null,
        total: null,
        lines: [line({ unitPrice: null, amount: null })],
      }),
    );
    show(page);
    await screen.findByText("Globex", { selector: "h1" });
    expect(document.body.textContent).not.toMatch(/\$/);
    expect(screen.getByTestId("primary").textContent).toContain(
      "sales:invoices.actions.markSent",
    );
    expect(more()).not.toContain("email");
  });

  it("shows why it was voided", async () => {
    m.api.getInvoice.mockResolvedValue(
      invoice({
        status: "voided",
        allowedActions: [],
        voidedBy: { id: "u1", name: "Ana" },
        voidedAt: "2026-12-06T00:00:00.000Z",
        voidReason: "Wrong customer",
      }),
    );
    show(page);
    expect(await screen.findByText("Wrong customer")).toBeTruthy();
    expect(more()).toEqual(["pdf", "copy"]);
  });

  it("says one thing for a missing and a hidden invoice", async () => {
    m.api.getInvoice.mockRejectedValue(new HttpError(404, "{}"));
    show(page);
    expect(
      await screen.findByText("sales:invoices.notFoundTitle"),
    ).toBeTruthy();
  });
});

describe("what customers owe", () => {
  it("shows each currency, and the overdue part", async () => {
    m.api.getInvoicesOwed.mockResolvedValue({
      pricesHidden: false,
      currencies: [
        {
          currency: "USD",
          openCount: 3,
          overdueCount: 1,
          open: "300",
          overdue: "100",
        },
        {
          currency: "EUR",
          openCount: 1,
          overdueCount: 0,
          open: "5",
          overdue: "0",
        },
      ],
    });
    const open = vi.fn();
    show(<InvoicesOwedStrip workspaceId="w1" onOpen={open} />);
    expect(await screen.findByText("$300.00")).toBeTruthy();
    expect(screen.getByText("€5.00")).toBeTruthy();
    fireEvent.click(screen.getByText("$100.00"));
    expect(open).toHaveBeenCalledWith("overdue");
    expect(screen.getAllByRole("button")).toHaveLength(3);
  });

  it("asks nothing without the right", () => {
    m.can.canReadSalesInvoices = false;
    show(<InvoicesOwedStrip workspaceId="w1" />);
    expect(m.api.getInvoicesOwed).not.toHaveBeenCalled();
  });
});
