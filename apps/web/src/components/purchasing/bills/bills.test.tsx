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
import type { Bill, BillableOrder } from "@/fetchers/finance/bills";
import { HttpError } from "@/lib/http-error";
import { openLines } from "./bill-create-dialog";
import { BillPage } from "./bill-page";
import { billFilters } from "./bills-tab";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  navigate: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
  bills: {
    getBill: vi.fn(),
    matchBill: vi.fn(),
    approveBill: vi.fn(),
    markBillPaid: vi.fn(),
    updateBillLine: vi.fn(),
    listPurchaseTaxCodes: vi.fn(),
    listBillReceipts: vi.fn(),
  },
  signatureRequired: false,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({
    children,
    className,
  }: {
    children?: ReactNode;
    className?: string;
  }) => (
    <a className={className} href="/">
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
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/finance/bills", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...m.bills,
}));
vi.mock("@/components/signatures/use-signature-step", () => ({
  useSignatureStep: () => ({
    required: m.signatureRequired,
    isLoading: false,
    dialog: null,
    request: async () => null,
    run: async (
      _meanings: unknown,
      action: (signature: undefined) => Promise<unknown>,
    ) => {
      await action(undefined);
      return true;
    },
  }),
}));
vi.mock("@/components/signatures/record-signatures", () => ({
  RecordSignatures: () => null,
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
vi.mock("@/components/record-page/record-files", () => ({
  RecordFiles: () => null,
}));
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
      <div data-testid="banner">{props.banner}</div>
      {props.children}
    </main>
  ),
}));

const bill = (over: Partial<Bill> = {}): Bill => ({
  id: "b1",
  number: "BILL-00001",
  supplierId: "s1",
  supplierName: "Acme",
  supplierReference: "INV-1",
  status: "draft",
  billDate: "2026-12-01",
  dueDate: null,
  currency: "USD",
  companyCurrency: "USD",
  exchangeRate: null,
  subtotal: "30",
  taxTotal: "0",
  total: "30",
  taxes: [],
  priceVariance: "0",
  matchResult: null,
  matchedAt: null,
  overrideReason: null,
  overrideByName: null,
  approvedAt: null,
  approvedByName: null,
  paidOn: null,
  paidMarkedByName: null,
  voidedAt: null,
  voidedByName: null,
  voidReason: null,
  notes: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  createdByName: "Ann",
  ownBill: false,
  selfApproval: null,
  kind: "bill",
  creditedBill: null,
  supplierReturn: null,
  credits: [],
  otherCredits: "0",
  toPay: "30",
  updatedAt: "2026-12-01T10:00:00.000Z",
  lines: [
    {
      id: "l1",
      position: 0,
      orderLineId: "ol1",
      orderId: "o1",
      orderNumber: "PO-1",
      receiptId: null,
      receiptNumber: null,
      itemId: null,
      itemNumber: null,
      itemName: null,
      description: "Bolts",
      quantity: "6",
      unitPrice: "5",
      taxCodeId: null,
      taxCode: null,
      taxRate: null,
      amount: "30",
      receiptPrice: null,
      creditReason: null,
      priceVariance: null,
      matchProblems: null,
    },
  ],
  ...over,
});

function renderPage(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

const page = () =>
  renderPage(<BillPage workspaceId="w1" billId="b1" search={{}} />);

beforeEach(() => {
  m.can = {
    canReadSupplierBills: true,
    canUpdateSupplierBills: true,
    canApproveSupplierBills: true,
    canVoidSupplierBills: true,
  };
  m.signatureRequired = false;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("bill filters", () => {
  it("reads the address into the API's filters", () => {
    expect(billFilters({})).toEqual({});
    expect(
      billFilters({ status: "matched", q: "INV", supplierId: "s1" }),
    ).toEqual({ status: "matched", q: "INV", supplierId: "s1" });
    expect(billFilters({ status: "unpaid" })).toEqual({ unpaid: "true" });
    expect(billFilters({ status: "credit" })).toEqual({ kind: "credit" });
    expect(billFilters({ status: "nonsense" })).toEqual({});
  });

  it("keeps the order lines with something left to bill", () => {
    const order = {
      id: "o1",
      number: "PO-1",
      currency: "USD",
      status: "released",
      lines: [
        { id: "a", toBill: "0", received: "2", billed: "2" },
        { id: "b", toBill: "1.5", received: "3", billed: "1.5" },
      ],
    } as unknown as BillableOrder;
    expect(openLines(order).map((line) => line.id)).toEqual(["b"]);
  });
});

describe("bill page", () => {
  it("offers Match on a draft and says how it went", async () => {
    m.bills.getBill.mockResolvedValue(bill());
    m.bills.matchBill.mockResolvedValue(
      bill({ status: "matched", matchResult: "ok" }),
    );
    page();
    const match = await screen.findByRole("button", {
      name: "purchasing:bills.actions.match",
    });
    fireEvent.click(match);
    await waitFor(() =>
      expect(m.bills.matchBill).toHaveBeenCalledWith("w1", "b1"),
    );
    await waitFor(() =>
      expect(m.toast.success).toHaveBeenCalledWith(
        "purchasing:bills.toast.matched",
      ),
    );
  });

  it("asks a reason to approve a bill that doesn't match", async () => {
    m.bills.getBill.mockResolvedValue(
      bill({
        status: "matched",
        matchResult: "mismatch",
        lines: [
          {
            ...bill().lines[0],
            matchProblems: [
              {
                code: "price_above_receipt",
                values: { billPrice: "5.5", receiptPrice: "5" },
              },
            ],
          } as Bill["lines"][number],
        ],
      }),
    );
    m.bills.approveBill.mockResolvedValue(bill({ status: "approved" }));
    page();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "purchasing:bills.actions.approveAnyway",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    const submit = Array.from(dialog.querySelectorAll("button")).find(
      (button) =>
        button.textContent === "purchasing:bills.actions.approveAnyway",
    );
    expect(submit).toBeDisabled();
    fireEvent.change(dialog.querySelector("textarea") as HTMLTextAreaElement, {
      target: { value: "Agreed surcharge" },
    });
    expect(submit).toBeEnabled();
    fireEvent.click(submit as HTMLButtonElement);
    await waitFor(() =>
      expect(m.bills.approveBill).toHaveBeenCalledWith("w1", "b1", {
        overrideReason: "Agreed surcharge",
      }),
    );
  });

  it("lets the only person who may approve do it, and says so", async () => {
    m.bills.getBill.mockResolvedValue(
      bill({
        status: "matched",
        matchResult: "ok",
        ownBill: true,
        selfApproval: "only_you",
      }),
    );
    m.bills.approveBill.mockResolvedValue(bill({ status: "approved" }));
    page();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "purchasing:bills.actions.approve",
      }),
    );
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "purchasing:bills.approve.aloneDescription",
    );
    cleanup();

    // A signature is asked: a second person is needed after all.
    m.bills.getBill.mockResolvedValue(
      bill({
        status: "matched",
        matchResult: "ok",
        ownBill: true,
        selfApproval: "signature",
      }),
    );
    page();
    expect(
      await screen.findByRole("button", {
        name: "purchasing:bills.actions.approve",
      }),
    ).toBeDisabled();
    expect(screen.getByTestId("banner")).toHaveTextContent(
      "purchasing:bills.banner.ownSignature",
    );
  });

  it("shows a credit in its own words, and what is left to pay on its bill", async () => {
    m.bills.getBill.mockResolvedValue(
      bill({
        kind: "credit",
        status: "approved",
        lines: [
          { ...bill().lines[0], creditReason: "returned" },
          { ...bill().lines[0], id: "l2", creditReason: "fee", amount: "5" },
        ] as Bill["lines"],
      }),
    );
    page();
    expect(
      await screen.findByRole("button", {
        name: "purchasing:bills.credit.markUsed",
      }),
    ).toBeEnabled();
    expect(
      screen.getByText("purchasing:bills.credit.reasons.returned"),
    ).toBeInTheDocument();
    // The fee takes away from the credit.
    expect(screen.getAllByText("-$5.00").length).toBeGreaterThan(0);
    cleanup();

    m.bills.getBill.mockResolvedValue(
      bill({
        status: "approved",
        toPay: "20",
        credits: [
          { id: "c1", number: "SCR-1", status: "approved", total: "10" },
          { id: "c2", number: "SCR-2", status: "draft", total: "4" },
        ],
      }),
    );
    page();
    expect(
      await screen.findByText("purchasing:bills.credit.toPay"),
    ).toBeInTheDocument();
    expect(screen.getByText("-$10.00")).toBeInTheDocument();
    // A draft credit takes nothing off yet.
    expect(screen.queryByText("-$4.00")).not.toBeInTheDocument();
    cleanup();

    // One on a project this person can't see: the sum still adds up.
    m.bills.getBill.mockResolvedValue(
      bill({ status: "approved", toPay: "23", otherCredits: "7" }),
    );
    page();
    expect(
      await screen.findByText("purchasing:bills.credit.otherCredits"),
    ).toBeInTheDocument();
    expect(screen.getByText("-$7.00")).toBeInTheDocument();
  });

  it("says why you can't approve a bill you entered or changed", async () => {
    m.bills.getBill.mockResolvedValue(
      bill({
        status: "matched",
        matchResult: "ok",
        ownBill: true,
        selfApproval: "someone_else",
      }),
    );
    page();
    expect(
      await screen.findByRole("button", {
        name: "purchasing:bills.actions.approve",
      }),
    ).toBeDisabled();
    expect(screen.getByTestId("banner")).toHaveTextContent(
      "purchasing:bills.banner.ownDescription",
    );
    cleanup();

    m.bills.getBill.mockResolvedValue(
      bill({
        status: "matched",
        matchResult: "mismatch",
        ownBill: true,
        selfApproval: "someone_else",
      }),
    );
    page();
    expect(
      await screen.findByRole("button", {
        name: "purchasing:bills.actions.approveAnyway",
      }),
    ).toBeDisabled();
    expect(screen.getByTestId("banner")).toHaveTextContent(
      "purchasing:bills.banner.mismatchOwnDescription",
    );
  });

  it("keeps a turned-off tax code and what is typed when the bill loads again", async () => {
    const line = {
      ...bill().lines[0],
      orderId: null,
      taxCodeId: "t1",
      taxCode: "VAT",
      taxRate: "20.000",
    } as Bill["lines"][number];
    m.bills.getBill.mockResolvedValue(bill({ lines: [line] }));
    // Only codes in use are offered.
    m.bills.listPurchaseTaxCodes.mockResolvedValue([]);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <BillPage workspaceId="w1" billId="b1" search={{}} />
      </QueryClientProvider>,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: 'purchasing:bills.lines.editLine {"line":"Bolts"}',
      }),
    );
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toHaveTextContent("VAT · 20 %"));
    const description = screen.getByDisplayValue("Bolts");
    fireEvent.change(description, { target: { value: "Bolts M8" } });

    m.bills.getBill.mockResolvedValue(
      bill({
        notes: "Somebody else's",
        lines: [{ ...line, description: "Nuts" }],
      }),
    );
    await client.refetchQueries();
    await screen.findByText("Nuts");
    expect(description).toHaveValue("Bolts M8");
    expect(dialog).toHaveTextContent("VAT · 20 %");
  });

  it("shows the problems of a line in words", async () => {
    m.bills.getBill.mockResolvedValue(
      bill({
        status: "matched",
        matchResult: "mismatch",
        lines: [
          {
            ...bill().lines[0],
            matchProblems: [
              {
                code: "quantity_over_received",
                values: { billed: "8", received: "6" },
              },
            ],
          } as Bill["lines"][number],
        ],
      }),
    );
    page();
    expect(
      await screen.findByText(
        'purchasing:bills.problems.overReceived {"billed":"8","received":"6"}',
      ),
    ).toBeInTheDocument();
  });

  it("offers Mark paid on an approved bill, and Clear on a paid one", async () => {
    m.bills.getBill.mockResolvedValue(bill({ status: "approved" }));
    page();
    expect(
      await screen.findByRole("button", {
        name: "purchasing:bills.actions.markPaid",
      }),
    ).toBeInTheDocument();
    cleanup();
    m.bills.getBill.mockResolvedValue(
      bill({ status: "approved", paidOn: "2026-12-05" }),
    );
    m.bills.markBillPaid.mockResolvedValue(bill({ status: "approved" }));
    page();
    fireEvent.click(await screen.findByRole("button", { name: "paid-clear" }));
    await waitFor(() =>
      expect(m.bills.markBillPaid).toHaveBeenCalledWith("w1", "b1", null),
    );
    // A paid bill can't be voided.
    expect(screen.queryByRole("button", { name: "void" })).toBeNull();
  });

  it("hides the steps a reader may not take", async () => {
    m.can = { canReadSupplierBills: true };
    m.bills.getBill.mockResolvedValue(
      bill({ status: "matched", matchResult: "ok" }),
    );
    page();
    await screen.findByRole("heading", { name: "Acme" });
    expect(screen.getByTestId("primary").querySelector("button")).toBeNull();
    // Printing only reads, so a reader may.
    expect(
      Array.from(screen.getByTestId("more").querySelectorAll("button")).map(
        (button) => button.textContent,
      ),
    ).toEqual(["pdf"]);
  });

  it("says when the bill is missing or not for this person", async () => {
    m.bills.getBill.mockRejectedValue(new HttpError(404, "Bill not found"));
    page();
    expect(
      await screen.findByText("purchasing:bills.notFoundTitle"),
    ).toBeInTheDocument();
    cleanup();
    m.can = {};
    page();
    expect(
      await screen.findByText("purchasing:bills.noAccessTitle"),
    ).toBeInTheDocument();
    expect(m.bills.getBill).toHaveBeenCalledTimes(1);
  });
});
