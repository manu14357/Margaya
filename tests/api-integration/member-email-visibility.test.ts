import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { projectMemberTable } from "../../apps/api/src/database/schema";
import { type AuthUser, authClient, ORIGIN } from "./helpers/audit-log";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";

type Member = { id: string; name: string; email?: string; role: string };

// Who sees other members' email addresses (workspace setting
// memberEmailVisibility), and the paged members list. Real sessions, so the
// auth server's own member reads are covered next to the API's.
describe("API integration: member email visibility and the paged members list", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  async function scene() {
    const client = authClient();
    const owner = await client.signup("Olive");
    const workspace = await client.ok<{ id: string }>(
      "/organization/create",
      { name: "Mail Co", slug: `mail-${owner.id.slice(0, 8).toLowerCase()}` },
      owner.cookie,
    );
    const join = async (name: string, role: string) => {
      const user = await client.signup(name);
      const invitation = await client.ok<{ id: string }>(
        "/organization/invite-member",
        { email: user.email, role, organizationId: workspace.id },
        owner.cookie,
      );
      await client.ok(
        "/organization/accept-invitation",
        { invitationId: invitation.id },
        user.cookie,
      );
      return user;
    };
    const admin = await join("Adam", "admin");
    const member = await join("Mia", "member");
    const viewer = await join("Vic", "viewer");
    await client.ok(
      "/organization/invite-member",
      {
        email: "pending@example.com",
        role: "member",
        organizationId: workspace.id,
      },
      owner.cookie,
    );
    const w = workspace.id;
    const request = (path: string, user: AuthUser, init: RequestInit = {}) =>
      client.app.request(path, {
        ...init,
        headers: {
          Origin: ORIGIN,
          Cookie: user.cookie,
          "content-type": "application/json",
          ...(init.headers ?? {}),
        },
      });
    const members = async (user: AuthUser, query = "") => {
      const response = await request(
        `/api/workspace/${w}/members${query}`,
        user,
      );
      expect(response.status, await response.clone().text()).toBe(200);
      return (await response.json()) as Member[];
    };
    const setVisibility = (user: AuthUser, value: string) =>
      request(`/api/workspace/${w}/settings`, user, {
        method: "PATCH",
        body: JSON.stringify({ memberEmailVisibility: value }),
      });
    return {
      owner,
      admin,
      member,
      viewer,
      everyone: [owner, admin, member, viewer],
      workspaceId: w,
      request,
      members,
      setVisibility,
    };
  }

  it("shows everyone's email to every member by default", async () => {
    const s = await scene();
    const settings = await s.request(
      `/api/workspace/${s.workspaceId}/settings`,
      s.member,
    );
    expect(await settings.json()).toMatchObject({
      memberEmailVisibility: "everyone",
    });
    for (const viewer of [s.member, s.viewer]) {
      const list = await s.members(viewer);
      expect(list).toHaveLength(4);
      expect(list.every((row) => typeof row.email === "string")).toBe(true);
    }
  });

  it("lets only roles with workspace settings rights change who sees emails", async () => {
    const s = await scene();
    expect((await s.setVisibility(s.member, "admins")).status).toBe(403);
    expect((await s.setVisibility(s.viewer, "admins")).status).toBe(403);
    expect((await s.setVisibility(s.admin, "nobody")).status).toBe(400);
    const saved = await s.setVisibility(s.admin, "admins");
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      memberEmailVisibility: "admins",
    });
    const [row] = await db
      .select({ value: schema.workspaceTable.memberEmailVisibility })
      .from(schema.workspaceTable)
      .where(eq(schema.workspaceTable.id, s.workspaceId));
    expect(row?.value).toBe("admins");
    expect((await s.setVisibility(s.owner, "everyone")).status).toBe(200);
  });

  it("leaves other members' emails out for members and viewers once admins only", async () => {
    const s = await scene();
    expect((await s.setVisibility(s.owner, "admins")).status).toBe(200);
    const w = s.workspaceId;
    const { project } = await createProjectFixture({ workspaceId: w });
    await db.insert(projectMemberTable).values(
      s.everyone.map((user) => ({
        projectId: project.id,
        userId: user.id,
        role: "member",
      })),
    );

    for (const caller of [s.member, s.viewer]) {
      const list = await s.members(caller);
      expect(list).toHaveLength(4);
      for (const row of list) {
        if (row.id === caller.id) expect(row.email).toBe(caller.email);
        else expect(row).not.toHaveProperty("email");
      }

      const profile = await s.request(
        `/api/workspace/${w}/members/${s.owner.id}`,
        caller,
      );
      expect(profile.status).toBe(200);
      expect(await profile.json()).not.toHaveProperty("email");
      const own = await s.request(
        `/api/workspace/${w}/members/${caller.id}`,
        caller,
      );
      expect(await own.json()).toMatchObject({ email: caller.email });

      const access = await s.request(
        `/api/project/${project.id}/access`,
        caller,
      );
      expect(access.status).toBe(200);
      const accessBody = await access.text();
      expect(accessBody).toContain(caller.email);
      expect(accessBody).not.toContain(s.owner.email);

      // The auth server's member reads follow the same setting.
      const query = `organizationId=${w}`;
      const listed = await s.request(
        `/api/auth/organization/list-members?${query}`,
        caller,
      );
      expect(listed.status).toBe(200);
      const listedBody = await listed.text();
      const authList = JSON.parse(listedBody) as {
        members: { userId: string }[];
        total: number;
      };
      expect(authList.members).toHaveLength(4);
      expect(listedBody).toContain(caller.email);
      for (const other of s.everyone.filter((u) => u.id !== caller.id)) {
        expect(listedBody).not.toContain(other.email);
      }
      const full = await s.request(
        `/api/auth/organization/get-full-organization?${query}`,
        caller,
      );
      const fullBody = await full.text();
      expect(full.status).toBe(200);
      expect(
        (JSON.parse(fullBody) as { members: unknown[] }).members,
      ).toHaveLength(4);
      expect(fullBody).not.toContain(s.owner.email);
      expect(fullBody).not.toContain("pending@example.com");
      const invitations = await s.request(
        `/api/auth/organization/list-invitations?${query}`,
        caller,
      );
      expect(await invitations.json()).toEqual([]);
    }

    // Owners and admins (member:update) keep every address.
    for (const caller of [s.owner, s.admin]) {
      const list = await s.members(caller);
      expect(list.every((row) => typeof row.email === "string")).toBe(true);
      const listed = await s.request(
        `/api/auth/organization/list-members?organizationId=${w}`,
        caller,
      );
      const listedBody = await listed.text();
      for (const user of s.everyone) expect(listedBody).toContain(user.email);
      const invitations = await s.request(
        `/api/auth/organization/list-invitations?organizationId=${w}`,
        caller,
      );
      expect(await invitations.text()).toContain("pending@example.com");
      const access = await s.request(
        `/api/project/${project.id}/access`,
        caller,
      );
      expect(await access.text()).toContain(s.member.email);
    }

    // Switching back shows them again.
    expect((await s.setVisibility(s.admin, "everyone")).status).toBe(200);
    const again = await s.members(s.member);
    expect(again.every((row) => typeof row.email === "string")).toBe(true);
  });

  it("pages the members list by name when asked, and returns everyone otherwise", async () => {
    const s = await scene();
    const all = await s.members(s.member);
    expect(all).toHaveLength(4);

    const first = await s.members(s.member, "?limit=2");
    expect(first.map((row) => row.name)).toEqual(["Adam", "Mia"]);
    const second = await s.members(s.member, `?limit=2&cursor=${first[1]?.id}`);
    expect(second.map((row) => row.name)).toEqual(["Olive", "Vic"]);
    const done = await s.members(s.member, `?limit=2&cursor=${second[1]?.id}`);
    expect(done).toEqual([]);
    const cursorOnly = await s.members(s.member, `?cursor=${first[0]?.id}`);
    expect(cursorOnly.map((row) => row.name)).toEqual(["Mia", "Olive", "Vic"]);

    const bad = (query: string) =>
      s
        .request(`/api/workspace/${s.workspaceId}/members${query}`, s.member)
        .then((response) => response.status);
    expect(await bad("?limit=0")).toBe(400);
    expect(await bad("?limit=501")).toBe(400);
    expect(await bad("?limit=abc")).toBe(400);
    // A cursor must be a member of this workspace.
    expect(await bad("?cursor=user-unknown")).toBe(400);
  });
});
