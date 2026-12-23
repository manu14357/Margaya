import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicEstimate } from "@/fetchers/service/public-service";
import { HttpError } from "@/lib/http-error";
import { PublicEstimatePage } from "./public-estimate-page";

const m = vi.hoisted(() => ({
  get: vi.fn(),
  answer: vi.fn(),
  pdf: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/fetchers/service/public-service", () => ({
  getPublicEstimate: m.get,
  answerPublicEstimate: m.answer,
  getPublicEstimatePdf: m.pdf,
}));

const TOKEN = "secret-token-from-the-address";
const estimate = (over: Partial<PublicEstimate> = {}): PublicEstimate => ({
  company: {
    name: "Acme Works",
    address: [],
    phone: null,
    email: null,
    website: null,
  },
  number: "SJ-00007",
  status: "open",
  canAnswer: true,
  date: "2026-12-12",
  customerName: "Globex",
  contactName: "Bo Buyer",
  customerReference: null,
  unit: { name: "Dosing pump", serialNumber: "SN-1" },
  problem: "Leaks at the seal",
  findings: null,
  fixedPrice: false,
  terms: null,
  currency: "USD",
  currencyDigits: 2,
  taxPercent: "0",
  lines: [
    {
      kind: "labour",
      description: "Set up and test",
      quantity: "2",
      unitPrice: "85",
      amount: "170",
    },
    {
      kind: "part",
      description: "Seal kit",
      quantity: "1",
      unitPrice: "12.5",
      amount: "12.5",
    },
  ],
  subtotal: "182.5",
  tax: "0",
  total: "182.5",
  answer: null,
  ...over,
});

const show = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <PublicEstimatePage token={TOKEN} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  m.get.mockReset();
  m.answer.mockReset();
  m.pdf.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("PublicEstimatePage", () => {
  it("shows what was sent and takes an approval with a name", async () => {
    m.get.mockResolvedValue(estimate());
    m.answer.mockResolvedValue(
      estimate({
        status: "approved",
        canAnswer: false,
        answer: {
          answeredAt: "2026-12-12T10:00:00.000Z",
          name: "Bo Buyer",
          note: null,
        },
      }),
    );
    show();
    expect(await screen.findByText("Set up and test")).toBeTruthy();
    expect(screen.getByText("$182.50")).toBeTruthy();
    // No tax: one total, no subtotal line.
    expect(screen.queryByText("publicService:estimate.subtotal")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "publicService:estimate.approve" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      (screen.getByLabelText("purchasing:public.name") as HTMLInputElement)
        .value,
    ).toBe("Bo Buyer");
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find(
        (button) => button.textContent === "publicService:estimate.approve",
      ) as HTMLButtonElement,
    );
    await waitFor(() =>
      expect(m.answer).toHaveBeenCalledWith(TOKEN, {
        answer: "approved",
        name: "Bo Buyer",
        note: null,
      }),
    );
    expect(
      await screen.findByText("publicService:estimate.approvedTitle"),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "publicService:estimate.approve" }),
    ).toBeNull();
  });

  it("shows the subtotal, tax and total as money, as the API's decimals come", async () => {
    m.get.mockResolvedValue(
      estimate({
        taxPercent: "7.5",
        subtotal: "182.5",
        tax: "13.69",
        total: "196.19",
      }),
    );
    show();
    const totals = (await screen.findByText("$196.19")).closest("dl");
    expect(totals?.textContent).toContain(
      "publicService:estimate.subtotal$182.50",
    );
    expect(totals?.textContent).toContain("$13.69");
  });

  it("says the estimate changed and loads it again when the answer is refused", async () => {
    m.get.mockResolvedValue(estimate());
    m.answer.mockRejectedValue(new HttpError(409, "changed"));
    show();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "publicService:estimate.decline",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find(
        (button) => button.textContent === "publicService:estimate.decline",
      ) as HTMLButtonElement,
    );
    expect(
      (await screen.findByRole("alert")).textContent?.includes(
        "publicService:estimate.changed",
      ),
    ).toBe(true);
    expect(m.get).toHaveBeenCalledTimes(2);
  });

  it("offers no answer once the estimate is closed", async () => {
    m.get.mockResolvedValue(estimate({ status: "closed", canAnswer: false }));
    show();
    expect(
      await screen.findByText("publicService:estimate.closedTitle"),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "publicService:estimate.approve" }),
    ).toBeNull();
  });
});
