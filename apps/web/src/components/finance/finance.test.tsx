import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpenseFormDialog } from "@/components/costing/expense-form-dialog";
import { FinanceSettingsSection } from "@/components/costing/finance-settings-section";
import { companyFigures } from "@/components/sales/dashboard-tab";
import {
  chosenTotals,
  taxPerLine,
} from "@/components/sales/public-quote-choice";
import type { TaxCodeRow } from "@/fetchers/finance/tax-codes";
import type { PublicQuote } from "@/fetchers/sales/public-quote";
import { HttpError } from "@/lib/http-error";
import { CompanyTotal } from "./company-total";
import { TaxCodeField } from "./tax-code-field";
import { readRate, TaxCodesSection } from "./tax-codes-section";
import { useTaxRows } from "./tax-totals";

const m = vi.hoisted(() => ({
  admin: true,
  toast: { success: vi.fn(), error: vi.fn() },
  codes: {
    listTaxCodes: vi.fn(),
    createTaxCode: vi.fn(),
    updateTaxCode: vi.fn(),
    deleteTaxCode: vi.fn(),
  },
  settings: { getFinanceSettings: vi.fn(), saveFinanceSettings: vi.fn() },
  createExpense: vi.fn(),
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
  useWorkspacePermission: () => new Proxy({}, { get: () => () => m.admin }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/finance/tax-codes", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...m.codes,
}));
vi.mock("@/fetchers/finance/bills", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...m.settings,
}));
vi.mock("@/fetchers/costing/costing", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createExpense: m.createExpense,
  getCostingSettings: vi.fn(async () => ({ currency: "USD" })),
}));

const taxCode = (over: Partial<TaxCodeRow> = {}) =>
  ({
    id: "t1",
    code: "VAT20",
    name: "Standard rate",
    ratePercent: "20.000",
    appliesTo: "both",
    active: true,
    ...over,
  }) as TaxCodeRow;

const show = (element: ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {element}
    </QueryClientProvider>,
  );

beforeEach(() => {
  m.admin = true;
  m.codes.listTaxCodes.mockResolvedValue([taxCode()]);
  m.settings.getFinanceSettings.mockResolvedValue({
    costingMethod: "average",
    costingMethodSince: null,
    budgetControl: "off",
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("tax codes", () => {
  it("takes a rate from 0 to 100 with three decimals", () => {
    expect(readRate("8.875")).toBe("8.875");
    expect(readRate("0")).toBe("0");
    expect(readRate("100.5")).toBeNull();
    expect(readRate("1.2345")).toBeNull();
    expect(readRate("")).toBeNull();
  });

  it("lists the codes and adds one", async () => {
    m.codes.createTaxCode.mockResolvedValue(taxCode());
    show(<TaxCodesSection workspaceId="w1" />);
    expect(await screen.findByText("VAT20")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "sales:taxCodes.add" }));
    for (const [field, value] of [
      ["code", " VAT5 "],
      ["name", "Reduced"],
      ["ratePercent", "5"],
    ]) {
      fireEvent.change(screen.getByLabelText(`sales:taxCodes.${field}`), {
        target: { value },
      });
    }
    const buttons = screen.getAllByRole("button", {
      name: "sales:taxCodes.add",
    });
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
    await waitFor(() =>
      expect(m.codes.createTaxCode).toHaveBeenCalledWith("w1", {
        code: "VAT5",
        name: "Reduced",
        ratePercent: "5",
        appliesTo: "both",
      }),
    );
  });

  it("only shows them to people who can't change settings", async () => {
    m.admin = false;
    show(<TaxCodesSection workspaceId="w1" />);
    expect(await screen.findByText("sales:taxCodes.adminsOnly")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps the line field away until there is a code for that side", async () => {
    m.codes.listTaxCodes.mockResolvedValue([
      taxCode({ appliesTo: "purchase" }),
    ]);
    const field = (side: "sales" | "purchase") => (
      <TaxCodeField
        id="tax"
        workspaceId="w1"
        side={side}
        value={null}
        onChange={vi.fn()}
      />
    );
    show(field("sales"));
    await waitFor(() => expect(m.codes.listTaxCodes).toHaveBeenCalled());
    expect(screen.queryByText("sales:taxCodes.field")).toBeNull();
    cleanup();
    show(field("purchase"));
    expect(await screen.findByText("sales:taxCodes.field")).toBeTruthy();
  });
});

describe("totals", () => {
  const Rows = ({ taxes }: { taxes: Parameters<typeof useTaxRows>[0] }) => (
    <p>
      {useTaxRows(taxes)
        ?.map((row) => row.label)
        .join(" | ") ?? "one"}
    </p>
  );
  const other = { taxCodeId: null, code: null, rate: "0", tax: "0" };

  it("shows tax per code only when a line has one", () => {
    show(<Rows taxes={[{ ...other, rate: "10" }]} />);
    expect(screen.getByText("one")).toBeTruthy();
    cleanup();
    show(
      <Rows
        taxes={[
          { taxCodeId: "t1", code: "VAT20", rate: "20.000", tax: "4" },
          other,
        ]}
      />,
    );
    expect(
      screen.getByText('sales:taxes.row {"code":"VAT20","rate":"20"}'),
    ).toBeTruthy();
  });

  it("shows the company total of a foreign document only", () => {
    const document = {
      currency: "EUR",
      companyCurrency: "USD",
      companyTotal: "110.00",
      exchangeRate: "1.1",
      pricesHidden: false,
    };
    const { container } = show(
      <CompanyTotal document={{ ...document, currency: "USD" }} />,
    );
    expect(container.textContent).toBe("");
    show(<CompanyTotal document={document} />);
    expect(
      screen.getByText('sales:taxes.inCompany {"currency":"USD"}'),
    ).toBeTruthy();
    show(
      <CompanyTotal
        document={{ ...document, exchangeRate: null, companyTotal: null }}
      />,
    );
    expect(
      screen.getByText('sales:taxes.noRate {"currency":"EUR"}'),
    ).toBeTruthy();
  });

  it("adds currencies up in the company's, and names those it can't", () => {
    const month = (currency: string, companyTotal: string | null) => ({
      month: "2026-12",
      currency,
      total: "10",
      companyTotal,
    });
    const figures = companyFigures({
      companyCurrency: "USD",
      openValue: [
        { currency: "USD", total: "0.1", companyTotal: "0.1" },
        { currency: "EUR", total: "0.2", companyTotal: "0.2" },
      ],
      shippedByMonth: [month("USD", "10"), month("EUR", "11.5")],
      invoicedByMonth: [month("GBP", null)],
    });
    expect(figures.openValue?.total).toBe("0.3");
    expect(figures.shippedByMonth).toEqual([
      {
        month: "2026-12",
        currency: "USD",
        total: "21.5",
        companyTotal: "21.5",
      },
    ]);
    expect(figures.invoicedByMonth).toEqual([]);
    expect(figures.noRate).toEqual(["GBP"]);
  });

  it("taxes a customer's choice per rate, rounded once each", () => {
    const line = (key: string, amount: string, taxRate: string | null) => ({
      key,
      kind: "item",
      noQuote: false,
      taxCode: taxRate && "VAT20",
      taxRate,
      breaks: [{ key: `${key}b`, amount }],
    });
    const quote = {
      currencyDigits: 2,
      taxPercent: "10",
      lines: [
        line("a", "0.12", "20"),
        line("b", "0.12", "20"),
        line("c", "1.00", null),
      ],
    } as unknown as PublicQuote;
    expect(taxPerLine(quote)).toBe(true);
    // 0.24 at 20% is 0.048, so 0.05; twice 0.024 would have been 0.04.
    expect(chosenTotals(quote, { a: "ab", b: "bb", c: "cb" })).toMatchObject({
      subtotal: "1.24",
      taxAmount: "0.15",
      total: "1.39",
    });
  });
});

describe("budget control", () => {
  it("is set in the costing settings, by admins", async () => {
    show(<FinanceSettingsSection workspaceId="w1" canManage={false} />);
    const budget = await screen.findByLabelText(
      "costing:settings.budgetControl.label",
    );
    expect(
      budget.hasAttribute("disabled") ||
        budget.getAttribute("aria-disabled") === "true",
    ).toBe(true);
    expect(
      screen.getByText("costing:settings.valuation.averageHint"),
    ).toBeTruthy();
  });

  it("names the project, then sends the expense again once accepted", async () => {
    m.createExpense.mockRejectedValueOnce(
      new HttpError(
        409,
        JSON.stringify({
          code: "PREFLIGHT_WARNINGS",
          problems: [
            {
              code: "budget_total_exceeded",
              severity: "warn",
              message: "over",
              values: { project: "Line 4" },
            },
          ],
        }),
      ),
    );
    m.createExpense.mockResolvedValueOnce({ id: "e1" });
    const onOpenChange = vi.fn();
    show(
      <ExpenseFormDialog
        workspaceId="w1"
        projectId="p1"
        open
        onOpenChange={onOpenChange}
      />,
    );
    fireEvent.change(screen.getByLabelText("costing:expenseForm.what"), {
      target: { value: "Drill" },
    });
    fireEvent.change(
      screen.getByLabelText('costing:expenseForm.amount {"currency":"USD"}'),
      { target: { value: "12" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "costing:expenseForm.submit" }),
    );
    expect(
      await screen.findByText(
        'costing:budgetProblems.total {"project":"Line 4"}',
      ),
    ).toBeTruthy();
    expect(m.toast.error).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog");
    const buttons = [...dialog.querySelectorAll("button")];
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
    await waitFor(() =>
      expect(m.createExpense).toHaveBeenLastCalledWith(
        "p1",
        expect.objectContaining({
          acknowledgedWarnings: ["budget_total_exceeded"],
        }),
      ),
    );
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});
