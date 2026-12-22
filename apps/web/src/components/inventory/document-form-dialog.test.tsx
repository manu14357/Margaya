import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StockDocument } from "@/fetchers/inventory/documents";
import { DocumentFormDialog } from "./document-form-dialog";

// Shipping method and delivery terms on a draft: shipments carry them, other
// documents never send them.

const m = vi.hoisted(() => ({
  update: vi.fn(),
  create: vi.fn(),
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
  useWorkspacePermission: () => ({
    canMoveStock: () => true,
    canAdjustStock: () => true,
  }),
}));
vi.mock("@/hooks/mutations/inventory/use-document-mutations", () => ({
  useCreateDocument: () => ({ mutateAsync: m.create, isPending: false }),
  useDocumentActions: () => ({
    update: { mutateAsync: m.update, isPending: false },
  }),
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [{ id: "s1", code: "MAIN", name: "Main" }] }),
}));
vi.mock("./pickers", () => ({ SitePicker: () => null }));
// The browser's own select, so that a test can choose from it.
vi.mock("@/components/maintenance/maintenance-common", () => ({
  OptionSelect: ({
    id,
    value,
    onChange,
    options,
    noneLabel,
  }: {
    id: string;
    value: string | null;
    onChange: (value: string | null) => void;
    options: { value: string; label: string }[];
    noneLabel: string;
  }) => (
    <select
      id={id}
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value || null)}
    >
      <option value="">{noneLabel}</option>
      {options.map((one) => (
        <option key={one.value} value={one.value}>
          {one.label}
        </option>
      ))}
    </select>
  ),
}));

const draft = (over: Partial<StockDocument> = {}) =>
  ({
    id: "d1",
    number: "SD-00001",
    kind: "shipment",
    status: "draft",
    site: { id: "s1", code: "MAIN", name: "Main" },
    toSite: null,
    purpose: null,
    partnerName: "Acme",
    reference: null,
    source: null,
    shippingMethod: "Road freight",
    incoterm: "FCA",
    carrier: null,
    trackingNumber: null,
    notes: null,
    ...over,
  }) as StockDocument;

const show = (document: StockDocument) =>
  render(
    <DocumentFormDialog
      workspaceId="w1"
      document={document}
      open
      onOpenChange={() => {}}
    />,
  );
const field = (label: string) =>
  screen.queryByLabelText(label) as HTMLInputElement | null;

beforeEach(() => {
  vi.clearAllMocks();
  m.update.mockImplementation(async () => draft());
});
afterEach(cleanup);

describe("stock document form", () => {
  it("shows a shipment's terms and sends the changed ones", async () => {
    show(draft());
    expect(field("purchasing:shipping.method")?.value).toBe("Road freight");
    expect(field("purchasing:shipping.incoterm")?.value).toBe("FCA");
    fireEvent.change(field("purchasing:shipping.method") as HTMLElement, {
      target: { value: " Sea freight " },
    });
    fireEvent.change(field("purchasing:shipping.incoterm") as HTMLElement, {
      target: { value: "CIF" },
    });
    fireEvent.click(screen.getByText("inventory:documents.save"));
    await vi.waitFor(() => expect(m.update).toHaveBeenCalledTimes(1));
    expect(m.update.mock.calls[0]?.[0]).toMatchObject({
      shippingMethod: "Sea freight",
      incoterm: "CIF",
    });
  });

  it("clears the terms when they are emptied", async () => {
    show(draft());
    fireEvent.change(field("purchasing:shipping.method") as HTMLElement, {
      target: { value: "  " },
    });
    fireEvent.change(field("purchasing:shipping.incoterm") as HTMLElement, {
      target: { value: "" },
    });
    fireEvent.click(screen.getByText("inventory:documents.save"));
    await vi.waitFor(() => expect(m.update).toHaveBeenCalledTimes(1));
    expect(m.update.mock.calls[0]?.[0]).toMatchObject({
      shippingMethod: null,
      incoterm: null,
    });
  });

  it("asks a receipt for no terms", async () => {
    show(draft({ kind: "receipt", shippingMethod: null, incoterm: null }));
    expect(field("purchasing:shipping.method")).toBeNull();
    expect(field("purchasing:shipping.incoterm")).toBeNull();
    fireEvent.click(screen.getByText("inventory:documents.save"));
    await vi.waitFor(() => expect(m.update).toHaveBeenCalledTimes(1));
    expect(m.update.mock.calls[0]?.[0]).toMatchObject({
      shippingMethod: null,
      incoterm: null,
    });
  });
});
