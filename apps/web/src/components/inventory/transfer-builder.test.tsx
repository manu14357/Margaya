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
import { TransferBuilderDialog } from "./transfer-builder";

const m = vi.hoisted(() => ({
  navigate: vi.fn(),
  getLocationContents: vi.fn(),
  createDocument: vi.fn(),
  listSites: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => m.navigate }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/fetchers/inventory/stock", async (original) => ({
  ...(await original<object>()),
  getLocationContents: m.getLocationContents,
}));
vi.mock("@/fetchers/inventory/documents", async (original) => ({
  ...(await original<object>()),
  createDocument: m.createDocument,
}));
vi.mock("@/fetchers/site/site", () => ({ listSites: m.listSites }));
// The pickers search the server; plain fields stand in for them here.
vi.mock("./pickers", () => ({
  SitePicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange("s1")}>
      pick-site
    </button>
  ),
  BinPicker: ({
    id,
    onChange,
  }: {
    id: string;
    onChange: (id: string | null) => void;
  }) => (
    <select id={id} onChange={(event) => onChange(event.target.value || null)}>
      <option value="" />
      <option value="b1">b1</option>
      <option value="b2">b2</option>
    </select>
  ),
  StockItemPicker: () => null,
  QuantityInput: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

function renderWith(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const item = (id: string, number: string) => ({
  id,
  number,
  revision: "",
  name: `Part ${number}`,
  unitCode: "EA",
});

const site = (id: string) => ({ id, code: id, name: id, archivedAt: null });

describe("TransferBuilderDialog", () => {
  beforeEach(() => {
    m.listSites.mockResolvedValue([site("s1"), site("s2")]);
  });

  it("takes the only site without asking", async () => {
    m.listSites.mockResolvedValue([site("s9")]);
    m.getLocationContents.mockResolvedValue({ stock: [], nextCursor: null });
    renderWith(
      <TransferBuilderDialog workspaceId="w1" open onOpenChange={vi.fn()} />,
    );
    fireEvent.change(
      await screen.findByLabelText("inventory:builder.location"),
      { target: { value: "b1" } },
    );
    await waitFor(() =>
      expect(m.getLocationContents.mock.calls[0]?.[1]).toBe("b1"),
    );
  });

  it("adds what a location holds and sends it all to one location", async () => {
    m.getLocationContents.mockResolvedValue({
      stock: [
        {
          item: item("i1", "P-1"),
          bin: { id: "b1", code: "A-1", nettable: true },
          lot: null,
          onHand: "5",
        },
        {
          item: item("i2", "P-2"),
          bin: { id: "b1", code: "A-1", nettable: true },
          lot: { id: "l1", number: "B-7", status: "released", expiresOn: null },
          onHand: "3",
        },
      ],
      nextCursor: null,
    });
    m.createDocument.mockResolvedValue({ id: "d1" });
    renderWith(
      <TransferBuilderDialog workspaceId="w1" open onOpenChange={vi.fn()} />,
    );
    fireEvent.click(screen.getByText("pick-site"));
    fireEvent.change(screen.getByLabelText("inventory:builder.sendAllTo"), {
      target: { value: "b2" },
    });
    fireEvent.change(screen.getByLabelText("inventory:builder.location"), {
      target: { value: "b1" },
    });
    fireEvent.click(await screen.findByText("inventory:builder.addAll"));
    fireEvent.change(
      screen.getByLabelText(
        'inventory:builder.quantityOf {"item":"P-1 · Part P-1"}',
      ),
      { target: { value: "2" } },
    );
    fireEvent.click(screen.getByText("inventory:builder.create"));
    await waitFor(() => expect(m.createDocument).toHaveBeenCalledTimes(1));
    expect(m.createDocument.mock.calls[0]?.[1]).toMatchObject({
      kind: "transfer",
      siteId: "s1",
      lines: [
        { itemId: "i1", quantity: "2", fromBinId: "b1", toBinId: "b2" },
        {
          itemId: "i2",
          quantity: "3",
          fromBinId: "b1",
          toBinId: "b2",
          lots: [{ lotId: "l1", quantity: "3" }],
        },
      ],
    });
    await waitFor(() =>
      expect(m.navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          params: { workspaceId: "w1", documentId: "d1" },
        }),
      ),
    );
  });

  it("leaves out what already sits where it goes", async () => {
    m.getLocationContents.mockResolvedValue({
      stock: [
        {
          item: item("i1", "P-1"),
          bin: { id: "b1", code: "A-1", nettable: true },
          lot: null,
          onHand: "5",
        },
      ],
      nextCursor: null,
    });
    renderWith(
      <TransferBuilderDialog workspaceId="w1" open onOpenChange={vi.fn()} />,
    );
    fireEvent.click(screen.getByText("pick-site"));
    fireEvent.change(screen.getByLabelText("inventory:builder.sendAllTo"), {
      target: { value: "b1" },
    });
    fireEvent.change(screen.getByLabelText("inventory:builder.location"), {
      target: { value: "b1" },
    });
    fireEvent.click(
      await screen.findByRole("button", {
        name: 'inventory:builder.addNamed {"name":"P-1 · Part P-1"}',
      }),
    );
    expect(screen.getByText("inventory:builder.sameBin")).toBeTruthy();
    const create = screen
      .getByText("inventory:builder.create")
      .closest("button") as HTMLButtonElement;
    expect(create.disabled).toBe(true);
  });
});
