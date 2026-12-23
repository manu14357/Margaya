import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PublicOrder,
  PublicQuote,
} from "@/fetchers/purchasing/public-supplier";
import { HttpError } from "@/lib/http-error";
import { PublicOrderPage } from "./public-order-page";
import {
  answerOf,
  draftOf,
  loadDraft,
  priceTotal,
  saveDraft,
} from "./public-quote-draft";
import { PublicQuotePage } from "./public-quote-page";

type Options = {
  onSuccess?: (value: unknown) => void;
  onError?: (error: unknown) => void;
};
const m = vi.hoisted(() => ({
  quote: {} as Record<string, unknown>,
  order: {} as Record<string, unknown>,
  submit: vi.fn(),
  decline: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/purchasing/use-public-supplier", () => ({
  usePublicQuote: () => m.quote,
  useAnswerQuote: () => ({ mutate: m.submit, isPending: false }),
  useDeclineQuote: () => ({ mutate: m.decline, isPending: false }),
  usePublicOrder: () => m.order,
  useConfirmOrder: () => ({ mutate: m.confirm, isPending: false }),
}));

const TOKEN = "secret-token-from-the-address";
const company = {
  name: "Acme Works",
  address: ["1 Mill Road"],
  phone: null,
  email: "buying@acme.test",
  website: null,
};
const blank = {
  unitPrice: null,
  setupPrice: "0",
  leadTimeDays: null,
};

const quote = (over: Partial<PublicQuote> = {}): PublicQuote => ({
  company,
  supplierName: "Bolt Supply",
  buyerName: null,
  number: "RFQ-00001",
  title: "Brackets for March",
  note: null,
  dueDate: "2026-12-20",
  requiredDate: null,
  currency: "USD",
  currencyDigits: 2,
  status: "open",
  canAnswer: true,
  answer: {
    submittedAt: null,
    name: null,
    reference: null,
    validUntil: null,
    shippingCost: "0",
    note: null,
  },
  lines: [
    {
      id: "l1",
      itemNumber: "IT-1",
      description: "Bracket",
      unitCode: "EA",
      note: null,
      supplierPartNumber: null,
      noBid: false,
      supplierNote: null,
      prices: [
        { quantity: "10.000000", ...blank },
        { quantity: "100.000000", ...blank },
      ],
    },
    {
      id: "l2",
      itemNumber: null,
      description: "Packing",
      unitCode: null,
      note: null,
      supplierPartNumber: null,
      noBid: false,
      supplierNote: null,
      prices: [{ quantity: "1.000000", ...blank }],
    },
  ],
  ...over,
});

const show = (data: PublicQuote) => {
  m.quote = { data, isPending: false, error: null, refetch: vi.fn() };
  return render(<PublicQuotePage token={TOKEN} />);
};
const field = (name: string, index = 0) =>
  screen.getAllByLabelText(name)[index] as HTMLInputElement;
const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });

beforeEach(() => {
  localStorage.clear();
  m.submit.mockReset();
  m.decline.mockReset();
  m.confirm.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("the typed quote", () => {
  it("adds up exactly and rounds to the currency", () => {
    const row = {
      quantity: "3",
      unitPrice: "0.335",
      setupPrice: "0.1",
      leadTimeDays: "",
    };
    expect(priceTotal(row, 2)).toBe("1.11");
    expect(priceTotal({ ...row, unitPrice: "" }, 2)).toBeNull();
    expect(priceTotal({ ...row, unitPrice: "abc" }, 2)).toBeNull();
  });

  it("sends every line and quantity, with nothing for a skipped one", () => {
    const asked = quote();
    const draft = draftOf(asked);
    draft.name = " Jo ";
    const [first] = draft.lines.l1?.prices ?? [];
    if (first) Object.assign(first, { unitPrice: "2.5", leadTimeDays: "7" });
    const line = draft.lines.l2;
    if (line) line.noBid = true;
    const read = answerOf(asked, draft);
    expect(read).toEqual({
      answer: {
        name: "Jo",
        currency: "USD",
        reference: null,
        validUntil: null,
        shippingCost: "0",
        note: null,
        lines: [
          {
            lineId: "l1",
            noBid: false,
            supplierPartNumber: null,
            note: null,
            prices: [
              {
                quantity: "10.000000",
                unitPrice: "2.5",
                setupPrice: null,
                leadTimeDays: 7,
              },
              {
                quantity: "100.000000",
                unitPrice: null,
                setupPrice: null,
                leadTimeDays: null,
              },
            ],
          },
          {
            lineId: "l2",
            noBid: true,
            supplierPartNumber: null,
            note: null,
            prices: [
              {
                quantity: "1.000000",
                unitPrice: null,
                setupPrice: null,
                leadTimeDays: null,
              },
            ],
          },
        ],
      },
    });
  });

  it("refuses shipping finer than the currency", () => {
    const asked = quote({ currencyDigits: 0, currency: "JPY" });
    const draft = draftOf(asked);
    draft.name = "Jo";
    draft.shippingCost = "10.5";
    const [first] = draft.lines.l1?.prices ?? [];
    if (first) first.unitPrice = "2";
    expect(answerOf(asked, draft)).toEqual({ problem: { code: "shipping" } });
  });

  it("drops a kept draft when the lines changed", () => {
    const asked = quote();
    saveDraft(asked, draftOf(asked));
    expect(loadDraft(asked)).not.toBeNull();
    const [first] = asked.lines;
    expect(
      loadDraft({ ...asked, lines: first ? [{ ...first, id: "x" }] : [] }),
    ).toBeNull();
  });
});

describe("PublicQuotePage", () => {
  it("shows the same words for every link that does not work", () => {
    m.quote = {
      data: undefined,
      isPending: false,
      error: new HttpError(404, "gone"),
      refetch: vi.fn(),
    };
    render(<PublicQuotePage token={TOKEN} />);
    expect(screen.getByText("purchasing:public.unavailableTitle")).toBeTruthy();
  });

  it("sends no referrer and stays out of search results", () => {
    const { unmount } = show(quote());
    const meta = (name: string) =>
      document.head.querySelector(`meta[name="${name}"]`);
    expect(meta("referrer")?.getAttribute("content")).toBe("no-referrer");
    expect(meta("robots")?.getAttribute("content")).toContain("noindex");
    unmount();
    expect(meta("referrer")).toBeNull();
  });

  it("asks for a price, then a name, before it sends", () => {
    show(quote());
    const send = screen.getByText("purchasing:public.quote.send");
    fireEvent.click(send);
    expect(screen.getByRole("alert").textContent).toBe(
      "purchasing:public.quote.missingPrice",
    );
    type(field("purchasing:public.quote.unitPrice"), "12.5");
    fireEvent.click(send);
    expect(screen.getByRole("alert").textContent).toBe(
      "purchasing:public.nameRequired",
    );
    expect(m.submit).not.toHaveBeenCalled();
    type(field("purchasing:public.name"), "Jo");
    fireEvent.click(send);
    expect(m.submit).toHaveBeenCalledTimes(1);
  });

  it("keeps typing on the device without the token, and forgets it once sent", () => {
    vi.useFakeTimers();
    show(quote());
    type(field("purchasing:public.quote.unitPrice"), "12.5");
    vi.advanceTimersByTime(500);
    const entries = Object.entries(localStorage);
    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toContain(TOKEN);
    type(field("purchasing:public.name"), "Jo");
    m.submit.mockImplementation((_answer: unknown, options: Options) =>
      options.onSuccess?.({}),
    );
    fireEvent.click(screen.getByText("purchasing:public.quote.send"));
    vi.advanceTimersByTime(500);
    expect(localStorage).toHaveLength(0);
    vi.useRealTimers();
  });

  it("rests after sending, and opens again to change", () => {
    show(
      quote({
        status: "submitted",
        answer: {
          ...quote().answer,
          name: "Jo",
          submittedAt: "2026-12-10T10:00:00.000Z",
        },
      }),
    );
    expect(
      screen.queryByLabelText("purchasing:public.quote.unitPrice"),
    ).toBeNull();
    fireEvent.click(screen.getByText("purchasing:public.quote.change"));
    expect(
      screen.getAllByLabelText("purchasing:public.quote.unitPrice"),
    ).toHaveLength(3);
  });

  it("names the buyer when there is one", () => {
    const { unmount } = show(quote());
    expect(document.body.textContent).not.toContain(
      "purchasing:public.quote.buyer",
    );
    unmount();
    show(quote({ buyerName: "Ana Buyer" }));
    expect(document.body.textContent).toContain(
      "purchasing:public.quote.buyer",
    );
  });

  it("is read-only once the request is closed", () => {
    show(quote({ status: "closed", canAnswer: false }));
    expect(
      screen.getByText("purchasing:public.quote.closedTitle"),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("declines with a name and a reason", () => {
    show(quote());
    fireEvent.click(screen.getByText("purchasing:public.quote.decline"));
    const dialog = within(screen.getByRole("dialog"));
    type(dialog.getByLabelText("purchasing:public.name"), "Jo");
    type(
      dialog.getByLabelText("purchasing:public.quote.declineReason"),
      "Too small",
    );
    fireEvent.click(dialog.getByText("purchasing:public.quote.declineConfirm"));
    expect(m.decline.mock.calls[0]?.[0]).toEqual({
      name: "Jo",
      reason: "Too small",
    });
    expect(m.submit).not.toHaveBeenCalled();
  });
});

const order = (over: Partial<PublicOrder> = {}): PublicOrder => ({
  company,
  number: "PO-00001",
  revision: 0,
  currency: "USD",
  currencyDigits: 2,
  orderDate: "2026-12-10",
  requiredDate: "2026-12-24",
  promisedDate: null,
  supplierReference: null,
  paymentTerms: null,
  supplierNotes: null,
  supplierName: "Bolt Supply",
  contactName: null,
  buyerName: null,
  shipTo: null,
  shippingCost: "0",
  taxAmount: "0",
  subtotal: "25.00",
  total: "25.00",
  confirmedAt: null,
  confirmedBy: null,
  confirmationNote: null,
  canConfirm: true,
  lines: ["Bracket", "Pin"].map((description, index) => ({
    id: `o${index + 1}`,
    itemNumber: null,
    description,
    supplierPartNumber: null,
    quantity: "5",
    unitCode: "EA",
    unitPrice: "2.5",
    setupPrice: "0",
    amount: "12.50",
    requiredDate: null,
    promisedDate: null,
    note: null,
  })),
  ...over,
});
const showOrder = (data: PublicOrder) => {
  m.order = { data, isPending: false, error: null, refetch: vi.fn() };
  return render(<PublicOrderPage token={TOKEN} />);
};

describe("PublicOrderPage", () => {
  it("confirms with a name, the date and the lines that differ", () => {
    showOrder(order());
    const confirm = screen.getByText("purchasing:public.order.confirm");
    fireEvent.click(confirm);
    expect(m.confirm).not.toHaveBeenCalled();
    type(field("purchasing:public.name"), "Jo");
    fireEvent.click(screen.getByText("purchasing:public.order.perLine"));
    type(
      field('purchasing:public.order.linePromised {"line":"Pin"}'),
      "2026-12-30",
    );
    fireEvent.click(confirm);
    expect(m.confirm.mock.calls[0]?.[0]).toEqual({
      name: "Jo",
      note: null,
      revision: 0,
      promisedDate: "2026-12-24",
      lines: [
        { lineId: "o1", promisedDate: null },
        { lineId: "o2", promisedDate: "2026-12-30" },
      ],
    });
  });

  it("shows a confirmed order, with no form when it can't change", () => {
    showOrder(
      order({
        confirmedAt: "2026-12-11T10:00:00.000Z",
        confirmedBy: "Jo",
        canConfirm: false,
      }),
    );
    expect(
      screen.getByText("purchasing:public.order.confirmedTitle"),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
