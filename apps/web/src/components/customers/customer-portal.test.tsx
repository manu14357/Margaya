import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerPortal } from "@/fetchers/customers/customer-portal";
import { HttpError } from "@/lib/http-error";
import { CustomerPortalPage } from "./customer-portal-page";
import { PortalLink } from "./portal-link";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  getCustomerPortal: vi.fn(),
  getPortalFile: vi.fn(),
  saveFile: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  links: [] as Record<string, unknown>[],
  create: vi.fn(),
  revoke: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/fetchers/customers/customer-portal", () => ({
  getCustomerPortal: m.getCustomerPortal,
  getPortalFile: m.getPortalFile,
}));
vi.mock("@/lib/save-file", () => ({ saveFile: m.saveFile }));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy({}, { get: (_, key: string) => () => m.can[key] ?? false }),
}));
vi.mock("@/hooks/queries/purchasing/use-share-links", () => ({
  useShareLinks: () => ({
    isPending: false,
    isError: false,
    data: { links: m.links },
  }),
  useCreateShareLink: () => ({ mutate: m.create, isPending: false }),
  useRevokeShareLink: () => ({ mutate: m.revoke, isPending: false }),
}));

const TOKEN = "secret-token-from-the-address";

const portal = (over: Partial<CustomerPortal> = {}): CustomerPortal => ({
  company: {
    name: "Seller Inc",
    address: ["1 Mill Road"],
    phone: null,
    email: "sales@seller.test",
    website: null,
  },
  customerName: "Globex",
  pricesShown: false,
  orders: [
    {
      number: "SO-00001",
      status: "partly_shipped",
      customerPo: "PO-77",
      orderDate: "2026-12-01",
      promisedDate: "2026-12-20",
      currency: null,
      total: null,
      lines: [
        {
          kind: "item",
          itemNumber: "IT-1",
          description: "Bracket",
          customerPartNumber: "GX-9",
          unitCode: "EA",
          quantity: "10",
          shippedQuantity: "4",
          closedShort: false,
          promisedDate: null,
          amount: null,
        },
        {
          kind: "charge",
          itemNumber: null,
          description: "Packing",
          customerPartNumber: null,
          unitCode: null,
          quantity: "1",
          shippedQuantity: "0",
          closedShort: false,
          promisedDate: null,
          amount: null,
        },
      ],
      shipments: [
        {
          number: "SH-00001",
          shippedOn: "2026-12-10",
          carrier: "Fast Freight",
          trackingNumber: "TR-1",
        },
      ],
    },
  ],
  quotes: [],
  jobs: [],
  invoices: [],
  files: [],
  ...over,
});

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

beforeEach(() => {
  vi.clearAllMocks();
  m.can = { canShareWithCustomers: true, canReadSalesPrices: true };
  m.links = [];
  m.getCustomerPortal.mockResolvedValue(portal());
});
afterEach(cleanup);

describe("the portal page", () => {
  it("shows orders with what left, and no word about prices", async () => {
    show(<CustomerPortalPage token={TOKEN} />);
    const card = (await screen.findByText("SO-00001")).closest("article");
    if (!card) throw new Error("no order");
    expect(within(card).getByText(/PO-77/)).toBeTruthy();
    expect(within(card).getByText("GX-9 · IT-1")).toBeTruthy();
    expect(within(card).getByText(/SH-00001.*Fast Freight.*TR-1/)).toBeTruthy();
    expect(
      within(card).getAllByText(/customerPortal:orders.shippedOf/),
    ).toHaveLength(1);
    expect(card.textContent).not.toMatch(/\$|total|hidden/i);
    expect(m.getCustomerPortal).toHaveBeenCalledWith(TOKEN);
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });

  it("shows amounts when the link carries them", async () => {
    const [order] = portal().orders;
    if (!order) throw new Error("no order");
    m.getCustomerPortal.mockResolvedValue(
      portal({
        pricesShown: true,
        orders: [
          {
            ...order,
            currency: "USD",
            total: "1234.5",
            lines: order.lines.map((line) => ({ ...line, amount: "12.5" })),
          },
        ],
      }),
    );
    show(<CustomerPortalPage token={TOKEN} />);
    expect(await screen.findByText("$1,234.50")).toBeTruthy();
    expect(screen.getAllByText("$12.50")).toHaveLength(2);
  });

  it("lists invoices to pay, overdue ones marked in words", async () => {
    m.getCustomerPortal.mockResolvedValue(
      portal({
        pricesShown: true,
        invoices: [
          {
            number: "INV-00001",
            invoiceDate: "2026-11-01",
            dueDate: "2026-11-15",
            overdue: true,
            customerPo: "PO-77",
            orderNumber: "SO-00001",
            currency: "USD",
            total: "99.5",
          },
          {
            number: "INV-00002",
            invoiceDate: "2026-12-01",
            dueDate: "2026-12-31",
            overdue: false,
            customerPo: null,
            orderNumber: null,
            currency: "USD",
            total: "10",
          },
        ],
      }),
    );
    show(<CustomerPortalPage token={TOKEN} />);
    const late = (await screen.findByText("INV-00001")).closest("article");
    if (!late) throw new Error("no invoice");
    expect(
      within(late).getByText("customerPortal:invoices.overdue"),
    ).toBeTruthy();
    expect(within(late).getByText("$99.50")).toBeTruthy();
    expect(late.textContent).toMatch(/SO-00001/);
    const open = screen.getByText("INV-00002").closest("article");
    expect(open?.textContent).toContain("customerPortal:invoices.open");
    expect(screen.getByText("customerPortal:invoices.title")).toBeTruthy();
  });

  it("saves a file that it read with the token", async () => {
    const blob = new Blob(["x"]);
    m.getPortalFile.mockResolvedValue(blob);
    m.getCustomerPortal.mockResolvedValue(
      portal({
        files: [
          {
            id: "f1",
            name: "manual.pdf",
            type: "pdf",
            size: 10,
            sharedAt: "2026-12-01T00:00:00.000Z",
            about: "SO-00001",
          },
        ],
      }),
    );
    show(<CustomerPortalPage token={TOKEN} />);
    fireEvent.click(await screen.findByRole("button", { name: /manual\.pdf/ }));
    await waitFor(() =>
      expect(m.saveFile).toHaveBeenCalledWith(blob, "manual.pdf"),
    );
    expect(m.getPortalFile).toHaveBeenCalledWith(TOKEN, "f1");
  });

  it("says one neutral thing for a link that doesn't work", async () => {
    m.getCustomerPortal.mockRejectedValue(new HttpError(404, "{}"));
    show(<CustomerPortalPage token={TOKEN} />);
    expect(
      await screen.findByText("purchasing:public.unavailableTitle"),
    ).toBeTruthy();
    expect(screen.queryByText("Globex")).toBeNull();
  });

  it("says so when there is nothing", async () => {
    m.getCustomerPortal.mockResolvedValue(portal({ orders: [] }));
    show(<CustomerPortalPage token={TOKEN} />);
    expect(await screen.findByText("customerPortal:nothing")).toBeTruthy();
  });
});

describe("the portal link of a customer", () => {
  const customer = { id: "c1", status: "active" as const };
  const make = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "purchasing:links.create" }),
    );

  it("makes a link without prices unless they are asked for", () => {
    show(<PortalLink workspaceId="w1" customer={customer} />);
    make();
    expect(m.create.mock.calls[0]?.[0]).toEqual({
      recordType: "customer",
      recordId: "c1",
      showPrices: false,
    });
    m.create.mock.calls[0]?.[1].onSettled();
    fireEvent.click(screen.getByRole("checkbox"));
    make();
    expect(m.create.mock.calls[1]?.[0]).toMatchObject({ showPrices: true });
  });

  it("offers no prices to someone who may not read them", () => {
    m.can.canReadSalesPrices = false;
    show(<PortalLink workspaceId="w1" customer={customer} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows nothing without the right, and no button for an inactive one", () => {
    const { unmount } = show(
      <PortalLink
        workspaceId="w1"
        customer={{ ...customer, status: "inactive" }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "purchasing:links.create" }),
    ).toBeNull();
    unmount();
    m.can.canShareWithCustomers = false;
    const { container } = show(
      <PortalLink workspaceId="w1" customer={customer} />,
    );
    expect(container.textContent).toBe("");
  });
});
