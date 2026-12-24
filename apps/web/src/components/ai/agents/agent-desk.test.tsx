import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentDesk from "./agent-desk";

const m = vi.hoisted(() => ({
  navigate: vi.fn(),
  runs: [] as unknown[],
  run: null as unknown,
  undo: vi.fn(),
  decide: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: vi.fn() },
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>,
}));
vi.mock("@/components/common/layout", () => {
  const Pass = ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  );
  return {
    default: Object.assign(Pass, { TopBar: () => null, Content: Pass }),
  };
});
vi.mock("@/components/my-work/my-work-tabs", () => ({
  MyWorkTabs: () => null,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/ai/ai-markdown", () => ({
  default: ({ text }: { text: string }) => <p>{text}</p>,
}));
vi.mock("./run-reply", () => ({
  FollowUpBox: () => null,
  NeedsInputPanel: () => null,
}));
vi.mock("./approval-card", () => ({ ApprovalCard: () => null }));
vi.mock("./change-preview", () => ({ ChangePreview: () => null }));
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => ({ canUse: true, canManage: true, available: true }),
}));
vi.mock("@/hooks/queries/ai/use-agents", () => ({
  useAgents: () => ({ data: [] }),
  useAgentRuns: () => ({ data: m.runs, isPending: false, isError: false }),
  useAgentRun: () => ({ data: m.run, isLoading: false }),
  useAgentApprovals: () => ({ data: [] }),
}));
vi.mock("@/hooks/mutations/ai/use-agent-mutations", () => ({
  useCancelAgentRun: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUndoAgentChange: () => ({ mutateAsync: m.undo, isPending: false }),
  useDecideAgentApproval: () => ({ mutateAsync: m.decide, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const RUN = {
  id: "run-1",
  agent: { id: "a1", userId: "u9", name: "Triage" },
  principal: { id: "me", name: "Me" },
  task: { id: "t1", projectId: "p1", key: "WEB-7", title: "Fix login" },
  project: { id: "p1", name: "Website", slug: "WEB" },
  trigger: "manual",
  followUpOf: null,
  status: "succeeded",
  question: null,
  request: null,
  error: null,
  outputSummary: "Raised the priority.",
  tokenIn: 10,
  tokenOut: 5,
  costMicros: 0,
  toolCalls: 1,
  pendingApprovals: 0,
  appliedChanges: 1,
  createdAt: "2026-12-24T10:00:00.000Z",
  startedAt: "2026-12-24T10:00:00.000Z",
  finishedAt: "2026-12-24T10:00:03.000Z",
};
const step = (patch: Record<string, unknown>) => ({
  id: "s1",
  seq: 1,
  kind: "tool",
  toolName: "update_task",
  status: "applied",
  reason: null,
  change: { op: "update_task" },
  otherProject: null,
  text: null,
  links: { taskUrl: null, createdUrl: null },
  tokenIn: 0,
  tokenOut: 0,
  canUndo: false,
  approval: null,
  ...patch,
});

/** jsdom has no viewport: the two breakpoint classes as CSS at one width. */
function atWidth(width: number) {
  const style = document.createElement("style");
  style.dataset.width = String(width);
  style.textContent =
    width < 1024
      ? ".max-lg\\:hidden { display: none; }"
      : ".lg\\:hidden { display: none; }";
  document.head.append(style);
}

const desk = (runId?: string) =>
  render(<AgentDesk workspaceId="w1" runId={runId} />);
const row = () => screen.getByRole("button", { name: /WEB-7/, hidden: true });
const back = () =>
  screen.queryByRole("button", { name: "ai:agents.desk.backToRuns" });

beforeEach(() => {
  m.navigate.mockReset();
  m.undo.mockReset().mockResolvedValue({});
  m.decide.mockReset().mockResolvedValue({});
  m.runs = [RUN];
  m.run = { ...RUN, steps: [step({ canUndo: true })] };
});
afterEach(() => {
  cleanup();
  for (const style of document.querySelectorAll("style[data-width]")) {
    style.remove();
  }
});

describe("Agent Desk", () => {
  for (const width of [390, 820]) {
    it(`shows the list or the run at ${width} px, never one over the other`, () => {
      atWidth(width);
      const list = desk();
      expect(row()).toBeVisible();
      expect(screen.getByText("ai:agents.desk.selectRun")).not.toBeVisible();
      list.unmount();

      desk("run-1");
      expect(row()).not.toBeVisible();
      expect(screen.getByText("Raised the priority.")).toBeVisible();
      fireEvent.click(back() as HTMLElement);
      const search = m.navigate.mock.lastCall?.[0]?.search;
      expect(search({ runId: "run-1", status: "failed" })).toEqual({
        runId: undefined,
        status: "failed",
      });
    });
  }

  it("shows both side by side on a wide screen, without a way back", () => {
    atWidth(1440);
    desk("run-1");
    expect(row()).toBeVisible();
    expect(screen.getByText("Raised the priority.")).toBeVisible();
    expect(back()).toBeNull();
  });

  it("approves a waiting change and undoes an applied one", () => {
    atWidth(390);
    m.run = {
      ...RUN,
      status: "awaiting_approval",
      steps: [
        step({ canUndo: true }),
        step({
          id: "s2",
          seq: 2,
          status: "pending",
          approval: { id: "ap1", status: "pending", canDecide: true },
        }),
      ],
    };
    desk("run-1");
    fireEvent.click(
      screen.getByRole("button", { name: "ai:agents.change.undo" }),
    );
    expect(m.undo).toHaveBeenCalledWith({ workspaceId: "w1", stepId: "s1" });
    fireEvent.click(
      screen.getByRole("button", { name: "ai:agents.change.approve" }),
    );
    expect(m.decide).toHaveBeenCalledWith({
      workspaceId: "w1",
      approvalId: "ap1",
      decision: "approve",
    });
  });
});
