import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  projectMemberTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { auditEntry, auditRows, authClient } from "./helpers/audit-log";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";

beforeEach(() => resetTestDatabase());

type Invitation = { id: string; email: string; organizationId: string };
type Member = { id: string; userId: string; role: string };

async function workspaceScene() {
  const client = authClient();
  const owner = await client.signup("Owen");
  const workspace = await client.ok<{ id: string; name: string }>(
    "/organization/create",
    { name: "Audit Co", slug: `audit-${owner.id.slice(0, 8).toLowerCase()}` },
    owner.cookie,
  );
  const workspaceId = workspace.id;

  /** Invites and accepts; returns the new member. */
  const join = async (name: string, role = "member") => {
    const user = await client.signup(name);
    const invitation = await client.ok<Invitation>(
      "/organization/invite-member",
      { email: user.email, role, organizationId: workspaceId },
      owner.cookie,
    );
    const accepted = await client.ok<{ member: Member }>(
      "/organization/accept-invitation",
      { invitationId: invitation.id },
      user.cookie,
    );
    return { ...user, memberId: accepted.member.id, invitation };
  };

  return { ...client, owner, workspaceId, join };
}

describe("audit log: membership and workspace (Better Auth routes)", () => {
  it("records the workspace creation by its creator", async () => {
    const s = await workspaceScene();
    const entry = await auditEntry(s.workspaceId, "workspace.created");
    expect(entry).toMatchObject({
      actorType: "user",
      actorUserId: s.owner.id,
      actorName: "Owen",
      targetType: "workspace",
      targetId: s.workspaceId,
      targetLabel: "Audit Co",
    });
  });

  it("records invitations sent, revoked and accepted with the right actor", async () => {
    const s = await workspaceScene();
    const carol = await s.ok<Invitation>(
      "/organization/invite-member",
      {
        email: "carol@example.com",
        role: "admin",
        organizationId: s.workspaceId,
      },
      s.owner.cookie,
    );
    await s.ok(
      "/organization/cancel-invitation",
      { invitationId: carol.id },
      s.owner.cookie,
    );
    const bob = await s.join("Bob");

    const invited = await auditRows(s.workspaceId, "member.invited");
    expect(invited.map((row) => row.targetLabel).sort()).toEqual(
      ["carol@example.com", bob.email].sort(),
    );
    const carolInvite = invited.find((row) => row.targetId === carol.id);
    expect(carolInvite).toMatchObject({
      actorUserId: s.owner.id,
      targetType: "invitation",
      metadata: { role: "admin" },
      userAgent: "AuditTest/1.0",
    });

    expect(
      await auditEntry(s.workspaceId, "member.invitation_revoked"),
    ).toMatchObject({
      actorUserId: s.owner.id,
      targetId: carol.id,
      targetLabel: "carol@example.com",
    });
    expect(
      await auditEntry(s.workspaceId, "member.invitation_accepted"),
    ).toMatchObject({
      actorType: "user",
      actorUserId: bob.id,
      actorName: "Bob",
      targetId: bob.invitation.id,
      metadata: { role: "member" },
    });
  });

  it("records role changes, ownership transfer, removal and leaving", async () => {
    const s = await workspaceScene();
    const bob = await s.join("Bob");
    const dave = await s.join("Dave");

    await s.ok(
      "/organization/update-member-role",
      { memberId: bob.memberId, role: "admin", organizationId: s.workspaceId },
      s.owner.cookie,
    );
    expect(
      await auditEntry(s.workspaceId, "member.role_changed"),
    ).toMatchObject({
      actorUserId: s.owner.id,
      targetType: "user",
      targetId: bob.id,
      targetLabel: "Bob",
      metadata: { changes: { role: { before: "member", after: "admin" } } },
    });

    await s.ok(
      "/organization/update-member-role",
      { memberId: bob.memberId, role: "owner", organizationId: s.workspaceId },
      s.owner.cookie,
    );
    expect(
      await auditEntry(s.workspaceId, "workspace.ownership_transferred"),
    ).toMatchObject({
      actorUserId: s.owner.id,
      targetId: bob.id,
      metadata: { changes: { role: { before: "admin", after: "owner" } } },
    });

    await s.ok(
      "/organization/remove-member",
      { memberIdOrEmail: dave.memberId, organizationId: s.workspaceId },
      bob.cookie,
    );
    expect(await auditEntry(s.workspaceId, "member.removed")).toMatchObject({
      actorUserId: bob.id,
      targetId: dave.id,
      targetLabel: "Dave",
      metadata: { role: "member" },
    });

    await s.ok(
      "/organization/leave",
      { organizationId: s.workspaceId },
      s.owner.cookie,
    );
    expect(await auditEntry(s.workspaceId, "member.left")).toMatchObject({
      actorUserId: s.owner.id,
      targetId: s.owner.id,
      targetLabel: "Owen",
    });
  });

  it("records custom roles created, updated and deleted with permission changes", async () => {
    const s = await workspaceScene();
    const created = await s.ok<{ roleData: { id: string } }>(
      "/organization/create-role",
      {
        role: "auditor",
        permission: { audit_log: ["read"], project: ["read"] },
        organizationId: s.workspaceId,
      },
      s.owner.cookie,
    );
    expect(await auditEntry(s.workspaceId, "role.created")).toMatchObject({
      targetType: "role",
      targetId: created.roleData.id,
      targetLabel: "auditor",
      metadata: { permissions: ["audit_log:read", "project:read"] },
    });

    await s.ok(
      "/organization/update-role",
      {
        roleName: "auditor",
        organizationId: s.workspaceId,
        data: { permission: { audit_log: ["read"], task: ["read"] } },
      },
      s.owner.cookie,
    );
    expect(await auditEntry(s.workspaceId, "role.updated")).toMatchObject({
      targetId: created.roleData.id,
      metadata: { added: ["task:read"], removed: ["project:read"] },
    });

    await s.ok(
      "/organization/delete-role",
      { roleName: "auditor", organizationId: s.workspaceId },
      s.owner.cookie,
    );
    expect(await auditEntry(s.workspaceId, "role.deleted")).toMatchObject({
      actorUserId: s.owner.id,
      targetId: created.roleData.id,
      targetLabel: "auditor",
    });
  });

  it("refuses a role name that would not work as one", async () => {
    const s = await workspaceScene();
    for (const role of ["", "  ", "planner,admin", "x".repeat(65)]) {
      const refused = await s.call(
        "/organization/create-role",
        { role, permission: { task: ["read"] }, organizationId: s.workspaceId },
        s.owner.cookie,
      );
      expect(refused.status, JSON.stringify(role)).toBe(400);
    }
  });

  it("keeps a role that an open invitation promises, and every role's name", async () => {
    const s = await workspaceScene();
    const role = "auditor";
    const create = { role, permission: { task: ["read"] } };
    const at = { organizationId: s.workspaceId };
    await s.ok(
      "/organization/create-role",
      { ...create, ...at },
      s.owner.cookie,
    );
    const invitation = await s.ok<{ id: string }>(
      "/organization/invite-member",
      { email: "later@example.com", role, ...at },
      s.owner.cookie,
    );
    const refused = async (path: string, body: object) => {
      const response = await s.call(path, { ...body, ...at }, s.owner.cookie);
      expect(response.status).toBe(400);
      return response.text();
    };
    expect(
      await refused("/organization/delete-role", { roleName: role }),
    ).toContain("An open invitation uses this role");
    expect(
      await refused("/organization/update-role", {
        roleName: role,
        data: { roleName: "reviewer" },
      }),
    ).toContain("name can't be changed");
    expect(
      await refused("/organization/delete-role", { roleName: "viewer" }),
    ).toContain("can't be deleted");

    await s.ok(
      "/organization/cancel-invitation",
      { invitationId: invitation.id },
      s.owner.cookie,
    );

    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db.insert(projectMemberTable).values({
      projectId: project.id,
      userId: s.owner.id,
      role,
    });
    expect(
      await refused("/organization/delete-role", { roleName: role }),
    ).toContain("has this role in a project");
    await db.delete(projectMemberTable);

    const [policy] = await db
      .insert(approvalPolicyTable)
      .values({
        workspaceId: s.workspaceId,
        recordType: "change_request",
        name: "Big changes",
        approverRoles: [role],
      })
      .returning();
    expect(
      await refused("/organization/delete-role", { roleName: role }),
    ).toContain('approval policy \\"Big changes\\"');

    // Someone who may not delete roles hears that, not where this one is used.
    const viewer = await s.signup("Vera");
    await db.insert(workspaceUserTable).values({
      workspaceId: s.workspaceId,
      userId: viewer.id,
      role: "viewer",
      joinedAt: new Date(),
    });
    for (const [path, body] of [
      ["/organization/delete-role", { roleName: role }],
      [
        "/organization/update-role",
        { roleName: role, data: { roleName: "reviewer" } },
      ],
    ] as const) {
      const turned = await s.call(path, { ...body, ...at }, viewer.cookie);
      expect(turned.status, path).toBe(403);
      expect(await turned.text()).not.toMatch(/Big changes|be changed/);
    }

    await db
      .delete(approvalPolicyTable)
      .where(eq(approvalPolicyTable.id, policy?.id ?? ""));
    await s.ok(
      "/organization/delete-role",
      { roleName: role, ...at },
      s.owner.cookie,
    );
  });

  it("records workspace settings changes as a before/after diff", async () => {
    const s = await workspaceScene();
    await s.ok(
      "/organization/update",
      { organizationId: s.workspaceId, data: { name: "Renamed Co" } },
      s.owner.cookie,
    );
    const entry = await auditEntry(s.workspaceId, "workspace.updated");
    expect(entry).toMatchObject({
      actorUserId: s.owner.id,
      targetLabel: "Renamed Co",
      metadata: {
        changes: { name: { before: "Audit Co", after: "Renamed Co" } },
      },
    });

    // Saving the same values changes nothing and records nothing.
    await s.ok(
      "/organization/update",
      { organizationId: s.workspaceId, data: { name: "Renamed Co" } },
      s.owner.cookie,
    );
    expect(await auditRows(s.workspaceId, "workspace.updated")).toHaveLength(1);
  });

  it("checks a workspace's name, short name and logo when it changes", async () => {
    const s = await workspaceScene();
    for (const data of [
      { name: "   " },
      { name: "x".repeat(101) },
      { slug: "../up" },
      { logo: "javascript:alert(1)" },
    ]) {
      const refused = await s.call(
        "/organization/update",
        { organizationId: s.workspaceId, data },
        s.owner.cookie,
      );
      expect(refused.status, JSON.stringify(data)).toBe(400);
    }
    const saved = await s.ok<{ name: string }>(
      "/organization/update",
      { organizationId: s.workspaceId, data: { name: "  שלום  " } },
      s.owner.cookie,
    );
    expect(saved.name).toBe("שלום");
  });

  it("records API keys created and revoked in the owner's workspaces without the key", async () => {
    const s = await workspaceScene();
    const created = await s.ok<{ id: string; key: string }>(
      "/api-key/create",
      { name: "CI deploys" },
      s.owner.cookie,
    );
    expect(created.key).toBeTruthy();
    expect(await auditEntry(s.workspaceId, "api_key.created")).toMatchObject({
      actorType: "user",
      actorUserId: s.owner.id,
      targetType: "api_key",
      targetId: created.id,
      targetLabel: "CI deploys",
    });

    // A key can't manage members on Better Auth's routes: a leaked one must
    // never let someone else in. Nothing is invited, so nothing is recorded.
    const viaKey = await s.call(
      "/organization/invite-member",
      {
        email: "keyed@example.com",
        role: "member",
        organizationId: s.workspaceId,
      },
      "",
      { "x-api-key": created.key },
    );
    expect(viaKey.status, await viaKey.clone().text()).toBe(403);
    const keyed = (await auditRows(s.workspaceId, "member.invited")).find(
      (row) => row.targetLabel === "keyed@example.com",
    );
    expect(keyed).toBeUndefined();

    await s.ok("/api-key/delete", { keyId: created.id }, s.owner.cookie);
    expect(await auditEntry(s.workspaceId, "api_key.revoked")).toMatchObject({
      actorUserId: s.owner.id,
      targetId: created.id,
      targetLabel: "CI deploys",
    });

    const everything = JSON.stringify(await auditRows(s.workspaceId));
    expect(everything).not.toContain(created.key);
    expect(everything).not.toContain(created.key.slice(-12));
  });
});
