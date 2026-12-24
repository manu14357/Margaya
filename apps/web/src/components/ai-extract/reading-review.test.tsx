import enUS from "@i18n/en-US.json";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import i18n from "i18next";
import type { ReactNode } from "react";
import { I18nextProvider, initReactI18next } from "react-i18next";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type {
  DocumentMatch,
  DocumentReading,
} from "@/fetchers/ai-extract/readings";
import { HttpError } from "@/lib/http-error";
import { ReadDocumentButton } from "./read-document";
import { ReadingPage } from "./reading-page";

type Block = (at: {
  current: { pathname: string };
  next: { pathname: string };
}) => boolean;
const m = vi.hoisted(() => ({
  api: {
    getReading: vi.fn(),
    matchReading: vi.fn(),
    draftFromReading: vi.fn(),
    readDocument: vi.fn(),
    uploadDocument: vi.fn(),
    readingFromFile: vi.fn(),
    undoReadingDraft: vi.fn(),
    deleteReading: vi.fn(),
    listUnfinishedReadings: vi.fn(),
    getReadingPage: vi.fn(),
  },
  navigate: vi.fn(),
  blocker: { shouldBlockFn: null as unknown, unload: null as unknown },
  leave: {
    status: "idle" as "idle" | "blocked",
    proceed: vi.fn(),
    reset: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/fetchers/ai-extract/readings", () => m.api);
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/x">{children}</a>,
  useNavigate: () => m.navigate,
  useBlocker: (options: {
    shouldBlockFn: Block;
    enableBeforeUnload: () => boolean;
  }) => {
    m.blocker.shouldBlockFn = options.shouldBlockFn;
    m.blocker.unload = options.enableBeforeUnload;
    return m.leave;
  },
}));
vi.mock("@/components/common/layout", () => ({
  default: Object.assign(
    ({ children }: { children: ReactNode }) => <main>{children}</main>,
    {
      TopBar: ({ title }: { title: string }) => <h1>{title}</h1>,
      Content: ({ children }: { children: ReactNode }) => <>{children}</>,
    },
  ),
}));
vi.mock("./document-view", () => ({ DocumentView: () => null }));
vi.mock("@/components/purchasing/supplier-picker", () => ({
  SupplierPicker: ({
    value,
    onChange,
  }: {
    value: string | null;
    onChange: (id: string, option: { name: string }) => void;
  }) => (
    <button
      type="button"
      onClick={() => onChange("s2", { name: "Merrow Metals" })}
    >
      supplier {value ?? "none"}
    </button>
  ),
}));
vi.mock("@/components/customers/customer-picker", () => ({
  CustomerPicker: () => null,
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [{ id: "site1", name: "Mill Road Plant" }] }),
}));
vi.mock("@/fetchers/ai/ai", () => ({
  getAiAvailability: async () => ({ available: true, disabledApps: [] }),
}));
vi.mock("@/hooks/use-workspace-permission", () => {
  const yes = () => true;
  return {
    useWorkspacePermission: () => ({
      canCreateSupplierBills: yes,
      canCreateRfqs: yes,
      canCreateSalesQuotes: yes,
      canCreateSalesOrders: yes,
      canUpdateLots: yes,
      canReadStock: yes,
      canMoveStock: yes,
    }),
  };
});

const cell = (key: string, value: string, text = value) => ({
  key,
  text,
  value,
  check: null,
  place: null,
});
/** An invoice as gpt reads it: the tax rate stands only at the bottom. */
const invoice = (more: Partial<DocumentReading> = {}) =>
  ({
    id: "r1",
    kind: "supplier_bill",
    status: "read",
    fileName: "ironvale-88213.pdf",
    contentType: "application/pdf",
    size: 1846,
    pageCount: 1,
    pages: [{ page: 1, width: 595, height: 842 }],
    looksLike: null,
    truncated: false,
    fields: [
      cell("party_name", "Ironvale Foundry"),
      cell("reference", "IF-88213"),
      cell("bill_date", "2026-12-18", "18 December 2026"),
      cell("due_date", "2027-01-17", "17 January 2027"),
      cell("order_number", "PO-00007"),
      cell("currency", "EUR"),
      cell("subtotal", "1240", "1,240.00"),
      cell("tax_total", "248", "248.00"),
      cell("total", "1488", "1,488.00"),
    ],
    lines: [
      {
        place: null,
        cells: [
          cell("part_number", "RC-200"),
          cell("description", "Raw casting for HS-200, batch IV-3391"),
          cell("quantity", "20"),
          cell("unit", "EA"),
          cell("unit_price", "58", "58.00"),
          cell("amount", "1160", "1,160.00"),
        ],
      },
      {
        place: null,
        cells: [
          cell("description", "Freight"),
          cell("quantity", "1"),
          cell("unit_price", "80", "80.00"),
          cell("amount", "80", "80.00"),
        ],
      },
    ],
    earlier: [],
    result: null,
    canUndo: false,
    progress: null,
    createdAt: "2026-12-24T15:00:00.000Z",
    updatedAt: "2026-12-24T15:00:20.000Z",
    ...more,
  }) as unknown as DocumentReading;

const matched = (more: Partial<DocumentMatch> = {}) => {
  const line = (orderLineId: string | null) => ({
    source: orderLineId ? "exact" : null,
    itemId: orderLineId ? "i1" : null,
    orderLineId,
    items: [],
    orderLineIds: orderLineId ? [orderLineId] : [],
  });
  return {
    party: {
      type: "supplier",
      id: "s1",
      source: "exact",
      candidates: [{ id: "s1", number: "SU-00001", name: "Ironvale Foundry" }],
    },
    order: {
      id: "po7",
      source: "exact",
      candidates: [{ id: "po7", number: "PO-00007", title: "" }],
      details: {
        lines: [
          {
            id: "ol1",
            itemNumber: "RC-200",
            partNumber: null,
            description: "Raw casting",
            // All of it is received: the order still had 20.
            outstanding: "0",
            quantity: "20",
          },
        ],
      },
    },
    lines: [line("ol1"), line(null)],
    lots: [],
    prices: true,
    existing: [],
    taxRates: ["0", "5", "20"],
    taxRate: "20",
    ...more,
  } as unknown as DocumentMatch;
};

beforeAll(async () => {
  await i18n.use(initReactI18next).init({
    lng: "en-US",
    resources: { "en-US": enUS as never },
    interpolation: { escapeValue: false },
  });
});
beforeEach(() => {
  m.api.getReading.mockResolvedValue(invoice());
  m.api.matchReading.mockResolvedValue(matched());
  m.api.listUnfinishedReadings.mockResolvedValue({ readings: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  m.leave.status = "idle";
  window.sessionStorage.clear();
});

const show = (ui: ReactNode) =>
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        {ui}
      </QueryClientProvider>
    </I18nextProvider>,
  );
const review = () => show(<ReadingPage workspaceId="w1" readingId="r1" />);
const fieldsOf = (name: string) =>
  screen.getAllByRole("textbox", { name }) as HTMLInputElement[];
const total = (name: string) => {
  const table = screen.getByRole("table");
  const row = within(table).getByRole("rowheader", { name }).closest("tr");
  return [...(row?.querySelectorAll("td") ?? [])].map((td) => td.textContent);
};
const blocks = (to: string) =>
  (m.blocker.shouldBlockFn as Block)({
    current: { pathname: "/w1/read-document/r1" },
    next: { pathname: to },
  });
const settled = () =>
  waitFor(() =>
    expect(fieldsOf("Tax %").map((field) => field.value)).toEqual(["20", "20"]),
  );

describe("reviewing an invoice", () => {
  it("puts the one tax rate on the lines and sends it with the draft", async () => {
    review();
    await settled();
    expect(total("Subtotal")).toEqual(["1240", "1240"]);
    expect(total("Tax")).toEqual(["248", "248"]);
    expect(total("Total")).toEqual(["1488", "1488"]);
    expect(screen.queryByText(/printed total differs/)).toBeNull();
    // Received in full, the order line still names what was ordered.
    expect(screen.getByText(/RC-200 · Raw casting · × 20/)).toBeTruthy();

    m.api.draftFromReading.mockResolvedValue({
      reading: invoice({ status: "done", updatedAt: "2026-12-24T15:02:00Z" }),
      fileKept: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Create bill draft" }));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    const [, , body] = m.api.draftFromReading.mock.calls[0] ?? [];
    expect(body).toMatchObject({ partyId: "s1", orderId: "po7" });
    expect(
      body.lines.map((line: { values: object }) => line.values),
    ).toMatchObject([
      { quantity: "20", unit_price: "58", tax_percent: "20" },
      { quantity: "1", unit_price: "80", tax_percent: "20" },
    ]);
  });

  it("says when the bill would come out without its tax", async () => {
    m.api.matchReading.mockResolvedValue(
      matched({ taxRates: ["0", "5"], taxRate: null }),
    );
    review();
    await screen.findByText(/printed total differs/);
    expect(total("Tax")).toEqual(["248", expect.stringContaining("0")]);
    fireEvent.change(fieldsOf("Tax %")[0] as HTMLInputElement, {
      target: { value: "20" },
    });
    expect(screen.getByText(/The bill gets no tax for 20%/)).toBeTruthy();
  });

  it("marks a quantity no bill takes, beside the field", async () => {
    review();
    await settled();
    fireEvent.change(fieldsOf("Quantity")[0] as HTMLInputElement, {
      target: { value: "-5" },
    });
    expect(screen.getByText("Enter a number above 0")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Create bill draft" }),
    ).toBeDisabled();
  });
});

describe("leaving the review", () => {
  it("lets go of a document nobody changed, matching included", async () => {
    review();
    await settled();
    expect(blocks("/w1/purchasing")).toBe(false);
    expect((m.blocker.unload as () => boolean)()).toBe(false);
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("warns once something was changed, and keeps it over a refresh", async () => {
    const first = review();
    await settled();
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), {
      target: { value: "Ask Colin about the freight" },
    });
    expect(blocks("/w1/purchasing")).toBe(true);
    // Its own address, such as another tab in the search: no leaving.
    expect(blocks("/w1/read-document/r1")).toBe(false);
    expect((m.blocker.unload as () => boolean)()).toBe(true);
    first.unmount();

    review();
    await settled();
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value,
    ).toBe("Ask Colin about the freight");
    expect(blocks("/w1/purchasing")).toBe(true);
  });

  it("keeps another supplier that was chosen", async () => {
    const first = review();
    await settled();
    fireEvent.click(screen.getByRole("button", { name: "supplier s1" }));
    await screen.findByRole("button", { name: "supplier s2" });
    first.unmount();
    review();
    await screen.findByRole("button", { name: "supplier s2" });
    expect(m.api.matchReading).toHaveBeenLastCalledWith("w1", "r1", {
      partyId: "s2",
    });
  });

  it("starts afresh when the document was read again", async () => {
    const first = review();
    await settled();
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), {
      target: { value: "Old" },
    });
    first.unmount();
    m.api.getReading.mockResolvedValue(
      invoice({ updatedAt: "2026-12-24T16:00:00.000Z" }),
    );
    review();
    await settled();
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value,
    ).toBe("");
  });

  it("asks before it drops the changes", async () => {
    const first = review();
    await settled();
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), {
      target: { value: "Kept" },
    });
    first.unmount();
    m.leave.status = "blocked";
    review();
    await screen.findByText("Leave without making the draft?");
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(m.leave.reset).toHaveBeenCalled();
    expect(window.sessionStorage).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(m.leave.proceed).toHaveBeenCalled();
    expect(window.sessionStorage).toHaveLength(0);
  });
});

describe("other documents", () => {
  it("files a certificate without a readable row on its lot", async () => {
    m.api.getReading.mockResolvedValue(
      invoice({ kind: "certificate", fields: [], lines: [] }),
    );
    m.api.matchReading.mockResolvedValue(
      matched({
        lines: [],
        taxRates: [],
        taxRate: null,
        lots: [
          {
            id: "lot1",
            number: "MM-7734",
            supplierLot: null,
            itemNumber: "ST-30",
            itemName: "Stainless steel bar 30 mm",
            line: null,
          },
        ] as unknown as DocumentMatch["lots"],
      }),
    );
    review();
    const file = await screen.findByRole("button", { name: "File on lots" });
    await screen.findByText("Choose who it is from and at least one lot.");
    fireEvent.click(await screen.findByRole("checkbox"));
    await waitFor(() => expect(file).toBeEnabled());
  });

  it("shows the part a long document is at, and then its review", async () => {
    m.api.getReading.mockResolvedValue(
      invoice({
        status: "uploaded",
        fields: [],
        lines: [],
        progress: { done: 1, total: 4 },
      }),
    );
    review();
    await screen.findByText("Reading the document, part 2 of 4…");
    expect(screen.queryByRole("button", { name: "Read with AI" })).toBeNull();
    m.api.getReading.mockResolvedValue(invoice());
    await settled();
  });
});

describe("a reading that fails", () => {
  const unread = () =>
    m.api.getReading.mockResolvedValue(
      invoice({ status: "uploaded", fields: [], lines: [] }),
    );
  it.each([
    [
      429,
      JSON.stringify({ code: "AI_RATE_LIMITED", message: "Wait" }),
      "Too many AI requests at once. Wait a moment and try again.",
    ],
    [
      403,
      JSON.stringify({ code: "APP_DISABLED", appKey: "purchasing" }),
      "This module was turned off for the workspace.",
    ],
    [
      422,
      "The PDF asks for a password. Save it without one and try again.",
      "The PDF asks for a password. Save it without one and try again.",
    ],
    [500, "", "The document couldn't be read. Try again from its page."],
    [
      409,
      '{"warnings":[]}',
      "The document couldn't be read. Try again from its page.",
    ],
  ])("says why in words (%i)", async (status, body, words) => {
    unread();
    m.api.readDocument.mockRejectedValue(new HttpError(status, body));
    review();
    fireEvent.click(
      await screen.findByRole("button", { name: "Read with AI" }),
    );
    expect(await screen.findByText(words)).toBeTruthy();
  });
});

describe("the dialog that takes a document", () => {
  const open = async () => {
    show(<ReadDocumentButton workspaceId="w1" kind="supplier_bill" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Read a document" }),
    );
    return screen.getByTestId("read-document-input");
  };
  const file = (name: string, size = 10) => {
    const picked = new File(["x"], name, { type: "application/pdf" });
    Object.defineProperty(picked, "size", { value: size });
    return picked;
  };

  it("refuses a file that is too large without sending it", async () => {
    const input = await open();
    fireEvent.change(input, {
      target: { files: [file("scan.pdf", 21 * 1024 * 1024)] },
    });
    expect(screen.getByText("The file is larger than 20 MB.")).toBeTruthy();
    expect(m.api.uploadDocument).not.toHaveBeenCalled();
  });

  it("shows the part it reads, and can be closed meanwhile", async () => {
    const uploaded = invoice({ status: "uploaded", fields: [], lines: [] });
    m.api.uploadDocument.mockResolvedValue(uploaded);
    let finish: (reading: DocumentReading) => void = () => {};
    m.api.readDocument.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    m.api.getReading.mockResolvedValue({
      ...uploaded,
      progress: { done: 0, total: 3 },
    });
    const input = await open();
    fireEvent.change(input, { target: { files: [file("long.pdf")] } });
    await screen.findByText("Reading the document, part 1 of 3…");
    for (const close of screen.getAllByRole("button", { name: "Close" })) {
      expect(close).toBeEnabled();
    }
    finish(invoice());
    await waitFor(() =>
      expect(m.navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          params: { workspaceId: "w1", readingId: "r1" },
          search: { app: "purchasing" },
        }),
      ),
    );
  });
});
