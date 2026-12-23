import { and, eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  controlledDocumentLinkTable,
  controlledDocumentRevisionTable,
  inspectionLotTable,
  inspectionPlanTable,
  inventoryBalanceTable,
  inventoryLocationTable,
  itemMethodOperationTable,
  itemTable,
  registerItemTable,
  siteTable,
  unitTable,
  workOrderOperationTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { productionPlanFor } from "../../apps/api/src/inspection-plan/service";
import { addDecimal } from "../../packages/apps/src";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { floorScene, refused } from "./helpers/production-floor";

// Inspection plans and lots through the HTTP API: the plan
// revisions, a goods-in lot that holds a receipt and settles it, the reject
// location, second-person review and who may do what.

beforeEach(async () => {
  await resetTestDatabase();
});

type User = Awaited<ReturnType<typeof createWorkspaceMember>>["user"];
// biome-ignore lint/suspicious/noExplicitAny: answers read as plain JSON
type Json = Record<string, any>;

async function scene({ quality = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const member = await addWorkspaceMember(workspaceId, "member");
  const second = await addWorkspaceMember(workspaceId, "member");
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const { user: stranger } = await createWorkspaceMember({ role: "owner" });
  for (const appKey of [
    "items",
    "inventory",
    ...(quality ? ["quality"] : []),
  ]) {
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
  }
  const [each] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const [item] = await db
    .insert(itemTable)
    .values({
      workspaceId,
      number: "Q-BOLT",
      kind: "part",
      name: "Q bolt",
      unitId: each?.id ?? "",
      tracking: "quantity",
    })
    .returning();
  const itemId = item?.id ?? "";
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const bin = async (code: string, nettable = true) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code })
      .returning();
    const id = row?.id ?? "";
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: id, workspaceId, siteId, nettable });
    return id;
  };
  const shelf = await bin("SHELF");
  const hold = await bin("HOLD", false);
  const reject = await bin("REJECT", false);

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
    expect(res.status, res.text).toBeLessThan(300);
    return res.json;
  };
  const q = "/quality";
  const plans = `${q}/workspace/${workspaceId}/inspection-plans`;
  const lots = `${q}/workspace/${workspaceId}/inspection-lots`;
  const inv = `/inventory/${workspaceId}`;

  /** An active plan of the bolt: a diameter and a critical visual check. */
  const activePlan = async (body: Json = {}) => {
    const plan = await ok(owner, "POST", plans, {
      name: "Q bolt check",
      usage: "receipt",
      itemId,
      samplingRule: "first_n",
      sampleCount: 3,
      characteristics: [
        {
          name: "Diameter",
          kind: "number",
          nominal: 10,
          lowerLimit: 9.9,
          upperLimit: 10.1,
          unit: "mm",
        },
        { name: "Cracks", kind: "pass_fail", critical: true },
      ],
      ...body,
    });
    return ok(owner, "POST", `${q}/inspection-plan/${plan.id}/activate`, {});
  };
  const useBins = () =>
    ok(owner, "PATCH", `${inv}/site-settings/${siteId}`, {
      inspectionBinId: hold,
      rejectBinId: reject,
    });
  const receive = async (quantity = "10") => {
    const draft = await ok(member, "POST", `${inv}/documents`, {
      kind: "receipt",
      siteId,
      purpose: "supplier",
      lines: [{ itemId, quantity, toBinId: shelf }],
    });
    return ok(member, "POST", `${inv}/documents/${draft.id}/post`, {});
  };
  const lotOfReceipt = async (documentId: string) => {
    const [row] = await db
      .select()
      .from(inspectionLotTable)
      .where(eq(inspectionLotTable.documentId, documentId));
    return row;
  };
  /** Every cell of a lot: diameters as given, cracks pass unless failed. */
  const readAll = (lot: Json, diameters: number[], cracked = false) => {
    const [diameter, cracks] = lot.characteristics;
    return [
      ...diameters.map((value, index) => ({
        characteristicId: diameter.id,
        sampleIndex: index + 1,
        numberValue: value,
      })),
      ...Array.from({ length: cracks.samples }, (_, index) => ({
        characteristicId: cracks.id,
        sampleIndex: index + 1,
        result: cracked && index === 0 ? "fail" : "pass",
      })),
    ];
  };
  const onHand = async (binId: string) => {
    const rows = await db
      .select({ onHand: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(
        and(
          eq(inventoryBalanceTable.itemId, itemId),
          eq(inventoryBalanceTable.binKey, binId),
        ),
      );
    return rows.reduce((sum, row) => addDecimal(sum, row.onHand), "0");
  };
  return {
    app,
    owner,
    member,
    second,
    viewer,
    stranger,
    workspaceId,
    itemId,
    siteId,
    shelf,
    hold,
    reject,
    request,
    ok,
    q,
    plans,
    lots,
    inv,
    activePlan,
    useBins,
    receive,
    lotOfReceipt,
    readAll,
    onHand,
  };
}

describe("inspection plans", () => {
  it("drafts, activates and revises a plan; only a draft changes", async () => {
    const s = await scene();
    expect(
      (
        await s.request(s.member, "POST", s.plans, {
          name: "Q",
          usage: "final",
        })
      ).status,
    ).toBe(403);
    const draft = await s.ok(s.owner, "POST", s.plans, {
      name: "Q final",
      usage: "final",
      itemId: s.itemId,
      characteristics: [{ name: "Length", kind: "number", lowerLimit: 1 }],
    });
    expect(draft).toMatchObject({ status: "draft", revision: 1 });
    expect(draft.number).toMatch(/^IP-/);
    const edited = await s.ok(
      s.owner,
      "PATCH",
      `${s.q}/inspection-plan/${draft.id}`,
      {
        samplingRule: "aql",
        aqlLevel: "II",
        aqlValue: 1,
      },
    );
    expect(edited.samplingRule).toBe("aql");
    const active = await s.ok(
      s.owner,
      "POST",
      `${s.q}/inspection-plan/${draft.id}/activate`,
      {},
    );
    expect(active.status).toBe("active");
    expect(
      (
        await s.request(
          s.owner,
          "PATCH",
          `${s.q}/inspection-plan/${draft.id}`,
          {
            name: "Changed",
          },
        )
      ).status,
    ).toBe(409);

    const next = await s.ok(
      s.owner,
      "POST",
      `${s.q}/inspection-plan/${draft.id}/revise`,
      {},
    );
    expect(next).toMatchObject({
      status: "draft",
      revision: 2,
      familyId: draft.familyId,
    });
    expect(next.characteristics.map((row: Json) => row.name)).toEqual([
      "Length",
    ]);
    await s.ok(
      s.owner,
      "POST",
      `${s.q}/inspection-plan/${next.id}/activate`,
      {},
    );
    const first = await s.ok(
      s.viewer,
      "GET",
      `${s.q}/inspection-plan/${draft.id}`,
    );
    expect(first.status).toBe("archived");

    const control = await s.ok(
      s.viewer,
      "GET",
      `${s.q}/workspace/${s.workspaceId}/control-plans/${s.itemId}`,
    );
    expect(control.stages).toHaveLength(1);
    expect(control.stages[0].plan.id).toBe(next.id);

    expect(
      (await s.request(s.stranger, "GET", `${s.q}/inspection-plan/${draft.id}`))
        .status,
    ).toBe(404);
  });

  it("answers 403 while the Quality app is off", async () => {
    const s = await scene({ quality: false });
    expect((await s.request(s.owner, "GET", s.plans)).status).toBe(403);
    expect((await s.request(s.owner, "GET", s.lots)).status).toBe(403);
  });

  it("previews the AQL sample of a lot at each severity", async () => {
    const s = await scene();
    const preview = (as: User, query: string) =>
      s.request(
        as,
        "GET",
        `/quality/workspace/${s.workspaceId}/inspection-sampling?${query}`,
      );
    // Lot of 1000 at level II is letter J in the public tables.
    const res = await preview(s.viewer, "lotSize=1000&level=II&aql=1");
    expect(res.status, res.text).toBe(200);
    const [normal, tightened, reduced] = res.json as Json[];
    const letterJ = { codeLetter: "J", sampleSize: 80 };
    expect(normal).toEqual({
      ...letterJ,
      severity: "normal",
      accept: 2,
      reject: 3,
    });
    expect(tightened).toEqual({
      ...letterJ,
      severity: "tightened",
      accept: 1,
      reject: 2,
    });
    expect(reduced).toMatchObject({ severity: "reduced", codeLetter: "J" });
    expect(reduced?.sampleSize).toBeLessThan(80);
    // A sample as big as the lot means checking every piece.
    const small = await preview(s.viewer, "lotSize=5&level=II&aql=0.65");
    expect(small.json[0]).toMatchObject({ sampleSize: 5, accept: 0 });

    for (const query of [
      "lotSize=0&level=II&aql=1",
      "lotSize=1000&level=IV&aql=1",
      "lotSize=1000&level=II&aql=3",
    ]) {
      expect((await preview(s.owner, query)).status, query).toBe(400);
    }
    expect(
      (await preview(s.stranger, "lotSize=1000&level=II&aql=1")).status,
    ).toBe(403);
    // A role without inspection_plan:read.
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "no-plans",
      permission: JSON.stringify({ workspace: ["read"], item: ["read"] }),
    });
    const outsider = await addWorkspaceMember(s.workspaceId, "no-plans");
    expect(
      (await preview(outsider, "lotSize=1000&level=II&aql=1")).status,
    ).toBe(403);
  });
});

describe("goods-in lots", () => {
  it("holds the receipt, takes readings and puts the goods away once accepted", async () => {
    const s = await scene();
    await s.activePlan();
    await s.useBins();
    const receipt = await s.receive();
    expect(receipt.lines[0]).toMatchObject({
      toBin: { code: "HOLD" },
      inspection: { state: "pending" },
    });
    const row = await s.lotOfReceipt(receipt.id);
    expect(row).toMatchObject({
      source: "receipt",
      sampleSize: 3,
      status: "pending",
    });
    // The lot decides, not the receipt line.
    const direct = await s.request(
      s.member,
      "POST",
      `${s.inv}/documents/${receipt.id}/lines/${receipt.lines[0].id}/inspection`,
      { result: "passed" },
    );
    expect(direct.status).toBe(409);

    const lotPath = `${s.q}/inspection-lot/${row?.id}`;
    const lot = await s.ok(s.viewer, "GET", lotPath);
    expect(lot.characteristics.map((c: Json) => c.samples)).toEqual([3, 3]);
    expect(
      (
        await s.request(s.viewer, "PUT", `${lotPath}/readings`, {
          readings: s.readAll(lot, [10, 10, 10]),
        })
      ).status,
    ).toBe(403);
    // Accepting needs every reading.
    await s.ok(s.member, "PUT", `${lotPath}/readings`, {
      readings: s.readAll(lot, [10, 10.05]),
    });
    expect(
      (
        await s.request(s.member, "POST", `${lotPath}/decide`, {
          result: "accepted",
        })
      ).status,
    ).toBe(409);
    const read = await s.ok(s.member, "PUT", `${lotPath}/readings`, {
      readings: s.readAll(lot, [10, 10.05, 9.95]),
    });
    expect(read.status).toBe("in_progress");
    expect(read.verdict).toMatchObject({
      complete: true,
      suggestion: "accepted",
    });

    const accepted = await s.ok(s.member, "POST", `${lotPath}/decide`, {
      result: "accepted",
    });
    expect(accepted.status).toBe("accepted");
    const document = await s.ok(
      s.member,
      "GET",
      `${s.inv}/documents/${receipt.id}`,
    );
    expect(document.lines[0].inspection.state).toBe("passed");
    await s.ok(s.member, "POST", `${s.inv}/documents/${receipt.id}/put-away`, {
      lines: [
        { lineId: receipt.lines[0].id, quantity: "10", toBinId: s.shelf },
      ],
    });
    expect(await s.onHand(s.shelf)).toBe("10");
    // Decided readings stay.
    expect(
      (
        await s.request(s.member, "PUT", `${lotPath}/readings`, {
          readings: s.readAll(lot, [11]),
        })
      ).status,
    ).toBe(409);
  });

  it("rejects on a critical failure and moves the goods to the reject location", async () => {
    const s = await scene();
    await s.activePlan();
    await s.useBins();
    const receipt = await s.receive();
    const row = await s.lotOfReceipt(receipt.id);
    const lotPath = `${s.q}/inspection-lot/${row?.id}`;
    const lot = await s.ok(s.member, "GET", lotPath);
    const read = await s.ok(s.member, "PUT", `${lotPath}/readings`, {
      readings: s.readAll(lot, [10], true),
    });
    // One crack rejects the lot, whatever the accept number.
    expect(read.verdict.suggestion).toBe("rejected");
    expect(read.verdict.rejectedBy).toEqual([lot.characteristics[1].id]);
    const rejected = await s.ok(s.member, "POST", `${lotPath}/decide`, {
      result: "rejected",
    });
    expect(rejected.status).toBe("rejected");
    expect(rejected.rejectTransfer?.number).toBeTruthy();
    expect(await s.onHand(s.reject)).toBe("10");
    expect(await s.onHand(s.hold)).toBe("0");

    // An NCR is a task: a receipt has no project, so one is chosen.
    expect(
      (await s.request(s.member, "POST", `${lotPath}/issue`, {})).status,
    ).toBe(400);
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const issue = await s.ok(s.member, "POST", `${lotPath}/issue`, {
      projectId: project?.id,
    });
    expect(issue.issueId).toBeTruthy();
    const after = await s.ok(s.member, "GET", lotPath);
    expect(after.qualityIssueId).toBe(issue.issueId);
    // The Quality dashboard counts the lots decided here.
    const dashboard = await s.ok(
      s.owner,
      "GET",
      `${s.q}/workspace/${s.workspaceId}/dashboard`,
    );
    expect(dashboard.inspections).toEqual({ completed: 1, failed: 1 });
  });

  it("accepts a part of a lot: the rest goes to reject and may open an NCR", async () => {
    const s = await scene();
    await s.activePlan();
    await s.useBins();
    const receipt = await s.receive();
    const row = await s.lotOfReceipt(receipt.id);
    const lotPath = `${s.q}/inspection-lot/${row?.id}`;
    const lot = await s.ok(s.member, "GET", lotPath);
    await s.ok(s.member, "PUT", `${lotPath}/readings`, {
      readings: s.readAll(lot, [10], true),
    });
    // Sorting answers failed readings, not missing ones.
    const missing = await s.request(s.member, "POST", `${lotPath}/decide`, {
      result: "accepted",
      acceptedQuantity: "9.999999",
      note: "Sorted",
    });
    expect(missing.status, missing.text).toBe(409);
    await s.ok(s.member, "PUT", `${lotPath}/readings`, {
      readings: s.readAll(lot, [10, 10, 10], true),
    });
    // A part needs a reason, and must be inside the lot.
    const noReason = await s.request(s.member, "POST", `${lotPath}/decide`, {
      result: "accepted",
      acceptedQuantity: "7",
    });
    expect(noReason.status).toBe(400);
    const whole = await s.request(s.member, "POST", `${lotPath}/decide`, {
      result: "accepted",
      acceptedQuantity: "10",
      note: "Sorted",
    });
    expect(whole.status).toBe(400);
    expect(
      (
        await s.request(s.member, "POST", `${lotPath}/decide`, {
          result: "rejected",
          acceptedQuantity: "7",
          note: "Sorted",
        })
      ).status,
    ).toBe(400);
    // Viewers may not decide.
    expect(
      (
        await s.request(s.viewer, "POST", `${lotPath}/decide`, {
          result: "accepted",
          acceptedQuantity: "7",
          note: "Sorted every piece",
        })
      ).status,
    ).toBe(403);

    const decided = await s.ok(s.member, "POST", `${lotPath}/decide`, {
      result: "accepted",
      acceptedQuantity: "7",
      note: "Sorted every piece; 3 cracked",
    });
    expect(decided.status).toBe("accepted");
    expect(Number(decided.acceptedQuantity)).toBe(7);
    expect(Number(decided.rejectedQuantity)).toBe(3);
    expect(decided.rejectTransfer?.number).toBeTruthy();
    expect(Number(await s.onHand(s.reject))).toBe(3);
    expect(Number(await s.onHand(s.hold))).toBe(7);
    const document = await s.ok(
      s.member,
      "GET",
      `${s.inv}/documents/${receipt.id}`,
    );
    expect(document.lines[0].inspection.state).toBe("passed");
    // The accepted part goes away as usual.
    await s.ok(s.member, "POST", `${s.inv}/documents/${receipt.id}/put-away`, {
      lines: [{ lineId: receipt.lines[0].id, quantity: "7", toBinId: s.shelf }],
    });
    expect(Number(await s.onHand(s.shelf))).toBe(7);

    // The NCR is about the rejected part.
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const issue = await s.ok(s.member, "POST", `${lotPath}/issue`, {
      projectId: project?.id,
    });
    const ncr = await s.ok(s.member, "GET", `${s.q}/issue/${issue.issueId}`);
    expect(ncr.quantity).toBe(3);
    expect(ncr.lineItems[0].quantity).toBe(3);
    // It leads back to the readings.
    const { links } = await s.ok(
      s.member,
      "GET",
      `${s.q}/issue/${issue.issueId}/record-links`,
    );
    expect(links).toEqual([
      expect.objectContaining({
        recordType: "inspection_lot",
        recordId: row?.id,
        hidden: false,
        path: expect.stringContaining(row?.id ?? "?"),
      }),
    ]);
  });

  it("opens one lot per receipt line and cancels it when the receipt is voided", async () => {
    const s = await scene();
    await s.activePlan();
    await s.useBins();
    const receipt = await s.receive();
    const { lots } = await s.ok(s.member, "GET", `${s.lots}?status=all`);
    expect(lots).toHaveLength(1);
    await s.ok(s.owner, "POST", `${s.inv}/documents/${receipt.id}/void`, {
      reason: "Wrong",
    });
    const row = await s.lotOfReceipt(receipt.id);
    expect(row?.status).toBe("cancelled");
  });
});

describe("sample labels", () => {
  it("puts a scanned piece on the first free sample and finds it again", async () => {
    const s = await scene();
    const plan = await s.activePlan({ usage: "receipt" });
    const opened = await s.ok(s.member, "POST", s.lots, {
      planId: plan.id,
      lotSize: "50",
    });
    const lotPath = `${s.q}/inspection-lot/${opened.id}`;
    const samples = `${lotPath}/samples`;
    const total = Math.max(
      ...(opened.characteristics as { samples: number }[]).map(
        (row) => row.samples,
      ),
    );
    expect(total).toBeGreaterThan(1);

    expect(
      (await s.request(s.viewer, "POST", samples, { label: "SN-1" })).status,
    ).toBe(403);
    expect(
      (await s.request(s.member, "POST", samples, { label: " " })).status,
    ).toBe(400);

    const first = await s.ok(s.member, "POST", samples, { label: "SN-1" });
    expect(first).toMatchObject({ sampleIndex: 1, added: true });
    expect(first.lot.sampleLabels).toEqual({ "1": "SN-1" });
    const second = await s.ok(s.member, "POST", samples, { label: "SN-2" });
    expect(second.sampleIndex).toBe(2);
    const again = await s.ok(s.member, "POST", samples, { label: "SN-1" });
    expect(again).toMatchObject({ sampleIndex: 1, added: false });

    // Another sample can't take a label in use; a null label clears one.
    const taken = await s.request(s.member, "POST", samples, {
      label: "SN-1",
      sampleIndex: 2,
    });
    expect(taken.status).toBe(409);
    const cleared = await s.ok(s.member, "POST", samples, {
      label: null,
      sampleIndex: 1,
    });
    expect(cleared.lot.sampleLabels).toEqual({ "2": "SN-2" });
    const refill = await s.ok(s.member, "POST", samples, { label: "SN-3" });
    expect(refill.sampleIndex).toBe(1);
    const outside = await s.request(s.member, "POST", samples, {
      label: "SN-9",
      sampleIndex: total + 1,
    });
    expect(outside.status).toBe(400);

    // Decided: no more labels.
    await s.ok(s.member, "PUT", `${lotPath}/readings`, {
      readings: s.readAll(opened, [10, 10, 10]),
    });
    await s.ok(s.second, "POST", `${lotPath}/decide`, { result: "accepted" });
    const late = await s.request(s.member, "POST", samples, { label: "SN-4" });
    expect(late.status).toBe(409);
  });
});

describe("second-person review", () => {
  it("lets nobody who recorded or decided approve, and changes nothing before", async () => {
    const s = await scene();
    const plan = await s.activePlan({ reviewRequired: true, usage: "receipt" });
    const opened = await s.ok(s.member, "POST", s.lots, {
      planId: plan.id,
      lotSize: "50",
      reference: "Q batch",
    });
    expect(opened).toMatchObject({ source: "manual", status: "pending" });
    const lotPath = `${s.q}/inspection-lot/${opened.id}`;
    await s.ok(s.member, "PUT", `${lotPath}/readings`, {
      readings: s.readAll(opened, [10, 10, 10]),
    });
    const proposed = await s.ok(s.second, "POST", `${lotPath}/decide`, {
      result: "accepted",
    });
    expect(proposed).toMatchObject({
      status: "in_review",
      proposedResult: "accepted",
      mayReview: false,
    });
    // The recorder and the decider are refused; a send back needs a note.
    for (const who of [s.member, s.second]) {
      const refused = await s.request(who, "POST", `${lotPath}/review`, {
        approve: true,
      });
      expect(refused.status, refused.text).toBe(403);
    }
    expect(
      (
        await s.request(s.owner, "POST", `${lotPath}/review`, {
          approve: false,
        })
      ).status,
    ).toBe(400);
    expect((await s.ok(s.owner, "GET", lotPath)).mayReview).toBe(true);
    // A key of the person who may review is not a second person.
    const key = await createApiKey(s.owner);
    mockAnonymousSession();
    const byKey = await s.app.request(`/api${lotPath}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...key.headers },
      body: JSON.stringify({ approve: true }),
    });
    expect(byKey.status).toBe(403);
    expect(await byKey.text()).toContain("A user session is required");
    expect((await s.ok(s.owner, "GET", lotPath)).status).toBe("in_review");
    const approved = await s.ok(s.owner, "POST", `${lotPath}/review`, {
      approve: true,
    });
    expect(approved).toMatchObject({ status: "accepted" });
    expect(approved.reviewedBy?.id).toBe(s.owner.id);
  });

  it("sends a lot back for more readings", async () => {
    const s = await scene();
    const plan = await s.activePlan({ reviewRequired: true });
    const opened = await s.ok(s.member, "POST", s.lots, {
      planId: plan.id,
      lotSize: "20",
    });
    const lotPath = `${s.q}/inspection-lot/${opened.id}`;
    await s.ok(s.member, "PUT", `${lotPath}/readings`, {
      readings: s.readAll(opened, [10, 10, 10]),
    });
    await s.ok(s.member, "POST", `${lotPath}/decide`, { result: "accepted" });
    const back = await s.ok(s.owner, "POST", `${lotPath}/review`, {
      approve: false,
      note: "Measure again",
    });
    expect(back.status).toBe("in_progress");
    // A viewer can't cancel; the owner cancels a lot opened by hand.
    expect(
      (await s.request(s.viewer, "POST", `${lotPath}/cancel`, { reason: "No" }))
        .status,
    ).toBe(403);
    const cancelled = await s.ok(s.owner, "POST", `${lotPath}/cancel`, {
      reason: "Not needed",
    });
    expect(cancelled.status).toBe("cancelled");
  });
});

describe("operation lots", () => {
  it("opens a lot when the operation starts and keeps it open until decided", async () => {
    const s = await floorScene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "quality",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const [cut] = await db
      .select({ id: itemMethodOperationTable.id })
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.name, "Cut"));
    const json = async (response: Response) => {
      const text = await response.text();
      expect(response.status, text).toBeLessThan(300);
      return JSON.parse(text) as Json;
    };
    const plan = await json(
      await s.request(
        s.owner,
        "POST",
        `/quality/workspace/${s.workspaceId}/inspection-plans`,
        {
          name: "Q cut check",
          usage: "operation",
          itemId: s.itemId,
          operationId: cut?.id,
          samplingRule: "first_n",
          sampleCount: 2,
          characteristics: [
            { name: "Length", kind: "number", lowerLimit: 99, upperLimit: 101 },
          ],
        },
      ),
    );
    await json(
      await s.request(
        s.owner,
        "POST",
        `/quality/inspection-plan/${plan.id}/activate`,
        {},
      ),
    );
    await json(await s.act(s.owner, s.first.cut, "start"));
    // The lot opens from the operation's event, after the commit.
    let lot: Json | undefined;
    for (let i = 0; i < 40 && !lot; i++) {
      const [row] = await db
        .select()
        .from(inspectionLotTable)
        .where(eq(inspectionLotTable.operationId, s.first.cut));
      if (row) lot = row;
      else await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(lot).toMatchObject({
      source: "operation",
      sampleSize: 2,
      status: "pending",
    });
    // Starting again never opens a second lot.
    const detail = await s.open(s.owner, s.first.cut);
    expect(detail.inspectionLot).toMatchObject({
      id: lot?.id,
      status: "pending",
    });

    await json(await s.good(s.owner, s.first.cut, "10"));
    const blocked = await refused(await s.act(s.owner, s.first.cut, "finish"));
    expect(blocked.codes).toContain("inspection_lot_open");

    const full = await json(
      await s.request(s.owner, "GET", `/quality/inspection-lot/${lot?.id}`),
    );
    await json(
      await s.request(
        s.owner,
        "PUT",
        `/quality/inspection-lot/${lot?.id}/readings`,
        {
          readings: [1, 2].map((sampleIndex) => ({
            characteristicId: full.characteristics[0].id,
            sampleIndex,
            numberValue: 100,
          })),
        },
      ),
    );
    await json(
      await s.request(
        s.owner,
        "POST",
        `/quality/inspection-lot/${lot?.id}/decide`,
        {
          result: "accepted",
        },
      ),
    );
    const after = await refused(await s.act(s.owner, s.first.cut, "finish"));
    expect(after.codes).not.toContain("inspection_lot_open");
  });

  it("lets nobody finish past an inspection that never opened", async () => {
    const s = await floorScene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "quality",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const [method] = await db
      .select({ id: itemMethodOperationTable.id })
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.name, "Cut"));
    const json = async (response: Response) => {
      const text = await response.text();
      expect(response.status, text).toBeLessThan(300);
      return JSON.parse(text) as Json;
    };
    const plan = await json(
      await s.request(
        s.owner,
        "POST",
        `/quality/workspace/${s.workspaceId}/inspection-plans`,
        {
          name: "Q cut check",
          usage: "operation",
          itemId: s.itemId,
          operationId: method?.id,
          samplingRule: "first_n",
          sampleCount: 1,
          characteristics: [
            { name: "Length", kind: "number", lowerLimit: 99, upperLimit: 101 },
          ],
        },
      ),
    );
    await json(
      await s.request(
        s.owner,
        "POST",
        `/quality/inspection-plan/${plan.id}/activate`,
        {},
      ),
    );
    const lots = (operationId: string) =>
      db
        .select()
        .from(inspectionLotTable)
        .where(eq(inspectionLotTable.operationId, operationId));
    const opened = (operationId: string) =>
      vi.waitFor(async () => expect(await lots(operationId)).toHaveLength(1), {
        timeout: 5_000,
        interval: 50,
      });
    const day = (hour: string) =>
      `${new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10)}T${hour}:00:00.000Z`;
    const earlier = (operationId: string, body: Json) =>
      s.request(
        s.owner,
        "POST",
        `/production/${s.workspaceId}/operations/${operationId}/earlier-work`,
        { userId: s.owner.id, start: day("06"), end: day("08"), ...body },
      );

    // Live, in one step: no timer, so no lot yet.
    const { cut } = s.first;
    const all = await refused(
      await s.act(s.owner, cut, "finish", { good: "10" }),
    );
    expect(all).toMatchObject({
      status: 422,
      codes: ["inspection_lot_missing"],
    });
    // Completing the whole order doesn't pass it by either.
    const whole = await refused(
      await s.request(s.owner, "POST", `${s.orders}/${s.first.id}/complete`, {
        quantity: "10",
      }),
    );
    expect(whole.codes).toContain("inspection_lot_missing");
    expect(await lots(cut)).toHaveLength(0);
    // The first report opens it, also when nobody started a timer.
    await json(await s.good(s.owner, cut, "10"));
    await opened(cut);
    expect((await refused(await s.act(s.owner, cut, "finish"))).codes).toEqual([
      "inspection_lot_open",
    ]);

    // Entered later: the same.
    const second = await s.order();
    expect(
      (await refused(await earlier(second.cut, { good: "10", finish: true })))
        .codes,
    ).toEqual(["inspection_lot_missing"]);
    await json(await earlier(second.cut, {}));
    await opened(second.cut);
    expect(
      (
        await refused(
          await earlier(second.cut, {
            start: day("09"),
            end: day("10"),
            good: "10",
            finish: true,
          }),
        )
      ).codes,
    ).toEqual(["inspection_lot_open"]);

    // Somebody decided against the inspection: more pieces don't bring it
    // back, and the operation may finish.
    await db
      .update(inspectionLotTable)
      .set({ status: "cancelled" })
      .where(eq(inspectionLotTable.operationId, second.cut));
    await json(
      await earlier(second.cut, {
        start: day("09"),
        end: day("10"),
        good: "10",
        finish: true,
      }),
    );
    expect(await lots(second.cut)).toHaveLength(1);
  });
});

describe("a batch of operations with an inspection", () => {
  it("opens a lot for each order when it starts, and finishes once they are decided", async () => {
    const s = await floorScene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "quality",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const second = await s.order();
    const [method] = await db
      .select({ id: itemMethodOperationTable.id })
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.name, "Cut"));
    const send = async (verb: string, path: string, body: Json = {}) => {
      const response = await s.request(
        s.owner,
        verb,
        path,
        verb === "GET" ? undefined : body,
      );
      const text = await response.text();
      expect(response.status, text).toBeLessThan(300);
      return JSON.parse(text) as Json;
    };
    const plan = await send(
      "POST",
      `/quality/workspace/${s.workspaceId}/inspection-plans`,
      {
        name: "Q cut check",
        usage: "operation",
        itemId: s.itemId,
        operationId: method?.id,
        samplingRule: "first_n",
        sampleCount: 1,
        characteristics: [
          { name: "Length", kind: "number", lowerLimit: 99, upperLimit: 101 },
        ],
      },
    );
    await send("POST", `/quality/inspection-plan/${plan.id}/activate`);

    const cuts = [s.first.cut, second.cut];
    const batches = `/production/${s.workspaceId}/batches`;
    const batch = await send("POST", batches, { operationIds: cuts });
    await send("POST", `${batches}/${batch.id}/start`);
    const lots = await vi.waitFor(
      async () => {
        const rows = await db
          .select()
          .from(inspectionLotTable)
          .where(inArray(inspectionLotTable.operationId, cuts));
        expect(rows).toHaveLength(2);
        return rows;
      },
      { timeout: 5_000, interval: 50 },
    );
    const finish = () =>
      s.request(s.owner, "POST", `${batches}/${batch.id}/finish`, {
        reports: cuts.map((operationId) => ({ operationId, good: "10" })),
      });
    expect((await refused(await finish())).codes).toContain(
      "inspection_lot_open",
    );
    for (const { id } of lots) {
      const lot = await send("GET", `/quality/inspection-lot/${id}`);
      await send("PUT", `/quality/inspection-lot/${id}/readings`, {
        readings: [
          {
            characteristicId: lot.characteristics[0].id,
            sampleIndex: 1,
            numberValue: 100,
          },
        ],
      });
      await send("POST", `/quality/inspection-lot/${id}/decide`, {
        result: "accepted",
      });
    }
    const done = await finish();
    expect(done.status, await done.clone().text()).toBeLessThan(300);
    const rows = await db
      .select({ status: workOrderOperationTable.status })
      .from(workOrderOperationTable)
      .where(inArray(workOrderOperationTable.id, cuts));
    expect(rows.map(({ status }) => status)).toEqual(["done", "done"]);
  });
});

describe("a new version of the method", () => {
  async function versions() {
    const s = await floorScene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "quality",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await s.request(s.owner, method, path, body);
      const text = await response.text();
      return {
        status: response.status,
        text,
        json: (text.startsWith("{") ? JSON.parse(text) : {}) as Json,
      };
    };
    const ok = async (...args: Parameters<typeof call>) => {
      const answer = await call(...args);
      expect(answer.status, answer.text).toBeLessThan(300);
      return answer.json;
    };
    const cutOf = async (methodId?: string) => {
      const [row] = await db
        .select({
          id: itemMethodOperationTable.id,
          methodId: itemMethodOperationTable.methodId,
        })
        .from(itemMethodOperationTable)
        .where(
          and(
            eq(itemMethodOperationTable.name, "Cut"),
            methodId
              ? eq(itemMethodOperationTable.methodId, methodId)
              : undefined,
          ),
        );
      return row ?? { id: "", methodId: "" };
    };
    const plan = async (operationId: string, name = "Cut check") => {
      const made = await ok(
        "POST",
        `/quality/workspace/${s.workspaceId}/inspection-plans`,
        {
          name,
          usage: "operation",
          itemId: s.itemId,
          operationId,
          samplingRule: "first_n",
          sampleCount: 1,
          characteristics: [{ name: "Burrs", kind: "pass_fail" }],
        },
      );
      await ok("POST", `/quality/inspection-plan/${made.id}/activate`, {});
      return made.id as string;
    };
    const old = await cutOf();
    const copy = async () =>
      (
        await ok("POST", `/items/item/${s.itemId}/methods`, {
          fromMethodId: old.methodId,
        })
      ).method as Json;
    const operationOf = async (planId: string) => {
      const [row] = await db
        .select({ operationId: inspectionPlanTable.operationId })
        .from(inspectionPlanTable)
        .where(eq(inspectionPlanTable.id, planId));
      return row?.operationId;
    };
    const planFor = async (methodOperationId: string) =>
      (
        await productionPlanFor(db, s.workspaceId, {
          itemId: s.itemId,
          methodOperationId,
        })
      )?.id;
    return { ...s, call, ok, cutOf, plan, old, copy, operationOf, planFor };
  }

  it("takes the plan and the document links along once it is active", async () => {
    const s = await versions();
    const planId = await s.plan(s.old.id);
    const document = async (...operationIds: string[]) => {
      const made = await s.ok(
        "POST",
        `/quality/workspace/${s.workspaceId}/controlled-documents`,
        { title: "Cutting" },
      );
      for (const targetId of operationIds) {
        await s.ok("POST", `/quality/controlled-document/${made.id}/links`, {
          targetType: "operation",
          targetId,
        });
      }
      return made.id as string;
    };
    const linked = async (operationId: string) =>
      (
        await s.ok(
          "GET",
          `/quality/workspace/${s.workspaceId}/controlled-documents?operationId=${operationId}`,
        )
      ).documents.map((row: Json) => row.id);
    const first = await document(s.old.id);

    const draft = await s.copy();
    const next = await s.cutOf(draft.id);
    const both = await document(s.old.id, next.id);
    // Renamed and moved in the draft: it is still the same operation.
    await db
      .update(itemMethodOperationTable)
      .set({ name: "Laser cut", position: 90 })
      .where(eq(itemMethodOperationTable.id, next.id));
    // The version in use keeps its plan until the new one is active.
    expect(await s.operationOf(planId)).toBe(s.old.id);
    expect(await s.planFor(s.old.id)).toBe(planId);

    await s.ok("POST", `/items/method/${draft.id}/activate`, {});
    expect(await s.operationOf(planId)).toBe(next.id);
    expect(await s.planFor(next.id)).toBe(planId);
    expect(await db.select().from(inspectionPlanTable)).toHaveLength(1);
    const links = await db
      .select({ operationId: controlledDocumentLinkTable.operationId })
      .from(controlledDocumentLinkTable);
    expect(links.map((row) => row.operationId)).toEqual([next.id, next.id]);
    for (const operationId of [s.old.id, next.id]) {
      expect((await linked(operationId)).sort()).toEqual([first, both].sort());
    }

    // In force, it shows at its operation in both versions, and on the floor
    // at an order made from the version before.
    const atMethod = async (methodId: string) =>
      (
        await s.ok(
          "GET",
          `/quality/workspace/${s.workspaceId}/documents-in-force?methodId=${methodId}`,
        )
      ).documents;
    expect(await atMethod(s.old.methodId)).toEqual([]);
    await db
      .update(controlledDocumentRevisionTable)
      .set({ status: "effective" })
      .where(eq(controlledDocumentRevisionTable.documentId, first));
    for (const { id, methodId } of [s.old, next]) {
      expect(await atMethod(methodId)).toMatchObject([
        { id: first, title: "Cutting", operationIds: [id] },
      ]);
    }
    const onFloor = async (operationId: string) =>
      (
        await s.ok(
          "GET",
          `/production/${s.workspaceId}/floor/operations/${operationId}`,
        )
      ).documents.map((row: Json) => row.id);
    expect(await onFloor(s.first.cut)).toEqual([first]);
    expect(await onFloor(s.first.weld)).toEqual([]);

    // An order made from the version before is still inspected.
    const started = await s.act(s.owner, s.first.cut, "start");
    expect(started.status).toBeLessThan(300);
    let lot: Json | undefined;
    for (let i = 0; i < 40 && !lot; i++) {
      [lot] = await db
        .select()
        .from(inspectionLotTable)
        .where(eq(inspectionLotTable.operationId, s.first.cut));
      if (!lot) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(lot?.planId).toBe(planId);

    // Going back to the old version takes the plan back.
    await s.ok("POST", `/items/method/${s.old.methodId}/activate`, {});
    expect(await s.operationOf(planId)).toBe(s.old.id);
  });

  it("keeps a plan made for the new version beside the old one", async () => {
    const s = await versions();
    const planId = await s.plan(s.old.id);
    const draft = await s.copy();
    const next = await s.cutOf(draft.id);
    const own = await s.plan(next.id, "Cut check, new version");
    expect(await s.planFor(s.old.id)).toBe(planId);
    await s.ok("POST", `/items/method/${draft.id}/activate`, {});
    expect(await s.planFor(next.id)).toBe(own);
    expect(await s.operationOf(planId)).toBe(s.old.id);
    expect(await s.planFor(s.old.id)).toBe(planId);
  });

  it("is not deleted as a draft while a plan needs it", async () => {
    const s = await versions();
    const draft = await s.copy();
    const { id: operationId } = await s.cutOf(draft.id);
    const planId = await s.plan(operationId);
    const gone = `/items/method/${draft.id}`;
    const refusal = await s.call("DELETE", gone);
    expect(refusal.status, refusal.text).toBe(409);
    expect(refusal.text).toContain("Archive the plan first");
    expect(
      (await s.call("DELETE", `/items/method-operation/${operationId}`)).status,
    ).toBe(409);
    expect(await s.operationOf(planId)).toBe(operationId);

    const lot = await s.ok(
      "POST",
      `/quality/workspace/${s.workspaceId}/inspection-lots`,
      { planId, lotSize: "5" },
    );
    await s.ok("POST", `/quality/inspection-plan/${planId}/archive`, {});
    const kept = await s.call("DELETE", gone);
    expect(kept.status, kept.text).toBe(409);
    expect(kept.text).toContain("has inspection lots");
    await db
      .delete(inspectionLotTable)
      .where(eq(inspectionLotTable.id, lot.id));
    await s.ok("DELETE", gone);
    expect(await s.operationOf(planId)).toBeUndefined();
  });
});
