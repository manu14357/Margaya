import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Comparison, Quote, Rfq } from "@/fetchers/purchasing/rfqs";
import { HttpError } from "@/lib/http-error";
import { QuotePage } from "./quote-page";
import { QuotesTab, quoteQuery, rfqQuery } from "./quotes-tab";
import { RfqPage } from "./rfq-page";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  navigate: vi.fn(),
  rfqs: undefined as unknown,
  quotes: undefined as unknown,
  rfq: undefined as unknown,
  quote: undefined as unknown,
  comparison: undefined as unknown,
  hasSmtp: true,
  send: vi.fn(),
  choose: vi.fn(),
  order: vi.fn(),
  quoteOrder: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({ children }: { children?: ReactNode }) => (
    <a href="#record">{children}</a>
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
            : () => m.can[key] ?? true,
      },
    ),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/record-page/record-page-shell", () => ({
  RecordPageShell: ({
    title,
    primaryAction,
    moreActions,
    banner,
    children,
    properties,
  }: {
    title: string;
    primaryAction?: ReactNode;
    moreActions?: { id: string; label: string; onSelect?: () => void }[];
    banner?: ReactNode;
    children: ReactNode;
    properties?: ReactNode;
  }) => (
    <>
      <h1>{title}</h1>
      {primaryAction}
      {moreActions?.map((action) => (
        <button key={action.id} type="button" onClick={action.onSelect}>
          {action.label}
        </button>
      ))}
      {banner}
      {properties}
      {children}
    </>
  ),
  RecordPrimaryAction: ({
    label,
    onClick,
  }: {
    label: string;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
}));
vi.mock("@/components/record-page", () => ({ RecordFiles: () => null }));
// The AI wording needs the query client and router params; it has its own tests.
vi.mock("@/components/ai-commercial/ai-words", () => ({ AiWords: () => null }));
vi.mock("@/components/app-record/record-tasks-panel", () => ({
  default: () => null,
}));
vi.mock("@/components/app-record/record-history", () => ({
  default: () => null,
}));
vi.mock("@/hooks/queries/config/use-get-config", () => ({
  default: () => ({ data: { hasSmtp: m.hasSmtp } }),
}));
vi.mock("@/hooks/queries/unit/use-units", () => ({
  useUnits: () => ({ data: { units: [] } }),
}));
vi.mock("./supplier-picker", () => ({ SupplierPicker: () => null }));
vi.mock("./purchase-item-picker", () => ({ PurchaseItemPicker: () => null }));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: m.error },
}));
vi.mock("@/hooks/queries/purchasing/use-rfqs", () => {
  const idle = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
  const list = (data: unknown) => ({
    data,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  });
  return {
    useRfqs: () => list(m.rfqs),
    useSupplierQuotes: () => list(m.quotes),
    useRfq: () => list(m.rfq),
    useSupplierQuote: () => list(m.quote),
    useQuotePriceChanges: () => list([]),
    useRfqComparison: () => list(m.comparison),
    useCreateRfq: () => idle,
    useCreateQuote: () => idle,
    useSendQuote: () => idle,
    useSetExchangeRate: () => idle,
    useRfqMutations: () => ({
      update: idle,
      saveLine: idle,
      deleteLine: idle,
      addSupplier: idle,
      removeSupplier: idle,
      action: idle,
      duplicate: idle,
      remove: idle,
      send: { ...idle, mutateAsync: m.send },
      choose: { ...idle, mutate: m.choose },
      order: { ...idle, mutateAsync: m.order },
    }),
    useQuoteMutations: () => ({
      update: idle,
      saveLine: idle,
      deleteLine: idle,
      action: idle,
      remove: idle,
      savePrices: idle,
      order: { ...idle, mutateAsync: m.quoteOrder },
    }),
  };
});

const supplier = (name: string, over: object = {}) => ({
  quoteId: `q-${name}`,
  quoteNumber: "SQ-1",
  status: "submitted",
  supplier: { id: `s-${name}`, name },
  contactName: null,
  email: `${name}@supplier.test`,
  submittedAt: "2026-12-10T10:00:00.000Z",
  submittedByName: "Jo",
  declineReason: null,
  validUntil: null,
  lastOpenedAt: null,
  order: null,
  ...over,
});
const rfq = (over: object = {}) =>
  ({
    id: "r1",
    number: "RFQ-00001",
    title: "Brackets",
    status: "sent",
    dueDate: null,
    requiredDate: null,
    supplierNotes: null,
    internalNotes: null,
    sentAt: null,
    closedAt: null,
    createdByName: null,
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    allowedActions: ["order", "close", "cancel"],
    canEdit: true,
    lines: [
      {
        id: "l1",
        item: null,
        unitId: null,
        unitCode: "EA",
        description: "Bracket",
        quantities: ["10"],
        note: null,
      },
    ],
    suppliers: [supplier("bolt"), supplier("nut")],
    ...over,
  }) as unknown as Rfq;

const cell = (quoteId: string, over: object = {}) => ({
  quoteId,
  lineId: `line-${quoteId}`,
  priceId: `price-${quoteId}`,
  quantity: "10",
  unitPrice: "2",
  setupPrice: null,
  leadTimeDays: 5,
  amount: "20",
  comparable: "20",
  best: false,
  selected: false,
  ...over,
});
const compared = (id: string, over: object = {}) => ({
  id,
  number: "SQ-1",
  supplier: { id: `s-${id}`, name: id },
  status: "submitted",
  currency: "USD",
  exchangeRate: "1",
  rateMissing: false,
  shippingCost: "0",
  validUntil: null,
  expired: false,
  answered: true,
  ...over,
});
const comparison = (over: object = {}) =>
  ({
    currency: "USD",
    pricesHidden: false,
    canChoose: true,
    canOrder: true,
    canSavePrices: true,
    quotes: [compared("bolt"), compared("nut")],
    lines: [
      {
        id: "l1",
        item: null,
        unitId: null,
        unitCode: "EA",
        description: "Bracket",
        quantities: ["10"],
        noBidQuoteIds: [],
        cells: [cell("bolt", { best: true }), cell("nut", { amount: "30" })],
      },
    ],
    ...over,
  }) as unknown as Comparison;

const quote = (over: object = {}) =>
  ({
    id: "q1",
    number: "SQ-00001",
    status: "submitted",
    supplier: { id: "s1", name: "Bolt Supply" },
    contact: null,
    email: null,
    rfq: null,
    order: null,
    currency: "USD",
    companyCurrency: "USD",
    exchangeRate: "1",
    supplierReference: null,
    validUntil: null,
    expired: false,
    shippingCost: "0",
    supplierNote: null,
    internalNotes: null,
    declineReason: null,
    submittedAt: null,
    submittedByName: null,
    createdByName: null,
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    pricesHidden: false,
    allowedActions: ["edit", "order", "accept", "decline", "cancel"],
    lines: [
      {
        id: "l1",
        item: null,
        unitId: null,
        unitCode: "EA",
        description: "Bracket",
        fromRequest: false,
        supplierPartNumber: null,
        conversionFactor: "1",
        noBid: false,
        supplierNote: null,
        prices: [
          {
            id: "p10",
            quantity: "10",
            priced: true,
            unitPrice: "2",
            setupPrice: null,
            amount: "20",
            leadTimeDays: null,
            selected: false,
          },
          {
            id: "p100",
            quantity: "100",
            priced: true,
            unitPrice: "1.5",
            setupPrice: null,
            amount: "150",
            leadTimeDays: null,
            selected: false,
          },
        ],
      },
    ],
    ...over,
  }) as unknown as Quote;

beforeEach(() => {
  m.can = {};
  m.hasSmtp = true;
  m.rfqs = { rfqs: [], total: 0, pageSize: 50 };
  m.quotes = { quotes: [], total: 0, pageSize: 50 };
  m.rfq = rfq();
  m.quote = quote();
  m.comparison = comparison();
  for (const mock of [
    m.navigate,
    m.send,
    m.choose,
    m.order,
    m.quoteOrder,
    m.error,
  ]) {
    mock.mockReset();
  }
});
afterEach(cleanup);

describe("the list's address", () => {
  it("leaves out what the API would refuse", () => {
    expect(rfqQuery({ status: "nonsense", page: "-2" })).toEqual({ page: 1 });
    expect(rfqQuery({ status: "open", q: "a", page: "3" })).toEqual({
      status: "open",
      q: "a",
      page: 3,
    });
    expect(quoteQuery({ status: "submitted", supplierId: "s1" })).toEqual({
      status: "submitted",
      supplierId: "s1",
      page: 1,
    });
  });
});

describe("QuotesTab", () => {
  const tab = (search = {}) => {
    const onSearchChange = vi.fn();
    render(
      <QuotesTab
        workspaceId="w1"
        search={search}
        onSearchChange={onSearchChange}
      />,
    );
    return onSearchChange;
  };

  it("offers the first request only to people who may create one", () => {
    tab();
    expect(
      screen.getAllByText("purchasing:quotes.newRequest").length,
    ).toBeGreaterThan(0);
    cleanup();
    m.can.canCreateRfqs = false;
    tab();
    expect(screen.queryByText("purchasing:quotes.newRequest")).toBeNull();
    expect(
      screen.getByText("purchasing:quotes.empty.requestsTitle"),
    ).toBeTruthy();
  });

  it("starts the filters over when the list changes", () => {
    const onSearchChange = tab({ status: "sent", q: "x" });
    fireEvent.click(screen.getByText("purchasing:quotes.view.quotes"));
    expect(onSearchChange).toHaveBeenCalledWith({
      kind: "quotes",
      q: "",
      status: "",
      supplierId: "",
      page: "",
    });
  });
});

describe("RfqPage", () => {
  const page = (view?: string) =>
    render(
      <RfqPage workspaceId="w1" rfqId="r1" search={view ? { view } : {}} />,
    );

  it("says what is missing before it asks to send", () => {
    m.rfq = rfq({ status: "draft", allowedActions: ["send"], suppliers: [] });
    page();
    fireEvent.click(screen.getByText("purchasing:quotes.actions.send"));
    expect(m.error).toHaveBeenCalledWith("purchasing:quotes.send.needSupplier");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows each supplier's link once after sending", async () => {
    m.rfq = rfq({
      status: "draft",
      allowedActions: ["send"],
      suppliers: [supplier("bolt", { status: "draft", submittedAt: null })],
    });
    m.send.mockResolvedValue({
      sent: [
        {
          quoteId: "q-bolt",
          quoteNumber: "SQ-1",
          supplierName: "bolt",
          url: "https://pm.test/supplier-quote/abc",
          expiresAt: "2027-01-10T10:00:00.000Z",
          email: { to: "bolt@supplier.test", status: "sent" },
        },
      ],
    });
    page();
    fireEvent.click(screen.getByText("purchasing:quotes.actions.send"));
    await act(async () => {
      fireEvent.click(screen.getByText("purchasing:quotes.send.confirm"));
    });
    expect(m.send).toHaveBeenCalledWith(true);
    expect(
      screen.getByDisplayValue("https://pm.test/supplier-quote/abc"),
    ).toBeTruthy();
    fireEvent.click(screen.getByText("purchasing:quotes.send.done"));
    await waitFor(() =>
      expect(
        screen.queryByDisplayValue("https://pm.test/supplier-quote/abc"),
      ).toBeNull(),
    );
  });

  it("shows who was asked without the links when prices are hidden", async () => {
    m.rfq = rfq({ status: "draft", allowedActions: ["send"] });
    const row = (supplierName: string, status: string) => ({
      quoteId: supplierName,
      quoteNumber: "SQ-1",
      supplierName,
      url: null,
      expiresAt: "2027-01-10T10:00:00.000Z",
      email: { to: "a@supplier.test", status },
    });
    m.send.mockResolvedValue({
      sent: [row("Asked", "sent"), row("Missed", "failed")],
    });
    page();
    fireEvent.click(screen.getByText("purchasing:quotes.actions.send"));
    await act(async () => {
      fireEvent.click(screen.getByText("purchasing:quotes.send.confirm"));
    });
    const dialog = within(screen.getByRole("dialog"));
    dialog.getByText("purchasing:quotes.send.sentHiddenTitle");
    dialog.getByText("Asked");
    dialog.getByText(/quotes\.send\.emailSent/);
    dialog.getByText("purchasing:quotes.send.notReached");
    expect(dialog.queryByRole("textbox")).toBeNull();
  });

  it("never asks to email when the server has no mail", async () => {
    m.hasSmtp = false;
    m.rfq = rfq({ status: "draft", allowedActions: ["send"] });
    m.send.mockResolvedValue({ sent: [] });
    page();
    fireEvent.click(screen.getByText("purchasing:quotes.actions.send"));
    expect(screen.getByText("purchasing:quotes.send.emailOff")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText("purchasing:quotes.send.confirm"));
    });
    expect(m.send).toHaveBeenCalledWith(false);
  });

  it("compares side by side and saves the choice", () => {
    page("compare");
    expect(screen.getByText("purchasing:quotes.compare.best")).toBeTruthy();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    fireEvent.click(radios[1] as HTMLElement);
    expect(m.choose.mock.calls[0]?.[0]).toEqual([
      { rfqLineId: "l1", priceId: "price-nut" },
    ]);
  });

  it("makes the orders once the warnings are accepted, with one key", async () => {
    m.comparison = comparison({
      lines: [
        {
          ...comparison().lines[0],
          cells: [cell("bolt", { selected: true }), cell("nut")],
        },
      ],
    });
    m.order
      .mockRejectedValueOnce(
        new HttpError(
          409,
          JSON.stringify({
            code: "PREFLIGHT_WARNINGS",
            problems: [
              {
                code: "quote_expired",
                severity: "warn",
                message: "expired",
                values: { quote: "SQ-1", date: "2026-12-01" },
              },
            ],
          }),
        ),
      )
      .mockResolvedValueOnce({ orders: [{ id: "o1", number: "PO-1" }] });
    page("compare");
    await act(async () => {
      fireEvent.click(
        screen.getByText('purchasing:quotes.compare.createOrders {"count":1}'),
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByText("records:preflight.acknowledge"));
    });
    expect(m.order).toHaveBeenCalledTimes(2);
    expect(m.order.mock.calls[1]?.[0]).toMatchObject({
      savePrices: true,
      acknowledgedWarnings: ["quote_expired"],
    });
    expect(m.order.mock.calls[1]?.[0].idempotencyKey).toBeTruthy();
    expect(m.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: { workspaceId: "w1", orderId: "o1" } }),
    );
  });

  it("shows no prices to people who may not see them", () => {
    m.comparison = comparison({ pricesHidden: true });
    page("compare");
    expect(screen.getByText("purchasing:quotes.compare.hidden")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

describe("QuotePage", () => {
  const page = () =>
    render(<QuotePage workspaceId="w1" quoteId="q1" search={{}} />);

  it("orders one quantity per line", async () => {
    m.quoteOrder.mockResolvedValue({ orders: [{ id: "o1", number: "PO-1" }] });
    page();
    fireEvent.click(screen.getByText("purchasing:quotes.actions.order"));
    const dialog = within(screen.getByRole("dialog"));
    const [, second] = dialog.getAllByRole("radio");
    fireEvent.click(second as HTMLElement);
    await act(async () => {
      fireEvent.click(dialog.getByText("purchasing:quotes.order.create"));
    });
    expect(m.quoteOrder.mock.calls[0]?.[0]).toMatchObject({
      priceIds: ["p100"],
      savePrices: true,
    });
  });

  it("hides ordering and editing of lines without price access", () => {
    m.quote = quote({
      pricesHidden: true,
      lines: quote().lines.map((line) => ({
        ...line,
        prices: line.prices.map((price) => ({
          ...price,
          unitPrice: null,
          amount: null,
        })),
      })),
    });
    page();
    expect(screen.queryByText("purchasing:quotes.actions.order")).toBeNull();
    expect(screen.queryByText("purchasing:quotes.lines.add")).toBeNull();
    expect(
      screen.getAllByText("purchasing:orders.price.hidden").length,
    ).toBeGreaterThan(0);
  });
});
