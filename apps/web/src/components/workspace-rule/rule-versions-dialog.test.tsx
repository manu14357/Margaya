import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceRule } from "@/fetchers/workspace-rule/workspace-rules";
import { RuleVersionsDialog } from "./rule-versions-dialog";

const m = vi.hoisted(() => ({
  restore: vi.fn(),
  versions: [] as unknown[],
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/workspace-rule/use-workspace-rules", () => ({
  useWorkspaceRuleVersions: () => ({
    data: { versions: m.versions },
    isLoading: false,
    isError: false,
  }),
}));
vi.mock(
  "@/hooks/mutations/workspace-rule/use-workspace-rule-mutations",
  () => ({
    useRestoreWorkspaceRuleVersion: () => ({
      mutate: m.restore,
      isPending: false,
      variables: undefined,
    }),
  }),
);

const rule = { id: "r1", name: "Tell the owner" } as WorkspaceRule;

const version = (overrides: Record<string, unknown>) => ({
  id: "v1",
  version: 1,
  current: false,
  name: "Tell the owner",
  trigger: { type: "quality_issue_created" },
  actions: [{ type: "notify", userIds: ["u1"] }],
  flow: null,
  restorable: true,
  savedBy: { id: "u1", name: "Priya" },
  createdAt: new Date().toISOString(),
  ...overrides,
});

beforeEach(() => {
  m.restore.mockReset();
});
afterEach(cleanup);

describe("RuleVersionsDialog", () => {
  it("lists versions and brings back an older one, never the current", () => {
    m.versions = [
      version({ id: "v2", version: 2, current: true }),
      version({ id: "v1", version: 1 }),
    ];
    render(
      <RuleVersionsDialog workspaceId="w1" rule={rule} onClose={vi.fn()} />,
    );
    const buttons = screen.getAllByRole("button", {
      name: /versions\.restoreLabel/,
    });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0] as HTMLElement);
    expect(m.restore).toHaveBeenCalledWith(
      { ruleId: "r1", versionId: "v1" },
      expect.anything(),
    );
    expect(screen.getAllByText(/Priya/)).toHaveLength(2);
  });

  it("can't bring back a version rules no longer understand", () => {
    m.versions = [
      version({ id: "v2", version: 2, current: true }),
      version({ id: "v1", trigger: null, restorable: false }),
    ];
    render(
      <RuleVersionsDialog workspaceId="w1" rule={rule} onClose={vi.fn()} />,
    );
    const button = screen.getByRole("button", {
      name: /versions\.restoreLabel/,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });
});
