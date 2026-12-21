import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceRuleRuns } from "./workspace-rule-runs";

const m = vi.hoisted(() => ({
  runs: [] as unknown[],
  retry: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/workspace-rule/use-workspace-rules", () => ({
  useWorkspaceRuleRuns: () => ({
    data: { runs: m.runs },
    isLoading: false,
    isError: false,
  }),
  useWorkspaceRules: () => ({
    data: { rules: [{ id: "r1", enabled: true }] },
  }),
}));
vi.mock(
  "@/hooks/mutations/workspace-rule/use-workspace-rule-mutations",
  () => ({
    useRetryWorkspaceRuleRun: () => ({ mutate: m.retry, isPending: false }),
    useUpdateWorkspaceRule: () => ({ mutate: vi.fn(), isPending: false }),
  }),
);
vi.mock("@/lib/toast", () => ({ toast: m.toast }));

const run = (actions: { type: string; status: string }[]) => ({
  id: "run1",
  ruleId: "r1",
  ruleName: "Plan a fix",
  outcome: "partial",
  error: null,
  record: null,
  actions,
  steps: [],
  retryOf: null,
  createdAt: new Date().toISOString(),
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const retryButton = () =>
  screen.getAllByRole("button", { name: /workspaceRules:history.retry$/ });

describe("running a failed rule again", () => {
  it("asks first when some steps already worked, and says how it went", () => {
    m.runs = [
      run([
        { type: "create_task", status: "applied" },
        { type: "notify", status: "failed" },
      ]),
    ];
    render(<WorkspaceRuleRuns workspaceId="w1" />);
    fireEvent.click(retryButton()[0] as HTMLElement);
    expect(m.retry).not.toHaveBeenCalled();
    expect(
      screen.getByText("workspaceRules:history.retryTitle"),
    ).toBeInTheDocument();
    fireEvent.click(retryButton().at(-1) as HTMLElement);
    expect(m.retry).toHaveBeenCalledTimes(1);
    const options = m.retry.mock.calls[0]?.[1];
    options.onSuccess({ outcome: "failed" });
    expect(m.toast.error).toHaveBeenCalledWith(
      "workspaceRules:history.retryFailed",
    );
    expect(m.toast.success).not.toHaveBeenCalled();
  });

  it("runs at once when nothing worked the first time", () => {
    m.runs = [run([{ type: "notify", status: "failed" }])];
    render(<WorkspaceRuleRuns workspaceId="w1" />);
    fireEvent.click(retryButton()[0] as HTMLElement);
    expect(m.retry).toHaveBeenCalledTimes(1);
  });
});
