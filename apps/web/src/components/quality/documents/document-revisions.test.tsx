import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DocumentRevision } from "@/fetchers/quality/documents";
import { PendingRevision, RevisionRow } from "./document-revisions";

const m = vi.hoisted(() => ({ update: vi.fn(), submit: vi.fn() }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => (
    <a href="/page">{children}</a>
  ),
}));
vi.mock("@/hooks/mutations/quality/use-documents-mutations", () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useApproveRevision: mutation,
    useDeleteRevision: mutation,
    useSendBackRevision: mutation,
    useSubmitRevision: () => ({ mutateAsync: m.submit, isPending: false }),
    useUpdateRevision: () => ({ mutateAsync: m.update, isPending: false }),
  };
});
vi.mock("@/hooks/queries/quality/use-documents", () => ({
  useRevisionText: () => ({ data: { markdown: "Sweep twice" } }),
}));
vi.mock("@/components/public-project/markdown-renderer", () => ({
  MarkdownRenderer: ({ content }: { content: string }) => <div>{content}</div>,
}));
vi.mock("./page-body-dialog", () => ({ PageBodyDialog: () => null }));

afterEach(cleanup);

const revision = (values: Partial<DocumentRevision> = {}) =>
  ({
    id: "r1",
    revision: 1,
    status: "in_review",
    body: {
      kind: "page",
      id: "p1",
      name: "Cleaning",
      projectId: "x",
      copied: false,
    },
    changeSummary: null,
    reviewNote: null,
    own: false,
    ...values,
  }) as DocumentRevision;

const pending = (values?: Partial<DocumentRevision>) =>
  render(
    <PendingRevision
      workspaceId="w"
      documentId="d"
      revision={revision(values)}
      canEdit
      canApprove
      only
      signing={{ run: vi.fn() } as never}
    />,
  );

describe("document revisions", () => {
  it("saves the typed summary before it submits, and stops if that fails", async () => {
    let finish = (_saved: boolean) => {};
    m.submit.mockResolvedValue({});
    m.update.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          finish = (saved) => (saved ? resolve({}) : reject(new Error("no")));
        }),
    );
    pending({ status: "draft" });
    const summary = screen.getByLabelText(
      "quality:documents.fields.changeSummary",
    );
    const send = screen.getByRole("button", {
      name: "quality:documents.submit",
    });
    fireEvent.change(summary, { target: { value: "New step" } });
    fireEvent.blur(summary);
    await act(async () => {
      fireEvent.click(send);
    });
    // Leaving the field and the button send the summary once.
    expect(m.update).toHaveBeenCalledTimes(1);
    expect(m.submit).not.toHaveBeenCalled();
    await act(async () => finish(false));
    expect(m.submit).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(send);
    });
    await act(async () => finish(true));
    expect(m.update).toHaveBeenCalledTimes(2);
    expect(m.submit).toHaveBeenCalledTimes(1);
  });

  it("says why you can't approve your own revision", () => {
    pending({ own: true });
    expect(screen.getByText("quality:documents.ownRevision")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "quality:documents.approve" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "quality:documents.sendBack" }),
    ).toBeTruthy();
  });

  it("lets someone else approve, and links the live page until then", () => {
    pending();
    expect(
      screen.getByRole("button", { name: "quality:documents.approve" }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cleaning" })).toBeTruthy();
  });

  it("opens the kept text once approved, even when the page is gone", () => {
    render(
      <RevisionRow
        workspaceId="w"
        documentId="d"
        revision={revision({
          status: "effective",
          body: {
            kind: "page",
            id: null,
            name: "Cleaning",
            projectId: null,
            copied: true,
          },
        })}
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cleaning" }));
    expect(screen.getByText("Sweep twice")).toBeTruthy();
  });
});
