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
  InventorySettings,
  StockDocument,
  StockDocumentLine,
  StockDocumentSummary,
} from "@/fetchers/inventory/documents";
import { HttpError } from "@/lib/http-error";
import { DocumentPage } from "./document-page";
import { DocumentsTab } from "./documents-tab";
import { SettingsTab } from "./settings-tab";

// The stock document screens over a pretend API: what they ask for, which
// steps they offer, and what they say when the server refuses.

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: [] as string[],
  navigate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  api: {
    listDocuments: vi.fn(),
    getDocument: vi.fn(),
    postDocument: vi.fn(),
    voidDocument: vi.fn(),
    submitDocument: vi.fn(),
    getInventorySettings: vi.fn(),
    updateInventorySettings: vi.fn(),
    listSiteSettings: vi.fn(),
    listReasons: vi.fn(),
    createReason: vi.fn(),
    deleteReason: vi.fn(),
    listStorageRules: vi.fn(),
  },
}));

vi.mock("@/fetchers/inventory/documents", () => m.api);
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({ children }: { children?: ReactNode }) => <a href="#x">{children}</a>,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy(
      { isCheckingPermissions: false },
      {
        get: (target, key: string) =>
          key in target ? target[key as keyof typeof target] : () => m.can[key],
      },
    ),
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({
    children,
    headerActions,
  }: {
    children: ReactNode;
    headerActions?: ReactNode;
  }) => (
    <main>
      {headerActions}
      {children}
    </main>
  ),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/app-record/record-history", () => ({
  default: () => null,
}));
vi.mock("@/components/app-record/record-tasks-panel", () => ({
  default: () => null,
}));
vi.mock("@/components/app-record/export-csv-button", () => ({
  default: () => <button type="button">export</button>,
}));
vi.mock("@/components/record-page", () => ({
  RecordComments: () => null,
  RecordFiles: () => null,
  RecordPrimaryAction: ({
    label,
    onClick,
  }: {
    label: string;
    onClick: () => void;
  }) => (
    <button type="button" data-testid="primary" onClick={onClick}>
      {label}
    </button>
  ),
  RecordPageShell: ({
    title,
    primaryAction,
    moreActions,
    tabs,
    properties,
    children,
  }: {
    title: string;
    primaryAction: ReactNode;
    moreActions: { id: string; label: string; onSelect: () => void }[];
    tabs: { value: string }[];
    properties?: ReactNode;
    children: ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      {primaryAction}
      {moreActions.map((action) => (
        <button
          key={action.id}
          type="button"
          data-testid="more"
          onClick={action.onSelect}
        >
          {action.id}
        </button>
      ))}
      <p data-testid="tabs">{tabs.map((tab) => tab.value).join(" ")}</p>
      <aside>{properties}</aside>
      {children}
    </main>
  ),
}));
vi.mock("@/components/pdf/download-pdf-button", () => ({
  useRecordPdfDownload: ({ document }: { document: string }) => ({
    label: document,
    busy: false,
    download: vi.fn(),
  }),
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [{ id: "s1", code: "MAIN", name: "Main" }] }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [{ id: "p1", name: "Approvals" }] }),
}));
vi.mock("./pickers", () => ({
  BinPicker: () => null,
  QuantityInput: () => null,
  SearchSelect: () => null,
  stateOf: () => "ready",
  stockItemCode: (item: { number: string }) => item.number,
}));
vi.mock("./document-form-dialog", () => ({
  DocumentFormDialog: ({ open }: { open: boolean }) =>
    open ? <p>form open</p> : null,
}));
vi.mock("./document-line-dialog", () => ({ DocumentLineDialog: () => null }));
vi.mock("./line-dialogs", () => ({
  CorrectLineDialog: () => null,
  PickLineDialog: () => null,
  InspectLineDialog: () => null,
  OpenIssueDialog: () => null,
}));
vi.mock("./stock-dialogs", () => ({
  MoveStockDialog: ({ open }: { open: boolean }) =>
    open ? <p>move open</p> : null,
  AdjustStockDialog: ({ open }: { open: boolean }) =>
    open ? <p>adjust open</p> : null,
}));
vi.mock("./storage-rule-dialog", () => ({ StorageRuleDialog: () => null }));
vi.mock("./transfer-builder", () => ({ TransferBuilderDialog: () => null }));
vi.mock("./receipt-bill", () => ({ ReceiptBillDialog: () => null }));
vi.mock("./storage-type-settings", () => ({
  StorageTypeSettings: () => null,
}));

const site = { id: "s1", code: "MAIN", name: "Main" };
const head = {
  id: "d1",
  number: "SD-00001",
  kind: "shipment",
  status: "draft",
  site,
  toSite: null,
  purpose: null,
  partnerName: "Acme",
  reference: null,
  source: null,
  postingDate: null,
  createdAt: "2026-12-10T07:00:00.000Z",
  createdBy: { id: "u1", name: "Ada" },
} as const;
const summary = (over: Partial<StockDocumentSummary> = {}) =>
  ({
    ...head,
    lines: 2,
    waiting: 0,
    firstItem: "Bolt",
    ...over,
  }) as StockDocumentSummary;
const line = (over: Partial<StockDocumentLine> = {}): StockDocumentLine => ({
  id: "l1",
  item: {
    id: "i1",
    number: "P-1",
    revision: "",
    name: "Bolt",
    tracking: "quantity",
    unitId: "un1",
    unit: "EA",
    decimals: 0,
  },
  description: null,
  quantity: "5",
  correctedQuantity: null,
  entered: null,
  direction: null,
  fromBin: { id: "b1", code: "A-01", name: "Rack" },
  toBin: null,
  onHand: "20",
  reason: null,
  note: null,
  moved: false,
  arrived: null,
  inTransit: null,
  lots: [],
  canUndo: false,
  inspection: null,
  pickState: null,
  ...over,
});
const stockDocument = (over: Partial<StockDocument> = {}) =>
  ({
    ...head,
    shippingMethod: null,
    incoterm: null,
    carrier: null,
    trackingNumber: null,
    notes: null,
    stockPosted: false,
    shippedAt: null,
    shippedBy: null,
    postedAt: null,
    postedBy: null,
    voidedAt: null,
    voidedBy: null,
    voidReason: null,
    task: null,
    needsApproval: false,
    approval: null,
    qualityOn: false,
    lines: [line()],
    movements: [],
    moreMovements: false,
    allowedActions: ["edit", "post", "delete"],
    ...over,
  }) as StockDocument;
const settings = (over: Partial<InventorySettings> = {}) =>
  ({
    defaultNegativeStock: "block",
    overShipmentTolerancePct: "0",
    overShipmentWithinTolerance: "warn",
    approvalProjectId: null,
    adjustmentsNeedApproval: false,
    ...over,
  }) as InventorySettings;

const show = (node: ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0 } },
        })
      }
    >
      {node}
    </QueryClientProvider>,
  );
const more = () =>
  screen.queryAllByTestId("more").map((button) => button.textContent);

beforeEach(() => {
  m.apps = [];
  vi.clearAllMocks();
  m.can = {
    canReadStock: true,
    canMoveStock: true,
    canAdjustStock: true,
    canReadItems: true,
  };
  m.api.listDocuments.mockResolvedValue({
    documents: [summary()],
    nextCursor: null,
  });
  m.api.getDocument.mockResolvedValue(stockDocument());
  m.api.getInventorySettings.mockResolvedValue(settings());
  m.api.listSiteSettings.mockResolvedValue({ sites: [] });
  m.api.listReasons.mockResolvedValue({ reasons: [] });
  m.api.listStorageRules.mockResolvedValue({ rules: [], storageTypes: [] });
});
afterEach(cleanup);

describe("documents tab", () => {
  const tab = (search = {}, onSearchChange = vi.fn()) => {
    show(
      <DocumentsTab
        workspaceId="w1"
        search={search}
        onSearchChange={onSearchChange}
      />,
    );
    return onSearchChange;
  };

  it("asks for what the address says and shows the documents", async () => {
    tab({ kind: "shipment", view: "inspection", status: "nonsense" });
    expect(await screen.findByText("SD-00001")).toBeTruthy();
    expect(m.api.listDocuments.mock.calls[0][1]).toMatchObject({
      kind: "shipment",
      waiting: "inspection",
    });
    expect(m.api.listDocuments.mock.calls[0][1].status).toBeUndefined();
  });

  it("offers nothing to change to someone who can only read", async () => {
    m.can = { canReadStock: true };
    m.api.listDocuments.mockResolvedValue({ documents: [], nextCursor: null });
    tab();
    expect(
      await screen.findByText("inventory:documents.emptyTitle"),
    ).toBeTruthy();
    expect(screen.queryByText("inventory:documents.new")).toBeNull();
  });

  it("clears every filter from an empty result", async () => {
    m.api.listDocuments.mockResolvedValue({ documents: [], nextCursor: null });
    const onSearchChange = tab({ q: "zzz", status: "posted" });
    fireEvent.click(
      await screen.findByText("inventory:documents.clearFilters"),
    );
    expect(onSearchChange).toHaveBeenCalledWith(
      expect.objectContaining({ q: "", status: "", view: "" }),
    );
  });
});

describe("document page", () => {
  const page = (search = {}) =>
    show(<DocumentPage workspaceId="w1" documentId="d1" search={search} />);

  it("offers only what the server allows", async () => {
    m.api.getDocument.mockResolvedValue(
      stockDocument({ status: "posted", allowedActions: ["void", "correct"] }),
    );
    page();
    await screen.findByText("Bolt");
    expect(screen.queryByTestId("primary")).toBeNull();
    expect(more()).toEqual([
      "packing-slip",
      "packing-slip-note",
      "certificate",
      "void",
    ]);
  });

  it("shows a posted shipment's shipping method and delivery terms", async () => {
    m.api.getDocument.mockResolvedValue(
      stockDocument({
        status: "posted",
        shippingMethod: "Road freight",
        incoterm: "FCA",
        allowedActions: ["void"],
      }),
    );
    page();
    expect(await screen.findByText("Road freight")).toBeTruthy();
    expect(screen.getByText("FCA")).toBeTruthy();
    expect(screen.getByText("purchasing:shipping.method")).toBeTruthy();
    expect(screen.queryByText("form open")).toBeNull();
  });

  it("names the batches of a line", async () => {
    m.api.getDocument.mockResolvedValue(
      stockDocument({
        lines: [
          line({
            lots: [
              {
                id: "dl1",
                lot: {
                  id: "l7",
                  number: "H-7",
                  status: "available",
                  expiresOn: null,
                },
                number: "H-7",
                quantity: "5",
                correctedQuantity: null,
                onHand: "2",
                inTransit: null,
                leftToPutAway: null,
                expiresOn: null,
                manufacturedOn: null,
                supplierLot: null,
                properties: {},
                overrideReason: null,
              },
            ],
          }),
        ],
      }),
    );
    page();
    expect(await screen.findByText("H-7")).toBeInTheDocument();
  });

  it("says when a line takes more than the place holds", async () => {
    m.api.getDocument.mockResolvedValue(
      stockDocument({ lines: [line({ onHand: "3" })] }),
    );
    page();
    expect(
      await screen.findByText(/inventory:documents\.line\.short/),
    ).toBeTruthy();
  });

  it("posts with a key, and once while the first answer is open", async () => {
    let answer: (value: StockDocument) => void = () => {};
    m.api.postDocument.mockReturnValue(
      new Promise<StockDocument>((resolve) => {
        answer = resolve;
      }),
    );
    page();
    fireEvent.click(await screen.findByTestId("primary"));
    const dialog = await screen.findByRole("dialog");
    const form = dialog.querySelector("form") as HTMLFormElement;
    fireEvent.submit(form);
    await waitFor(() => expect(m.api.postDocument).toHaveBeenCalledTimes(1));
    fireEvent.submit(form);
    expect(m.api.postDocument).toHaveBeenCalledTimes(1);
    const [, id, input] = m.api.postDocument.mock.calls[0];
    expect(id).toBe("d1");
    expect(input.idempotencyKey ?? input.key).toBeTruthy();
    answer(stockDocument({ status: "posted", allowedActions: [] }));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
  });

  it("tells who was slower that the document changed", async () => {
    m.api.postDocument.mockRejectedValue(
      new HttpError(
        409,
        JSON.stringify({
          code: "STATUS_CONFLICT",
          message: "changed",
          status: "posted",
          allowedActions: [],
        }),
      ),
    );
    page();
    fireEvent.click(await screen.findByTestId("primary"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.submit(dialog.querySelector("form") as HTMLFormElement);
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith(
        "inventory:documents.toast.changed",
      ),
    );
    // The question is gone and the page asks for the document again.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(m.api.getDocument.mock.calls.length).toBeGreaterThan(1);
  });

  it("says so when the document is gone", async () => {
    m.api.getDocument.mockRejectedValue(new HttpError(404, "Not found"));
    page();
    expect(
      await screen.findByText("inventory:documents.notFoundTitle"),
    ).toBeTruthy();
  });
});

describe("settings tab", () => {
  const tab = () =>
    show(<SettingsTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);

  it("asks how much may be shipped over only when orders are shipped", async () => {
    tab();
    await screen.findByText("inventory:settings.approvalProject");
    expect(screen.queryByLabelText("inventory:settings.tolerance")).toBeNull();
  });

  it("refuses a tolerance that is not a percentage", async () => {
    m.apps = ["sales"];
    tab();
    const field = await screen.findByLabelText("inventory:settings.tolerance");
    fireEvent.change(field, { target: { value: "150" } });
    fireEvent.blur(field);
    expect(m.toast.error).toHaveBeenCalledWith(
      "inventory:settings.toleranceInvalid",
    );
    expect(m.api.updateInventorySettings).not.toHaveBeenCalled();
    m.api.updateInventorySettings.mockResolvedValue(settings());
    fireEvent.change(field, { target: { value: "2,5" } });
    fireEvent.blur(field);
    await waitFor(() =>
      expect(m.api.updateInventorySettings).toHaveBeenCalledWith("w1", {
        overShipmentTolerancePct: "2.5",
      }),
    );
  });

  it("warns when approvals are on and have no project", async () => {
    m.api.getInventorySettings.mockResolvedValue(
      settings({ adjustmentsNeedApproval: true }),
    );
    tab();
    expect(
      await screen.findByText("inventory:settings.approvalProjectMissing"),
    ).toBeTruthy();
  });

  it("adds a reason", async () => {
    m.api.createReason.mockResolvedValue({ reasons: [] });
    tab();
    const field = await screen.findByLabelText("inventory:settings.reasonName");
    fireEvent.change(field, { target: { value: " Damaged " } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    await waitFor(() =>
      expect(m.api.createReason).toHaveBeenCalledWith("w1", {
        name: "Damaged",
        kind: "adjust",
      }),
    );
  });
});
