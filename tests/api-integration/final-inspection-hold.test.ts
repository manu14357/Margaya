import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inspectionLotTable,
  inspectionPlanTable,
  lotTable,
  workOrderTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import {
  holdFinalOutput,
  holdReceivedOutput,
  releaseFinalOutput,
  settleFinalOutput,
} from "../../apps/api/src/inspection-lot/final-hold";
import { inTransaction } from "../../apps/api/src/inspection-lot/service";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import { floorScene } from "./helpers/production-floor";

// Finished goods wait for their final inspection: the batches a work order
// made are held while its final lot is open, freed when it is accepted and
// rejected when it is rejected; goods received meanwhile follow the lot.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await floorScene();
  const [plan] = await db
    .insert(inspectionPlanTable)
    .values({
      workspaceId: s.workspaceId,
      familyId: "family-final",
      number: "IP-1",
      name: "Final",
      usage: "final",
      itemId: s.itemId,
      status: "active",
    })
    .returning();
  const batch = async (number: string) => {
    const [row] = await db
      .insert(lotTable)
      .values({
        workspaceId: s.workspaceId,
        itemId: s.itemId,
        number,
        kind: "batch",
        workOrderId: s.first.id,
      })
      .returning();
    return row?.id ?? "";
  };
  const finalLot = async (status: "pending" | "accepted" = "pending") => {
    const [row] = await db
      .insert(inspectionLotTable)
      .values({
        workspaceId: s.workspaceId,
        number: `IL-${Math.random().toString(36).slice(2, 7)}`,
        planId: plan?.id ?? "",
        familyId: "family-final",
        itemId: s.itemId,
        source: "final",
        workOrderId: s.first.id,
        lotSize: "10",
        sampleSize: 2,
        status,
      })
      .returning();
    if (!row) throw new Error("no lot");
    return row;
  };
  const statuses = async (ids: string[]) =>
    Object.fromEntries(
      (
        await db
          .select({ id: lotTable.id, status: lotTable.status })
          .from(lotTable)
          .where(inArray(lotTable.id, ids))
      ).map((row) => [row.id, row.status]),
    );
  const decide = async (id: string, status: "accepted" | "rejected") => {
    await db
      .update(inspectionLotTable)
      .set({ status, decidedBy: s.owner.id, decidedAt: new Date() })
      .where(eq(inspectionLotTable.id, id));
    await inTransaction((context) => settleFinalOutput(context, id));
  };
  return { ...s, batch, finalLot, statuses, decide };
}

describe("final inspection holds finished goods", () => {
  it("says so when its order is closed before it is decided", async () => {
    const s = await scene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "quality",
      enabled: true,
      enabledBy: s.owner.id,
    });
    await db
      .update(workOrderTable)
      .set({ status: "completed", completedAt: new Date() })
      .where(eq(workOrderTable.id, s.first.id));
    const lot = await s.finalLot();
    const order = `/production/${s.workspaceId}/orders/${s.first.id}`;
    const codes = async () => {
      const answer = await s.request(
        s.owner,
        "GET",
        `${order}/check?action=close`,
      );
      const body = (await answer.json()) as { problems: { code: string }[] };
      return body.problems.map(({ code }) => code);
    };
    expect(await codes()).toContain("final_inspection_open");
    const closed = await s.request(s.owner, "POST", `${order}/close`, {
      acknowledgedWarnings: ["final_inspection_open"],
    });
    expect(closed.status, await closed.clone().text()).toBe(200);
    // Still among the open ones, found by the order and saying it is closed.
    const list = await s.request(
      s.owner,
      "GET",
      `/quality/workspace/${s.workspaceId}/inspection-lots?status=open&workOrderId=${s.first.id}`,
    );
    const { lots } = (await list.json()) as {
      lots: { id: string; workOrder: { status: string } }[];
    };
    expect(lots.map((one) => [one.id, one.workOrder.status])).toEqual([
      [lot.id, "closed"],
    ]);
  });

  it("is decided as a whole: a part can't be accepted, and nothing is freed", async () => {
    const s = await scene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "quality",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const a = await s.batch("FG-1");
    const lot = await s.finalLot();
    await inTransaction((context) => holdFinalOutput(context, lot, s.owner.id));
    const path = `/quality/inspection-lot/${lot.id}`;
    const part = await s.request(s.owner, "POST", `${path}/decide`, {
      result: "accepted",
      acceptedQuantity: "7",
      note: "Sorted; 3 cracked",
    });
    expect(part.status, await part.clone().text()).toBe(400);
    expect((await s.statuses([a]))[a]).toBe("on_hold");

    const inspector = await addWorkspaceMember(s.workspaceId, "member");
    // One already waiting for review can't be approved, only sent back.
    await db
      .update(inspectionLotTable)
      .set({
        status: "in_review",
        proposedResult: "accepted",
        acceptedQuantity: "7",
        decisionNote: "Sorted; 3 cracked",
        decidedBy: inspector.id,
        decidedAt: new Date(),
      })
      .where(eq(inspectionLotTable.id, lot.id));
    const approved = await s.request(s.owner, "POST", `${path}/review`, {
      approve: true,
    });
    expect(approved.status, await approved.clone().text()).toBe(409);
    expect((await s.statuses([a]))[a]).toBe("on_hold");
    const back = await s.request(s.owner, "POST", `${path}/review`, {
      approve: false,
      note: "Decide the whole lot",
    });
    expect(back.status, await back.clone().text()).toBe(200);

    const whole = await s.request(s.owner, "POST", `${path}/decide`, {
      result: "accepted",
    });
    expect(whole.status, await whole.clone().text()).toBe(200);
    expect((await s.statuses([a]))[a]).toBe("available");
  });

  it("holds the order's batches while open and frees them on acceptance", async () => {
    const s = await scene();
    const a = await s.batch("FG-1");
    const b = await s.batch("FG-2");
    const lot = await s.finalLot();
    await inTransaction((context) => holdFinalOutput(context, lot, s.owner.id));
    expect(await s.statuses([a, b])).toEqual({
      [a]: "on_hold",
      [b]: "on_hold",
    });

    // Received while the lot is open: held as well.
    const c = await s.batch("FG-3");
    await inTransaction((context) =>
      holdReceivedOutput(context, {
        workspaceId: s.workspaceId,
        workOrderId: s.first.id,
        lotIds: [c],
        userId: s.owner.id,
      }),
    );
    expect((await s.statuses([c]))[c]).toBe("on_hold");

    await s.decide(lot.id, "accepted");
    expect(await s.statuses([a, b, c])).toEqual({
      [a]: "available",
      [b]: "available",
      [c]: "available",
    });
  });

  it("rejects the held batches on rejection, and later ones with them", async () => {
    const s = await scene();
    const a = await s.batch("FG-1");
    const lot = await s.finalLot();
    await inTransaction((context) => holdFinalOutput(context, lot, s.owner.id));
    await s.decide(lot.id, "rejected");
    expect((await s.statuses([a]))[a]).toBe("rejected");

    const later = await s.batch("FG-9");
    await inTransaction((context) =>
      holdReceivedOutput(context, {
        workspaceId: s.workspaceId,
        workOrderId: s.first.id,
        lotIds: [later],
        userId: s.owner.id,
      }),
    );
    expect((await s.statuses([later]))[later]).toBe("rejected");
  });

  it("holds nothing for a lot that opened accepted, and lets go on cancel", async () => {
    const s = await scene();
    const a = await s.batch("FG-1");
    const skipped = await s.finalLot("accepted");
    await inTransaction((context) =>
      holdFinalOutput(context, skipped, s.owner.id),
    );
    expect((await s.statuses([a]))[a]).toBe("available");
    await db
      .update(inspectionLotTable)
      .set({ status: "cancelled" })
      .where(eq(inspectionLotTable.id, skipped.id));

    const open = await s.finalLot();
    await inTransaction((context) =>
      holdFinalOutput(context, open, s.owner.id),
    );
    expect((await s.statuses([a]))[a]).toBe("on_hold");
    await inTransaction((context) =>
      releaseFinalOutput(context, open, s.owner.id),
    );
    expect((await s.statuses([a]))[a]).toBe("available");
  });
});
