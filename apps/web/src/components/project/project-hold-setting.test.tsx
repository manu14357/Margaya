import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProjectHoldSetting from "./project-hold-setting";

const m = vi.hoisted(() => ({
  mutate: vi.fn(),
  canHold: true,
  project: {
    id: "p1",
    name: "Press line",
    heldAt: null as string | null,
    holdReason: null as string | null,
  },
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: "en-US" },
  }),
}));
vi.mock("@/hooks/mutations/project/use-hold-project", () => ({
  useHoldProject: () => ({ mutate: m.mutate, isPending: false }),
}));
vi.mock("@/hooks/queries/project/use-get-project", () => ({
  default: () => ({ data: m.project }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canHoldProjects: () => m.canHold,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  m.canHold = true;
  m.project = { ...m.project, heldAt: null, holdReason: null };
});

const holdButton = () =>
  screen.getAllByRole("button", { name: "costing:hold.hold" });

describe("ProjectHoldSetting", () => {
  it("asks before putting the project on hold, with an optional reason", async () => {
    render(<ProjectHoldSetting projectId="p1" workspaceId="w1" />);
    fireEvent.click(holdButton()[0] as HTMLElement);
    expect(m.mutate).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("costing:hold.confirmTitle");
    fireEvent.change(screen.getByLabelText("costing:hold.reasonOptional"), {
      target: { value: "  Waiting for parts  " },
    });
    fireEvent.click(holdButton().at(-1) as HTMLElement);
    expect(m.mutate.mock.calls[0]?.[0]).toEqual({
      projectId: "p1",
      workspaceId: "w1",
      held: true,
      reason: "Waiting for parts",
    });
  });

  it("sends no reason when none is given", async () => {
    render(<ProjectHoldSetting projectId="p1" workspaceId="w1" />);
    fireEvent.click(holdButton()[0] as HTMLElement);
    await screen.findByRole("alertdialog");
    fireEvent.click(holdButton().at(-1) as HTMLElement);
    expect(m.mutate.mock.calls[0]?.[0]).toMatchObject({
      held: true,
      reason: undefined,
    });
  });

  it("resumes a held project straight away", () => {
    m.project = {
      ...m.project,
      heldAt: "2026-12-01T10:00:00.000Z",
      holdReason: "Waiting for parts",
    };
    render(<ProjectHoldSetting projectId="p1" workspaceId="w1" />);
    expect(screen.getByText("costing:hold.reasonShown")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "costing:hold.resume" }),
    );
    expect(m.mutate.mock.calls[0]?.[0]).toMatchObject({ held: false });
  });

  it("shows nothing without project:hold", () => {
    m.canHold = false;
    const { container } = render(
      <ProjectHoldSetting projectId="p1" workspaceId="w1" />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
