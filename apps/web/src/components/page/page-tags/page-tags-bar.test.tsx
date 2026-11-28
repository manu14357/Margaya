import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  tags: [
    { id: "t1", name: "Design", color: "purple" },
    { id: "t2", name: "Spec", color: "green" },
  ],
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.tag ? `${key}:${options.tag}` : key,
  }),
}));
vi.mock("@/hooks/queries/page/use-page-tags", () => ({
  usePageTags: () => ({ data: state.tags }),
}));
vi.mock("@/hooks/mutations/page/use-page-tag-mutations", () => ({
  useSetPageTag: () => ({ mutate: state.mutate }),
  useCreatePageTag: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdatePages: () => true,
    isCheckingPermissions: false,
  }),
}));
vi.mock("./page-tag-manager-dialog", () => ({ default: () => null }));

import PageTagsBar from "./page-tags-bar";

afterEach(() => {
  cleanup();
  state.mutate.mockReset();
});

const page = (canEdit: boolean, tagIds = ["t2", "gone", "t1"]) => ({
  id: "p1",
  tagIds,
  capabilities: { canEdit },
});

describe("PageTagsBar", () => {
  it("shows the page's tags in its order and skips deleted ones", () => {
    render(
      <PageTagsBar page={page(false)} projectId="pr1" workspaceId="ws1" />,
    );
    const names = screen
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(names).toEqual(["Spec", "Design"]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders nothing for readers when the page has no tags", () => {
    const { container } = render(
      <PageTagsBar page={page(false, [])} projectId="pr1" workspaceId="ws1" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("removes one tag at a time for editors", () => {
    render(<PageTagsBar page={page(true)} projectId="pr1" workspaceId="ws1" />);
    fireEvent.click(
      screen.getByRole("button", { name: "pages:tags.remove:Design" }),
    );
    expect(state.mutate).toHaveBeenCalledWith(
      { pageId: "p1", projectId: "pr1", tagId: "t1", present: false },
      expect.anything(),
    );
  });
});
