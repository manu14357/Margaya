import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import ProjectLayout from "./project-layout";

const navigate = vi.hoisted(() => vi.fn());
const setViewMode = vi.hoisted(() => vi.fn());
const projectQuery = vi.hoisted(() => ({
  current: { data: undefined, error: null } as {
    data: unknown;
    error: unknown;
  },
}));
const projectSwitch = vi.hoisted(() => ({
  select: (_id: string) => {},
}));

const rights = vi.hoisted(() => ({ cannotReadTasks: false }));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    cannotReadTasks: () => rights.cannotReadTasks,
  }),
}));

const BOARD_PATH = "/dashboard/workspace/$workspaceId/project/$projectId/board";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ pathname: "/board" }),
}));
vi.mock("@/store/user-preferences", () => ({
  useUserPreferencesStore: (
    selector: (state: { setViewMode: typeof setViewMode }) => unknown,
  ) => selector({ setViewMode }),
}));
vi.mock("@/components/common/layout", () => {
  const Layout = ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  );
  Layout.TopBar = ({ place, back }: { place: ReactNode; back?: ReactNode }) => (
    <div data-testid="top-bar">
      {back}
      {place}
    </div>
  );
  Layout.Content = ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  );
  return { default: Layout };
});
vi.mock("@/components/common/project-view-tabs", () => ({
  ProjectViewTabs: ({
    onSelectView,
    onSelectSection,
    activeView,
  }: {
    onSelectView: (view: string) => void;
    onSelectSection: (section: { id: string }) => void;
    activeView: string;
  }) => (
    <div data-testid="tabs" data-active={activeView}>
      <button type="button" onClick={() => onSelectView("list")}>
        list
      </button>
      <button type="button" onClick={() => onSelectView("board")}>
        board
      </button>
      <button type="button" onClick={() => onSelectView("gantt")}>
        gantt
      </button>
      <button type="button" onClick={() => onSelectSection({ id: "tasks" })}>
        tasks
      </button>
    </div>
  ),
}));
vi.mock("@/components/common/header/project-crumb-select", () => ({
  default: ({
    onSelectProject,
    className,
  }: {
    onSelectProject: (id: string) => void;
    className?: string;
  }) => {
    projectSwitch.select = onSelectProject;
    return <span className={className}>project switcher</span>;
  },
}));
vi.mock("@/components/ai/ai-summary", () => ({ AiSummaryButton: () => null }));
vi.mock("@/components/archives/project-archived-notice", () => ({
  default: () => null,
}));
vi.mock("@/components/context-panel/panel-primitives", () => ({
  ProjectTile: () => null,
}));
vi.mock("@/components/favorite/favorite-button", () => ({
  default: () => null,
}));
vi.mock("@/components/project/project-hold-notice", () => ({
  default: () => null,
}));
vi.mock("@/components/project/project-lead-badge", () => ({
  default: () => null,
}));
vi.mock("@/components/publication/project-public-badge", () => ({
  default: () => null,
}));
vi.mock("@/components/shared/modals/create-project-modal", () => ({
  default: () => null,
}));
vi.mock("@/components/create-project/project-first-steps", () => ({
  default: () => null,
}));
vi.mock("@/hooks/mutations/recent-visit/use-record-visit", () => ({
  useRecordVisit: () => {},
  visitArchiveState: () => undefined,
}));
vi.mock("@/hooks/queries/project/use-get-project", () => ({
  default: () => projectQuery.current,
}));
vi.mock("@/components/ui/error-display", () => ({
  ErrorDisplay: () => <div>not found</div>,
}));
vi.mock("@/hooks/use-project-features", () => ({
  useWorkspaceProjectFeatures: () => () => true,
}));
vi.mock("@/hooks/use-project-sections", () => ({
  useProjectSections: () => ({ sections: [], activeSection: "tasks" }),
}));
vi.mock("@/hooks/use-project-websocket", () => ({
  useProjectWebSocket: () => {},
}));

function renderLayout(activeView: "board" | "list" = "board") {
  render(
    <ProjectLayout projectId="p" workspaceId="w" activeView={activeView}>
      body
    </ProjectLayout>,
  );
}

beforeEach(() => {
  projectQuery.current = { data: undefined, error: null };
  navigate.mockReset();
  setViewMode.mockReset();
});
afterEach(cleanup);

describe("ProjectLayout tabs", () => {
  it("remembers List and opens the existing board URL when List is picked", () => {
    renderLayout();
    fireEvent.click(screen.getByRole("button", { name: "list" }));
    expect(setViewMode).toHaveBeenCalledWith("list");
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: BOARD_PATH }),
    );
  });

  it("switches back to the board when Board is picked, so it is never a list", () => {
    renderLayout("list");
    fireEvent.click(screen.getByRole("button", { name: "board" }));
    expect(setViewMode).toHaveBeenCalledWith("board");
  });

  it("leaves the choice alone for other tabs and for the Tasks section", () => {
    renderLayout("list");
    fireEvent.click(screen.getByRole("button", { name: "gantt" }));
    fireEvent.click(screen.getByRole("button", { name: "tasks" }));
    expect(setViewMode).not.toHaveBeenCalled();
  });

  it("keeps a project's tasks from a role that can't read them", () => {
    rights.cannotReadTasks = true;
    renderLayout();
    rights.cannotReadTasks = false;
    expect(
      screen.getByText("common:states.noAccess.title"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("tabs")).not.toHaveAttribute("data-active");
  });

  it("stays on the list when switching to another project", () => {
    renderLayout("list");
    expect(screen.getByTestId("tabs")).toHaveAttribute("data-active", "list");
    projectSwitch.select("other");
    expect(setViewMode).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: BOARD_PATH,
        params: { workspaceId: "w", projectId: "other" },
      }),
    );
  });
});

describe("ProjectLayout place", () => {
  it("shows the item's place at every width, in place of the project on phones", () => {
    render(
      <ProjectLayout
        projectId="p"
        workspaceId="w"
        back={<a href="/list">back to list</a>}
        extraCrumbs={<span>Sprint 4</span>}
      >
        body
      </ProjectLayout>,
    );
    const bar = screen.getByTestId("top-bar");
    expect(bar.firstElementChild).toHaveTextContent("back to list");
    // No breakpoint hides the place itself.
    const place = screen.getByText("Sprint 4").parentElement;
    expect(place?.className).not.toMatch(/(^|\s)hidden(\s|$)/);
    expect(place?.className).toContain("flex");
    expect(screen.getByText("project switcher").className).toContain(
      "max-md:hidden",
    );
  });

  it("keeps the project switcher at every width without a place", () => {
    renderLayout();
    expect(screen.getByText("project switcher").className).toBe("");
  });
});

describe("ProjectLayout for a project the caller can't open", () => {
  it.each([404, 403])("shows only the not-found page on %s", (status) => {
    projectQuery.current = {
      data: undefined,
      error: new HttpError(status, "Project not found"),
    };
    renderLayout();
    expect(screen.getByText("not found")).toBeInTheDocument();
    expect(screen.queryByTestId("tabs")).toBeNull();
    expect(screen.queryByText("project switcher")).toBeNull();
    expect(screen.queryByText("body")).toBeNull();
  });

  it("keeps the project chrome while the project loads or after other errors", () => {
    projectQuery.current = { data: undefined, error: new HttpError(500, "") };
    renderLayout();
    expect(screen.getByTestId("tabs")).toBeInTheDocument();
    expect(screen.getByText("project switcher")).toBeInTheDocument();
    expect(screen.getByText("body")).toBeInTheDocument();
  });
});
