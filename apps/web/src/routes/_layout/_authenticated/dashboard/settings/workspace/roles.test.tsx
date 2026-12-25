import { defaultRolePayloads, roleTemplates } from "@margaya/permissions";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { FC } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CustomRoleEditor,
  DraftEditor,
  PermissionList,
  Route,
  rolesCsvName,
} from "./roles";

const m = vi.hoisted(() => ({
  update: vi.fn(),
  create: vi.fn(),
  permission: {} as Record<string, unknown>,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@/hooks/mutations/workspace/use-update-workspace-role", () => ({
  default: () => ({ mutateAsync: m.update, isPending: false }),
}));
vi.mock("@/hooks/mutations/workspace/use-create-workspace-role", () => ({
  default: () => ({ mutateAsync: m.create, isPending: false }),
}));
vi.mock("@/hooks/mutations/workspace/use-delete-workspace-role", () => ({
  default: () => ({}),
}));
vi.mock("@/hooks/queries/workspace/use-workspace-roles", () => ({
  default: () => ({}),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => m.permission,
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ data: undefined }),
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
  }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => cleanup());
beforeEach(() => {
  vi.clearAllMocks();
  m.update.mockResolvedValue({ success: true });
  m.create.mockResolvedValue({ success: true });
});

describe("who may open Roles", () => {
  const Page = (Route as unknown as { options: { component: FC } }).options
    .component;

  it("turns away a reader without ac:update, whatever their role name", () => {
    m.permission = {
      workspace: { id: "w1", name: "Plant" },
      role: "admin",
      isAdmin: true,
      canManageRoles: () => false,
      isCheckingPermissions: false,
    };
    render(<Page />);
    expect(screen.getByText("settings:workspaceRoles.noAccess")).toBeTruthy();
    m.permission = {};
  });

  it("opens the editor for a custom role that grants ac:update", () => {
    m.permission = {
      workspace: { id: "w1", name: "Plant" },
      role: "role-keeper",
      isAdmin: false,
      canManageRoles: () => true,
      isCheckingPermissions: false,
    };
    render(<Page />);
    expect(screen.queryByText("settings:workspaceRoles.noAccess")).toBeNull();
    expect(screen.getByText("settings:workspaceRoles.subtitle")).toBeTruthy();
    m.permission = {};
  });
});

// Better Auth's organization rights the editor shows (workspace, members,
// invitations and role administration).
const PROVIDER_RESOURCES = ["organization", "member", "invitation", "ac"];

// Each test renders the full permission vocabulary (~50 switches), which
// takes seconds in jsdom when the machine is busy.
describe("workspace role permission editing", { timeout: 120_000 }, () => {
  it("shows role administration, membership and invitations in read-only role details", () => {
    render(<PermissionList permissions={defaultRolePayloads.admin} readOnly />);
    for (const label of [
      "Change role permissions",
      "Change member roles",
      "Invite members",
    ]) {
      expect(screen.getByRole("switch", { name: label })).toBeChecked();
      expect(screen.getByRole("switch", { name: label })).toBeDisabled();
    }
  });
  it("hides the rights of Teams, which are turned off", () => {
    expect(defaultRolePayloads.admin.team).toBeDefined();
    render(<PermissionList permissions={defaultRolePayloads.admin} readOnly />);
    expect(screen.queryByRole("switch", { name: "Edit teams" })).toBeNull();
    expect(screen.queryByText("Teams")).toBeNull();
  });
  it("can remove every permission, including all provider administrative rights", async () => {
    // The admin role's provider rights only: every switch click re-renders
    // the whole list synchronously (~0.4 s in jsdom), so clicking all of the
    // admin's ~50 rights took from 10 s to over 2 min on a busy machine and
    // overran the next test's timeout.
    const permission = Object.fromEntries(
      Object.entries(defaultRolePayloads.admin).filter(([resource]) =>
        PROVIDER_RESOURCES.includes(resource),
      ),
    );
    expect(Object.keys(permission).sort()).toEqual(
      [...PROVIDER_RESOURCES].sort(),
    );
    render(
      <CustomRoleEditor
        workspaceId="workspace"
        role={{
          id: "role",
          workspaceId: "workspace",
          role: "admin",
          permission,
          createdAt: new Date(),
        }}
        isDefault
        onDelete={() => {}}
      />,
    );
    // The "All in this group" switches are not rights of their own.
    const rights = () =>
      screen
        .queryAllByRole("switch", { checked: true })
        .filter(
          (control) =>
            !control.getAttribute("aria-label")?.startsWith("roles:areas."),
        );
    const checked = rights();
    expect(checked).toHaveLength(Object.values(permission).flat().length);
    act(() => {
      for (const control of checked) control.click();
    });
    expect(rights()).toHaveLength(0);
    fireEvent.click(
      screen.getByRole("button", {
        name: "settings:workspaceRoles.saveChanges",
      }),
    );
    await waitFor(() =>
      expect(m.update).toHaveBeenCalledWith({
        workspaceId: "workspace",
        roleName: "admin",
        permission: {},
      }),
    );
  }, 30_000);
  it("also exposes unknown stored permission entries instead of silently retaining them", () => {
    render(
      <PermissionList
        permissions={{ extension: ["future-right"] }}
        selected={{ extension: new Set(["future-right"]) }}
        onToggle={() => {}}
      />,
    );
    expect(
      screen.getByRole("switch", { name: "future-right extension" }),
    ).toBeChecked();
  });

  it("groups rights by area, in the editor's order", () => {
    render(<PermissionList permissions={defaultRolePayloads.admin} readOnly />);
    const areas = screen
      .getAllByRole("region")
      .map((region) => region.getAttribute("aria-label"));
    expect(areas).toEqual([
      "roles:areas.work",
      "roles:areas.make",
      "roles:areas.stock",
      "roles:areas.buy",
      "roles:areas.sell",
      "roles:areas.quality",
      "roles:areas.maintenance",
      "roles:areas.people",
      "roles:areas.admin",
    ]);
  });

  it("lists only the apps that are on, until Show all", () => {
    render(
      <PermissionList
        permissions={{}}
        selected={{}}
        onToggle={() => {}}
        enabledApps={new Set(["inventory"])}
      />,
    );
    expect(screen.getByRole("switch", { name: "Move stock" })).toBeTruthy();
    expect(
      screen.queryByRole("switch", { name: "Release work orders" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("switch", { name: "roles:areas.showAll" }),
    );
    expect(
      screen.getByRole("switch", { name: "Release work orders" }),
    ).toBeTruthy();
  });

  it("finds rights by their label or description", () => {
    render(<PermissionList permissions={defaultRolePayloads.admin} readOnly />);
    fireEvent.change(
      screen.getByRole("searchbox", { name: "roles:areas.searchPlaceholder" }),
      { target: { value: "price list" } },
    );
    expect(
      screen.getByRole("switch", { name: "Edit price lists" }),
    ).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Create tasks" })).toBeNull();
    fireEvent.change(
      screen.getByRole("searchbox", { name: "roles:areas.searchPlaceholder" }),
      { target: { value: "zzzz-nothing" } },
    );
    expect(screen.getByText("roles:areas.noMatches")).toBeTruthy();
  });

  it("turns a whole group on and off", () => {
    const onSetMany = vi.fn();
    render(
      <PermissionList
        permissions={{}}
        selected={{ quality_issue: new Set(["read"]) }}
        onToggle={() => {}}
        onSetMany={onSetMany}
      />,
    );
    const group = screen.getAllByRole("switch", {
      name: "roles:areas.allInGroupFor",
    });
    // Quality is the sixth area.
    fireEvent.click(group[5]);
    expect(onSetMany).toHaveBeenCalledWith(
      [
        ["quality_issue", "read"],
        ["quality_issue", "create"],
        ["quality_issue", "update"],
        ["quality_issue", "close"],
        ["gauge", "read"],
        ["gauge", "update"],
        ["controlled_document", "create"],
        ["controlled_document", "read"],
        ["controlled_document", "update"],
        ["controlled_document", "approve"],
        ["controlled_document", "delete"],
        ["risk", "create"],
        ["risk", "read"],
        ["risk", "update"],
        ["risk", "delete"],
        ["inspection_plan", "read"],
        ["inspection_plan", "update"],
      ],
      true,
    );
  });

  it("names the CSV after the workspace", () => {
    expect(rolesCsvName("Acme Plant / North")).toBe(
      "acme-plant-north-roles.csv",
    );
    expect(rolesCsvName(undefined)).toBe("workspace-roles.csv");
  });

  it("starts an empty role with reading projects, tasks and labels on", async () => {
    render(
      <DraftEditor
        workspaceId="workspace"
        existingNames={[]}
        onCreated={() => {}}
        onDiscard={() => {}}
        enabledApps={null}
      />,
    );
    fireEvent.change(
      screen.getByLabelText("settings:workspaceRoles.nameLabel"),
      {
        target: { value: "Reader" },
      },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "settings:workspaceRoles.createRole",
      }),
    );
    await waitFor(() => expect(m.create).toHaveBeenCalled());
    expect(m.create.mock.calls[0][0]).toMatchObject({
      role: "reader",
      permission: { project: ["read"], task: ["read"], label: ["read"] },
    });
  });

  it("makes a normal custom role from a template, already filled in", async () => {
    const buyer = roleTemplates.find((template) => template.key === "buyer");
    if (!buyer) throw new Error("no buyer template");
    const onCreated = vi.fn();
    render(
      <DraftEditor
        workspaceId="workspace"
        existingNames={["viewer", "member", "admin", "owner", "guest", "buyer"]}
        onCreated={onCreated}
        onDiscard={() => {}}
        template={buyer}
        enabledApps={null}
      />,
    );
    // "buyer" is taken, so the name moves on.
    expect(screen.getByDisplayValue("buyer 2")).toBeTruthy();
    expect(
      screen.getByRole("switch", { name: "Release purchase orders" }),
    ).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Delete tasks" }),
    ).not.toBeChecked();
    fireEvent.click(
      screen.getByRole("button", {
        name: "settings:workspaceRoles.createRole",
      }),
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("buyer 2"));
    const sent = m.create.mock.calls[0][0];
    expect(sent.role).toBe("buyer 2");
    expect([...sent.permission.purchase_order].sort()).toEqual(
      [...buyer.permissions.purchase_order].sort(),
    );
    expect(sent.permission).not.toHaveProperty("organization");
  });
});
