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
import type { Quote } from "@/fetchers/sales/quotes";
import { AiWords, unknownNumbersOf } from "./ai-words";
import { DemandSuggestionDialog } from "./demand-suggestion-dialog";
import { QuoteHelp } from "./quote-help";

const m = vi.hoisted(() => ({
  available: true,
  availability: vi.fn(),
  save: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  api: {
    streamAiHelp: vi.fn(),
    getForecastSuggestion: vi.fn(),
    getSimilarQuotes: vi.fn(),
    getQuoteChecklist: vi.fn(),
    checkQuoteRequest: vi.fn(),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("@/fetchers/ai/commercial", () => m.api);
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: (...args: unknown[]) => {
    m.availability(...args);
    return { available: m.available };
  },
}));
vi.mock("@/components/editor/ai/use-ai-locale", () => ({
  useAiLocale: () => "en-US",
}));
vi.mock("@/hooks/mutations/planning/use-planning-mutations", () => ({
  usePlanningMutations: () => ({
    saveForecast: { mutateAsync: m.save, isPending: false },
  }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));

const show = (ui: ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {ui}
    </QueryClientProvider>,
  );

type Handlers = {
  onDelta?: (text: string) => void;
  onDone?: (done: unknown) => void;
};
const answers = (text: string, done: unknown = {}) =>
  m.api.streamAiHelp.mockImplementation(
    async (_id: string, _topic: unknown, _locale: unknown, on: Handlers) => {
      on.onDelta?.(text);
      on.onDone?.(done);
      return { text };
    },
  );

beforeEach(() => {
  m.available = true;
  m.save.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AiWords", () => {
  const topic = { kind: "quote_cover", quoteId: "q1" } as const;

  it("is gone while AI is off for the app", () => {
    m.available = false;
    show(<AiWords workspaceId="w1" app="sales" topic={topic} label="Draft" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(m.availability).toHaveBeenCalledWith(undefined, "sales");
  });

  it("asks only when pressed, and hands the text over only when taken", async () => {
    answers("Dear Bo, 999 bolts.", { unknownNumbers: ["999"] });
    const use = vi.fn();
    show(
      <AiWords
        workspaceId="w1"
        app="sales"
        topic={topic}
        label="Draft"
        onUse={use}
      />,
    );
    expect(m.api.streamAiHelp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Draft" }));
    expect(await screen.findByText("Dear Bo, 999 bolts.")).toBeInTheDocument();
    expect(
      await screen.findByText(/Check these numbers.*: 999/),
    ).toBeInTheDocument();
    expect(use).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use this" }));
    expect(use).toHaveBeenCalledWith("Dear Bo, 999 bolts.");
    // Taken: back to the button.
    expect(screen.getByRole("button", { name: "Draft" })).toBeInTheDocument();
  });

  it("reads only text from the closing event", () => {
    expect(unknownNumbersOf({ unknownNumbers: ["1", 2, null] })).toEqual(["1"]);
    expect(unknownNumbersOf(null)).toEqual([]);
  });
});

describe("DemandSuggestionDialog", () => {
  const close = vi.fn();
  const dialog = () =>
    show(
      <DemandSuggestionDialog
        workspaceId="w1"
        item={{ id: "i1", number: "BOLT", unit: "EA" }}
        site={{ id: "s1", name: "Main" }}
        weeks={2}
        onClose={close}
      />,
    );
  const base = {
    historyWeeks: 20,
    weeksWithDemand: 18,
    neededWeeks: 12,
    neededWeeksWithDemand: 4,
    history: [],
  };

  it("fills the grid only when taken, and Undo puts back what was there", async () => {
    m.api.getForecastSuggestion.mockResolvedValue({
      ...base,
      suggestion: {
        method: "moving_average",
        parameter: 8,
        error: "2",
        average: "30",
        testedWeeks: 8,
        methods: [],
        weeks: [
          { week: "2027-03-08", number: 10, quantity: "30", current: "12" },
          { week: "2027-03-15", number: 11, quantity: "31", current: null },
        ],
      },
    });
    dialog();
    expect(
      await screen.findByText("The average of the last 8 weeks."),
    ).toBeInTheDocument();
    expect(m.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use these numbers" }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(m.save).toHaveBeenCalledWith({
      itemId: "i1",
      siteId: "s1",
      cells: [
        { week: "2027-03-08", quantity: "30" },
        { week: "2027-03-15", quantity: "31" },
      ],
    });
    const [, options] = m.toast.success.mock.calls[0] ?? [];
    options.action.onClick();
    expect(m.save).toHaveBeenLastCalledWith({
      itemId: "i1",
      siteId: "s1",
      cells: [
        { week: "2027-03-08", quantity: "12" },
        { week: "2027-03-15", quantity: "0" },
      ],
    });
  });

  it("says why there is no suggestion", async () => {
    m.api.getForecastSuggestion.mockResolvedValue({
      ...base,
      historyWeeks: 3,
      weeksWithDemand: 2,
      suggestion: null,
    });
    dialog();
    expect(
      await screen.findByText(/There is too little history/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Use these numbers" }),
    ).toBeDisabled();
  });
});

describe("QuoteHelp", () => {
  const quote = {
    id: "q1",
    status: "draft",
    updatedAt: "2027-03-08T10:00:00Z",
  } as unknown as Quote;

  it("loads only what is opened, and checks a request on demand", async () => {
    m.api.getQuoteChecklist.mockResolvedValue({
      checks: [
        { check: "lines", ok: true, count: 0 },
        { check: "lead_times", ok: false, count: 2 },
      ],
      requestTask: null,
    });
    m.api.checkQuoteRequest.mockResolvedValue({
      topics: [
        { topic: "quantity", quote: "40 bolts" },
        { topic: "material", quote: null },
      ],
    });
    show(<QuoteHelp workspaceId="w1" quote={quote} mayUpdate />);
    expect(m.api.getQuoteChecklist).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Before you send/ }));
    expect(
      await screen.findByText(/2 lines have no lead time/),
    ).toBeInTheDocument();
    expect(m.api.getSimilarQuotes).not.toHaveBeenCalled();

    const check = screen.getByRole("button", { name: "Check the request" });
    expect(check).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: " 40 bolts " },
    });
    fireEvent.click(check);
    expect(
      await screen.findByText("1 thing the request doesn't say"),
    ).toBeInTheDocument();
    expect(m.api.checkQuoteRequest).toHaveBeenCalledWith("w1", "q1", {
      text: "40 bolts",
      locale: "en-US",
    });
    expect(screen.getByText(/The material or its grade/)).toBeInTheDocument();
  });

  it("keeps the checklist without the AI part while AI is off", async () => {
    m.available = false;
    m.api.getQuoteChecklist.mockResolvedValue({
      checks: [{ check: "terms", ok: false, count: 1 }],
      requestTask: null,
    });
    m.api.getSimilarQuotes.mockResolvedValue({ quotes: [] });
    show(<QuoteHelp workspaceId="w1" quote={quote} mayUpdate />);
    fireEvent.click(screen.getByRole("button", { name: /Before you send/ }));
    expect(await screen.findByText("No terms")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Similar quotes/ }));
    expect(
      await screen.findByText("No earlier quote looks like this one."),
    ).toBeInTheDocument();
  });

  it("offers no checklist once the quote is sent", () => {
    show(
      <QuoteHelp
        workspaceId="w1"
        quote={{ ...quote, status: "sent" } as Quote}
        mayUpdate
      />,
    );
    expect(
      screen.queryByRole("button", { name: /Before you send/ }),
    ).toBeNull();
  });
});
