import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import useOpenTaskStore from "@/components/task/task-shortcuts/open-task-store";
import CommandPalette from "./index";
import { openCommandPalette } from "./palette-store";

type Handlers = Record<string, Record<string, () => void>>;
const m = vi.hoisted(() => ({
  pathname: "/dashboard/workspace/w1",
  navigate: vi.fn(),
  singleShortcuts: {} as Record<string, () => void>,
  modifierShortcuts: {} as Handlers,
  sequentialShortcuts: {} as Handlers,
  openView: vi.fn(),
  searchQueries: [] as Array<{ q: string; type?: string }>,
  setWeekStart: vi.fn(),
  lockPage: vi.fn(),
  openAsk: vi.fn(),
  openBuild: vi.fn(),
  modules: new Set(["quality"]) as ReadonlySet<string>,
  canCreate: true,
  noReads: false,
}));

vi.mock("../settings/use-settings-commands", () => ({
  // The real hook searches the settings catalogue (tested on its own); here
  // a typed word finds one page.
  useSettingsCommands: (term: string) =>
    term.toLowerCase().startsWith("pap")
      ? [
          {
            value: "settings-page:workspace:general",
            label: "General",
            hint: "Workspace",
            onRun: () =>
              m.navigate({ to: "/dashboard/settings/workspace/general" }),
          },
        ]
      : [],
}));
vi.mock("./use-view-commands", () => ({
  useViewCommands: () => ({
    label: "Views",
    items: [{ value: "view:v1", label: "Sprint board", onRun: m.openView }],
    dialog: null,
  }),
}));

vi.mock("../page/use-page-commands", () => ({
  usePageCommands: () => [],
}));

vi.mock("../whiteboard/use-whiteboard-commands", () => ({
  useWhiteboardCommands: () => [],
}));

vi.mock("../ai/ask/use-ask-commands", () => ({
  useAskCommands: ({ term }: { term: string }) => ({
    items: [{ value: "ask-ai", label: "Ask AI…", onRun: m.openAsk }],
    askItems: term
      ? [
          {
            value: `ask-ai:${term}`,
            label: `Ask AI: ${term}`,
            onRun: m.openAsk,
          },
        ]
      : [],
  }),
}));

vi.mock("../ai-build/use-build-with-ai-command", () => ({
  useBuildWithAiCommand: (projectId: string | undefined) => ({
    items: [
      {
        value: "build-with-ai",
        label: "Build with AI…",
        onRun: () => m.openBuild(projectId),
      },
    ],
    dialog: null,
  }),
}));

vi.mock("./use-preference-commands", () => ({
  usePreferenceCommands: () => [
    {
      value: "preference-week-start",
      label: "First day of week",
      hint: "Sunday",
      onRun: () => {},
      submenu: () => ({
        label: "First day of week",
        items: [
          { value: "week-start:0", label: "Sunday", onRun: () => {} },
          {
            value: "week-start:1",
            label: "Monday",
            onRun: () => m.setWeekStart(1),
          },
        ],
      }),
    },
  ],
}));

vi.mock("../feedback/use-feedback-command", () => ({
  useFeedbackCommand: () => [],
}));

vi.mock("./entity-commands", async () => {
  const { useEffect } = await import("react");
  return {
    EntityCommandsSource: ({
      onGroup,
    }: {
      onGroup: (group: unknown) => void;
    }) => {
      useEffect(() => {
        onGroup({
          value: "this-page",
          label: "Roadmap notes",
          items: [{ value: "page:lock", label: "Lock", onRun: m.lockPage }],
        });
      }, [onGroup]);
      return null;
    },
  };
});

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  useLocation: () => ({ pathname: m.pathname }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
  }),
}));
vi.mock("@/hooks/use-keyboard-shortcuts", () => ({
  useRegisterShortcuts: (options: {
    shortcuts?: Record<string, () => void>;
    modifierShortcuts?: Handlers;
    sequentialShortcuts?: Handlers;
  }) => {
    m.singleShortcuts = options.shortcuts ?? {};
    m.modifierShortcuts = options.modifierShortcuts ?? {};
    m.sequentialShortcuts = options.sequentialShortcuts ?? {};
  },
  getModifierKeyText: () => "Ctrl",
}));
vi.mock("@/hooks/use-navigable-modules", () => ({
  useNavigableModules: () => m.modules,
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "w1" } }),
}));
vi.mock("@/hooks/queries/config/use-get-config", () => ({
  default: () => ({ data: {} }),
}));
vi.mock("@/hooks/use-project-features", () => ({
  useProjectFeatures: () => ({ isEnabled: () => false }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canCreateIntake: () => false,
    canReadAnalytics: () => true,
    canCreateProjects: () => m.canCreate,
    canCreateTasks: () => m.canCreate,
    cannotReadProjects: () => m.noReads,
    cannotReadTasks: () => m.noReads,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
}));
vi.mock("@/store/user-preferences", () => ({
  useUserPreferencesStore: () => ({ setTheme: vi.fn() }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({
    data: [{ id: "p1", name: "Website relaunch", slug: "WEB", icon: null }],
  }),
}));
vi.mock("@/hooks/queries/recent-visit/use-get-recent-visits", () => ({
  default: () => ({ data: [] }),
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({
    useGetActiveWorkspaceUsers: (workspaceId: string) => ({
      data: workspaceId
        ? {
            members: [
              {
                id: "m1",
                user: { name: "Ana Ruiz", email: "ana@example.com" },
              },
              {
                id: "m2",
                user: { name: "Ravi Iyer", email: "ravi@example.com" },
              },
            ],
          }
        : undefined,
    }),
  }),
);
vi.mock("@/hooks/queries/search/use-global-search", () => ({
  default: ({ q, type }: { q: string; type?: string }) => {
    m.searchQueries.push({ q, type });
    return {
      data:
        q && q !== "zzz"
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
                {
                  id: "c9",
                  title: "Login sprint",
                  type: "cycle",
                  projectId: "p1",
                  projectName: "Website relaunch",
                },
              ],
            }
          : undefined,
    };
  },
}));
vi.mock("@/components/search-command-menu", () => ({
  default: ({ open }: { open: boolean }) =>
    // biome-ignore lint/a11y/noAutofocus: as the real search field does
    open ? <input aria-label="global search" autoFocus /> : null,
}));
vi.mock("@/components/shared/modals/create-task-modal", () => ({
  default: () => null,
}));
vi.mock("@/components/shared/modals/create-workspace-modal", () => ({
  default: () => null,
}));
vi.mock("@/components/intake/create-intake-dialog", () => ({
  default: () => null,
}));
vi.mock("../shared/modals/create-project-modal", () => ({
  default: () => null,
}));

afterEach(() => {
  cleanup();
  m.navigate.mockClear();
  m.searchQueries = [];
  m.pathname = "/dashboard/workspace/w1";
  m.canCreate = true;
  m.noReads = false;
  useOpenTaskStore.setState({ taskId: null, title: null, commands: [] });
});

function openPalette() {
  act(() => {
    for (const group of Object.values(m.modifierShortcuts)) {
      for (const open of Object.values(group)) open();
    }
  });
}

function typeQuery(value: string) {
  const input = screen.getByPlaceholderText(
    "navigation:commandPalette.inputPlaceholder",
  );
  fireEvent.change(input, { target: { value } });
}

describe("CommandPalette", () => {
  it("goes to a module that is on, and lists no module that is off", () => {
    render(<CommandPalette />);
    openPalette();
    const options = screen.getAllByRole("option", {
      name: "navigation:commandPalette.goToModule",
    });
    // Quality only: Maintenance and Costing are off.
    expect(options).toHaveLength(1);
    fireEvent.click(options[0] as HTMLElement);
    expect(m.navigate).toHaveBeenCalledWith({
      href: "/dashboard/workspace/w1/quality",
    });
  });

  it("runs a typed shortcut only when nothing follows it, so lower-case codes stay a search", () => {
    vi.useFakeTimers();
    try {
      render(<CommandPalette />);
      openPalette();
      const input = screen.getByPlaceholderText(
        "navigation:commandPalette.inputPlaceholder",
      );
      const type = (text: string) => {
        for (const key of text) {
          const value = `${(input as HTMLInputElement).value}${key}`;
          fireEvent.keyDown(input, { key });
          fireEvent.change(input, { target: { value } });
        }
      };

      // "ga" would go to All tasks; "ga-0001" is a gauge code.
      type("ga-0001");
      act(() => vi.advanceTimersByTime(1000));
      expect(m.navigate).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: "" } });
      type("gh");
      expect(m.navigate).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1000));
      expect(m.navigate).toHaveBeenCalledWith({
        to: "/dashboard/workspace/$workspaceId",
        params: { workspaceId: "w1" },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("registers the g sequences for workspace pages, without opening the palette", () => {
    render(<CommandPalette />);
    const go = m.sequentialShortcuts.g ?? {};
    for (const key of ["h", "a", "y", "s"]) go[key]?.();
    expect(m.navigate.mock.calls.map(([call]) => call)).toEqual([
      {
        to: "/dashboard/workspace/$workspaceId",
        params: { workspaceId: "w1" },
      },
      {
        to: "/dashboard/workspace/$workspaceId/views/$viewId",
        params: { workspaceId: "w1", viewId: "all" },
      },
      {
        to: "/dashboard/workspace/$workspaceId/my-work",
        params: { workspaceId: "w1" },
      },
      {
        to: "/dashboard/workspace/$workspaceId/stickies",
        params: { workspaceId: "w1" },
      },
    ]);
  });

  it("offers Ask AI, and asks AI about the typed text", async () => {
    render(<CommandPalette />);
    openPalette();
    expect(screen.getByRole("option", { name: "Ask AI…" })).toBeTruthy();

    typeQuery("why did we drop sso");
    fireEvent.click(
      await screen.findByRole("option", {
        name: "Ask AI: why did we drop sso",
      }),
    );
    await waitFor(() => expect(m.openAsk).toHaveBeenCalled());
  });

  it("offers Build with AI among the actions", async () => {
    render(<CommandPalette />);
    openPalette();
    fireEvent.click(screen.getByRole("option", { name: "Build with AI…" }));
    await waitFor(() => expect(m.openBuild).toHaveBeenCalled());
  });

  it("opens the workspace members page from the Members command", () => {
    render(<CommandPalette />);
    act(() => {
      for (const group of Object.values(m.modifierShortcuts)) {
        for (const open of Object.values(group)) open();
      }
    });

    fireEvent.click(screen.getByRole("option", { name: "Members" }));

    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId/members",
      params: { workspaceId: "w1" },
    });
  });

  it("opens workspace analytics for people who can read it", () => {
    render(<CommandPalette />);
    act(() => {
      for (const group of Object.values(m.modifierShortcuts)) {
        for (const open of Object.values(group)) open();
      }
    });

    fireEvent.click(
      screen.getByRole("option", {
        name: "navigation:commandPalette.goToAnalytics",
      }),
    );

    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId/analytics",
      params: { workspaceId: "w1" },
    });
  });

  it("lists saved views in their own group and opens one", () => {
    render(<CommandPalette />);
    act(() => {
      for (const group of Object.values(m.modifierShortcuts)) {
        for (const open of Object.values(group)) open();
      }
    });

    expect(screen.getByText("Views")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Sprint board" }));
    expect(m.openView).toHaveBeenCalledTimes(1);
  });

  it("finds settings pages by their search words, and opens one", () => {
    render(<CommandPalette />);
    openPalette();
    expect(screen.queryByText("settings:hub.palette.group")).toBeNull();
    typeQuery("paper");
    expect(screen.getByText("settings:hub.palette.group")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /General/ }));
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/settings/workspace/general",
    });
  });

  it("opens the settings overview from Settings", () => {
    render(<CommandPalette />);
    openPalette();
    const [settings] = screen.getAllByRole("option", {
      name: /navigation:shell\.settings/,
    });
    fireEvent.click(settings as HTMLElement);
    expect(m.navigate).toHaveBeenCalledWith({ to: "/dashboard/settings" });
  });

  it("narrows to actions with the > prefix", () => {
    render(<CommandPalette />);
    openPalette();
    typeQuery(">create");

    expect(
      screen.getByRole("option", {
        name: /navigation:commandPalette.createTask/,
      }),
    ).toBeInTheDocument();
    // Places are not actions.
    expect(screen.queryByRole("option", { name: "Members" })).toBeNull();
  });

  it("offers no list a role can't read", () => {
    const listed = (name: RegExp) => screen.queryByRole("option", { name });
    render(<CommandPalette />);
    openPalette();
    typeQuery("/all");
    expect(listed(/navigation:sidebar.allTasks/)).toBeTruthy();
    cleanup();

    m.noReads = true;
    render(<CommandPalette />);
    openPalette();
    typeQuery("/all");
    expect(listed(/navigation:sidebar.allTasks/)).toBeNull();
  });

  it("offers no create commands to people who may not create", () => {
    m.canCreate = false;
    render(<CommandPalette />);
    openPalette();
    typeQuery(">create");

    expect(
      screen.queryByRole("option", {
        name: /navigation:commandPalette.createTask/,
      }),
    ).toBeNull();
    expect(
      screen.queryByRole("option", {
        name: /navigation:commandPalette.createProject/,
      }),
    ).toBeNull();
  });

  it("jumps to places and projects with the / prefix", () => {
    render(<CommandPalette />);
    openPalette();
    typeQuery("/web");

    fireEvent.click(screen.getByRole("option", { name: /Website relaunch/ }));
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId/project/$projectId/board",
      params: { workspaceId: "w1", projectId: "p1" },
    });
  });

  it("finds people with the @ prefix", () => {
    render(<CommandPalette />);
    openPalette();
    typeQuery("@ravi");

    expect(
      screen.getByRole("option", { name: /Ravi Iyer/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Ana Ruiz/ })).toBeNull();
  });

  it("offers the whole workspace when the project has no match", () => {
    m.pathname = "/dashboard/workspace/w1/project/p1/board";
    render(<CommandPalette />);
    openPalette();
    typeQuery("#zzz");
    fireEvent.click(
      screen.getByRole("button", {
        name: "navigation:commandPalette.searchWorkspace",
      }),
    );
    expect(
      screen.getByText("navigation:commandPalette.empty"),
    ).toBeInTheDocument();
  });

  it("searches tasks only with the # prefix and opens one", () => {
    render(<CommandPalette />);
    openPalette();
    typeQuery("#WEB-2");

    expect(m.searchQueries.at(-1)).toEqual({ q: "WEB-2", type: "tasks" });
    fireEvent.click(
      screen.getByRole("option", { name: /Fix login redirect loop/ }),
    );
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId",
      params: { workspaceId: "w1", projectId: "p1", taskId: "t2" },
    });
  });

  it("opens from the shell's command field, pre-filled", () => {
    render(<CommandPalette />);
    act(() => openCommandPalette("#"));

    expect(
      screen.getByPlaceholderText(
        "navigation:commandPalette.placeholders.tasks",
      ),
    ).toHaveValue("#");
  });

  it("gives focus back to the command field it opened from", async () => {
    const field = document.createElement("button");
    document.body.append(field);
    render(<CommandPalette />);
    field.focus();
    act(() => openCommandPalette());
    const input = screen.getByPlaceholderText(
      "navigation:commandPalette.inputPlaceholder",
    );
    await waitFor(() => expect(input).toHaveFocus());

    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() =>
      expect(
        document.querySelector("[data-slot='command-dialog-popup']"),
      ).toBeNull(),
    );
    await waitFor(() => expect(field).toHaveFocus());
    field.remove();
  });

  it("leaves the focus in a dialog a command opened", async () => {
    const field = document.createElement("button");
    document.body.append(field);
    render(<CommandPalette />);
    field.focus();
    act(() => openCommandPalette());
    fireEvent.click(
      screen.getByRole("option", { name: /^navigation:commandPalette.search/ }),
    );

    await waitFor(() =>
      expect(
        document.querySelector("[data-slot='command-dialog-popup']"),
      ).toBeNull(),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByLabelText("global search")).toHaveFocus();
    field.remove();
  });

  // Sending "?" on from a shortcut made the shortcut fire again, for ever: the
  // shortcut list reopened as soon as it closed.
  it("leaves ? to the shortcut list", () => {
    render(<CommandPalette />);
    expect(m.singleShortcuts).not.toHaveProperty(["?"]);
  });

  it("stays as it was with no task open", () => {
    render(<CommandPalette />);
    openPalette();

    expect(screen.queryByText("tasks:commands.group")).toBeNull();
    expect(screen.queryByRole("option", { name: /Copy title/ })).toBeNull();
  });

  it("puts the open task's commands first", () => {
    const copyTitle = vi.fn();
    useOpenTaskStore.setState({
      taskId: "t1",
      title: "WEB-1 Fix login",
      commands: [
        { id: "copyTitle", label: "Copy title", run: copyTitle },
        {
          id: "estimate",
          label: "Change estimate",
          picker: true,
          // Its picker is not on screen (feature off or no system).
          isAvailable: () => false,
          run: vi.fn(),
        },
      ],
    });
    render(<CommandPalette />);
    openPalette();

    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Copy title");
    expect(screen.getByText("tasks:commands.group")).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /Change estimate/ }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("option", { name: /Copy title/ }));
    expect(copyTitle).toHaveBeenCalledTimes(1);
  });

  it("filters the open task's commands with the rest", () => {
    useOpenTaskStore.setState({
      taskId: "t1",
      title: "WEB-1 Fix login",
      commands: [
        { id: "copyTitle", label: "Copy title", run: vi.fn() },
        { id: "copyLink", label: "Copy link", run: vi.fn() },
      ],
    });
    render(<CommandPalette />);
    openPalette();
    typeQuery(">link");

    expect(
      screen.getByRole("option", { name: /Copy link/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Copy title/ })).toBeNull();
  });

  it("opens a picker only once the palette is gone, keeping its focus", async () => {
    // A slow close (a busy page): the palette stays mounted for 200 ms.
    const slowClose = () => [
      { finished: new Promise<void>((resolve) => setTimeout(resolve, 200)) },
    ];
    Object.defineProperty(HTMLElement.prototype, "getAnimations", {
      value: slowClose,
      configurable: true,
    });
    const picker = document.createElement("button");
    const before = document.createElement("button");
    document.body.append(before, picker);
    let paletteGoneAtRun = false;
    const openStatus = vi.fn(() => {
      paletteGoneAtRun =
        document.querySelector("[data-slot='command-dialog-popup']") === null;
      picker.focus();
    });
    useOpenTaskStore.setState({
      taskId: "t1",
      title: "WEB-1 Fix login",
      commands: [
        { id: "status", label: "Change status", picker: true, run: openStatus },
      ],
    });
    render(<CommandPalette />);
    before.focus();
    openPalette();

    fireEvent.click(screen.getByRole("option", { name: /Change status/ }));
    expect(openStatus).not.toHaveBeenCalled();

    await waitFor(() => expect(openStatus).toHaveBeenCalledTimes(1), {
      timeout: 2000,
    });
    expect(paletteGoneAtRun).toBe(true);
    // The palette's focus return must not pull focus off the picker.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(picker);
    before.remove();
    picker.remove();
    Reflect.deleteProperty(HTMLElement.prototype, "getAnimations");
  });

  it("opens a preference list in place and runs a choice", () => {
    render(<CommandPalette />);
    openPalette();

    fireEvent.click(screen.getByRole("option", { name: /First day of week/ }));
    expect(
      screen.getByPlaceholderText("First day of week"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Members" })).toBeNull();

    fireEvent.click(screen.getByRole("option", { name: "Monday" }));
    expect(m.setWeekStart).toHaveBeenCalledWith(1);
  });

  it("goes back from a preference list with Backspace in an empty field", () => {
    render(<CommandPalette />);
    openPalette();

    fireEvent.click(screen.getByRole("option", { name: /First day of week/ }));
    fireEvent.keyDown(document, { key: "Backspace" });
    expect(screen.getByRole("option", { name: "Members" })).toBeInTheDocument();
  });

  it("lists the open page's commands first", () => {
    render(<CommandPalette />);
    openPalette();

    expect(screen.getByText("Roadmap notes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Lock" }));
    expect(m.lockPage).toHaveBeenCalledTimes(1);
  });

  it("opens cycles found by search", () => {
    render(<CommandPalette />);
    openPalette();
    typeQuery("login");

    fireEvent.click(screen.getByRole("option", { name: /Login sprint/ }));
    expect(m.navigate).toHaveBeenCalledWith({
      href: "/dashboard/workspace/w1/project/p1/cycles/c9",
    });
  });
});
