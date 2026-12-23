import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Instruction,
  InstructionStep,
} from "@/fetchers/production/instructions";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { InstructionSteps } from "./instruction-steps";
import { InstructionVersions } from "./instruction-versions";
import { InstructionsTab } from "./instructions-tab";
import TaskInstruction from "./task-instruction";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: ["production"] as string[],
  toast: { success: vi.fn(), error: vi.fn() },
  navigate: vi.fn(),
  api: {
    listInstructions: vi.fn(),
    getVersion: vi.fn(),
    orderSteps: vi.fn(),
    deleteStep: vi.fn(),
    compareVersions: vi.fn(),
    getAssignedInstruction: vi.fn(),
    startRun: vi.fn(),
  },
}));

vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => ({ available: false }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({
    children,
    className,
    to,
    params = {},
  }: {
    children?: ReactNode;
    className?: string;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a
      className={className}
      href={to.replace(/\$(\w+)/g, (_, key) => params[key] ?? "")}
    >
      {children}
    </a>
  ),
}));
vi.mock("react-i18next", () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key;
  return {
    useTranslation: () => ({
      t,
      i18n: { language: "en-US", resolvedLanguage: "en-US" },
    }),
    initReactI18next: { type: "3rdParty", init: vi.fn() },
  };
});
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy({}, { get: (_, key: string) => () => m.can[key] ?? false }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/activity/comment-editor", () => ({
  default: ({ value }: { value: string }) => <p>{value}</p>,
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/production/instructions", async (original) => ({
  ...(await original<typeof import("@/fetchers/production/instructions")>()),
  ...m.api,
}));

const K = "production:instructions.";
const WS = "ws1";

const step = (id: string, patch: Partial<InstructionStep> = {}) =>
  ({
    id,
    title: `Step ${id}`,
    content: "",
    media: [],
    videoUrl: null,
    checkKind: null,
    checkLabel: null,
    required: false,
    min: null,
    max: null,
    unit: null,
    options: [],
    ...patch,
  }) as InstructionStep;

function show(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.can = {
    canReadWorkInstructions: true,
    canManageWorkInstructions: true,
    canRunWorkInstructions: true,
    canUpdateTasks: true,
  };
  m.apps = ["production"];
});
afterEach(cleanup);

describe("the list", () => {
  const tab = () =>
    show(
      <InstructionsTab workspaceId={WS} search={{}} onSearchChange={vi.fn()} />,
    );

  it("links each one and tells its version", async () => {
    m.api.listInstructions.mockResolvedValue({
      nextCursor: null,
      instructions: [
        {
          id: "wi1",
          number: "WI-00001",
          name: "Fit the pump",
          status: "published",
          published: { version: 2, stepCount: 5 },
          draft: { version: 3, stepCount: 6 },
          item: null,
          updatedAt: "2026-12-11T08:00:00.000Z",
        },
      ],
    });
    tab();
    const row = await screen.findByRole("listitem");
    expect(within(row).getByRole("link")).toHaveAttribute(
      "href",
      "/dashboard/workspace/ws1/production/instructions/wi1",
    );
    expect(row).toHaveTextContent('versionShort {"version":2}');
    expect(row).toHaveTextContent('draftVersion {"version":3}');
  });

  it("offers a new one only to who may write them", async () => {
    m.api.listInstructions.mockResolvedValue({
      nextCursor: null,
      instructions: [],
    });
    m.can.canManageWorkInstructions = false;
    tab();
    await screen.findByText(`${K}emptyTitle`);
    expect(screen.queryByRole("button", { name: `${K}new` })).toBeNull();
  });
});

describe("the steps", () => {
  const steps = [
    step("1"),
    step("2", { checkKind: "number", min: "1", max: "5", unit: "mm" }),
  ];
  const list = (editable: boolean) => {
    m.api.getVersion.mockResolvedValue({ id: "v1", steps });
    show(
      <InstructionSteps
        workspaceId={WS}
        instructionId="wi1"
        versionId="v1"
        editable={editable}
      />,
    );
    return screen.findByText("Step 2");
  };

  it("moves a step of a draft", async () => {
    m.api.orderSteps.mockResolvedValue({ id: "v1", steps });
    await list(true);
    fireEvent.click(
      screen.getByRole("button", {
        name: `${K}steps.actionsFor {"title":"Step 2"}`,
      }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: `${K}steps.upAction` }),
    );
    await waitFor(() =>
      expect(m.api.orderSteps.mock.calls[0]?.[1]).toEqual(["2", "1"]),
    );
  });

  it("can't be changed in a version in use", async () => {
    await list(false);
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});

it("shows what differs between the two newest versions", async () => {
  const version = (number: number, status: string) => ({
    id: `v${number}`,
    version: number,
    status,
    note: null,
    stepCount: 2,
    publishedAt: "2026-12-11T08:00:00.000Z",
    publishedBy: "Ada",
    updatedAt: "2026-12-11T08:00:00.000Z",
  });
  m.api.compareVersions.mockResolvedValue({
    changes: [
      {
        change: "same",
        from: { id: "a", place: 1, title: "Read" },
        to: { id: "b", place: 1, title: "Read" },
        fields: [],
      },
      {
        change: "changed",
        from: { id: "c", place: 2, title: "Cut" },
        to: { id: "d", place: 2, title: "Saw" },
        fields: ["title"],
      },
    ],
  });
  show(
    <InstructionVersions
      workspaceId={WS}
      instruction={
        {
          id: "wi1",
          versions: [version(2, "published"), version(1, "replaced")],
        } as unknown as Instruction
      }
      canManage
      onOpen={vi.fn()}
      onStartFrom={null}
    />,
  );
  expect(await screen.findByText(/2\. Saw/)).toHaveTextContent("Cut");
  expect(screen.queryByText(/1\. Read/)).toBeNull();
  expect(m.api.compareVersions.mock.calls[0]?.[1]).toEqual({
    from: "v1",
    to: "v2",
  });
});

describe("the task's instruction", () => {
  const slot = () =>
    show(
      <TaskInstruction
        {...({
          task: { id: "t1" },
          layout: "stack",
          workspaceId: WS,
        } as unknown as TaskPropertySlotProps["sidebar"])}
      />,
    );
  const assigned = (patch = {}) => ({
    instruction: { id: "wi1", number: "WI-1", name: "Fit the pump" },
    version: { id: "v1", version: 1 },
    required: true,
    open: null,
    finished: null,
    ...patch,
  });

  it("asks nothing while Production is off", async () => {
    m.apps = [];
    const { container } = slot();
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
    expect(m.api.getAssignedInstruction).not.toHaveBeenCalled();
  });

  it("starts it and opens the player", async () => {
    m.api.getAssignedInstruction.mockResolvedValue(assigned());
    m.api.startRun.mockResolvedValue({ id: "run1" });
    slot();
    fireEvent.click(
      await screen.findByRole("button", { name: /Fit the pump/ }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: `${K}operation.open` }),
    );
    await waitFor(() =>
      expect(m.navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          params: { workspaceId: WS, runId: "run1" },
        }),
      ),
    );
  });

  it("lets a person without the right only look", async () => {
    m.can = { canReadWorkInstructions: true };
    m.api.getAssignedInstruction.mockResolvedValue(assigned());
    slot();
    fireEvent.click(
      await screen.findByRole("button", { name: /Fit the pump/ }),
    );
    await screen.findByRole("link", { name: /WI-1/ });
    expect(
      screen.queryByRole("button", { name: `${K}operation.open` }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: `${K}task.change` }),
    ).toBeNull();
  });
});
