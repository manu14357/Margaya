import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  workspaceAppTable,
  workspaceAutomationRuleVersionTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { forgetWorkspaceRules } from "../../apps/api/src/workspace-rule/engine";
import { MAX_RULE_VERSIONS } from "../../apps/api/src/workspace-rule/versions";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// Versions of workspace rules: each save that changes the rule is kept;
// bringing one back is an ordinary checked save.

type User = typeof schema.userTable.$inferSelect;

beforeEach(async () => {
  await resetTestDatabase();
  forgetWorkspaceRules();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "quality",
    enabled: true,
    enabledBy: owner.id,
  });
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const rules = `/workspace-automation/${workspace.id}`;
  const created = await request(owner, "POST", rules, {
    name: "Tell the owner",
    trigger: { type: "quality_issue_created" },
    actions: [{ type: "notify", userIds: [owner.id], message: "First" }],
  });
  expect(created.status, await created.clone().text()).toBe(200);
  const rule = (await created.json()) as { id: string };
  return { owner, member, workspace, request, rules, ruleId: rule.id };
}

type Versions = {
  versions: {
    id: string;
    version: number;
    current: boolean;
    name: string;
    actions: { message?: string }[];
    restorable: boolean;
    savedBy: { id: string; name: string | null } | null;
  }[];
};

describe("workspace rule versions", () => {
  it("keeps a version per change, not per switch, and brings one back", async () => {
    const s = await scene();
    const path = `${s.rules}/${s.ruleId}`;
    const changed = await s.request(s.owner, "PATCH", path, {
      actions: [{ type: "notify", userIds: [s.owner.id], message: "Second" }],
    });
    expect(changed.status).toBe(200);
    expect(
      (await s.request(s.owner, "PATCH", path, { enabled: false })).status,
    ).toBe(200);

    const listed = await s.request(s.owner, "GET", `${path}/versions`);
    expect(listed.status).toBe(200);
    const { versions } = (await listed.json()) as Versions;
    expect(versions.map((one) => [one.version, one.current])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(versions[1]?.actions[0]?.message).toBe("First");
    expect(versions[0]?.savedBy?.id).toBe(s.owner.id);

    const restored = await s.request(
      s.owner,
      "POST",
      `${path}/versions/${versions[1]?.id}/restore`,
    );
    expect(restored.status, await restored.clone().text()).toBe(200);
    const rule = (await restored.json()) as {
      enabled: boolean;
      actions: { message?: string }[];
    };
    expect(rule.actions[0]?.message).toBe("First");
    // The switch stays where it was.
    expect(rule.enabled).toBe(false);

    const after = (await (
      await s.request(s.owner, "GET", `${path}/versions`)
    ).json()) as Versions;
    expect(after.versions[0]).toMatchObject({ version: 3, current: true });
  });

  it("keeps the newest versions only", async () => {
    const s = await scene();
    const path = `${s.rules}/${s.ruleId}`;
    for (let index = 0; index < MAX_RULE_VERSIONS + 2; index += 1) {
      const response = await s.request(s.owner, "PATCH", path, {
        name: `Tell the owner ${index}`,
      });
      expect(response.status).toBe(200);
    }
    const rows = await db
      .select({ version: workspaceAutomationRuleVersionTable.version })
      .from(workspaceAutomationRuleVersionTable)
      .where(eq(workspaceAutomationRuleVersionTable.ruleId, s.ruleId));
    expect(rows).toHaveLength(MAX_RULE_VERSIONS);
    expect(Math.min(...rows.map((row) => row.version))).toBe(4);
  });

  it("refuses members, other workspaces' versions and versions that no longer fit", async () => {
    const s = await scene();
    const path = `${s.rules}/${s.ruleId}`;
    expect((await s.request(s.member, "GET", `${path}/versions`)).status).toBe(
      403,
    );
    const { versions } = (await (
      await s.request(s.owner, "GET", `${path}/versions`)
    ).json()) as Versions;
    const versionId = versions[0]?.id ?? "";
    expect(
      (
        await s.request(
          s.member,
          "POST",
          `${path}/versions/${versionId}/restore`,
        )
      ).status,
    ).toBe(403);

    const other = await createWorkspaceMember({ role: "owner" });
    const foreign = await s.request(
      other.user,
      "POST",
      `/workspace-automation/${other.workspace.id}/${s.ruleId}/versions/${versionId}/restore`,
    );
    expect(foreign.status).toBe(404);

    await db
      .update(workspaceAutomationRuleVersionTable)
      .set({ trigger: { type: "no_longer_a_trigger" } })
      .where(eq(workspaceAutomationRuleVersionTable.id, versionId));
    const outdated = await s.request(
      s.owner,
      "POST",
      `${path}/versions/${versionId}/restore`,
    );
    expect(outdated.status).toBe(409);
    const listed = (await (
      await s.request(s.owner, "GET", `${path}/versions`)
    ).json()) as Versions;
    expect(listed.versions[0]?.restorable).toBe(false);
  });
});
