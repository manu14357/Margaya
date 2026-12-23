import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotifyGroupsSection } from "./notify-groups-section";

const m = vi.hoisted(() => ({
  canManage: true,
  mutate: vi.fn(),
  topics: [] as unknown[],
  groups: [] as unknown[],
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canManageWebhooks: () => m.canManage,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/notify-group/use-notify-groups", () => ({
  useNotifyGroups: () => ({
    isPending: false,
    isError: false,
    data: { topics: m.topics },
    refetch: vi.fn(),
  }),
  useSetNotifyGroups: () => ({ mutate: m.mutate, isPending: false }),
}));
vi.mock("@/hooks/queries/workspace-group/use-groups", () => ({
  useGroups: () => ({ isLoading: false, isError: false, data: m.groups }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  m.mutate.mockReset();
  m.canManage = true;
});

describe("NotifyGroupsSection", () => {
  it("ticks the saved groups and saves a change at once", () => {
    m.groups = [
      { id: "g1", name: "Planners", memberIds: ["a", "b"] },
      { id: "g2", name: "Night shift", memberIds: ["c"] },
    ];
    m.topics = [
      {
        topic: "work_order_completed",
        appKey: "production",
        appEnabled: true,
        groups: [{ id: "g1", name: "Planners" }],
      },
    ];
    render(
      <NotifyGroupsSection workspaceId="w1" topic="work_order_completed" />,
    );
    expect(
      screen.getByText("notifyGroups.work_order_completed.title"),
    ).toBeTruthy();
    const night = screen.getByRole("checkbox", { name: /Night shift/ });
    fireEvent.click(night);
    expect(m.mutate).toHaveBeenCalledWith(
      { topic: "work_order_completed", groupIds: ["g1", "g2"] },
      expect.anything(),
    );
  });

  it("shows nothing to people who don't manage settings", () => {
    m.canManage = false;
    const { container } = render(
      <NotifyGroupsSection workspaceId="w1" topic="calibration_due" />,
    );
    expect(container.textContent).toBe("");
  });
});
