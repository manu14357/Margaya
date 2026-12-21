import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TaskTemplateDialog from "./task-template-dialog";

const m = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/workspace-group/use-groups", () => ({
  useGroups: () => ({
    data: [{ id: "g1", name: "Night shift", memberIds: ["ana", "ben", "cy"] }],
  }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    isGuest: false,
    isCheckingPermissions: false,
  }),
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({
    useGetActiveWorkspaceUsers: () => ({
      data: {
        members: ["ana", "ben", "cy"].map((userId) => ({
          userId,
          user: { name: userId, image: null },
        })),
      },
      isLoading: false,
    }),
  }),
);
vi.mock("@/components/ai/agents/agent-badge", () => ({
  AgentBadgeFor: () => null,
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  default: () => ({ user: { id: "ben" } }),
}));
vi.mock("@/hooks/mutations/task-template/use-create-task-template", () => ({
  useCreateTaskTemplate: () => ({ mutateAsync: m.create, isPending: false }),
}));
vi.mock("@/hooks/mutations/task-template/use-update-task-template", () => ({
  useUpdateTaskTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/queries/column/use-get-columns", () => ({
  useGetColumns: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/estimate/use-active-estimate", () => ({
  useActiveEstimate: () => ({ estimate: null }),
}));
vi.mock("@/hooks/queries/label/use-get-labels-by-workspace", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

afterEach(cleanup);

it("assigns everybody of a group picked for a template", async () => {
  m.create.mockResolvedValue({});
  render(
    <TaskTemplateDialog
      open
      onClose={vi.fn()}
      workspaceId="w1"
      projectId="p1"
    />,
  );
  fireEvent.change(
    screen.getByPlaceholderText("templates:form.namePlaceholder"),
    {
      target: { value: "Night round" },
    },
  );
  fireEvent.click(screen.getByText("templates:form.assigneesNone"));
  fireEvent.click(
    await screen.findByRole("menuitem", {
      name: "tasks:assignees.addGroupAria",
    }),
  );
  fireEvent.submit(
    screen
      .getByPlaceholderText("templates:form.namePlaceholder")
      .closest("form") as HTMLFormElement,
  );
  await waitFor(() => expect(m.create).toHaveBeenCalled());
  expect(m.create.mock.calls[0]?.[0].input.assigneeIds).toEqual([
    "ana",
    "ben",
    "cy",
  ]);
});
