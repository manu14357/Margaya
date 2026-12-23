import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentSummary } from "@/fetchers/quality/documents";
import { DocumentsTab, documentQuery } from "./documents-tab";

const m = vi.hoisted(() => ({
  useDocuments: vi.fn(),
  bulkUpdateListRows: vi.fn(),
  updates: true,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/hooks/queries/quality/use-documents", () => ({
  documentKeys: { all: (ws: string) => ["quality", ws, "documents"] },
  useDocuments: m.useDocuments,
}));
vi.mock("@/hooks/mutations/quality/use-documents-mutations", () => ({
  useCreateDocument: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    isCheckingPermissions: false,
    canCreateControlledDocuments: () => false,
    canUpdateControlledDocuments: () => m.updates,
  }),
}));
vi.mock("@/fetchers/list-view/list-view", () => ({
  listListViews: vi.fn(),
  createListView: vi.fn(),
  updateListView: vi.fn(),
  deleteListView: vi.fn(),
  bulkUpdateListRows: m.bulkUpdateListRows,
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({
    useGetActiveWorkspaceUsers: () => ({
      data: { members: [{ userId: "u2", user: { name: "Ada" } }] },
    }),
  }),
);
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const row = {
  id: "d1",
  number: "DOC-0001",
  title: "Pressing",
  kind: "procedure",
  state: "effective",
  pending: null,
  effective: { revision: 2 },
  readers: { assigned: 0, acknowledged: 0 },
  review: { due: false },
  mustRead: false,
  owner: { name: "Grace Owner" },
  updatedAt: "2026-12-01T10:00:00.000Z",
} as unknown as DocumentSummary;

function show(search: Record<string, string> = {}, onSearchChange = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <DocumentsTab
        workspaceId="w1"
        search={search}
        onSearchChange={onSearchChange}
      />
    </QueryClientProvider>,
  );
  return onSearchChange;
}

beforeEach(() => {
  localStorage.clear();
  m.updates = true;
  m.bulkUpdateListRows.mockReset();
  m.useDocuments.mockReset();
  m.useDocuments.mockReturnValue({
    isPending: false,
    isError: false,
    data: { documents: [row] },
  });
});
afterEach(cleanup);

describe("the controlled documents list", () => {
  it("reads its filters from the address and drops made-up values", () => {
    expect(
      documentQuery({
        q: "press",
        status: "effective",
        kind: "form",
        view: "to-read",
      }),
    ).toEqual({ q: "press", state: "effective", kind: "form", toRead: "true" });
    expect(documentQuery({ status: "lost", kind: "poem", view: "x" })).toEqual(
      {},
    );
    show({ status: "review_due" });
    expect(m.useDocuments).toHaveBeenCalledWith("w1", { state: "review_due" });
  });

  it("writes the search into the address", async () => {
    const onSearchChange = show();
    fireEvent.change(
      screen.getByRole("searchbox", { name: "quality:documents.search" }),
      { target: { value: " press " } },
    );
    await waitFor(() =>
      expect(onSearchChange).toHaveBeenCalledWith({ q: "press" }),
    );
  });

  it("hides a chosen column and keeps the rest", () => {
    localStorage.setItem(
      "margaya:list-columns:w1:controlled-documents:anon",
      JSON.stringify(["owner"]),
    );
    show();
    expect(screen.getByText("Pressing")).toBeTruthy();
    expect(screen.queryByText("Grace Owner")).toBeNull();
    expect(
      screen.getByRole("button", { name: "records:listTools.columns" }),
    ).toBeTruthy();
  });

  it("changes the owner of the chosen documents through the bulk change", async () => {
    m.bulkUpdateListRows.mockResolvedValue({
      updated: 1,
      failed: 0,
      results: [{ id: "d1", ok: true }],
    });
    show();
    expect(screen.getByText("Grace Owner")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "records:listTools.selectRow" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "records:listTools.changeField" }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "records:listTools.bulkApply",
      }),
    );
    await waitFor(() =>
      expect(m.bulkUpdateListRows).toHaveBeenCalledWith("w1", {
        list: "controlled-documents",
        field: "ownerId",
        value: null,
        ids: ["d1"],
      }),
    );
  });

  it("offers no row choice without the right to change documents", () => {
    m.updates = false;
    show();
    expect(
      screen.queryByRole("checkbox", { name: "records:listTools.selectAll" }),
    ).toBeNull();
    expect(screen.getByText("Pressing")).toBeTruthy();
  });
});
