import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentInForce } from "@/fetchers/quality/documents";
import {
  FloorDocuments,
  LinkedDocumentsSection,
  OperationDocuments,
  useLinkedDocuments,
} from "./documents-in-force";

const m = vi.hoisted(() => ({
  list: vi.fn(),
  text: vi.fn(),
  preview: vi.fn(),
  reads: true,
  quality: true,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/fetchers/quality/documents", () => ({
  listDocumentsInForce: m.list,
  getRevisionText: m.text,
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => m.quality }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadControlledDocuments: () => m.reads,
  }),
}));
vi.mock("@/components/file-preview/file-preview-dialog", () => ({
  useFilePreview: () => ({ open: m.preview, dialog: null }),
}));
vi.mock("@/components/public-project/markdown-renderer", () => ({
  MarkdownRenderer: ({ content }: { content: string }) => <p>{content}</p>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
  }: {
    children: ReactNode;
    params: { documentId: string };
  }) => <a href={`/documents/${params.documentId}`}>{children}</a>,
}));

const document = (values: Partial<DocumentInForce> = {}): DocumentInForce => ({
  id: "d1",
  number: "DOC-0001",
  title: "Pressing",
  kind: "procedure",
  revisionId: "r2",
  revision: 2,
  effectiveFrom: "2026-12-01",
  file: null,
  hasText: true,
  operationIds: [],
  ...values,
});

const show = (children: ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {children}
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.reads = true;
  m.quality = true;
  m.list.mockResolvedValue({ documents: [document()] });
});
afterEach(cleanup);

describe("linked documents", () => {
  const section = (
    <LinkedDocumentsSection workspaceId="w1" query={{ itemId: "i1" }} />
  );

  it("lists what is in force, with its revision, and opens it", async () => {
    show(section);
    const link = await screen.findByRole("link", { name: /DOC-0001/ });
    expect(link.getAttribute("href")).toBe("/documents/d1");
    expect(link.textContent).toContain("Pressing");
    expect(link.textContent).toContain('revisionShort {"revision":2}');
    expect(m.list).toHaveBeenCalledWith("w1", { itemId: "i1" });
  });

  it("asks nothing without the right or the app, and shows nothing", () => {
    m.reads = false;
    const { container } = show(section);
    expect(container.textContent).toBe("");
    cleanup();
    m.reads = true;
    m.quality = false;
    expect(show(section).container.textContent).toBe("");
    expect(m.list).not.toHaveBeenCalled();
  });

  it("shows nothing when there are none", async () => {
    m.list.mockResolvedValue({ documents: [] });
    const { container } = show(section);
    await vi.waitFor(() => expect(m.list).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("asks once for all operations of a method", async () => {
    m.list.mockResolvedValue({
      documents: [
        document({ operationIds: ["cut", "weld"] }),
        document({ id: "d2", number: "DOC-0002", operationIds: ["weld"] }),
      ],
    });
    function Method() {
      const documents = useLinkedDocuments("w1", { methodId: "m1" });
      return ["cut", "weld", "pack"].map((id) => (
        <section key={id} aria-label={id}>
          <OperationDocuments
            workspaceId="w1"
            operationId={id}
            documents={documents}
          />
        </section>
      ));
    }
    show(<Method />);
    await screen.findAllByText(/DOC-0002/);
    const links = (name: string) =>
      screen.getByRole("region", { name }).querySelectorAll("a").length;
    expect([links("cut"), links("weld"), links("pack")]).toEqual([1, 2, 0]);
    expect(m.list).toHaveBeenCalledTimes(1);
  });
});

describe("documents on the floor", () => {
  it("opens the approved text in place", async () => {
    m.text.mockResolvedValue({
      title: "Pressing",
      markdown: "Wear gloves",
      hash: "",
    });
    show(<FloorDocuments workspaceId="w1" documents={[document()]} />);
    fireEvent.click(screen.getByRole("button", { name: /Pressing/ }));
    expect(await screen.findByText("Wear gloves")).toBeTruthy();
    expect(m.text).toHaveBeenCalledWith("d1", "r2");
  });

  it("previews a file, and leaves what can't be opened as text", () => {
    const file = {
      id: "f1",
      name: "press.pdf",
      mimeType: "application/pdf",
      size: 10,
    };
    show(
      <FloorDocuments
        workspaceId="w1"
        documents={[
          document({ file, hasText: false }),
          document({ id: "d2", title: "Hidden text", hasText: false }),
        ]}
      />,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0] as HTMLElement);
    expect(m.preview.mock.calls[0]?.[0]).toMatchObject([
      {
        name: "press.pdf",
        url: expect.stringContaining("/api/workspace/w1/record-files/f1"),
      },
    ]);
    expect(screen.getByText("Hidden text")).toBeTruthy();
  });
});
