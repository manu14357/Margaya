import { and, eq, isNull, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryBalanceTable,
  inventoryDocumentLineTable,
  inventoryLocationTable,
  itemTable,
  lotHoldTable,
  lotTable,
  qualityIssueTable,
  registerItemTable,
  siteTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { carryOutLine } from "../../apps/api/src/quality/carry-out";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Carrying an NCR's decisions out in stock: scrap posts an adjustment and
// return to customer a shipment, both linked to the line; the NCR closes
// only once they are posted, a carried-out decision can't change until its
// document is voided, and with no stock left closing only asks to confirm.

beforeEach(async () => {
  await resetTestDatabase();
});

type User = Awaited<ReturnType<typeof createWorkspaceMember>>["user"];
// biome-ignore lint/suspicious/noExplicitAny: answers read as plain JSON
type Json = Record<string, any>;

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const member = await addWorkspaceMember(workspaceId, "member");
  const { project } = await createProjectFixture({ workspaceId });
  for (const appKey of ["items", "inventory", "lots", "quality"]) {
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
  }
  const [each] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const item = async (
    number: string,
    tracking: "quantity" | "batch" = "quantity",
  ) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: `Part ${number}`,
        unitId: each?.id ?? "",
        tracking,
      })
      .returning();
    return row?.id ?? "";
  };
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const [shelfRow] = await db
    .insert(registerItemTable)
    .values({ workspaceId, kind: "location", name: "SHELF", code: "SHELF" })
    .returning();
  const shelf = shelfRow?.id ?? "";
  await db
    .insert(inventoryLocationTable)
    .values({ registerItemId: shelf, workspaceId, siteId, nettable: true });

  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    const res = await app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text) as Json;
    } catch {
      json = { message: text };
    }
    return { status: res.status, json, text };
  };
  const ok = async (...args: Parameters<typeof request>) => {
    const res = await request(...args);
    expect(res.status < 300, res.text).toBe(true);
    return res.json;
  };
  const stock = async (itemId: string, quantity: string) =>
    ok(owner, "POST", `/inventory/${workspaceId}/adjustments`, {
      itemId,
      siteId,
      binId: shelf,
      mode: "add",
      quantity,
      note: "opening",
    });
  const onHand = async (itemId: string) => {
    const [row] = await db
      .select({ total: sql<string>`coalesce(sum(on_hand), 0)::text` })
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.itemId, itemId));
    return Number(row?.total ?? 0);
  };
  const ncr = async (itemId: string, quantity: number) => {
    const issue = await ok(
      owner,
      "POST",
      `/quality/workspace/${workspaceId}/issues`,
      {
        projectId: project.id,
        title: "Burrs on the flange",
        lines: [{ itemId, description: "Flanges", quantity }],
      },
    );
    return issue as Json;
  };
  /** A batch of 10 on the shelf. */
  const batch = async (itemId: string, number: string) => {
    const receipt = await ok(
      owner,
      "POST",
      `/inventory/${workspaceId}/documents`,
      {
        kind: "receipt",
        siteId,
        lines: [
          {
            itemId,
            quantity: "10",
            toBinId: shelf,
            lots: [{ number, quantity: "10" }],
          },
        ],
      },
    );
    await ok(
      owner,
      "POST",
      `/inventory/${workspaceId}/documents/${receipt.id}/post`,
      {},
    );
    const [lot] = await db
      .select({ id: lotTable.id })
      .from(lotTable)
      .where(
        and(eq(lotTable.workspaceId, workspaceId), eq(lotTable.number, number)),
      );
    return lot?.id ?? "";
  };
  /** An NCR whose lines each name the lot, written by someone who may hold. */
  const lotNcr = (lotId: string, quantities: (number | null)[]) =>
    ok(owner, "POST", `/quality/workspace/${workspaceId}/issues`, {
      projectId: project.id,
      title: "Porous castings",
      lines: quantities.map((quantity, index) => ({
        lotId,
        description: `Castings ${index + 1}`,
        ...(quantity === null ? {} : { quantity }),
      })),
    });
  const lotState = async (lotId: string, issue: Json) => {
    const [lot] = await db
      .select({ status: lotTable.status })
      .from(lotTable)
      .where(eq(lotTable.id, lotId));
    const holds = await db
      .select({ id: lotHoldTable.id })
      .from(lotHoldTable)
      .where(
        and(
          eq(lotHoldTable.lotId, lotId),
          eq(lotHoldTable.sourceId, issue.id),
          isNull(lotHoldTable.releasedAt),
        ),
      );
    return { status: lot?.status, held: holds.length > 0 };
  };
  const decide = (issue: Json, disposition: string, line = 0) =>
    request(
      owner,
      "PUT",
      `/quality/issue/${issue.id}/lines/${issue.lineItems[line].id}/disposition`,
      { disposition },
    );
  const carryOut = (as: User, issue: Json, body: Json) =>
    request(
      as,
      "POST",
      `/quality/issue/${issue.id}/lines/${issue.lineItems[0].id}/carry-out`,
      { siteId, binId: shelf, ...body },
    );
  const close = (issue: Json, acknowledgedWarnings: string[] = []) =>
    request(owner, "POST", `/quality/issue/${issue.id}/close`, {
      acknowledgedWarnings,
    });
  return {
    owner,
    member,
    workspaceId,
    item,
    stock,
    onHand,
    siteId,
    shelf,
    batch,
    lotNcr,
    lotState,
    ncr,
    decide,
    carryOut,
    close,
    request,
  };
}

describe("carrying out NCR decisions", () => {
  it("scraps through a linked adjustment, and closes only after it", async () => {
    const s = await scene();
    const itemId = await s.item("FL-1");
    await s.stock(itemId, "10");
    const issue = await s.ncr(itemId, 3);
    expect((await s.decide(issue, "scrap")).status).toBe(200);

    const before = await s.request(
      s.owner,
      "GET",
      `/quality/issue/${issue.id}`,
    );
    expect(before.json.lineItems[0].carryOut).toMatchObject({
      kind: "scrap",
      state: "open",
      document: null,
    });
    const refused = await s.close(issue, ["no_lines", "open_actions"]);
    expect(refused.status).toBe(422);
    expect(refused.text).toContain("steps_open");

    // Members may not adjust stock.
    const member = await s.carryOut(s.member, issue, { quantity: "3" });
    expect(member.status).toBe(403);

    const done = await s.carryOut(s.owner, issue, { quantity: "3" });
    expect(done.status, done.text).toBe(200);
    const step = done.json.lineItems[0].carryOut;
    expect(step).toMatchObject({ kind: "scrap", state: "done" });
    expect(step.document.type).toBe("stock_document");
    expect(await s.onHand(itemId)).toBe(7);
    const [docLine] = await db
      .select({ issueId: inventoryDocumentLineTable.qualityIssueId })
      .from(inventoryDocumentLineTable)
      .where(eq(inventoryDocumentLineTable.documentId, step.document.id));
    expect(docLine?.issueId).toBe(issue.id);

    // Once is enough.
    const again = await s.carryOut(s.owner, issue, { quantity: "3" });
    expect(again.status).toBe(409);
    expect(await s.onHand(itemId)).toBe(7);

    const closed = await s.close(issue);
    expect(closed.status, closed.text).toBe(200);
    expect(closed.json.closedAt).not.toBeNull();
  });

  it("returns to the customer with a shipment, and a void opens the step again", async () => {
    const s = await scene();
    const itemId = await s.item("FL-2");
    await s.stock(itemId, "5");
    const issue = await s.ncr(itemId, 2);
    await s.decide(issue, "return_to_customer");

    const shipped = await s.carryOut(s.member, issue, {
      quantity: "2",
      partnerName: "Acme Pumps",
      trackingNumber: "TRK-1",
    });
    expect(shipped.status, shipped.text).toBe(200);
    const step = shipped.json.lineItems[0].carryOut;
    expect(step).toMatchObject({ kind: "customer_return", state: "done" });
    expect(await s.onHand(itemId)).toBe(3);

    // A carried-out decision stays until its document is voided.
    const change = await s.decide(issue, "use_as_is");
    expect(change.status).toBe(409);
    const voided = await s.request(
      s.owner,
      "POST",
      `/inventory/${s.workspaceId}/documents/${step.document.id}/void`,
      { reason: "Sent by mistake" },
    );
    expect(voided.status, voided.text).toBe(200);
    const reread = await s.request(
      s.owner,
      "GET",
      `/quality/issue/${issue.id}`,
    );
    expect(reread.json.lineItems[0].carryOut.state).toBe("open");
    expect((await s.decide(issue, "use_as_is")).status).toBe(200);
  });

  it("refuses the step for a decision without one, and when nothing is in stock asks only to confirm", async () => {
    const s = await scene();
    const itemId = await s.item("FL-3");
    const issue = await s.ncr(itemId, 4);
    await s.decide(issue, "use_as_is");
    expect((await s.carryOut(s.owner, issue, { quantity: "4" })).status).toBe(
      409,
    );

    await s.decide(issue, "scrap");
    const read = await s.request(s.owner, "GET", `/quality/issue/${issue.id}`);
    expect(read.json.lineItems[0].carryOut.state).toBe("nothing_left");
    const first = await s.close(issue);
    expect(first.status).toBe(409);
    expect(first.text).toContain("steps_nothing_left");
    const closed = await s.close(issue, ["steps_nothing_left"]);
    expect(closed.status, closed.text).toBe(200);
  });

  it("records the decision only while the Inventory app is off", async () => {
    const s = await scene();
    const itemId = await s.item("FL-4");
    await s.stock(itemId, "2");
    const issue = await s.ncr(itemId, 2);
    await s.decide(issue, "scrap");
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "inventory"),
        ),
      );
    const read = await s.request(s.owner, "GET", `/quality/issue/${issue.id}`);
    expect(read.json.lineItems[0].carryOut).toBeNull();
    expect((await s.carryOut(s.owner, issue, { quantity: "2" })).status).toBe(
      403,
    );
    expect((await s.close(issue)).status).toBe(200);
  });
});

describe("returning a held or rejected lot to the customer", () => {
  it("frees only the returned pieces while another line is undecided", async () => {
    const s = await scene();
    const lotId = await s.batch(await s.item("CA-1", "batch"), "B-1");
    const issue = await s.lotNcr(lotId, [4, 6]);
    await s.decide(issue, "return_to_customer");
    expect(await s.lotState(lotId, issue)).toEqual({
      status: "on_hold",
      held: true,
    });

    // The hold gives way to the line's own quantity, not to the other line's.
    const tooMany = await s.carryOut(s.member, issue, { quantity: "10" });
    expect(tooMany.status, tooMany.text).toBe(409);

    // A member may move stock but not hold lots.
    const done = await s.carryOut(s.member, issue, { quantity: "4" });
    expect(done.status, done.text).toBe(200);
    expect(done.json.lineItems[0].carryOut.state).toBe("done");
    expect(await s.lotState(lotId, issue)).toEqual({
      status: "on_hold",
      held: true,
    });

    // Once the last line is decided, the lot is free.
    expect((await s.decide(issue, "use_as_is", 1)).status).toBe(200);
    expect(await s.lotState(lotId, issue)).toEqual({
      status: "available",
      held: false,
    });
  });

  it("keeps the rest rejected or on hold when fewer pieces leave than decided", async () => {
    const s = await scene();
    const itemId = await s.item("CA-2", "batch");
    // The line covers the whole lot: rejected before, rejected after.
    const whole = await s.batch(itemId, "B-2");
    const first = await s.lotNcr(whole, [10]);
    await s.decide(first, "return_to_customer");
    expect((await s.lotState(whole, first)).status).toBe("rejected");
    const some = await s.carryOut(s.member, first, { quantity: "3" });
    expect(some.status, some.text).toBe(200);
    expect((await s.lotState(whole, first)).status).toBe("rejected");

    // The line covers a part of it: on hold before, on hold after.
    const part = await s.batch(itemId, "B-3");
    const second = await s.lotNcr(part, [6]);
    await s.decide(second, "return_to_customer");
    const fewer = await s.carryOut(s.member, second, { quantity: "2" });
    expect(fewer.status, fewer.text).toBe(200);
    expect(await s.lotState(part, second)).toEqual({
      status: "on_hold",
      held: true,
    });
  });

  it("scraps no more than the line is about, and only whole pieces", async () => {
    const s = await scene();
    const itemId = await s.item("CA-9", "batch");
    const issue = await s.lotNcr(await s.batch(itemId, "B-9"), [4]);
    const line = `/quality/issue/${issue.id}/lines/${issue.lineItems[0].id}`;
    const half = await s.request(s.member, "POST", `${line}/split`, {
      quantity: 0.5,
    });
    expect([half.status, half.text]).toEqual([
      400,
      expect.stringContaining("at most 0 decimal places"),
    ]);
    await s.decide(issue, "scrap");
    const more = await s.carryOut(s.owner, issue, { quantity: "5" });
    expect([more.status, more.text]).toEqual([
      409,
      "This line is about 4. Carry out no more than that, or correct its quantity first.",
    ]);
    expect(await s.onHand(itemId)).toBe(10);
  });

  it("lets go of the lot when everything the line decided about left", async () => {
    const s = await scene();
    const itemId = await s.item("CA-3", "batch");
    const part = await s.batch(itemId, "B-4");
    const issue = await s.lotNcr(part, [4]);
    await s.decide(issue, "return_to_customer");
    const done = await s.carryOut(s.member, issue, { quantity: "4" });
    expect(done.status, done.text).toBe(200);
    expect(await s.lotState(part, issue)).toEqual({
      status: "available",
      held: false,
    });

    const whole = await s.batch(itemId, "B-5");
    const all = await s.lotNcr(whole, [null]);
    await s.decide(all, "return_to_customer");
    const gone = await s.carryOut(s.member, all, { quantity: "10" });
    expect(gone.status, gone.text).toBe(200);
    expect(await s.onHand(itemId)).toBe(6);
  });

  it("refuses a lot rejected by a person or by another NCR", async () => {
    const s = await scene();
    const itemId = await s.item("CA-4", "batch");
    const byHand = await s.batch(itemId, "B-6");
    const rejected = await s.request(
      s.owner,
      "POST",
      `/lots/${s.workspaceId}/lots/${byHand}/reject`,
      { reason: "Wrong alloy" },
    );
    expect(rejected.status, rejected.text).toBe(200);
    const issue = await s.lotNcr(byHand, [10]);
    await s.decide(issue, "return_to_customer");
    const refused = await s.carryOut(s.member, issue, { quantity: "10" });
    expect(refused.status, refused.text).toBe(409);
    expect(refused.text).toContain("rejected outside this NCR");
    expect((await s.lotState(byHand, issue)).status).toBe("rejected");

    const shared = await s.batch(itemId, "B-7");
    const other = await s.lotNcr(shared, [null]);
    await s.decide(other, "scrap");
    const mine = await s.lotNcr(shared, [10]);
    await s.decide(mine, "return_to_customer");
    const again = await s.carryOut(s.member, mine, { quantity: "10" });
    expect(again.status, again.text).toBe(409);
    expect((await s.lotState(shared, mine)).status).toBe("rejected");
    expect(await s.onHand(itemId)).toBe(20);
  });

  it("refuses when the decision is not the one the permission was checked for", async () => {
    const s = await scene();
    const itemId = await s.item("CA-5");
    await s.stock(itemId, "5");
    const created = await s.ncr(itemId, 2);
    await s.decide(created, "scrap");
    const [issue] = await db
      .select()
      .from(qualityIssueTable)
      .where(eq(qualityIssueTable.id, created.id));
    if (!issue) throw new Error("no NCR");
    await expect(
      carryOutLine(
        issue,
        { userId: s.member.id, hidden: [], mayHoldLots: false },
        created.lineItems[0].id,
        "return_to_customer",
        { siteId: s.siteId, binId: s.shelf, quantity: "2" },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await s.onHand(itemId)).toBe(5);
  });
});
