import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  projectTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import { floorScene, ok } from "./helpers/production-floor";

// A preventive plan that counts the pieces made at its work center: the
// count a reader sees leaves out projects they can't see, while the plan
// itself counts every piece the machine made.

beforeEach(async () => {
  await resetTestDatabase();
});

describe("a plan that counts pieces", () => {
  it("shows a reader only the pieces of projects they can see", async () => {
    const s = await floorScene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "maintenance",
      enabled: true,
      enabledBy: s.owner.id,
    });
    // The plan lives in an open project; the orders in another one.
    const { project: upkeep } = await createProjectFixture({
      workspaceId: s.workspaceId,
      name: "Upkeep",
      slug: "UPK",
    });
    const start = new Date(Date.now() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const plan = await ok(
      await s.request(
        s.owner,
        "POST",
        `/maintenance/workspace/${s.workspaceId}/plans`,
        {
          name: "Sharpen the saw",
          projectId: upkeep.id,
          workCenterId: s.saw,
          frequency: "yearly",
          startDate: start,
          usage: { meter: "pieces", every: 8 },
        },
      ),
    );
    await ok(await s.good(s.owner, s.first.cut, "6"));
    const usage = async (as: typeof s.owner) =>
      (await ok(await s.request(as, "GET", `/maintenance/plans/${plan.id}`)))
        .usage;
    expect(await usage(s.owner)).toMatchObject({ used: 6, due: false });
    // The order's project goes private; Mia isn't in it.
    const mia = await addPerson(s.workspaceId, "Mia");
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    expect(await usage(mia)).toMatchObject({ used: 0 });
    expect(await usage(s.owner)).toMatchObject({ used: 6 });
    // The machine still wears: two more make the order.
    await ok(await s.good(s.owner, s.first.cut, "2"));
    const made = await ok(
      await s.request(
        s.owner,
        "POST",
        `/maintenance/plans/${plan.id}/generate-now`,
      ),
    );
    expect(made.created).toBe(1);
  });
});
