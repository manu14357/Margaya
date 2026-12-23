import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssignResult } from "@/fetchers/training/training";
import { AssignDialog } from "./course-dialogs";

// Assigning a course: what is sent, and what the person is told came of it.

const m = vi.hoisted(() => ({
  assignCourse: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/fetchers/training/training", async (original) => ({
  ...(await original<typeof import("@/fetchers/training/training")>()),
  assignCourse: m.assignCourse,
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/components/people/person-picker", () => ({
  MemberPicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange("ada")}>
      pick Ada
    </button>
  ),
  DepartmentPicker: () => null,
  SkillPicker: () => null,
  useMembers: () => ({ members: [{ id: "ada", name: "Ada", image: null }] }),
}));
vi.mock("@/hooks/queries/people/use-people", () => ({
  useDepartments: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/people/use-skills", () => ({
  useSkills: () => ({ data: { skills: [] } }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => false }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadPeople: () => false,
    canReadSkills: () => false,
  }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

async function assignTo(answer: AssignResult | Error) {
  if (answer instanceof Error) m.assignCourse.mockRejectedValue(answer);
  else m.assignCourse.mockResolvedValue(answer);
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignDialog workspaceId="ws1" courseId="c1" onClose={onClose} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText("pick Ada"));
  fireEvent.click(
    await screen.findByRole("button", { name: "training:assign.action" }),
  );
  await waitFor(() => expect(m.assignCourse).toHaveBeenCalledTimes(1));
  return onClose;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AssignDialog", () => {
  it("says how many were added", async () => {
    const onClose = await assignTo({
      created: 1,
      skipped: 0,
      assignmentIds: ["a1"],
    });
    await waitFor(() =>
      expect(m.toast.success).toHaveBeenCalledWith(
        'training:assign.done {"count":1}',
      ),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("says how many had the course already", async () => {
    const onClose = await assignTo({
      created: 0,
      skipped: 1,
      assignmentIds: [],
    });
    await waitFor(() =>
      expect(m.toast.success).toHaveBeenCalledWith(
        'training:assign.doneSkipped {"created":0,"skipped":1}',
      ),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("stays open and shows why when the course is not assigned", async () => {
    const onClose = await assignTo(new Error("Publish the course first"));
    expect(
      await screen.findByText(/Publish the course first|training:failed/),
    ).toBeInTheDocument();
    expect(m.toast.success).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
