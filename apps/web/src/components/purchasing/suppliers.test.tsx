import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { cloneElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyProfileSettings } from "@/components/company-profile/company-profile-settings";
import type {
  ImportSuppliersReport,
  SupplierDetail,
  SupplierItem,
} from "@/fetchers/purchasing/suppliers";
import { HttpError } from "@/lib/http-error";
import { ImportSuppliersDialog } from "./import-suppliers-dialog";
import { ItemSuppliersSection } from "./item-suppliers-section";
import { RequestsTab } from "./requests-tab";
import { SettingsTab } from "./settings-tab";
import { SupplierFormDialog } from "./supplier-form-dialog";
import { SupplierPage } from "./supplier-page";
import { SupplierPricesDialog } from "./supplier-prices-dialog";
import { SuppliersTab, supplierQuery } from "./suppliers-tab";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  /** A restricted project's cap: `${projectId}:${capability}` -> false. */
  inProject: {} as Record<string, boolean>,
  apps: ["purchasing"] as string[],
  navigate: vi.fn(),
  saveProfile: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  suppliers: {
    listSuppliers: vi.fn(),
    getSupplier: vi.fn(),
    createSupplier: vi.fn(),
    updateSupplier: vi.fn(),
    changeSupplierStatus: vi.fn(),
    deleteSupplier: vi.fn(),
    importSuppliers: vi.fn(),
    importSupplierItems: vi.fn(),
    listSupplierItems: vi.fn(),
    listItemSuppliers: vi.fn(),
    setSupplierItemPrices: vi.fn(),
  },
  requests: {
    getPurchasingSettings: vi.fn(),
    updatePurchasingSettings: vi.fn(),
    listPurchaseRequests: vi.fn(),
    getPurchaseRequest: vi.fn(),
    createOrderFromRequest: vi.fn(),
    setUpPurchaseRequests: vi.fn(),
  },
}));

// AI help needs a workspace and an AI provider; these tests are about the import.
vi.mock("@/components/ai-people/import-match", () => ({
  ImportMatch: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({
    children,
    className,
    to,
    params = {},
  }: {
    children?: ReactNode;
    className?: string;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a
      className={className}
      href={to.replace(/\$(\w+)/g, (_, key) => params[key] ?? "")}
    >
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
            : key === "canInProject"
              ? (projectId: string, capability: string) =>
                  (m.can[
                    `can${capability[0]?.toUpperCase()}${capability.slice(1)}`
                  ] ??
                    false) &&
                  (m.inProject[`${projectId}:${capability}`] ?? true)
              : () => m.can[key] ?? false,
      },
    ),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/version-display", () => ({ APP_VERSION: "1.0.0" }));
// The AI summary has its own tests; here AI is simply not there.
vi.mock("@/components/ai-commercial/supplier-review", () => ({
  SupplierReview: () => null,
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/purchasing/suppliers", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...m.suppliers,
}));
vi.mock("@/fetchers/purchasing/requests", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...m.requests,
}));
vi.mock("@/fetchers/company-profile/company-profile", () => ({
  getCompanyProfile: async () => ({ displayName: "Mine", currency: "EUR" }),
  saveCompanyProfile: m.saveProfile,
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [{ id: "p1", name: "Buying", archivedAt: null }] }),
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/common/header/top-bar-back", () => ({
  TopBarBack: () => null,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/app-record/export-csv-button", () => ({
  default: () => null,
}));
// The page's shared parts have their own tests.
vi.mock("@/components/record-page", () => ({
  RecordComments: () => null,
  RecordFields: () => null,
  RecordFieldSettings: () => null,
  RecordFiles: () => null,
  RecordTags: () => null,
  RecordPrimaryAction: (props: { label: string; onClick: () => void }) => (
    <button type="button" onClick={props.onClick}>
      {props.label}
    </button>
  ),
  RecordPageShell: (props: {
    title: string;
    primaryAction: ReactElement;
    moreActions: { id: string; label: string; onSelect: () => void }[];
    banner: ReactNode;
    properties: ReactNode;
    children: ReactNode;
  }) => (
    <main>
      <h1>{props.title}</h1>
      <div data-testid="primary">
        {props.primaryAction && cloneElement(props.primaryAction)}
      </div>
      <div data-testid="more">
        {props.moreActions.map((action) => (
          <button key={action.id} type="button" onClick={action.onSelect}>
            {action.label}
          </button>
        ))}
      </div>
      {props.banner}
      {props.children}
    </main>
  ),
}));
vi.mock("@/components/app-record/record-history", () => ({
  default: () => null,
}));
vi.mock("@/components/app-record/record-tasks-panel", () => ({
  default: () => null,
}));
vi.mock("@/components/app-record/record-favorite-button", () => ({
  default: () => null,
}));

const supplier = (over: Partial<SupplierDetail> = {}): SupplierDetail =>
  ({
    id: "s1",
    number: "SU-1",
    name: "Acme",
    status: "active",
    stage: null,
    currency: "USD",
    website: null,
    phone: "111",
    email: null,
    paymentTerms: null,
    leadTimeDays: null,
    accountNumber: null,
    taxId: "DE1",
    notes: null,
    externalRef: null,
    approval: {
      approved: false,
      approvedAt: null,
      approvedBy: null,
      required: false,
      policyName: null,
      task: null,
    },
    contacts: [],
    locations: [],
    itemCount: 1,
    orderCount: 0,
    stages: [],
    canDelete: true,
    allowedActions: ["submit", "approve", "reject", "deactivate"],
    createdAt: "2026-12-01T00:00:00.000Z",
    createdBy: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as SupplierDetail;

const link = (unitPrice: string | null): SupplierItem =>
  ({
    id: "l1",
    supplier: {
      id: "s1",
      number: "SU-1",
      name: "Acme",
      status: "active",
      approved: true,
      currency: "USD",
    },
    item: {
      id: "i1",
      number: "IT-1",
      revision: "",
      name: "Bolt",
      active: true,
    },
    supplierPartNumber: "AC-1",
    unit: { id: "u1", code: "EA" },
    purchaseUnit: { id: "u1", code: "EA" },
    conversionFactor: "1",
    minOrderQuantity: null,
    orderMultiple: null,
    leadTimeDays: null,
    supplierLeadTimeDays: 7,
    preferred: true,
    active: true,
    notes: null,
    prices: [
      {
        id: "pr1",
        minQuantity: "1",
        unitPrice,
        currency: "USD",
        source: "manual",
        validFrom: null,
      },
    ],
    updatedAt: "2026-12-01T00:00:00.000Z",
  }) as SupplierItem;

const show = (node: ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {node}
    </QueryClientProvider>,
  );
const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const problem = (status: number, code: string, severity: "warn" | "block") =>
  new HttpError(
    status,
    JSON.stringify({
      code: severity === "warn" ? "PREFLIGHT_WARNINGS" : "PREFLIGHT_BLOCKED",
      problems: [
        { code, severity, message: "m", values: { number: "SU-9", name: "X" } },
      ],
    }),
  );

beforeEach(() => {
  m.inProject = {};
  m.can = {
    canReadSuppliers: true,
    canCreateSuppliers: true,
    canUpdateSuppliers: true,
    canDeleteSuppliers: true,
    canReadPurchaseOrders: true,
    canCreatePurchaseOrders: true,
    canManageWorkspace: true,
    canCreateProjects: true,
    canCreateTasks: true,
  };
  m.apps = ["purchasing"];
  m.requests.getPurchasingSettings.mockResolvedValue({
    overReceiptTolerancePct: "0",
    overReceiptWithinTolerance: "warn",
    requirePromisedDate: false,
    requireSupplierContact: false,
    requireApprovedSupplier: false,
    supplierStages: ["Trial"],
    requestProjectId: null,
    approvalProjectId: null,
    defaultTerms: null,
    shareLinkDays: 30,
    requestDoneOnOrder: false,
    requestProject: null,
    approvalProject: null,
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the list", () => {
  it("reads its filters from the address and drops made-up ones", () => {
    expect(
      supplierQuery({
        q: "bolt",
        status: "active",
        view: "approved",
        kind: "T",
      }),
    ).toEqual({
      q: "bolt",
      status: "active",
      approval: "approved",
      stage: "T",
    });
    expect(supplierQuery({ status: "nope", view: "nope" })).toEqual({});
  });

  it("offers nothing to change to someone who only reads", async () => {
    m.can = { canReadSuppliers: true };
    m.suppliers.listSuppliers.mockResolvedValue({
      suppliers: [],
      total: 0,
      nextCursor: null,
    });
    show(
      <SuppliersTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />,
    );
    await screen.findByText("purchasing:suppliers.list.emptyTitle");
    expect(screen.queryByText("purchasing:suppliers.new")).toBeNull();
    expect(screen.queryByText("purchasing:suppliers.import.action")).toBeNull();
  });
});

describe("a new supplier", () => {
  it("shows a look-alike first and saves it only when the person agrees", async () => {
    m.suppliers.createSupplier
      .mockRejectedValueOnce(problem(409, "supplier_similar", "warn"))
      .mockResolvedValueOnce(supplier());
    const onSaved = vi.fn();
    show(
      <SupplierFormDialog
        workspaceId="w1"
        open
        onOpenChange={vi.fn()}
        onSaved={onSaved}
      />,
    );
    type("purchasing:suppliers.fields.name", "Acme Ltd");
    fireEvent.click(screen.getByText("purchasing:suppliers.form.create"));
    await screen.findByText(/problems\.similar/);
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("records:preflight.acknowledge"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(m.suppliers.createSupplier).toHaveBeenLastCalledWith(
      "w1",
      expect.objectContaining({
        name: "Acme Ltd",
        acknowledgedWarnings: ["supplier_similar"],
      }),
    );
  });
});

describe("the supplier page", () => {
  const open = (detail: SupplierDetail) => {
    m.suppliers.getSupplier.mockResolvedValue(detail);
    show(<SupplierPage workspaceId="w1" supplierId="s1" search={{}} />);
    return screen.findByText(detail.name);
  };

  it("leads with editing, and with approving only where approval matters", async () => {
    await open(supplier());
    expect(screen.getByTestId("primary").textContent).toBe(
      "purchasing:suppliers.actions.edit",
    );
    cleanup();
    await open(
      supplier({ approval: { ...supplier().approval, required: true } }),
    );
    expect(screen.getByTestId("primary").textContent).toBe(
      "purchasing:suppliers.actions.approve",
    );
    expect(
      screen.getByText("purchasing:suppliers.banner.notApproved"),
    ).toBeTruthy();
  });

  it("lists what it sells, each linked to the item's page", async () => {
    m.suppliers.listSupplierItems.mockResolvedValue({
      items: [link("2")],
      total: 1,
      pricesHidden: false,
    });
    m.suppliers.getSupplier.mockResolvedValue(supplier());
    show(
      <SupplierPage
        workspaceId="w1"
        supplierId="s1"
        search={{ view: "items" }}
      />,
    );
    const item = await screen.findByText("Bolt");
    expect(item.closest("a")?.getAttribute("href")).toBe(
      "/dashboard/workspace/w1/items/item/i1",
    );
  });

  it("says that turning it off takes the approval away", async () => {
    await open(
      supplier({
        approval: {
          ...supplier().approval,
          approved: true,
          approvedAt: "2026-12-01T00:00:00.000Z",
        },
        allowedActions: ["deactivate"],
      }),
    );
    fireEvent.click(
      within(screen.getByTestId("more")).getByText(
        "purchasing:suppliers.actions.deactivate",
      ),
    );
    await screen.findByText(/actions\.losesApproval/);
  });

  it("explains why a used supplier can't be deleted and offers to turn it off", async () => {
    await open(supplier({ canDelete: false }));
    fireEvent.click(screen.getByText("purchasing:suppliers.actions.delete"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("delete.usedDescription");
    expect(within(dialog).queryByText("common:actions.delete")).toBeNull();
    fireEvent.click(
      within(dialog).getByText("purchasing:suppliers.actions.deactivate"),
    );
    await screen.findByText(/actions\.deactivateTitle/);
    expect(m.suppliers.deleteSupplier).not.toHaveBeenCalled();
  });
});

describe("who sells an item", () => {
  const item = {
    id: "i1",
    number: "IT-1",
    revision: "",
    name: "Bolt",
    unit: { id: "u1", code: "EA", name: "Each", decimals: 0 },
  };
  const section = () =>
    show(<ItemSuppliersSection workspaceId="w1" item={item as never} />);

  it("says Hidden where the price was withheld, and offers no way to change it", async () => {
    m.suppliers.listItemSuppliers.mockResolvedValue({
      items: [link(null)],
      total: 1,
      pricesHidden: true,
    });
    section();
    await screen.findByText("Acme");
    expect(screen.getByText("purchasing:orders.price.hidden")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/items\.actionsFor/));
    await screen.findByText("purchasing:suppliers.items.edit");
    expect(screen.queryByText("purchasing:suppliers.prices.edit")).toBeNull();
  });

  it("shows the price to someone who may see it", async () => {
    m.suppliers.listItemSuppliers.mockResolvedValue({
      items: [link("0.0375")],
      total: 1,
      pricesHidden: false,
    });
    section();
    await screen.findByText("$0.0375");
  });

  it("is not there while Purchasing is off or without the right", () => {
    m.apps = [];
    expect(section().container.textContent).toBe("");
    cleanup();
    m.apps = ["purchasing"];
    m.can.canReadSuppliers = false;
    expect(section().container.textContent).toBe("");
    expect(m.suppliers.listItemSuppliers).not.toHaveBeenCalled();
  });
});

describe("price breaks", () => {
  it("saves the filled lines as decimal text and skips an empty one", async () => {
    m.suppliers.setSupplierItemPrices.mockResolvedValue(link("1"));
    show(
      <SupplierPricesDialog
        workspaceId="w1"
        link={link("12.5")}
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("purchasing:suppliers.prices.add"));
    fireEvent.click(screen.getByText("purchasing:suppliers.prices.add"));
    type(/prices\.fromQuantityOf.*2/, "100");
    type(/prices\.priceOf.*2/, "11,05");
    fireEvent.click(screen.getByText("purchasing:suppliers.form.save"));
    await waitFor(() =>
      expect(m.suppliers.setSupplierItemPrices).toHaveBeenCalled(),
    );
    expect(m.suppliers.setSupplierItemPrices.mock.calls[0]?.[1]).toEqual([
      { minQuantity: "1", unitPrice: "12.5", currency: "USD", validFrom: null },
      {
        minQuantity: "100",
        unitPrice: "11.05",
        currency: "USD",
        validFrom: null,
      },
    ]);
  });
});

describe("the import", () => {
  const report = (
    over: Partial<ImportSuppliersReport> = {},
  ): ImportSuppliersReport =>
    ({
      dryRun: true,
      committed: false,
      total: 2,
      create: 1,
      update: 0,
      skip: 1,
      created: 0,
      updated: 0,
      problems: [],
      ignoredColumns: [],
      existing: "skip",
      checkedAt: "2026-12-10T10:00:00.000Z",
      differences: [{ number: "SU-1", name: "Acme", fields: ["phone"] }],
      similar: [],
      ...over,
    }) as ImportSuppliersReport;

  it("checks first, lists what stays different, and sends the check's time back", async () => {
    m.suppliers.importSuppliers
      .mockResolvedValueOnce(report())
      .mockResolvedValueOnce(
        report({ dryRun: false, committed: true, created: 1 }),
      );
    show(
      <ImportSuppliersDialog workspaceId="w1" open onOpenChange={vi.fn()} />,
    );
    type("purchasing:suppliers.import.csvLabel", "name\nAcme");
    fireEvent.click(screen.getByText("purchasing:suppliers.import.check"));
    await screen.findByText(/import\.differs/);
    expect(
      screen.getByText("SU-1 Acme: purchasing:suppliers.fields.phone"),
    ).toBeTruthy();
    expect(m.suppliers.importSuppliers).toHaveBeenLastCalledWith("w1", {
      csv: "name\nAcme",
      dryRun: true,
      existing: "skip",
    });
    fireEvent.click(screen.getByText(/import\.run/));
    await waitFor(() =>
      expect(m.suppliers.importSuppliers).toHaveBeenLastCalledWith("w1", {
        csv: "name\nAcme",
        dryRun: false,
        existing: "skip",
        checkedAt: "2026-12-10T10:00:00.000Z",
      }),
    );
  });

  it("asks for a new check when the rows change after one", async () => {
    m.suppliers.importSuppliers.mockResolvedValue(report());
    show(
      <ImportSuppliersDialog workspaceId="w1" open onOpenChange={vi.fn()} />,
    );
    type("purchasing:suppliers.import.csvLabel", "name\nAcme");
    fireEvent.click(screen.getByText("purchasing:suppliers.import.check"));
    await screen.findByText(/import\.run/);
    type("purchasing:suppliers.import.csvLabel", "name\nBorg");
    expect(screen.queryByText(/import\.run/)).toBeNull();
    expect(screen.getByText("purchasing:suppliers.import.check")).toBeTruthy();
  });

  it("drops a check's answer when the rows changed while it ran", async () => {
    let answer: (value: unknown) => void = () => {};
    m.suppliers.importSuppliers.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    show(
      <ImportSuppliersDialog workspaceId="w1" open onOpenChange={vi.fn()} />,
    );
    type("purchasing:suppliers.import.csvLabel", "name\nAcme");
    fireEvent.click(screen.getByText("purchasing:suppliers.import.check"));
    await waitFor(() =>
      expect(m.suppliers.importSuppliers).toHaveBeenCalledTimes(1),
    );
    type("purchasing:suppliers.import.csvLabel", "name\nBorg");
    answer(report());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(/import\.run/)).toBeNull();
    expect(screen.queryByText(/import\.checked/)).toBeNull();
  });
});

describe("the price list import", () => {
  const report = (over: object = {}) => ({
    dryRun: true,
    committed: false,
    total: 5,
    create: 2,
    update: 2,
    skip: 1,
    created: 0,
    updated: 0,
    problems: [],
    ignoredColumns: [],
    existing: "skip",
    checkedAt: "2026-12-11T10:00:00.000Z",
    items: { create: 1, update: 0, skip: 1 },
    differences: [
      {
        number: "IT-1",
        revision: "B",
        name: "Bolt",
        fields: ["supplierPartNumber"],
        newPrices: 2,
        changedPrices: 1,
        leadTime: { from: 5, to: 9 },
        priceChanges: [
          { minQuantity: "10", currency: "USD", from: "2", to: "2.5" },
        ],
      },
    ],
    keptPrices: 3,
    ...over,
  });
  const key = "purchasing:suppliers.items.import";
  const open = async (prices: string | null, can = true, items = true) => {
    m.can = { canUpdateSuppliers: can, canReadItems: items };
    m.suppliers.getSupplier.mockResolvedValue(supplier());
    m.suppliers.listSupplierItems.mockResolvedValue({
      items: [link(prices)],
      total: 1,
      pricesHidden: prices === null,
    });
    show(
      <SupplierPage
        workspaceId="w1"
        supplierId="s1"
        search={{ view: "items" }}
      />,
    );
    await screen.findByText(/Bolt/);
  };

  it("is offered to people who may change the supplier and see prices", async () => {
    await open("3");
    expect(screen.getByText(`${key}.action`)).toBeTruthy();
    cleanup();
    await open(null);
    expect(screen.queryByText(`${key}.action`)).toBeNull();
    cleanup();
    await open("3", false);
    expect(screen.queryByText(`${key}.action`)).toBeNull();
    cleanup();
    // Adding and importing items also need item:read.
    await open("3", true, false);
    expect(screen.queryByText(`${key}.action`)).toBeNull();
  });

  it("checks, says what differs and stays, then sends the check's time back", async () => {
    m.suppliers.importSupplierItems
      .mockResolvedValueOnce(report())
      .mockResolvedValueOnce(
        report({
          existing: "update",
          items: { create: 1, update: 1, skip: 0 },
        }),
      )
      .mockResolvedValueOnce(
        report({ dryRun: false, committed: true, created: 1, updated: 1 }),
      );
    await open("3");
    fireEvent.click(screen.getByText(`${key}.action`));
    type("purchasing:suppliers.import.csvLabel", "item_number\nIT-1");
    fireEvent.click(screen.getByText("purchasing:suppliers.import.check"));
    await screen.findByText(`${key}.differs {"count":1}`);
    expect(
      screen.getByText(
        `IT-1 B Bolt: purchasing:suppliers.items.partNumber, purchasing:priceUpdates.leadTime {"from":5,"to":9}, purchasing:priceUpdates.priceChange {"quantity":"10","from":"$2.00","to":"$2.50"}, ${key}.newPrices {"count":2}, ${key}.changedPrices {"count":1}`,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/keptPrices/)).toBeNull();
    // Counted by item, not by row.
    expect(screen.getByText(`${key}.run {"count":1}`)).toBeTruthy();
    expect(m.suppliers.importSupplierItems).toHaveBeenLastCalledWith(
      { workspaceId: "w1", supplierId: "s1" },
      { csv: "item_number\nIT-1", dryRun: true, existing: "skip" },
    );

    type("purchasing:suppliers.import.csvLabel", "item_number\nIT-1\n");
    fireEvent.click(screen.getByText("purchasing:suppliers.import.check"));
    await screen.findByText(`${key}.willChange {"count":1}`);
    expect(screen.getByText(`${key}.keptPrices {"count":3}`)).toBeTruthy();
    fireEvent.click(screen.getByText(`${key}.run {"count":2}`));
    await waitFor(() =>
      expect(m.suppliers.importSupplierItems).toHaveBeenLastCalledWith(
        { workspaceId: "w1", supplierId: "s1" },
        {
          csv: "item_number\nIT-1\n",
          dryRun: false,
          existing: "skip",
          checkedAt: "2026-12-11T10:00:00.000Z",
        },
      ),
    );
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
  });
});

describe("requests", () => {
  const request = (over: object = {}) => ({
    taskId: "t1",
    key: "BUY-1",
    title: "Cutting oil",
    projectId: "p1",
    statusName: "New",
    group: "unstarted",
    dueDate: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    requester: null,
    itemCount: 0,
    supplier: null,
    order: null,
    blockedBy: null,
    ...over,
  });
  const list = (requests: object[], over: object = {}) => ({
    project: { id: "p1", name: "Buying", slug: "BUY", icon: null },
    projectHidden: false,
    requests,
    total: requests.length,
    inIntake: 0,
    formPath: null,
    ...over,
  });
  const open = () =>
    show(<RequestsTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);

  it("offers the order once: an ordered request links to its order instead", async () => {
    m.requests.listPurchaseRequests.mockResolvedValue(
      list([
        request(),
        request({
          taskId: "t2",
          title: "Screws",
          blockedBy: "ordered",
          order: { id: "o1", number: "PO-7", status: "draft" },
        }),
        request({
          taskId: "t3",
          title: "Lathe",
          blockedBy: "approval_pending",
        }),
      ]),
    );
    open();
    await screen.findByText("Cutting oil");
    expect(screen.getAllByText("purchasing:requests.createOrder")).toHaveLength(
      1,
    );
    expect(
      screen
        .getByText(/requests\.orderIs/)
        .closest("a")
        ?.getAttribute("href"),
    ).toContain("/purchasing/orders/o1");
    expect(
      screen.getByText("purchasing:requests.blocked.approvalPending"),
    ).toBeTruthy();
  });

  it("makes the order with the suggested supplier and opens it", async () => {
    const acme = { id: "s1", number: "SU-1", name: "Acme" };
    m.requests.listPurchaseRequests.mockResolvedValue(list([request()]));
    m.requests.getPurchaseRequest.mockResolvedValue({
      ...request(),
      suggestedSupplier: acme,
      items: [],
    });
    m.suppliers.getSupplier.mockResolvedValue(supplier());
    // The live refresh takes the request off the list before the answer.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    m.requests.createOrderFromRequest.mockImplementation(async () => {
      m.requests.listPurchaseRequests.mockResolvedValue(list([]));
      await client.invalidateQueries();
      await screen.findByText("purchasing:requests.emptyTitle");
      return { id: "o9", number: "PO-9" };
    });
    render(
      <QueryClientProvider client={client}>
        <RequestsTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText("purchasing:requests.createOrder"));
    await screen.findByText("purchasing:requests.order.suggested");
    const submit = screen.getByText("purchasing:requests.order.submit");
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(m.navigate).toHaveBeenCalled());
    expect(m.requests.createOrderFromRequest).toHaveBeenCalledTimes(1);
    expect(m.requests.createOrderFromRequest).toHaveBeenCalledWith("w1", "t1", {
      supplierId: "s1",
      idempotencyKey: expect.stringMatching(/.{8,}/),
    });
    expect(m.navigate.mock.calls[0]?.[0]).toMatchObject({
      params: { orderId: "o9" },
    });
  });

  it("offers a new request only where the role may create tasks", async () => {
    m.requests.listPurchaseRequests.mockResolvedValue(list([request()]));
    open();
    await screen.findByText("Cutting oil");
    expect(screen.getByLabelText("purchasing:requests.new")).toBeTruthy();
    cleanup();
    // The request project is restricted, and the role there can't add tasks.
    m.inProject = { "p1:createTasks": false };
    open();
    await screen.findByText("Cutting oil");
    expect(screen.queryByLabelText("purchasing:requests.new")).toBeNull();
  });

  it("offers the setup to people who manage the workspace only", async () => {
    m.requests.listPurchaseRequests.mockResolvedValue(
      list([], { project: null }),
    );
    open();
    await screen.findByText("purchasing:requests.setup.create");
    cleanup();
    m.can = { canReadPurchaseOrders: true };
    open();
    await screen.findByText("purchasing:requests.setup.askAdmin");
    expect(screen.queryByText("purchasing:requests.setup.create")).toBeNull();
  });
});

describe("settings", () => {
  it("renames a stage together with its suppliers and refuses a wrong limit", async () => {
    m.requests.updatePurchasingSettings.mockImplementation(
      async (_w, input) => ({
        ...(await m.requests.getPurchasingSettings()),
        ...input,
      }),
    );
    show(<SettingsTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);
    fireEvent.click(await screen.findByLabelText(/stages\.rename/));
    type(/stages\.nameOf/, "On trial");
    fireEvent.click(screen.getByLabelText("purchasing:suppliers.form.save"));
    await waitFor(() =>
      expect(m.requests.updatePurchasingSettings).toHaveBeenCalledWith("w1", {
        supplierStages: ["On trial"],
        renamedStages: { Trial: "On trial" },
      }),
    );
    m.requests.updatePurchasingSettings.mockClear();
    const limit = screen.getByLabelText(
      "purchasing:settings.receiving.tolerance",
    );
    fireEvent.change(limit, { target: { value: "250" } });
    fireEvent.blur(limit);
    expect(
      screen.getByText("purchasing:settings.receiving.toleranceRange"),
    ).toBeTruthy();
    expect(m.requests.updatePurchasingSettings).not.toHaveBeenCalled();
  });

  it("turns on moving ordered requests to done, off until asked", async () => {
    m.requests.updatePurchasingSettings.mockImplementation(
      async (_w, input) => ({
        ...(await m.requests.getPurchasingSettings()),
        ...input,
      }),
    );
    show(<SettingsTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);
    const toggle = await screen.findByRole("switch", {
      name: "purchasing:settings.requests.doneOnOrder",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(m.requests.updatePurchasingSettings).toHaveBeenCalledWith("w1", {
        requestDoneOnOrder: true,
      }),
    );
  });

  it("sends only the company details that changed, and locks them for others", async () => {
    m.saveProfile.mockResolvedValue({ displayName: "Mine", currency: "SEK" });
    show(<CompanyProfileSettings workspaceId="w1" />);
    const currency = await screen.findByLabelText(
      "companyProfile:fields.currency",
    );
    fireEvent.change(currency, { target: { value: "SEK" } });
    fireEvent.submit(currency.closest("form") as HTMLFormElement);
    await waitFor(() =>
      expect(m.saveProfile).toHaveBeenCalledWith("w1", { currency: "SEK" }),
    );
    cleanup();
    m.can = {};
    show(<CompanyProfileSettings workspaceId="w1" />);
    const locked = await screen.findByLabelText(
      "companyProfile:fields.currency",
    );
    expect((locked as HTMLInputElement).disabled).toBe(true);
  });
});
