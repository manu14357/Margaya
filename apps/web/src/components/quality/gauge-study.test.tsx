import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  GaugeStudy,
  GaugeStudyResults,
} from "@/fetchers/quality/gauge-studies";
import { GaugeStudyResultsView } from "./gauge-study-results";
import { GaugeStudySetupDialog } from "./gauge-study-setup-dialog";

// Gauge R&R: the setup refuses what the server would, and the results show
// the verdict, the variation table and, for ANOVA, its table.

const m = vi.hoisted(() => ({
  createGaugeStudy: vi.fn(),
  updateGaugeStudy: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/fetchers/quality/gauge-studies", async (original) => ({
  ...(await original<typeof import("@/fetchers/quality/gauge-studies")>()),
  createGaugeStudy: m.createGaugeStudy,
  updateGaugeStudy: m.updateGaugeStudy,
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  useNavigate: () => vi.fn(),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

function wrap(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

const shares = {
  repeatability: 17.6,
  reproducibility: 20,
  interaction: null,
  grr: 26.7,
  partVariation: 96.4,
};

const results = (
  overrides: Partial<GaugeStudyResults> = {},
): GaugeStudyResults => ({
  method: "anova",
  sd: {
    repeatability: 0.2,
    reproducibility: 0.227,
    interaction: 0,
    grr: 0.302,
    partVariation: 1.042,
    totalVariation: 1.085,
  },
  percentOfStudy: shares,
  percentOfTolerance: null,
  contribution: { ...shares, grr: 7.8 },
  ndc: 4,
  basis: "study",
  grrPercent: 27.86,
  verdict: "marginal",
  operators: [
    { average: 0.19, averageRange: 0.18 },
    { average: 0.07, averageRange: 0.51 },
  ],
  parts: [{ average: 0.1 }],
  anova: {
    rows: [
      { source: "parts", df: 9, ss: 88.36, ms: 9.8, f: 245, p: 0 },
      { source: "operators", df: 2, ss: 3.17, ms: 1.58, f: 39.6, p: 0.0001 },
      { source: "repeatability", df: 78, ss: 3.12, ms: 0.04, f: null, p: null },
      { source: "total", df: 89, ss: 94.65, ms: null, f: null, p: null },
    ],
    interactionPooled: true,
  },
  ...overrides,
});

describe("study results", () => {
  it("shows the verdict, ndc and the ANOVA table", () => {
    wrap(
      <GaugeStudyResultsView
        results={results()}
        operators={["Ana", "Ben"]}
        unit="mm"
      />,
    );
    expect(screen.getByText(/quality:msa\.grrOfStudy/)).toBeVisible();
    expect(screen.getByText("quality:msa.verdict.marginal")).toBeVisible();
    expect(screen.getByText(/quality:msa\.ndcLong.*"count":4/)).toBeVisible();
    expect(screen.getByText("quality:msa.anova")).toBeVisible();
    expect(screen.getByText("quality:msa.pooled")).toBeVisible();
    expect(screen.getByText("Ana")).toBeVisible();
    // No tolerance: no % tolerance column.
    expect(screen.queryByText("quality:msa.percentTolerance")).toBeNull();
    // The interaction row shows only when there is one.
    expect(screen.queryByText("quality:msa.component.interaction")).toBeNull();
  });

  it("adds the tolerance column and drops ANOVA for average and range", () => {
    wrap(
      <GaugeStudyResultsView
        results={results({
          method: "average_range",
          anova: null,
          basis: "tolerance",
          percentOfTolerance: shares,
        })}
        operators={["Ana", "Ben"]}
        unit={null}
      />,
    );
    expect(screen.getByText("quality:msa.percentTolerance")).toBeVisible();
    expect(screen.getByText(/quality:msa\.grrOfTolerance/)).toBeVisible();
    expect(screen.queryByText("quality:msa.anova")).toBeNull();
  });

  it("says so when there is nothing to compare", () => {
    wrap(
      <GaugeStudyResultsView
        results={results({ grrPercent: null, verdict: null, ndc: null })}
        operators={["Ana", "Ben"]}
        unit={null}
      />,
    );
    expect(screen.getByText("quality:msa.noVerdict")).toBeVisible();
  });
});

describe("study setup", () => {
  const open = () =>
    wrap(
      <GaugeStudySetupDialog
        workspaceId="w1"
        registerItemId="g1"
        study={null}
        open
        onOpenChange={vi.fn()}
      />,
    );

  it("starts a study with three operators by default", async () => {
    m.createGaugeStudy.mockResolvedValue({ id: "s1" } as GaugeStudy);
    open();
    fireEvent.change(screen.getByLabelText("quality:msa.name"), {
      target: { value: "Yearly" },
    });
    fireEvent.click(screen.getByRole("button", { name: "quality:msa.start" }));
    await waitFor(() => expect(m.createGaugeStudy).toHaveBeenCalled());
    const [gauge, body] = m.createGaugeStudy.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(gauge).toBe("g1");
    expect(body).toMatchObject({
      name: "Yearly",
      method: "anova",
      operators: ["A", "B", "C"],
      partCount: 10,
      trialCount: 3,
      tolerance: null,
    });
  });

  it("refuses twin operator names and sizes average and range can't take", () => {
    open();
    fireEvent.change(screen.getByLabelText("quality:msa.name"), {
      target: { value: "Yearly" },
    });
    const start = screen.getByRole("button", { name: "quality:msa.start" });
    expect(start).not.toBeDisabled();

    fireEvent.change(
      screen.getByLabelText(/quality:msa\.operatorPlaceholder.*"n":2/),
      { target: { value: "a" } },
    );
    expect(screen.getByText("quality:msa.operatorsDuplicate")).toBeVisible();
    expect(start).toBeDisabled();
    fireEvent.change(
      screen.getByLabelText(/quality:msa\.operatorPlaceholder.*"n":2/),
      { target: { value: "B" } },
    );

    fireEvent.click(
      screen.getByRole("radio", { name: /quality:msa\.method\.average_range/ }),
    );
    fireEvent.change(screen.getByLabelText("quality:msa.parts"), {
      target: { value: "12" },
    });
    expect(screen.getByText("quality:msa.averageRangeSize")).toBeVisible();
    expect(start).toBeDisabled();
    fireEvent.change(screen.getByLabelText("quality:msa.parts"), {
      target: { value: "10" },
    });
    expect(start).not.toBeDisabled();
  });
});
