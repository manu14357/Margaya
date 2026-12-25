import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageCollection } from "@/fetchers/page/page-collections";
import CollectionDialog from "./collection-dialog";

const mocks = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/mutations/page/use-page-collection-mutations", () => ({
  useCreatePageCollection: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdatePageCollection: () => ({ mutate: mocks.update, isPending: false }),
}));
vi.mock("@/hooks/queries/page/use-page-tags", () => ({
  usePageTags: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("../use-page-members", () => ({
  usePageMembers: () => ({ members: new Map(), isLoaded: true }),
}));

const collection = {
  id: "collection-1",
  name: "Launch docs",
  rules: { projectIds: ["deleted-project"] },
  includedPageIds: [],
  excludedPageIds: [],
} as unknown as PageCollection;

const dialog = (value: PageCollection) => (
  <CollectionDialog
    workspaceId="workspace-1"
    collection={value}
    open
    onOpenChange={() => {}}
  />
);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("CollectionDialog", () => {
  it("shows a chosen project that is gone, so it can be taken off", () => {
    render(dialog(collection));
    fireEvent.click(
      screen.getByRole("checkbox", { name: "pages:collections.rules.gone" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "pages:collections.save" }),
    );
    expect(mocks.update.mock.calls[0]?.[0]).toEqual({
      collectionId: "collection-1",
      json: { name: "Launch docs", rules: { projectIds: [] } },
    });
  });

  it("keeps what is typed when the collection changes meanwhile", () => {
    const { rerender } = render(dialog(collection));
    const name = screen.getByLabelText("pages:collections.name");
    fireEvent.change(name, { target: { value: "Launch papers" } });
    rerender(dialog({ ...collection, includedPageIds: ["page-1"] }));
    expect(name).toHaveProperty("value", "Launch papers");
  });
});
