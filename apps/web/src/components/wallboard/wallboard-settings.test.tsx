import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Wallboard } from "@/fetchers/wallboard/wallboards";
import WallboardSettings, { WallboardDialog } from "./wallboard-settings";

const m = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  wallboards: [] as unknown[],
  production: false,
}));

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: vi.fn() },
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) =>
      options?.name ? `${key}:${options.name}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/hooks/mutations/wallboard/use-wallboard-mutations", () => ({
  useCreateWallboard: () => ({ isPending: false, mutateAsync: m.create }),
  useUpdateWallboard: () => ({ isPending: false, mutateAsync: m.update }),
  useDeleteWallboard: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useRotateWallboardLink: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useRevokeWallboardLink: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/queries/wallboard/use-wallboards", () => ({
  useWallboards: () => ({ data: m.wallboards, isLoading: false }),
}));
vi.mock("@/hooks/queries/view/use-get-views", () => ({
  useGetViews: () => ({
    data: [
      { id: "view-shared", name: "Late jobs", access: "workspace" },
      { id: "view-private", name: "My view", access: "private" },
    ],
  }),
}));
vi.mock("@/hooks/queries/production/use-floor", () => ({
  useFloorWorkCenters: (_workspaceId: string, enabled: boolean) => ({
    data: enabled ? { workCenters: [{ id: "saw", name: "Saw" }] } : undefined,
  }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => m.production }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canReadWorkOrders: () => true }),
}));
vi.mock("@/hooks/queries/column/use-get-columns", () => ({
  useGetColumns: () => ({ data: [] }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const EXISTING = {
  id: "wb-1",
  name: "Line 2",
  theme: "dark",
  showClock: true,
  slides: [{ source: "view", viewId: "view-shared", dwellSeconds: 45 }],
  tiles: [
    {
      id: "tile-1",
      label: "Units today",
      kind: "manual",
      columnId: null,
      labelName: null,
      value: 120,
      unit: "pcs",
      target: 150,
      goodWhen: "above",
      warnAt: null,
      alertAt: null,
    },
  ],
} as unknown as Wallboard;

afterEach(() => {
  cleanup();
  m.create.mockReset();
  m.update.mockReset();
  m.wallboards = [];
});

describe("the wallboard dialog", () => {
  it("says what is missing instead of saving", () => {
    render(
      <WallboardDialog
        projectId="p-1"
        workspaceId="w-1"
        wallboard={null}
        open
        onClose={vi.fn()}
        onLink={vi.fn()}
      />,
    );
    fireEvent.submit(
      screen
        .getByRole("button", { name: "wallboard:editor.create" })
        .closest("form") as HTMLFormElement,
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "wallboard:editor.problems.name",
    );
    expect(m.create).not.toHaveBeenCalled();
  });

  it("creates with the project board slide and hands back the screen link", async () => {
    m.create.mockResolvedValue({
      wallboard: { name: "Line 2" },
      token: "mgwb_x",
      path: "/wallboard/mgwb_x",
    });
    const onLink = vi.fn();
    const onClose = vi.fn();
    render(
      <WallboardDialog
        projectId="p-1"
        workspaceId="w-1"
        wallboard={null}
        open
        onClose={onClose}
        onLink={onLink}
      />,
    );
    fireEvent.change(screen.getByLabelText("wallboard:editor.name"), {
      target: { value: "  Line 2 " },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "wallboard:editor.create" }),
    );

    await waitFor(() => expect(onLink).toHaveBeenCalled());
    expect(m.create).toHaveBeenCalledWith({
      projectId: "p-1",
      json: {
        name: "Line 2",
        theme: "dark",
        showClock: true,
        slides: [{ source: "board", dwellSeconds: 30 }],
        tiles: [],
      },
    });
    expect(onLink).toHaveBeenCalledWith({
      name: "Line 2",
      path: "/wallboard/mgwb_x",
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("saves an edit without overwriting a pushed tile value", async () => {
    m.update.mockResolvedValue(EXISTING);
    render(
      <WallboardDialog
        projectId="p-1"
        workspaceId="w-1"
        wallboard={EXISTING}
        open
        onClose={vi.fn()}
        onLink={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "wallboard:editor.save" }),
    );

    await waitFor(() => expect(m.update).toHaveBeenCalled());
    const [[{ json }]] = m.update.mock.calls as [
      [{ json: { slides: unknown[]; tiles: Record<string, unknown>[] } }],
    ];
    expect(json.slides).toEqual([
      { source: "view", viewId: "view-shared", dwellSeconds: 45 },
    ]);
    expect(json.tiles[0]).toMatchObject({ id: "tile-1", target: 150 });
    expect(json.tiles[0]).not.toHaveProperty("value");
  });
});

describe("the wallboard list", () => {
  it("names the wallboard in every row's icon buttons", () => {
    const link = { active: true, tokenStart: "mgwb_ab", lastSeenAt: null };
    m.wallboards = [
      { ...EXISTING, link, owner: { name: "Ana" } },
      { ...EXISTING, id: "wb-2", name: "Dock", link, owner: { name: "Ana" } },
    ];
    render(<WallboardSettings projectId="p-1" workspaceId="w-1" />);

    for (const name of ["Line 2", "Dock"]) {
      for (const key of [
        "editNamed",
        "newLinkNamed",
        "revokeLinkNamed",
        "delete",
      ]) {
        expect(
          screen.getByRole("button", {
            name: `wallboard:settings.${key}:${name}`,
          }),
        ).toBeInTheDocument();
      }
    }
  });
});
