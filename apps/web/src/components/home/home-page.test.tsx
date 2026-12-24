import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "./home-page";

const mocks = vi.hoisted(() => ({
  preferences: {} as {
    data?: { widgets: { key: string; enabled: boolean }[] };
    isLoading: boolean;
    isError?: boolean;
  },
  kind: "projects" as "projects" | "manufacturing" | "both",
  tasksOff: false,
  plantSummary: undefined as Record<string, unknown> | undefined,
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/common/header/top-bar", () => ({
  TopBar: ({ actions }: { actions?: ReactNode }) => <header>{actions}</header>,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ cannotReadTasks: () => mocks.tasksOff }),
}));
vi.mock("./home-focus", () => ({ default: () => null }));
vi.mock("@/hooks/queries/home/use-get-home-preferences", () => ({
  default: () => mocks.preferences,
}));
vi.mock("./home-greeting", () => ({ default: () => <h1>greeting</h1> }));
vi.mock("./get-started", () => ({ default: () => null }));
vi.mock("@/components/onboarding/sample-plant-notice", () => ({
  SamplePlantNotice: () => null,
}));
vi.mock("./due-today-section", () => ({
  default: () => <section>due-today</section>,
}));
vi.mock("./manage-widgets-dialog", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div role="dialog">manage dialog</div> : null,
}));
vi.mock("@/components/quick-link/quick-links-widget", () => ({
  default: () => <section>widget:quick-links</section>,
}));
vi.mock("./recents-widget", () => ({
  default: () => <section>widget:recents</section>,
}));
vi.mock("@/components/sticky/stickies-widget", () => ({
  default: () => <section>widget:stickies</section>,
}));
vi.mock("@/components/delivery/home-risks-widget", () => ({
  default: () => <section>widget:risks</section>,
}));
vi.mock("@/components/insight/my-brief-widget", () => ({
  default: () => <section>widget:my-brief</section>,
}));
vi.mock("./pinned-reports-widget", () => ({
  default: () => <section>widget:pinned-reports</section>,
}));
vi.mock("@/components/project-update/project-updates-widget", () => ({
  default: () => <section>widget:project-updates</section>,
}));
vi.mock("@/hooks/queries/home/use-plant-summary", () => ({
  default: ({ enabled }: { enabled: boolean }) => ({
    data: enabled ? mocks.plantSummary : undefined,
  }),
}));
vi.mock("./plant-widget", () => ({
  default: () => <section>widget:plant</section>,
}));
vi.mock("./plant-home-section", () => ({
  default: () => <section>plant-home</section>,
}));
vi.mock("@/hooks/use-workspace-kind", () => ({
  useWorkspaceKind: () => ({
    kind: mocks.kind,
    showsManufacturing: mocks.kind !== "projects",
    isLoading: false,
  }),
}));
vi.mock("@/components/task/task-details-sheet", () => ({
  default: ({ taskId }: { taskId?: string }) =>
    taskId ? <aside>sheet:{taskId}</aside> : null,
}));

function renderHome(props: { taskId?: string; projectId?: string } = {}) {
  return render(
    <HomePage
      workspaceId="ws-1"
      onOpenTask={vi.fn()}
      onCloseTask={vi.fn()}
      {...props}
    />,
  );
}

const widgetOrder = () =>
  screen.queryAllByText(/^widget:/).map((node) => node.textContent);

beforeEach(() => {
  mocks.preferences = { isLoading: false };
  mocks.kind = "projects";
  mocks.plantSummary = undefined;
});

afterEach(() => {
  cleanup();
});

describe("HomePage", () => {
  it("shows no plant widget in a projects workspace", () => {
    renderHome();
    expect(screen.queryByText("widget:plant")).toBeNull();
    expect(screen.queryByText("plant-home")).toBeNull();
  });

  it("adds the Plant widget to a both-type workspace's home", () => {
    mocks.kind = "both";
    renderHome();
    expect(widgetOrder().at(-1)).toBe("widget:plant");
    expect(screen.queryByText("plant-home")).toBeNull();
  });

  it("opens a manufacturing workspace on the plant dashboard", () => {
    mocks.kind = "manufacturing";
    renderHome();
    expect(screen.getByText("plant-home")).toBeInTheDocument();
    // The tiles sit at the top; the widget is not repeated below.
    expect(screen.queryByText("widget:plant")).toBeNull();
  });

  it("adds nothing for people who haven't pinned a report", () => {
    mocks.preferences = { isLoading: false };
    renderHome();
    expect(screen.queryByText("widget:pinned-reports")).toBeNull();
  });

  it("loads the pinned reports widget once it is on", async () => {
    mocks.preferences = {
      isLoading: false,
      data: {
        widgets: [
          { key: "pinned-reports", enabled: true },
          { key: "quick-links", enabled: false },
          { key: "recents", enabled: false },
          { key: "stickies", enabled: false },
          { key: "risks", enabled: false },
        ],
      },
    };
    renderHome();
    expect(
      await screen.findByText("widget:pinned-reports"),
    ).toBeInTheDocument();
  });

  it("renders the widgets in the saved order, skipping disabled ones", () => {
    mocks.preferences = {
      isLoading: false,
      data: {
        widgets: [
          { key: "stickies", enabled: true },
          { key: "quick-links", enabled: false },
          { key: "recents", enabled: true },
        ],
      },
    };
    renderHome();
    // Keys missing from a stored list are appended, on.
    expect(widgetOrder()).toEqual([
      "widget:stickies",
      "widget:recents",
      "widget:risks",
    ]);
  });

  it("shows the tasks due today before the widgets, even with every widget off", () => {
    mocks.preferences = { isLoading: false };
    const { unmount } = renderHome();
    const dueToday = screen.getByText("due-today");
    const firstWidget = screen.getByText("widget:quick-links");
    expect(
      dueToday.compareDocumentPosition(firstWidget) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    unmount();

    mocks.preferences = {
      isLoading: false,
      data: {
        widgets: [
          { key: "quick-links", enabled: false },
          { key: "recents", enabled: false },
          { key: "stickies", enabled: false },
          { key: "risks", enabled: false },
        ],
      },
    };
    renderHome();
    expect(screen.getByText("due-today")).toBeInTheDocument();
  });

  it("shows the empty state with Manage widgets when every widget is off", () => {
    mocks.preferences = {
      isLoading: false,
      data: {
        widgets: [
          { key: "quick-links", enabled: false },
          { key: "recents", enabled: false },
          { key: "stickies", enabled: false },
          { key: "risks", enabled: false },
        ],
      },
    };
    renderHome();
    expect(widgetOrder()).toEqual([]);
    expect(screen.getByText("home:empty.title")).toBeInTheDocument();

    const buttons = screen.getAllByRole("button", {
      name: "home:manageWidgets",
    });
    fireEvent.click(buttons[buttons.length - 1]);
    expect(screen.getByRole("dialog")).toHaveTextContent("manage dialog");
  });

  it("shows the empty state when only a Plant widget without tiles is left", () => {
    mocks.kind = "both";
    mocks.preferences = {
      isLoading: false,
      data: {
        widgets: [
          { key: "quick-links", enabled: false },
          { key: "recents", enabled: false },
          { key: "stickies", enabled: false },
          { key: "risks", enabled: false },
          { key: "plant", enabled: true },
        ],
      },
    };
    mocks.plantSummary = {};
    const { unmount } = renderHome();
    expect(screen.getByText("home:empty.title")).toBeInTheDocument();
    unmount();

    // With a plant app on, the widget is Home's content.
    mocks.plantSummary = { openNcrs: { count: 0 } };
    renderHome();
    expect(screen.queryByText("home:empty.title")).toBeNull();
    expect(widgetOrder()).toEqual(["widget:plant"]);
  });

  it("falls back to the default widgets when preferences fail to load", () => {
    mocks.preferences = { isLoading: false, isError: true };
    renderHome();
    expect(widgetOrder()).toEqual([
      "widget:quick-links",
      "widget:recents",
      "widget:stickies",
      "widget:risks",
    ]);
  });

  it("shows My brief only once the person turned it on", () => {
    mocks.preferences = {
      isLoading: false,
      data: { widgets: [{ key: "my-brief", enabled: true }] },
    };
    renderHome();
    expect(widgetOrder()[0]).toBe("widget:my-brief");
  });

  it("opens the task sheet only when both search params are set", async () => {
    const { unmount } = renderHome({ taskId: "t-1" });
    expect(screen.queryByText("sheet:t-1")).toBeNull();
    unmount();

    renderHome({ taskId: "t-1", projectId: "p-1" });
    // The sheet loads on demand.
    expect(await screen.findByText("sheet:t-1")).toBeInTheDocument();
  });
});
