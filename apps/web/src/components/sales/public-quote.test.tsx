import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicQuote } from "@/fetchers/sales/public-quote";
import { HttpError } from "@/lib/http-error";
import {
  chosenLines,
  chosenTotals,
  firstChoices,
  undecided,
} from "./public-quote-choice";
import { PublicQuotePage } from "./public-quote-page";

type Options = {
  onSuccess?: (value: unknown) => void;
  onError?: (error: unknown) => void;
};
const m = vi.hoisted(() => ({
  quote: {} as Record<string, unknown>,
  accept: vi.fn(),
  decline: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/sales/use-public-quote", () => ({
  usePublicQuote: () => m.quote,
  useAcceptQuote: () => ({ mutate: m.accept, isPending: false }),
  useDeclineQuote: () => ({ mutate: m.decline, isPending: false }),
}));

const TOKEN = "secret-token-from-the-address";
const offer = (key: string, quantity: string, amount: string) => ({
  key,
  quantity,
  unitPrice: amount,
  discountPercent: "0",
  amount,
  leadTimeDays: null,
});
const line = (
  id: string,
  over: Partial<PublicQuote["lines"][number]> = {},
): PublicQuote["lines"][number] => ({
  key: id,
  kind: "item",
  itemNumber: null,
  description: `Line ${id}`,
  customerPartNumber: null,
  unitCode: "EA",
  noQuote: false,
  note: null,
  acceptedBreakKey: null,
  taxCode: null,
  taxRate: null,
  breaks: [offer(`${id}-1`, "1", "10")],
  ...over,
});
const quote = (over: Partial<PublicQuote> = {}): PublicQuote => ({
  company: {
    name: "Acme Works",
    address: [],
    phone: null,
    email: null,
    website: null,
  },
  status: "open",
  canAnswer: true,
  number: "QT-00001",
  revision: 0,
  quoteDate: "2026-12-12",
  expiresOn: "2027-01-11",
  reference: null,
  customerName: "Globex",
  contactName: "Bo Buyer",
  billTo: [],
  shipTo: [],
  ownerName: null,
  ownerEmail: null,
  currency: "USD",
  currencyDigits: 2,
  taxPercent: "10",
  terms: null,
  notes: null,
  lines: [
    line("steps", {
      breaks: [offer("s1", "10", "100.10"), offer("s2", "100", "900")],
    }),
    line("one"),
    line("none", { noQuote: true }),
    line("freight", { kind: "charge", breaks: [offer("f1", "1", "25")] }),
  ],
  answer: null,
  ...over,
});

const show = (data: PublicQuote) => {
  m.quote = { data, isPending: false, error: null, refetch: vi.fn() };
  return render(<PublicQuotePage token={TOKEN} />);
};

beforeEach(() => {
  m.accept.mockReset();
  m.decline.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("the customer's choice", () => {
  it("takes a single quantity and waits on several", () => {
    const asked = quote();
    const choices = firstChoices(asked);
    expect(choices).toEqual({ steps: undefined, one: "one-1" });
    expect(undecided(asked, choices)?.key).toBe("steps");
    expect(chosenLines(asked, { ...choices, steps: "s2" })).toEqual([
      { lineKey: "steps", breakKey: "s2" },
      { lineKey: "one", breakKey: "one-1" },
    ]);
  });

  it("adds what is chosen and every charge, never a line not quoted", () => {
    const asked = quote();
    expect(chosenTotals(asked, { steps: "s1", one: null })).toEqual({
      subtotal: "125.1",
      taxAmount: "12.51",
      total: "137.61",
    });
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

  it("asks for a quantity before it lets the customer accept", () => {
    show(quote());
    fireEvent.click(screen.getByText("publicQuote:accept"));
    expect(screen.getByText("publicQuote:chooseQuantity")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends the chosen lines and the revision, never a price", () => {
    show(quote());
    fireEvent.click(screen.getByRole("radio", { name: /^100 EA/ }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByText("publicQuote:accept"));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(screen.getByLabelText("publicQuote:yourOrderNumber"), {
      target: { value: " PO-7 " },
    });
    fireEvent.click(
      [...dialog.querySelectorAll("button")].find(
        (button) => button.textContent === "publicQuote:accept",
      ) as HTMLElement,
    );
    expect(m.accept).toHaveBeenCalledTimes(1);
    const [input] = m.accept.mock.calls[0] ?? [];
    expect(input).toEqual({
      name: "Bo Buyer",
      customerPo: "PO-7",
      note: null,
      revision: 0,
      lines: [{ lineKey: "steps", breakKey: "s2" }],
    });
    expect(JSON.stringify(input)).not.toMatch(/900|price|amount/i);
  });

  it("reloads when the quote moved on under the customer", () => {
    const refetch = vi.fn();
    m.quote = { data: quote(), isPending: false, error: null, refetch };
    render(<PublicQuotePage token={TOKEN} />);
    fireEvent.click(screen.getByText("publicQuote:decline"));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      [...dialog.querySelectorAll("button")].find(
        (button) => button.textContent === "publicQuote:decline",
      ) as HTMLElement,
    );
    const [, options] = m.decline.mock.calls[0] as [unknown, Options];
    options.onError?.(new HttpError(409, "answered"));
    expect(refetch).toHaveBeenCalled();
  });

  it("shows an answered quote without any buttons", () => {
    show(
      quote({
        status: "partly_accepted",
        canAnswer: false,
        answer: {
          answeredAt: "2026-12-12T10:00:00.000Z",
          name: "Bo Buyer",
          customerPo: "PO-7",
          note: null,
          subtotal: "925",
          taxAmount: "92.5",
          total: "1017.5",
        },
      }),
    );
    expect(screen.getByText("publicQuote:acceptedTitle")).toBeTruthy();
    expect(screen.queryByText("publicQuote:accept")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
