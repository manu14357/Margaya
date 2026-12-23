import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  draftIssues,
  draftToInput,
  emptyDraft,
  newAction,
  triggerOf,
} from "./rule-model";
import { WorkspaceRules } from "./workspace-rules";

const m = vi.hoisted(() => ({
  rules: [] as Array<Record<string, unknown>>,
  update: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/workspace-rule/use-workspace-rules", () => ({
  useWorkspaceRules: () => ({
    data: { rules: m.rules },
    isLoading: false,
    isError: false,
  }),
  useWorkspaceRuleDestinations: () => ({
    data: { chats: [], webhooks: [] },
  }),
}));
vi.mock(
  "@/hooks/mutations/workspace-rule/use-workspace-rule-mutations",
  () => ({
    useCreateWorkspaceRule: () => ({ mutateAsync: m.create, isPending: false }),
    useUpdateWorkspaceRule: () => ({
      mutate: m.update,
      mutateAsync: m.update,
      isPending: false,
    }),
    useDeleteWorkspaceRule: () => ({ mutate: m.remove, isPending: false }),
    useTestWorkspaceRule: () => ({
      mutate: vi.fn(),
      isPending: false,
      isError: false,
    }),
  }),
);
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [{ id: "p1", name: "CAPA" }] }),
}));
vi.mock("@/hooks/queries/workspace-users/use-get-workspace-users", () => ({
  default: () => ({
    data: [{ userId: "u1", user: { name: "Priya", email: "p@example.test" } }],
  }),
}));
vi.mock("@/hooks/queries/workspace/use-workspace-roles", () => ({
  default: () => ({ data: [] }),
}));

const rule = {
  id: "r1",
  workspaceId: "w1",
  name: "Plan a fix",
  enabled: true,
  trigger: { type: "quality_issue_created" },
  actions: [{ type: "create_task", projectId: "p1", title: "Fix" }],
  flow: null,
  templateKey: null,
  turnedOffReason: null,
  failureStreak: 0,
  createdBy: "u1",
  updatedBy: "u1",
  runCount: 0,
  failureCount: 0,
  lastRunAt: null,
  lastOutcome: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

beforeEach(() => {
  m.rules = [];
  m.update.mockReset();
  m.create.mockReset();
  m.remove.mockReset();
});
afterEach(cleanup);

describe("workspace rule model", () => {
  it("blocks saving until a rule has a name and complete actions", () => {
    const draft = emptyDraft();
    expect(draftIssues(draft)).toEqual(["name", "actions"]);
    const filled = {
      ...draft,
      name: "Tell quality",
      actions: [newAction("notify"), newAction("set_task_status")],
    };
    expect(draftIssues(filled)).toEqual(["recipients", "column"]);
    const ready = {
      ...filled,
      actions: [
        { type: "notify" as const, workspaceRoles: ["admin"], message: " " },
      ],
    };
    expect(draftIssues(ready)).toEqual([]);
    expect(draftToInput(ready).actions).toEqual([
      { type: "notify", workspaceRoles: ["admin"] },
    ]);
  });

  it("needs a chat or webhook for outbound actions", () => {
    const draft = {
      ...emptyDraft(),
      name: "Tell the buyers",
      trigger: { type: "purchase_order_released" as const },
      actions: [newAction("post_to_chat"), newAction("send_webhook")],
    };
    expect(draftIssues(draft)).toEqual(["destination"]);
    const ready = {
      ...draft,
      actions: [
        { type: "post_to_chat" as const, integrationId: "c1", message: " " },
        { type: "send_webhook" as const, webhookId: "w1" },
      ],
    };
    expect(draftIssues(ready)).toEqual([]);
    expect(draftToInput(ready).actions).toEqual([
      { type: "post_to_chat", integrationId: "c1" },
      { type: "send_webhook", webhookId: "w1" },
    ]);
  });

  it("keeps the project filter only for triggers that take one", () => {
    const quality = triggerOf("quality_issue_created", {
      type: "inspection_failed",
      projectIds: ["p1"],
    });
    expect(quality).toEqual({
      type: "quality_issue_created",
      projectIds: ["p1"],
    });
    expect(triggerOf("item_method_activated", quality)).toEqual({
      type: "item_method_activated",
    });
  });
});

describe("WorkspaceRules", () => {
  it("shows the empty state", () => {
    render(
      <WorkspaceRules
        workspaceId="w1"
        editing={null}
        onEditingChange={vi.fn()}
      />,
    );
    expect(screen.getByText("workspaceRules:empty")).toBeTruthy();
  });

  it("toggles a rule and asks before deleting it", () => {
    m.rules = [rule];
    render(
      <WorkspaceRules
        workspaceId="w1"
        editing={null}
        onEditingChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Plan a fix")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch"));
    expect(m.update).toHaveBeenCalledWith(
      { ruleId: "r1", patch: { enabled: false } },
      expect.anything(),
    );
    fireEvent.click(screen.getByLabelText("workspaceRules:delete"));
    expect(m.remove).not.toHaveBeenCalled();
    expect(screen.getByText("workspaceRules:deleteTitle")).toBeTruthy();
    fireEvent.click(screen.getByText("common:actions.delete"));
    expect(m.remove).toHaveBeenCalledWith("r1", expect.anything());
  });

  it("saves a new rule without sending an enabled flag on edits", async () => {
    m.rules = [rule];
    const onEditingChange = vi.fn();
    render(
      <WorkspaceRules
        workspaceId="w1"
        editing={{
          ruleId: "r1",
          draft: {
            name: "Plan a fix",
            trigger: { type: "quality_issue_created" },
            actions: [{ type: "create_task", projectId: "p1", title: "Fix" }],
            flow: null,
          },
        }}
        onEditingChange={onEditingChange}
      />,
    );
    m.update.mockResolvedValue(rule);
    fireEvent.click(screen.getByText("workspaceRules:editor.save"));
    await vi.waitFor(() => expect(m.update).toHaveBeenCalled());
    const [{ patch }] = m.update.mock.calls[0] as [{ patch: object }];
    expect(patch).not.toHaveProperty("enabled");
    await vi.waitFor(() => expect(onEditingChange).toHaveBeenCalledWith(null));
  });
});
