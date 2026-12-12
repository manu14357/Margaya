import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import type { PostingProblem } from "@/lib/posting/preflight";
import { AbsenceCalendar } from "./absence-calendar";
import {
  OperationSkillPanel,
  useDescribeSkillProblem,
} from "./operation-skills";
import { OrderSkillPasses } from "./order-skill-passes";
import { PeopleTab } from "./people-tab";
import { DepartmentApprovers, departmentTree } from "./person-picker";
import { SkillsTab } from "./skills-tab";

// The People and Skills screens as people use them: what each list shows in
// every state, who is offered which button, and what the floor says.

const m = vi.hoisted(() => ({
  people: {
    listPeople: vi.fn(),
    exportPeople: vi.fn(),
    importPeople: vi.fn(),
    listDepartments: vi.fn(),
  },
  skills: {
    listSkills: vi.fn(),
    getExpiringSkills: vi.fn(),
    getSkillMatrix: vi.fn(),
    exportSkills: vi.fn(),
    importSkills: vi.fn(),
    getOperationSkills: vi.fn(),
    grantSkillPass: vi.fn(),
    removeSkillPass: vi.fn(),
  },
  can: {
    readPeople: true,
    updatePeople: false,
    readSkills: true,
    updateSkills: false,
  },
  appsOn: true,
  navigate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/fetchers/people/people", () => m.people);
vi.mock("@/fetchers/people/skills", () => m.skills);
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children?: ReactNode }) => (
    <div data-testid="page-actions">{children}</div>
  ),
}));
vi.mock("@/components/inventory/list-parts", async (original) => ({
  ...(await original<typeof import("@/components/inventory/list-parts")>()),
  SiteFilter: () => null,
}));
vi.mock("@/components/maintenance/maintenance-pickers", () => ({
  WorkCenterOptions: () => null,
}));
vi.mock("@/hooks/mutations/maintenance/use-maintenance-mutations", () => ({
  useUpdateProcess: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/queries/maintenance/use-maintenance", () => ({
  useProcesses: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => m.appsOn }),
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({
    useGetActiveWorkspaceUsers: () => ({
      data: {
        members: [
          { userId: "ada", role: "member", user: { name: "Ada", image: null } },
          { userId: "ben", role: "member", user: { name: "Ben", image: null } },
          { userId: "gus", role: "guest", user: { name: "Gus", image: null } },
        ],
      },
    }),
  }),
);
vi.mock("@/components/ai/agents/use-agent-ids", () => ({
  useActiveWorkspaceAgentIds: () => new Set<string>(),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({ children, to }: { children?: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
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
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => {
  const useAuth = () => ({ user: { id: "ada", name: "Ada" } });
  return { useAuth, default: useAuth };
});
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadPeople: () => m.can.readPeople,
    canUpdatePeople: () => m.can.updatePeople,
    canReadSkills: () => m.can.readSkills,
    canUpdateSkills: () => m.can.updateSkills,
    canReadWorkCenters: () => true,
    canManageWorkCenters: () => false,
    canReadStock: () => false,
    isCheckingPermissions: false,
  }),
}));

const WS = "ws1";

function wrap(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const person = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  image: null,
  title: null,
  department: null,
  site: null,
  shift: null,
  workCenter: null,
  awayToday: false,
  ...more,
});

beforeEach(() => {
  m.can = {
    readPeople: true,
    updatePeople: false,
    readSkills: true,
    updateSkills: false,
  };
  m.appsOn = true;
  m.people.listDepartments.mockResolvedValue([]);
  m.people.listPeople.mockResolvedValue({
    people: [
      person("ada", "Ada", { title: "Welder" }),
      person("ben", "Ben", { awayToday: true }),
    ],
    nextCursor: null,
    hasTeam: false,
  });
  m.skills.listSkills.mockResolvedValue({
    skills: [
      {
        id: "s1",
        name: "TIG welding",
        description: null,
        validDays: 365,
        active: true,
        process: null,
        people: 2,
        expiring: 1,
        expired: 0,
      },
    ],
    processesWithoutSkill: [],
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the People tab", () => {
  it("lists people with who is away, and links to my own profile", async () => {
    render(
      wrap(<PeopleTab workspaceId={WS} search={{}} onSearchChange={vi.fn()} />),
    );
    expect(await screen.findByText("Ada")).toBeTruthy();
    expect(screen.getByText("Welder")).toBeTruthy();
    const ben = screen.getByText("Ben").closest("li") ?? document.body;
    expect(within(ben).getByText("people:people.awayToday")).toBeTruthy();
    const actions = screen.getByTestId("page-actions");
    expect(within(actions).getByText("people:people.mine")).toBeTruthy();
    // Importing and the CSV are for people:update only.
    expect(screen.queryByText("lots:csv.export")).toBeNull();
    expect(within(actions).queryByLabelText(/more/i)).toBeNull();
  });

  it("says when nobody matches and clears the filters", async () => {
    m.people.listPeople.mockResolvedValue({
      people: [],
      nextCursor: null,
      hasTeam: false,
    });
    const onSearchChange = vi.fn();
    render(
      wrap(
        <PeopleTab
          workspaceId={WS}
          search={{ q: "zzz" }}
          onSearchChange={onSearchChange}
        />,
      ),
    );
    expect(await screen.findByText("people:people.noMatchTitle")).toBeTruthy();
    fireEvent.click(screen.getByText("people:people.clear"));
    expect(onSearchChange).toHaveBeenCalledWith(
      expect.objectContaining({ q: "", departmentId: "" }),
    );
  });

  it("offers a retry when the list fails", async () => {
    m.people.listPeople.mockRejectedValue(new HttpError(500, "boom"));
    render(
      wrap(<PeopleTab workspaceId={WS} search={{}} onSearchChange={vi.fn()} />),
    );
    await waitFor(() =>
      expect(screen.getAllByRole("button").length).toBeGreaterThan(0),
    );
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});

describe("the Skills tab", () => {
  it("lists skills with how many have them and how many run out", async () => {
    render(
      wrap(<SkillsTab workspaceId={WS} search={{}} onSearchChange={vi.fn()} />),
    );
    expect(await screen.findByText("TIG welding")).toBeTruthy();
    expect(screen.getByText(/people:skills.expiringCount/)).toBeTruthy();
    expect(screen.getByText(/people:skills.peopleCount/)).toBeTruthy();
    // Adding a skill is for skill:update.
    expect(screen.queryByLabelText("people:skills.add")).toBeNull();
  });

  it("invites a keeper to add the first skill", async () => {
    m.can.updateSkills = true;
    m.skills.listSkills.mockResolvedValue({
      skills: [],
      processesWithoutSkill: [],
    });
    render(
      wrap(<SkillsTab workspaceId={WS} search={{}} onSearchChange={vi.fn()} />),
    );
    expect(await screen.findByText("people:skills.emptyTitle")).toBeTruthy();
    expect(screen.getAllByText("people:skills.add").length).toBeGreaterThan(0);
  });
});

describe("the floor's skill panel", () => {
  const needs = {
    needs: [
      {
        skills: [{ id: "s1", name: "TIG welding" }],
        minLevel: 2,
        policy: "block",
        from: "work_center",
        fromName: "Weld cell",
      },
    ],
    qualifiedUserIds: ["ben"],
    passes: [],
  };

  it("shows nothing when the work needs no skill", async () => {
    m.skills.getOperationSkills.mockResolvedValue({
      needs: [],
      qualifiedUserIds: null,
      passes: [],
    });
    const { container } = render(
      wrap(<OperationSkillPanel workspaceId={WS} operationId="op1" />),
    );
    await waitFor(() =>
      expect(m.skills.getOperationSkills).toHaveBeenCalledWith(WS, "op1"),
    );
    expect(container.textContent).toBe("");
  });

  it("tells an operator without the skill, and offers no pass", async () => {
    m.skills.getOperationSkills.mockResolvedValue(needs);
    render(wrap(<OperationSkillPanel workspaceId={WS} operationId="op1" />));
    expect(await screen.findByText("TIG welding")).toBeTruthy();
    expect(screen.getByText("people:skills.floor.youMayNot")).toBeTruthy();
    expect(screen.queryByText("people:skills.floor.pass")).toBeNull();
  });

  it("lets a supervisor allow someone with a reason", async () => {
    m.can.updateSkills = true;
    m.skills.getOperationSkills.mockResolvedValue(needs);
    m.skills.grantSkillPass.mockResolvedValue(needs);
    render(wrap(<OperationSkillPanel workspaceId={WS} operationId="op1" />));
    fireEvent.click(await screen.findByText("people:skills.floor.pass"));
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", {
      name: "people:skills.floor.passSubmit",
    });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    expect(
      within(dialog).getByText("people:skills.floor.reasonPrivate"),
    ).toBeTruthy();
  });

  it("does not ask while People is off or skills can't be read", () => {
    m.appsOn = false;
    render(wrap(<OperationSkillPanel workspaceId={WS} operationId="op1" />));
    expect(m.skills.getOperationSkills).not.toHaveBeenCalled();
  });
});

describe("the floor's words for a skill refusal", () => {
  it("says which skill is missing, ran out, is too low or not set up", () => {
    const { result } = renderHook(() => useDescribeSkillProblem());
    const say = (problem: Partial<PostingProblem>) =>
      result.current({ severity: "block", message: "", ...problem } as never);
    expect(say({ code: "skill_missing", values: { skill: "TIG" } })).toBe(
      'people:skills.floor.missing {"skill":"TIG"}',
    );
    expect(
      say({
        code: "skill_expired",
        values: { skill: "TIG", expiredOn: "2026-01-31" },
      }),
    ).toContain('"date":"2026-01-31"');
    expect(
      say({ code: "skill_level", values: { skill: "TIG", level: 3 } }),
    ).toContain('"level":"people:skills.levels.3"');
    expect(
      say({ code: "skill_not_set_up", values: { process: "Welding" } }),
    ).toContain('"process":"Welding"');
    expect(say({ code: "lot_on_hold" })).toBeNull();
  });
});

describe("departments", () => {
  it("puts the ones inside right after their parent", () => {
    const rows = departmentTree([
      { id: "b", parentId: "a" },
      { id: "a", parentId: null },
      { id: "c", parentId: "gone" },
      { id: "d", parentId: "b" },
    ]);
    expect(rows.map(({ id, depth }) => `${id}${depth}`)).toEqual([
      "a0",
      "b1",
      "d2",
      "c0",
    ]);
  });

  it("offers departments as approvers only while People is on", async () => {
    m.people.listDepartments.mockResolvedValue([
      { id: "d1", name: "Welding", parentId: null, people: 2, lead: null },
    ]);
    const onChange = vi.fn();
    render(
      wrap(
        <DepartmentApprovers
          workspaceId={WS}
          value={[]}
          chosen={[]}
          max={10}
          onChange={onChange}
        />,
      ),
    );
    fireEvent.click(await screen.findByRole("checkbox", { name: "Welding" }));
    expect(onChange).toHaveBeenCalledWith(["d1"]);

    cleanup();
    m.appsOn = false;
    const off = render(
      wrap(
        <DepartmentApprovers
          workspaceId={WS}
          value={[]}
          chosen={[]}
          max={10}
          onChange={onChange}
        />,
      ),
    );
    expect(off.container.textContent).toBe("");
  });

  it("keeps a chosen department by name for someone who can't list them", () => {
    m.can.readPeople = false;
    render(
      wrap(
        <DepartmentApprovers
          workspaceId={WS}
          value={["d9"]}
          chosen={[{ id: "d9", name: "Night crew" }]}
          max={10}
          onChange={vi.fn()}
        />,
      ),
    );
    expect(m.people.listDepartments).not.toHaveBeenCalled();
    expect(
      screen
        .getByRole("checkbox", { name: "Night crew" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});

describe("the absence calendar", () => {
  it("draws an absence over its days and opens it when editable", async () => {
    const onOpen = vi.fn();
    render(
      wrap(
        <AbsenceCalendar
          from="2026-03-01"
          to="2026-03-31"
          today="2026-03-04"
          absences={[
            {
              id: "a1",
              person: { id: "ada", name: "Ada", image: null },
              startsOn: "2026-03-02",
              endsOn: "2026-03-06",
              hours: null,
              kind: "vacation",
              note: null,
              editable: true,
            } as never,
          ]}
          overtime={[]}
          onOpen={onOpen}
        />,
      ),
    );
    const bar = await screen.findByRole("button", { name: /kinds.vacation/ });
    await act(async () => {
      fireEvent.click(bar);
    });
    expect(onOpen).toHaveBeenCalled();
  });
});

describe("skill passes on the work order page (P5-9)", () => {
  const order = {
    operations: [
      { id: "op1", name: "Weld frame", status: "ready" },
      { id: "op2", name: "Paint", status: "ready" },
      { id: "op3", name: "Cut", status: "done" },
    ],
  } as unknown as Parameters<typeof OrderSkillPasses>[0]["order"];
  const welding = {
    needs: [
      {
        skills: [{ id: "s1", name: "TIG welding" }],
        minLevel: 1,
        policy: "block",
        from: "work_center",
        fromName: "Weld cell",
      },
    ],
    qualifiedUserIds: [],
    passes: [],
  };
  const none = { needs: [], qualifiedUserIds: null, passes: [] };

  it("offers a pass for open operations that need a skill", async () => {
    m.can.updateSkills = true;
    m.skills.getOperationSkills.mockImplementation(
      async (_ws: string, operationId: string) =>
        operationId === "op1" ? welding : none,
    );
    render(wrap(<OrderSkillPasses workspaceId={WS} order={order} />));
    expect(await screen.findByText("Weld frame")).toBeTruthy();
    expect(screen.getByText("people:skills.order.title")).toBeTruthy();
    expect(await screen.findByText("people:skills.floor.pass")).toBeTruthy();
    expect(screen.queryByText("Paint")).toBeNull();
    // A finished operation is not asked about.
    expect(m.skills.getOperationSkills).not.toHaveBeenCalledWith(WS, "op3");
  });

  it("shows nothing to someone without skill:update", () => {
    m.can.updateSkills = false;
    const { container } = render(
      wrap(<OrderSkillPasses workspaceId={WS} order={order} />),
    );
    expect(container.textContent).toBe("");
    expect(m.skills.getOperationSkills).not.toHaveBeenCalled();
  });
});
