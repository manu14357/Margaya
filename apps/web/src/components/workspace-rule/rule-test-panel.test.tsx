import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuleDraft } from "./rule-model";
import { RuleTestPanel } from "./rule-test-panel";

const m = vi.hoisted(() => ({
  mutate: vi.fn(),
  answer: null as unknown,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock(
  "@/hooks/mutations/workspace-rule/use-workspace-rule-mutations",
  () => ({
    useTestWorkspaceRule: () => ({
      mutate: (
        input: unknown,
        options: { onSuccess: (a: unknown) => void },
      ) => {
        m.mutate(input);
        options.onSuccess(m.answer);
      },
      isPending: false,
      isError: false,
    }),
    useRetryWorkspaceRuleRun: () => ({ mutate: vi.fn() }),
    useUpdateWorkspaceRule: () => ({ mutate: vi.fn() }),
  }),
);
vi.mock("@/hooks/queries/workspace-rule/use-workspace-rules", () => ({
  useWorkspaceRuleRuns: () => ({ data: { runs: [] } }),
  useWorkspaceRules: () => ({ data: { rules: [] } }),
}));

const draft: RuleDraft = {
  name: "Tell the buyers",
  trigger: { type: "purchase_order_released" },
  actions: [{ type: "post_to_chat", integrationId: "c1" }],
  flow: null,
} as RuleDraft;

beforeEach(() => {
  m.mutate.mockReset();
  m.answer = null;
});
afterEach(cleanup);

describe("RuleTestPanel", () => {
  it("tries the rule as it is in the editor and shows each step", () => {
    m.answer = {
      record: {
        type: "purchase_order",
        id: "po1",
        number: "PO-00012",
        title: "Steel",
      },
      blocked: null,
      steps: [
        {
          node: "a1",
          kind: "action",
          type: "post_to_chat",
          status: "would_fail",
          error: "CHAT_OFF",
        },
      ],
    };
    render(<RuleTestPanel workspaceId="w1" draft={draft} />);
    fireEvent.change(
      screen.getByPlaceholderText("workspaceRules:test.recordPlaceholder"),
      { target: { value: " PO-00012 " } },
    );
    fireEvent.click(screen.getByRole("button", { name: /test\.run/ }));
    expect(m.mutate).toHaveBeenCalledWith({
      name: "Tell the buyers",
      trigger: { type: "purchase_order_released" },
      actions: [{ type: "post_to_chat", integrationId: "c1" }],
      flow: null,
      record: "PO-00012",
    });
    expect(screen.getByText(/PO-00012 Steel/)).toBeTruthy();
    expect(
      screen.getByText("workspaceRules:test.status.would_fail"),
    ).toBeTruthy();
    expect(screen.getByText("workspaceRules:errors.CHAT_OFF")).toBeTruthy();
    expect(screen.getByText("workspaceRules:test.nothingChanged")).toBeTruthy();
  });

  it("says why a rule would not run, and waits for a complete rule", () => {
    m.answer = { record: null, blocked: "RECORD_NOT_FOUND", steps: [] };
    const { rerender } = render(
      <RuleTestPanel workspaceId="w1" draft={{ ...draft, actions: [] }} />,
    );
    expect(screen.getByText("workspaceRules:test.incomplete")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: /test\.run/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    rerender(<RuleTestPanel workspaceId="w1" draft={draft} />);
    fireEvent.change(
      screen.getByPlaceholderText("workspaceRules:test.recordPlaceholder"),
      { target: { value: "nope" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /test\.run/ }));
    expect(
      screen.getByText("workspaceRules:test.blocked.RECORD_NOT_FOUND"),
    ).toBeTruthy();
  });
});
