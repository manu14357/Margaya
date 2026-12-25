import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  notificationTable,
  taskTable,
  workspaceAppTable,
  workspaceAutomationRunTable,
} from "../../apps/api/src/database/schema";
import { publishEvent } from "../../apps/api/src/events";
import {
  forgetWorkspaceRules,
  settleWorkspaceRuleRuns,
} from "../../apps/api/src/workspace-rule/engine";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import { hoursScene, MONDAY } from "./helpers/people-hours";

// Workspace rules on handed-in weeks: they fire on hand-in, approval and
// send-back, name the person and the Monday but never the hours, and tell
// only people who sign off everyone's weeks.

type Run = { ruleId: string; outcome: string; record: { id: string } | null };

beforeEach(async () => {
  await resetTestDatabase();
  forgetWorkspaceRules();
});

async function rulesScene() {
  const s = await hoursScene();
  const rules = `/workspace-automation/${s.workspaceId}`;
  const make = async (type: string, actions: unknown[]) => {
    const response = await s.request(s.owner, "POST", rules, {
      name: `On ${type}`,
      trigger: { type },
      actions,
    } as never);
    expect(response.status, await response.clone().text()).toBe(200);
    return ((await response.json()) as { id: string }).id;
  };
  const handIn = async () => {
    const logged = await s.log(
      s.mia,
      `${MONDAY}T08:00:00.000Z`,
      `${MONDAY}T10:30:00.000Z`,
    );
    expect(logged.status).toBe(200);
    const response = await s.submit(s.mia);
    expect(response.status, await response.clone().text()).toBe(200);
    await settleWorkspaceRuleRuns();
    return ((await response.json()) as { id: string }).id;
  };
  const runs = async () => {
    const response = await s.request(s.owner, "GET", `${rules}/runs`);
    return ((await response.json()) as { runs: Run[] }).runs;
  };
  return { ...s, make, handIn, runs };
}

describe("workspace rules on weeks", () => {
  it("make a task when a week is handed in, named without its hours", async () => {
    const s = await rulesScene();
    const { project: payroll } = await createProjectFixture({
      workspaceId: s.workspaceId,
      name: "Payroll",
      slug: "PAY",
    });
    const ruleId = await s.make("time_week_submitted", [
      {
        type: "create_task",
        projectId: payroll.id,
        title: "Check {{record.title}}",
      },
    ]);
    const weekId = await s.handIn();
    const tasks = await db
      .select({ title: taskTable.title })
      .from(taskTable)
      .where(eq(taskTable.projectId, payroll.id));
    expect(tasks.map((task) => task.title)).toEqual([
      `Check Mia Maker, ${MONDAY}`,
    ]);
    expect(await s.runs()).toEqual([
      expect.objectContaining({
        ruleId,
        outcome: "success",
        record: expect.objectContaining({ id: weekId }),
      }),
    ]);
  });

  it("tell only those who sign off every week, on approval and send-back", async () => {
    const s = await rulesScene();
    const notify = [
      { type: "notify", userIds: [s.admin.id, s.lead.id, s.mia.id] },
    ];
    await s.make("time_week_approved", notify);
    await s.make("time_week_returned", notify);
    const weekId = await s.handIn();
    expect(await s.runs()).toEqual([]);

    const sentBack = await s.decide(s.lead, weekId, "return", "Missing Friday");
    expect(sentBack.status).toBe(200);
    await settleWorkspaceRuleRuns();
    expect((await s.submit(s.mia)).status).toBe(200);
    const approved = await s.decide(s.lead, weekId, "approve");
    expect(approved.status).toBe(200);
    await settleWorkspaceRuleRuns();

    const notices = await db
      .select({
        userId: notificationTable.userId,
        title: notificationTable.title,
        content: notificationTable.content,
      })
      .from(notificationTable)
      .where(eq(notificationTable.type, "automation_notice"));
    // The lead decides Mia's week but doesn't read everyone's: no rule text.
    expect(notices.map((notice) => notice.userId)).toEqual([
      s.admin.id,
      s.admin.id,
    ]);
    for (const notice of notices) {
      const text = JSON.stringify(notice);
      expect(withoutIds(text)).not.toMatch(/2\.5|150|Missing Friday/);
    }
    expect((await s.runs()).map((run) => run.outcome)).toEqual([
      "success",
      "success",
    ]);
  });

  it("stay quiet while the People app is off", async () => {
    const s = await rulesScene();
    await s.make("time_week_submitted", [
      { type: "notify", userIds: [s.admin.id] },
    ]);
    const weekId = await s.handIn();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "people"),
        ),
      );
    forgetWorkspaceRules();
    // An event still on its way when the app went off.
    await publishEvent("time_week.submitted", {
      workspaceId: s.workspaceId,
      weekId,
      personId: s.mia.id,
      weekStart: MONDAY,
    });
    await settleWorkspaceRuleRuns();
    const runs = await db
      .select({ id: workspaceAutomationRunTable.id })
      .from(workspaceAutomationRunTable)
      .where(eq(workspaceAutomationRunTable.workspaceId, s.workspaceId));
    expect(runs).toHaveLength(1);
  });
});
