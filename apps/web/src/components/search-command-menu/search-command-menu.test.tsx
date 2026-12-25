import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SearchCommandMenu from "./index";

const m = vi.hoisted(() => ({
  navigate: vi.fn(),
  extra: [] as Array<Record<string, unknown>>,
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => m.navigate }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/use-keyboard-shortcuts", () => ({
  useRegisterShortcuts: () => {},
  getModifierKeyText: () => "Ctrl",
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "w1" } }),
}));
vi.mock("@/hooks/queries/search/use-global-search", () => ({
  // The API matches task keys, so "WEB-2" returns the task first.
  default: ({ q }: { q: string }) => ({
    data:
      q.trim().length >= 3
        ? {
            results: [
              {
                id: "t2",
                title: "Fix login redirect loop",
                type: "task",
                projectId: "p1",
                projectSlug: "WEB",
                taskNumber: 2,
              },
              ...m.extra,
            ],
          }
        : undefined,
  }),
}));

afterEach(() => {
  cleanup();
  m.extra = [];
  m.navigate.mockReset();
});

describe("SearchCommandMenu", () => {
  it("lists a task the server matched by its key", () => {
    render(<SearchCommandMenu open setOpen={vi.fn()} />);
    fireEvent.change(
      screen.getByPlaceholderText("navigation:search.inputPlaceholder"),
      { target: { value: "WEB-2" } },
    );

    expect(
      screen.getByRole("option", { name: "task: Fix login redirect loop" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("navigation:commandPalette.empty"),
    ).not.toBeInTheDocument();
  });

  it("goes on to the task search page with the same words", () => {
    render(<SearchCommandMenu open setOpen={vi.fn()} />);
    expect(screen.queryByText("navigation:search.allTasks")).toBeNull();
    fireEvent.change(
      screen.getByPlaceholderText("navigation:search.inputPlaceholder"),
      { target: { value: "login" } },
    );
    fireEvent.click(screen.getByText("navigation:search.allTasks"));
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId/search",
      params: { workspaceId: "w1" },
      search: { q: "login" },
    });
  });

  it("lists a whiteboard under its own group and opens the board", () => {
    m.extra = [
      {
        id: "wb1",
        title: "Launch map",
        type: "whiteboard",
        projectId: "p1",
        projectName: "Apollo",
        content: "Launch checklist on a sticky",
      },
    ];
    render(<SearchCommandMenu open setOpen={vi.fn()} />);
    fireEvent.change(
      screen.getByPlaceholderText("navigation:search.inputPlaceholder"),
      { target: { value: "launch" } },
    );

    expect(
      screen.getByText("navigation:search.groups.whiteboard"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Launch checklist on a sticky"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("option", { name: "whiteboard: Launch map" }),
    );
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId/project/$projectId/whiteboards/$whiteboardId",
      params: { workspaceId: "w1", projectId: "p1", whiteboardId: "wb1" },
    });
  });
});
