import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProjectHoldNotice from "./project-hold-notice";

const m = vi.hoisted(() => ({
  mutate: vi.fn(),
  canHold: true,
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
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canHoldProjects: () => m.canHold,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const held = {
  id: "p1",
  workspaceId: "w1",
  heldAt: "2026-12-01T10:00:00.000Z",
  holdReason: "Waiting for parts",
};

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  m.canHold = true;
});

describe("ProjectHoldNotice", () => {
  it("shows nothing for a project that isn't on hold", () => {
    const { container } = render(
      <ProjectHoldNotice project={{ ...held, heldAt: null }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("says the project is on hold and why, and resumes it", () => {
    render(<ProjectHoldNotice project={held} />);
    expect(screen.getByRole("status")).toHaveTextContent("costing:hold.banner");
    expect(screen.getByRole("status")).toHaveTextContent(
      "costing:hold.reasonShown",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "costing:hold.resume" }),
    );
    expect(m.mutate.mock.calls[0][0]).toEqual({
      projectId: "p1",
      workspaceId: "w1",
      held: false,
    });
  });

  it("offers no resume without project:hold", () => {
    m.canHold = false;
    render(<ProjectHoldNotice project={held} />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
