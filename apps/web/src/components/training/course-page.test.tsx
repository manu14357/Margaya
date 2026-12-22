import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Assignment, CourseDetail } from "@/fetchers/training/training";
import { AssignmentDialog } from "./course-dialogs";
import { CoursePage } from "./course-page";

// A course as its editor uses it: nothing typed or chosen gets lost, and a
// save sends only what was meant.

const m = vi.hoisted(() => ({
  api: {
    getCourse: vi.fn(),
    updateCourse: vi.fn(),
    updateAssignment: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/fetchers/training/training", async (original) => ({
  ...(await original<typeof import("@/fetchers/training/training")>()),
  ...m.api,
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
// AI drafts need a workspace and an AI provider; these tests are about editing.
vi.mock("@/components/ai-people/question-drafts", () => ({
  QuestionDraftsButton: () => null,
}));
vi.mock("@/components/ai-people/course-page-draft", () => ({
  CoursePageDraftButton: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("@/components/common/layout", () => {
  const Layout = ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  );
  Layout.TopBar = () => null;
  Layout.Content = Layout;
  return { default: Layout };
});
vi.mock("@/components/common/header/top-bar-back", () => ({
  TopBarBack: () => null,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/record-page/record-page-shell", () => ({
  RecordPrimaryAction: (props: { label: string; onClick: () => void }) => (
    <button type="button" onClick={props.onClick}>
      {props.label}
    </button>
  ),
  RecordPageShell: (props: {
    tab: string;
    tabs: { value: string }[];
    onTabChange: (tab: string) => void;
    primaryAction: ReactNode;
    moreActions: { id: string; onSelect: () => void }[];
    children: ReactNode;
  }) => (
    <div>
      {props.primaryAction}
      {props.moreActions.map((one) => (
        <button key={one.id} type="button" onClick={one.onSelect}>
          more {one.id}
        </button>
      ))}
      {props.tabs.map(({ value }) => (
        <button
          key={value}
          type="button"
          aria-pressed={props.tab === value}
          onClick={() => props.onTabChange(value)}
        >
          tab {value}
        </button>
      ))}
      {props.children}
    </div>
  ),
}));
vi.mock("./assignments-tab", () => ({
  AssignmentsTab: () => <p>the assignments</p>,
}));
vi.mock("@/components/people/person-picker", () => ({
  MemberPicker: () => null,
  DepartmentPicker: () => null,
  SkillPicker: () => null,
  useMembers: () => ({ members: [] }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => true }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateTraining: () => true,
    canDeleteTraining: () => true,
    canAssignTraining: () => true,
    canReadSkills: () => true,
    canReadPeople: () => true,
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

const page = (id: string) => ({
  id,
  title: `Page ${id}`,
  missing: false,
  restricted: false,
});
const course = {
  id: "c1",
  title: "Forklift basics",
  description: null,
  status: "active",
  passMark: 80,
  maxAttempts: null,
  estimatedMinutes: null,
  grantSkillId: "s1",
  grantSkillName: "Forklift",
  skillValidDays: 90,
  skillOwnValidDays: 365,
  assignments: 0,
  pages: [page("a"), page("b"), page("c")],
  questions: [],
} as unknown as CourseDetail;

const wrap = (children: ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {children}
    </QueryClientProvider>,
  );
const open = async () => {
  wrap(<CoursePage workspaceId="ws1" courseId="c1" />);
  await screen.findByText("1. Page a");
};

beforeEach(() => {
  let now = course;
  m.api.getCourse.mockImplementation(async () => now);
  m.api.updateCourse.mockImplementation(
    async (_: unknown, input: { pageIds?: string[] }) => {
      now = {
        ...now,
        ...(input.pageIds ? { pages: input.pageIds.map(page) } : {}),
      } as CourseDetail;
      return now;
    },
  );
  m.api.updateAssignment.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("editing a course", () => {
  it("keeps the course's own valid days when another detail changes", async () => {
    await open();
    fireEvent.click(screen.getByText("more edit"));
    expect(
      await screen.findByLabelText("training:fields.validDays"),
    ).toHaveValue(90);
    fireEvent.change(screen.getByLabelText("training:fields.title"), {
      target: { value: "Forklift, level 1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "training:save" }));
    await waitFor(() => expect(m.api.updateCourse).toHaveBeenCalled());
    expect(m.api.updateCourse.mock.calls[0]?.[1]).toMatchObject({
      title: "Forklift, level 1",
      grantSkillId: "s1",
      skillValidDays: 90,
    });
  });

  it("keeps an unsaved quiz through the other tab and a cancelled assign", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "training:quiz.add" }));
    const prompt = () => screen.getByLabelText("training:quiz.prompt");
    fireEvent.change(prompt(), { target: { value: "Where do you look?" } });

    fireEvent.click(screen.getByText("tab assignments"));
    expect(screen.getByText("the assignments")).toBeInTheDocument();
    expect(prompt()).not.toBeVisible();
    fireEvent.click(screen.getByText("tab content"));
    expect(prompt()).toBeVisible();
    expect(prompt()).toHaveValue("Where do you look?");

    fireEvent.click(screen.getByText("training:assign.action"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("tab content")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(prompt()).toHaveValue("Where do you look?");
  });

  it("does not bring a page back when two are removed one after the other", async () => {
    await open();
    const removeFirst = () =>
      fireEvent.click(
        screen.getAllByRole("button", {
          name: "training:pages.remove",
        })[0] as HTMLElement,
      );
    removeFirst();
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "training:pages.remove" })[0],
      ).toBeEnabled(),
    );
    await screen.findByText("1. Page b");
    removeFirst();
    await screen.findByText("1. Page c");
    expect(m.api.updateCourse.mock.calls.map(([, input]) => input)).toEqual([
      { pageIds: ["b", "c"] },
      { pageIds: ["c"] },
    ]);
  });
});

describe("changing an assignment", () => {
  const overdue = { id: "as1", dueOn: "2026-01-05", note: null } as Assignment;
  const edit = async (label: string, value: string) => {
    wrap(
      <AssignmentDialog
        workspaceId="ws1"
        assignment={overdue}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "training:save" }));
    await waitFor(() => expect(m.api.updateAssignment).toHaveBeenCalled());
    return m.api.updateAssignment.mock.calls[0]?.[1];
  };

  it("leaves a due date that has passed out when only the note changes", async () => {
    expect(await edit("training:fields.note", "Ask Ben")).toEqual({
      note: "Ask Ben",
    });
  });

  it("sends a new due date, or none", async () => {
    expect(await edit("training:fields.dueOn", "")).toEqual({
      dueOn: null,
      note: null,
    });
  });
});
