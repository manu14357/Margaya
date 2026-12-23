import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setHints, useHintsStore } from "@/components/tips/hints-store";
import {
  DEFAULT_USER_PREFERENCES,
  useUserPreferencesStore,
} from "@/store/user-preferences";
import { ModuleIntroCard } from "./module-intro-card";

const m = vi.hoisted(() => ({
  canManage: false,
  setup: undefined as unknown,
  permissions: { quality_issue: ["read"] } as Record<string, string[]>,
  setupEnabled: [] as boolean[],
  load: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canManageWorkspace: () => m.canManage,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/module-help/use-module-setup", () => ({
  useModuleSetup: (_workspaceId: string, _module: string, enabled: boolean) => {
    m.setupEnabled.push(enabled);
    return { data: enabled ? m.setup : undefined };
  },
}));
vi.mock("@/hooks/queries/workspace/use-my-workspace-permissions", () => ({
  useMyWorkspacePermissions: () => ({ data: { permissions: m.permissions } }),
}));
vi.mock("@/hooks/mutations/module-help/use-module-sample-data", () => ({
  useLoadModuleSampleData: () => ({ mutate: m.load, isPending: false }),
  useRemoveModuleSampleData: () => ({ mutate: m.remove, isPending: false }),
}));
vi.mock("./glossary-dialog", () => ({
  GlossaryDialog: ({ open }: { open: boolean }) =>
    open ? <div>glossary open</div> : null,
}));

function setup(
  steps: [string, boolean][],
  sample = { available: true, loaded: false, recordCount: 0 },
) {
  m.setup = {
    appKey: "quality",
    steps: steps.map(([key, done]) => ({ key, done })),
    sampleData: { ...sample, loadedAt: null },
  };
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  m.canManage = false;
  m.permissions = { quality_issue: ["read"] };
  m.setupEnabled = [];
  useUserPreferencesStore.setState({ ...DEFAULT_USER_PREFERENCES });
  useHintsStore.setState({ on: [], current: "u1:quality.issues" });
  setup([
    ["issueType", true],
    ["firstIssue", false],
    ["firstGauge", false],
  ]);
});

describe("ModuleIntroCard with the bulb off", () => {
  const untouched = () =>
    setup([
      ["issueType", false],
      ["firstIssue", false],
    ]);

  it("shows nothing, and asks for nothing, to people who can't set it up", () => {
    untouched();
    const { container } = render(
      <ModuleIntroCard module="quality" workspaceId="w1" />,
    );
    expect(container.innerHTML).toBe("");
    expect(m.setupEnabled.every((enabled) => !enabled)).toBe(true);
  });

  it("gives the admin of an untouched module the steps and sample data", () => {
    untouched();
    m.canManage = true;
    render(<ModuleIntroCard module="quality" workspaceId="w1" />);
    expect(screen.getByText("moduleIntro:start.text")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "setupChecklist:sampleData.load" }),
    );
    expect(m.load).toHaveBeenCalledWith("en-US", expect.any(Object));

    fireEvent.click(
      screen.getByRole("button", { name: "moduleIntro:start.steps" }),
    );
    expect(useHintsStore.getState().on).toEqual(["u1:quality.issues"]);
    expect(
      screen.getByRole("heading", {
        name: "moduleIntro:modules.quality.title",
      }),
    ).toBeInTheDocument();
  });

  it("says nothing once a step is done", () => {
    m.canManage = true;
    const { container } = render(
      <ModuleIntroCard module="quality" workspaceId="w1" />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("hides once dismissed, and remembers it in the preferences", () => {
    untouched();
    m.canManage = true;
    const { container } = render(
      <ModuleIntroCard module="quality" workspaceId="w1" />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "moduleIntro:dismiss" }),
    );
    expect(useUserPreferencesStore.getState().dismissedModuleIntros).toEqual([
      "quality",
    ]);
    expect(container.innerHTML).toBe("");
  });
});

describe("ModuleIntroCard with the bulb lit", () => {
  beforeEach(() => setHints(true));

  // A technician opens Quality for its Gauges tab only: the checklist route
  // needs quality_issue:read, so asking for it would only answer 403.
  it("does not ask for the checklist without the module's read permission", () => {
    m.permissions = { gauge: ["read", "calibrate"] };
    render(<ModuleIntroCard module="quality" workspaceId="w1" />);
    expect(m.setupEnabled.every((enabled) => !enabled)).toBe(true);
    expect(screen.queryByText("moduleIntro:checklist")).toBeNull();
  });

  it("shows the checklist with progress, and opens a step's tab", () => {
    const onOpenTab = vi.fn();
    render(
      <ModuleIntroCard
        module="quality"
        workspaceId="w1"
        onOpenTab={onOpenTab}
      />,
    );
    expect(
      screen.getByRole("heading", {
        name: "moduleIntro:modules.quality.title",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText('moduleIntro:progress {"done":1,"total":3}'),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: /setupChecklist:steps\.quality\.firstGauge/,
      }),
    );
    expect(onOpenTab).toHaveBeenCalledWith("gauges");
  });

  it("does not link a step to a tab this person's role hides", () => {
    setup([
      ["issueType", false],
      ["firstIssue", false],
    ]);
    render(
      <ModuleIntroCard
        module="quality"
        workspaceId="w1"
        onOpenTab={vi.fn()}
        tabs={["issues"]}
      />,
    );
    // Settings is not one of this person's tabs: the step is plain text.
    expect(
      screen.queryByRole("button", {
        name: /setupChecklist:steps\.quality\.issueType/,
      }),
    ).toBeNull();
    expect(
      screen.getByText("setupChecklist:steps.quality.issueType"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: /setupChecklist:steps\.quality\.firstIssue/,
      }),
    ).toBeTruthy();
  });

  it("shows even to someone who hid the old intro card", () => {
    useUserPreferencesStore.setState({ dismissedModuleIntros: ["quality"] });
    render(<ModuleIntroCard module="quality" workspaceId="w1" />);
    expect(screen.getAllByRole("heading").length).toBeGreaterThan(0);
  });

  it("drops the steps once every one is done", () => {
    setup([
      ["issueType", true],
      ["firstIssue", true],
    ]);
    render(<ModuleIntroCard module="quality" workspaceId="w1" />);
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(
      screen.getByText('moduleIntro:progress {"done":2,"total":2}'),
    ).toBeInTheDocument();
  });

  it("offers sample data to admins only, and asks before removing it", () => {
    render(<ModuleIntroCard module="quality" workspaceId="w1" />);
    expect(
      screen.queryByRole("button", { name: "setupChecklist:sampleData.load" }),
    ).toBeNull();
    cleanup();

    m.canManage = true;
    render(<ModuleIntroCard module="quality" workspaceId="w1" />);
    fireEvent.click(
      screen.getByRole("button", { name: "setupChecklist:sampleData.load" }),
    );
    expect(m.load).toHaveBeenCalledWith("en-US", expect.any(Object));
    cleanup();

    setup([["issueType", true]], {
      available: true,
      loaded: true,
      recordCount: 2,
    });
    render(<ModuleIntroCard module="quality" workspaceId="w1" />);
    fireEvent.click(
      screen.getByRole("button", { name: "setupChecklist:sampleData.remove" }),
    );
    expect(m.remove).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "setupChecklist:sampleData.removeConfirm",
      }),
    );
    expect(m.remove).toHaveBeenCalled();
  });

  it("opens the glossary", () => {
    render(<ModuleIntroCard module="quality" workspaceId="w1" />);
    fireEvent.click(
      screen.getByRole("button", { name: "moduleIntro:glossary" }),
    );
    expect(screen.getByText("glossary open")).toBeTruthy();
  });
  it("gates the Planning and Training cards on their own read rights", () => {
    m.permissions = { item: ["read"] };
    setup([
      ["firstCourse", false],
      ["firstAssignment", false],
    ]);
    render(<ModuleIntroCard module="training" workspaceId="w1" />);
    expect(m.setupEnabled.every((enabled) => !enabled)).toBe(true);
    cleanup();

    m.permissions = { training: ["read"] };
    m.setupEnabled = [];
    const onOpenTab = vi.fn();
    render(
      <ModuleIntroCard
        module="training"
        workspaceId="w1"
        tabs={["my", "courses"]}
        onOpenTab={onOpenTab}
      />,
    );
    expect(m.setupEnabled.at(-1)).toBe(true);
    fireEvent.click(
      screen.getByRole("button", {
        name: /setupChecklist:steps\.training\.firstCourse/,
      }),
    );
    expect(onOpenTab).toHaveBeenCalledWith("courses");
    cleanup();

    m.permissions = { item: ["read"] };
    m.setupEnabled = [];
    render(<ModuleIntroCard module="planning" workspaceId="w1" />);
    expect(m.setupEnabled.every((enabled) => !enabled)).toBe(true);
  });

  // The Configurator is a page under Items: it follows Items' read right.
  it("gates the Configurator card on the Items read right", () => {
    m.permissions = { configurator: ["read"] };
    setup([
      ["firstFamily", false],
      ["materialProperty", true],
      ["substance", false],
    ]);
    render(<ModuleIntroCard module="configurator" workspaceId="w1" />);
    expect(m.setupEnabled.every((enabled) => !enabled)).toBe(true);
    cleanup();

    m.permissions = { item: ["read"] };
    m.setupEnabled = [];
    const onOpenTab = vi.fn();
    render(
      <ModuleIntroCard
        module="configurator"
        workspaceId="w1"
        tabs={["families", "materials", "substances"]}
        onOpenTab={onOpenTab}
      />,
    );
    expect(
      screen.getByRole("heading", {
        name: "moduleIntro:modules.configurator.title",
      }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: /setupChecklist:steps\.configurator\.substance/,
      }),
    );
    expect(onOpenTab).toHaveBeenCalledWith("substances");
  });
});
