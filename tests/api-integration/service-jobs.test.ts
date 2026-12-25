import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  activityTable,
  inventoryDocumentTable,
  projectMemberTable,
  registerItemTable,
  serviceJobTable,
  serviceUnitTable,
  taskRegisterItemTable,
  taskTable,
  timeEntryTable,
} from "../../apps/api/src/database/schema";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import type { Json } from "./helpers/purchasing";
import { type JobScene, jobScene } from "./helpers/service-jobs";

// Service jobs through the HTTP API: the job and its task, who may do what,
// parts from stock, time, finishing, billing and the dispatch board.

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
});

const codes = (res: { json: Json }) =>
  (res.json.problems as Json[] | undefined)?.map((problem) => problem.code);

describe("a job is a task", () => {
  it("makes the task, works the coverage out from the unit and moves the card", async () => {
    const s = await jobScene();
    const today = await workspaceToday(s.workspaceId);
    const unit = await s.unit({
      customerId: s.acme,
      name: "Pump 200",
      serialNumber: "SN-1",
      shippedOn: today,
    });
    const made = await s.job({
      unitId: unit.id,
      problem: "Leaks at the seal",
      dueDate: today,
      priority: "high",
      assigneeIds: [s.member.id],
    });
    expect(made.number).toBe("SJ-00001");
    const job = await s.get(made.id);
    expect(job).toMatchObject({
      title: "Pump is leaking",
      status: "open",
      coverage: "warranty",
      workSite: "depot",
      customer: { name: "Acme" },
      unit: { name: "Pump 200", serialNumber: "SN-1" },
      problem: "Leaks at the seal",
      dueDate: today,
      overdue: false,
      priority: "high",
      project: { id: s.projectId },
      assignees: [{ id: s.member.id }],
      currency: "USD",
    });
    const before = await s.task(made.taskId);
    await s.does(made.id, "start");
    const after = await s.task(made.taskId);
    expect(after?.status).not.toBe(before?.status);

    // Dragging the card back never changes the job.
    await db
      .update(taskTable)
      .set({ status: before?.status, columnId: before?.columnId })
      .where(eq(taskTable.id, made.taskId));
    expect((await s.get(made.id)).status).toBe("in_progress");
    const activity = await db
      .select({ type: activityTable.type })
      .from(activityTable)
      .where(eq(activityTable.taskId, made.taskId));
    expect(activity.map((entry) => entry.type)).toEqual(
      expect.arrayContaining([
        "service_job_created",
        "service_job_status_changed",
      ]),
    );
    const held = await s.act(made.id, "hold", {
      reason: "Waits for the seal",
    });
    expect(held.json).toMatchObject({
      status: "on_hold",
      holdReason: "Waits for the seal",
    });
    expect((await s.act(made.id, "start")).status).toBe(409);
    expect((await s.act(made.id, "resume")).json.status).toBe("in_progress");
  });

  it("takes an existing task, once, and finds its job there", async () => {
    const s = await jobScene();
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: s.projectId,
        title: "Call from Acme",
        status: "to-do",
        number: 900,
      })
      .returning();
    const taskId = task?.id ?? "";
    const path = `${s.base}/tasks/${taskId}/job`;
    expect(await s.ok(s.viewer, "GET", path)).toEqual({
      job: null,
      reportedUnit: null,
    });
    // Reported from the "report a problem" label of a unit's asset: a job
    // made from the task starts with that unit.
    const unit = await s.unit({ customerId: s.acme, name: "Press 9" });
    const [asset] = await db
      .insert(registerItemTable)
      .values({ workspaceId: s.workspaceId, name: "Press 9", code: "PRESS-9" })
      .returning();
    await db
      .update(serviceUnitTable)
      .set({ registerItemId: asset?.id })
      .where(eq(serviceUnitTable.id, unit.id));
    await db
      .insert(taskRegisterItemTable)
      .values({ taskId, registerItemId: asset?.id ?? "" });
    expect((await s.ok(s.viewer, "GET", path)).reportedUnit).toEqual({
      id: unit.id,
      customerId: s.acme,
    });
    const made = await s.job({ taskId, title: "ignored" });
    expect(made.taskId).toBe(taskId);
    expect(await s.ok(s.viewer, "GET", path)).toMatchObject({
      job: { id: made.id, title: "Call from Acme" },
      reportedUnit: null,
    });
    const again = await s.request(s.owner, "POST", s.jobs, {
      title: "x",
      customerId: s.acme,
      taskId,
    });
    expect(again.status).toBe(409);
    // Its card goes nowhere while the job is open.
    const trash = await s.request(s.owner, "DELETE", `/task/${taskId}`);
    expect(trash.status, trash.text).toBe(409);
    await s.does(made.id, "cancel", { reason: "Solved by phone" });
    expect(
      (await s.request(s.owner, "DELETE", `/task/${taskId}`)).status,
    ).toBeLessThan(300);
    expect((await s.act(made.id, "GET ")).status).toBe(404);
    expect((await s.ok(s.owner, "GET", s.jobs)).total).toBe(0);
  });

  it("makes one job of one submission, sent twice at the same time", async () => {
    const s = await jobScene();
    const body = {
      title: "Pump",
      customerId: s.acme,
      idempotencyKey: "submission-1",
    };
    const [first, second] = await Promise.all([
      s.request(s.owner, "POST", s.jobs, body),
      s.request(s.owner, "POST", s.jobs, body),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses[0]).toBe(200);
    expect([200, 409]).toContain(statuses[1]);
    expect((await s.ok(s.owner, "GET", s.jobs)).total).toBe(1);
  });

  it("starts time on the job's task billable only when the customer pays", async () => {
    const s = await jobScene();
    const log = async (taskId: string) => {
      const res = await s.request(s.owner, "POST", "/time-entry", {
        taskId,
        startTime: new Date(Date.now() - 3_600_000).toISOString(),
        endTime: new Date().toISOString(),
      });
      expect(res.status, res.text).toBe(200);
      return res.json.billable;
    };
    expect(await log((await s.job({ coverage: "billable" })).taskId)).toBe(
      true,
    );
    expect(await log((await s.job({ coverage: "warranty" })).taskId)).toBe(
      false,
    );
  });

  it("changes the coverage only with a reason", async () => {
    const s = await jobScene();
    const { id } = await s.job();
    const bare = await s.act(id, "PATCH ", { coverage: "warranty" });
    expect(bare.status).toBe(400);
    const changed = await s.act(id, "PATCH ", {
      coverage: "warranty",
      coverageReason: "Goodwill",
    });
    expect(changed.json.coverage).toBe("warranty");
    const history = await s.events(id);
    expect(JSON.stringify(history)).toContain("Goodwill");
  });

  it("finds jobs by what people know of them", async () => {
    const s = await jobScene();
    const unit = await s.unit({
      customerId: s.acme,
      name: "Drill",
      serialNumber: "SN-77",
    });
    const one = await s.job({ unitId: unit.id, customerReference: "PO-9" });
    await s.job({ customerId: s.bolt, title: "Motor hums" });
    const find = async (query: string) =>
      (await s.ok(s.viewer, "GET", `${s.jobs}?${query}`)).jobs.map(
        (job: Json) => job.number,
      );
    expect(await find("q=sn-77")).toEqual([one.number]);
    expect(await find("q=PO-9")).toEqual([one.number]);
    expect(await find("q=bolt")).toEqual(["SJ-00002"]);
    expect(await find("q=hums")).toEqual(["SJ-00002"]);
    expect(await find(`customerId=${s.acme}`)).toEqual([one.number]);
    expect(await find(`unitId=${unit.id}`)).toEqual([one.number]);
    await s.does(one.id, "cancel", { reason: "No" });
    expect(await find("status=active")).toEqual(["SJ-00002"]);
    expect(await find("status=cancelled")).toEqual([one.number]);
    expect(
      (await s.request(s.viewer, "GET", `${s.jobs}?status=x`)).status,
    ).toBe(400);
    const search = await s.ok(
      s.viewer,
      "GET",
      `/search?q=SJ-00002&workspaceId=${s.workspaceId}`,
    );
    expect(JSON.stringify(search)).toContain("Motor hums");
    const csv = await s.request(
      s.viewer,
      "GET",
      `/workspace/${s.workspaceId}/records/service_job/export?status=active`,
    );
    expect(csv.status, csv.text).toBe(200);
    expect(csv.text).toContain("SJ-00002");
    expect(csv.text).not.toContain("SJ-00001");
  });
});

describe("who may do what", () => {
  const status = async (
    s: JobScene,
    ...args: Parameters<JobScene["request"]>
  ): Promise<number> => (await s.request(...args)).status;

  it("asks for the right, the workspace, the project and the app", async () => {
    const s = await jobScene();
    const { id, taskId } = await s.job();
    const one = `${s.jobs}/${id}`;
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    const body = { title: "x", customerId: s.acme };
    expect(await status(s, s.viewer, "GET", one)).toBe(200);
    expect(await status(s, s.viewer, "POST", s.jobs, body)).toBe(403);
    expect(await status(s, s.viewer, "POST", `${one}/start`, {})).toBe(403);
    expect(await status(s, s.viewer, "PUT", `${one}/work`, {})).toBe(403);
    expect(await status(s, s.viewer, "DELETE", one)).toBe(403);
    expect(await status(s, s.viewer, "GET", `${one}/costs`)).toBe(403);
    expect(
      await status(s, s.viewer, "PATCH", `${s.base}/settings`, {
        shareLinkDays: 3,
      }),
    ).toBe(403);
    expect(await status(s, s.member, "POST", s.jobs, body)).toBe(200);
    expect([403, 404]).toContain(await status(s, guest, "GET", s.jobs));
    for (const as of [s.stranger, guest]) {
      expect([403, 404]).toContain(await status(s, as, "GET", one));
    }
    expect(await status(s, null, "GET", one)).toBe(401);
    // A task of another workspace is not found at all.
    expect([403, 404]).toContain(
      await status(s, s.stranger, "GET", `${s.base}/tasks/${taskId}/job`),
    );

    // A private project hides its jobs from everyone outside it.
    await s.hideProject();
    expect(await status(s, s.member, "GET", one)).toBe(404);
    expect(await status(s, s.member, "POST", `${one}/start`, {})).toBe(404);
    expect((await s.ok(s.member, "GET", s.jobs)).total).toBe(0);
    expect((await s.ok(s.member, "GET", `${s.base}/dispatch`)).waiting).toEqual(
      [],
    );
    await db
      .insert(projectMemberTable)
      .values({ projectId: s.projectId, userId: s.member.id });
    expect(await status(s, s.member, "GET", one)).toBe(200);

    await s.appOff("service");
    const off = await s.request(s.owner, "GET", one);
    expect(off.status).toBe(403);
    expect(off.json.code ?? off.text).toContain("APP_DISABLED");
    expect(await status(s, s.owner, "GET", `${s.base}/settings`)).toBe(403);
  });

  it("keeps prices and costs from people without the right", async () => {
    const s = await jobScene();
    const floor = await s.role("fitter", {
      workspace: ["read"],
      project: ["read"],
      task: ["create", "read", "update"],
      service_job: ["create", "read", "update"],
    });
    const { id } = await s.job();
    await s.does(id, "PATCH ", { billRate: "85" });
    await s.does(id, "PUT estimate", {
      lines: [
        { kind: "labour", description: "Labour", quantity: "2" },
        { kind: "part", description: "Seal", quantity: "1", unitPrice: "12.5" },
      ],
    });
    const shown = await s.get(id);
    expect(shown.estimate.totals).toMatchObject({ subtotal: "182.5" });
    const hidden = await s.get(id, floor);
    expect(hidden.pricesShown).toBe(false);
    expect(hidden.billRate).toBeNull();
    expect(hidden.estimate.totals).toBeNull();
    expect(hidden.estimate.lines[0]).toMatchObject({
      unitPrice: null,
      amount: null,
      quantity: "2",
    });
    expect((await s.act(id, "PATCH ", { billRate: "1" }, floor)).status).toBe(
      403,
    );
    expect((await s.act(id, "PUT estimate", { lines: [] }, floor)).status).toBe(
      403,
    );
    expect((await s.act(id, "GET estimate/pdf", {}, floor)).status).toBe(403);
    expect((await s.act(id, "estimate/send", {}, floor)).status).toBe(403);
    expect(
      (
        await s.act(
          id,
          "parts",
          { description: "Seal", quantity: "1", unitPrice: "3" },
          floor,
        )
      ).status,
    ).toBe(403);
    expect((await s.act(id, "invoice", {}, floor)).status).toBe(403);
    // Nothing anyone reads later holds an amount.
    const kept = JSON.stringify(await s.events(id));
    expect(withoutIds(kept)).not.toMatch(/85|12\.5|182/);
  });
});

describe("parts, time and finishing", () => {
  it("takes parts from stock and brings them back", async () => {
    const s = await jobScene({ stock: true });
    const seal = await s.item("SEAL");
    await s.stockUp(seal, "10");
    const { id } = await s.job();
    const used = await s.does(id, "parts", { itemId: seal, quantity: "3" });
    expect(await s.inBin(seal, s.shelf)).toBe(7);
    const [line] = used.used;
    expect(line).toMatchObject({
      quantity: "3",
      fromStock: true,
      item: { number: "SEAL" },
    });
    const short = await s.act(id, "parts", { itemId: seal, quantity: "50" });
    expect([409, 422]).toContain(short.status);
    expect(await s.inBin(seal, s.shelf)).toBe(7);

    const back = await s.does(id, `parts/${line.id}/return`, {
      quantity: "1",
    });
    expect(back.used[0].quantity).toBe("2");
    expect(await s.inBin(seal, s.shelf)).toBe(8);
    expect(
      (await s.act(id, `parts/${line.id}/return`, { quantity: "5" })).status,
    ).toBeGreaterThanOrEqual(400);

    // A document taken back in Inventory comes off the job.
    const documents = await db
      .select()
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.workspaceId, s.workspaceId));
    const giveBack = documents.find(
      (document) =>
        document.sourceId === id &&
        document.number !== null &&
        JSON.stringify(document).includes("service_job") &&
        document.createdAt ===
          documents
            .filter((entry) => entry.sourceId === id)
            .map((entry) => entry.createdAt)
            .sort((a, b) => b.getTime() - a.getTime())[0],
    );
    const voided = await s.voidDocument(giveBack?.id ?? "");
    expect(voided.status, voided.text).toBeLessThan(300);
    expect((await s.get(id)).used[0].quantity).toBe("3");
    expect(await s.inBin(seal, s.shelf)).toBe(7);

    const cancel = await s.act(id, "cancel", { reason: "No" });
    expect(codes(cancel)).toContain("parts_on_job");
    await s.does(id, `parts/${line.id}/return`, {});
    expect(await s.inBin(seal, s.shelf)).toBe(10);
    expect((await s.act(id, "cancel", { reason: "No" })).status).toBe(200);
  });

  it("gives the last part to one of two people", async () => {
    const s = await jobScene({ stock: true });
    const seal = await s.item("SEAL");
    await s.stockUp(seal, "1");
    const [first, second] = [await s.job(), await s.job()];
    const results = [
      await Promise.all(
        [first, second].map(({ id }) =>
          s.act(id, "parts", { itemId: seal, quantity: "1" }),
        ),
      ),
    ].flat();
    expect(results.filter((res) => res.status === 200)).toHaveLength(1);
    expect(await s.inBin(seal, s.shelf)).toBe(0);
  });

  it("uses parts without stock, and works with Sales off", async () => {
    const s = await jobScene({ sales: false });
    const seal = await s.item("SEAL");
    const { id } = await s.job();
    await s.does(id, "parts", { itemId: seal, quantity: "2" });
    await s.does(id, "parts", { description: "Glue", quantity: "1" });
    await s.does(id, "parts", {
      kind: "charge",
      description: "Travel",
      quantity: "1",
      unitPrice: "40",
    });
    const job = await s.get(id);
    expect(job.used.map((line: Json) => line.fromStock)).toEqual([
      false,
      false,
      false,
    ]);
    const done = await s.act(id, "complete", {
      findings: "Worn",
      resolution: "New seal",
      signedByName: "Bo Buyer",
    });
    expect(done.json).toMatchObject({
      status: "completed",
      signedByName: "Bo Buyer",
    });
    // The invoice is in Service then.
    expect((await s.act(id, "invoice")).json.number).toMatch(/\d/);
  });

  it("finishes only with a resolution, stops the timers and then locks", async () => {
    const s = await jobScene();
    const { id, taskId } = await s.job();
    const timing = await s.does(id, "timer/start", {}, s.member);
    expect(timing.time.ownRunningSince).not.toBeNull();
    expect(timing.status).toBe("in_progress");
    const bare = await s.act(id, "complete", {});
    expect(bare.status).toBe(422);
    expect(codes(bare)).toContain("no_resolution");
    const running = await s.act(id, "complete", { resolution: "Done" });
    expect(running.status).toBe(409);
    expect(codes(running)).toEqual(["timer_running"]);
    await s.does(id, "complete", {
      resolution: "Done",
      acknowledgedWarnings: ["timer_running"],
    });
    const open = await db
      .select()
      .from(timeEntryTable)
      .where(eq(timeEntryTable.taskId, taskId));
    expect(open.every((entry) => entry.endTime !== null)).toBe(true);
    expect((await s.act(id, "complete", {})).status).toBe(409);
    expect((await s.act(id, "PATCH ", { problem: "x" })).status).toBe(409);
    expect(
      (await s.act(id, "parts", { description: "x", quantity: "1" })).status,
    ).toBe(409);
    expect((await s.act(id, "PUT work", { resolution: "x" })).status).toBe(409);
    expect(
      (await s.act(id, "PATCH ", { customerMessage: "Come and get it" })).json
        .customerMessage,
    ).toBe("Come and get it");
    expect((await s.act(id, "reopen", {})).json.status).toBe("in_progress");
  });

  it("deletes only a job nothing happened on", async () => {
    const s = await jobScene();
    const fresh = await s.job();
    expect((await s.act(fresh.id, "DELETE ?task=trash")).status).toBe(204);
    expect((await s.task(fresh.taskId))?.deletedAt).not.toBeNull();
    const worked = await s.job();
    await s.does(worked.id, "parts", { description: "Glue", quantity: "1" });
    expect((await s.act(worked.id, "DELETE ")).status).toBe(409);
  });

  it("bills a finished job once, by the hour or at its price", async () => {
    const s = await jobScene();
    const { id } = await s.job();
    await s.does(id, "PATCH ", { billRate: "85" });
    await s.does(id, "parts", {
      description: "Seal",
      quantity: "2",
      unitPrice: "10",
    });
    expect((await s.act(id, "invoice", { hours: "2" })).status).toBe(409);
    await s.does(id, "complete", { resolution: "New seal" });
    const results = await Promise.all([
      s.act(id, "invoice", { hours: "2" }),
      s.act(id, "invoice", { hours: "2" }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const invoice = await s.ok(
      s.owner,
      "GET",
      `${s.invoices}/${results.find((res) => res.status === 200)?.json.invoiceId}`,
    );
    expect(JSON.stringify(invoice)).toContain("190");
    const billed = await s.get(id);
    expect(billed.invoiced).toBe(true);
    expect((await s.act(id, "reopen", {})).status).toBe(409);
    const warranty = await s.job({ coverage: "warranty" });
    await s.does(warranty.id, "complete", { resolution: "x" });
    expect((await s.act(warranty.id, "invoice", {})).status).toBe(422);
  });

  it("prints the report without a price", async () => {
    const s = await jobScene();
    const { id } = await s.job({ problem: "Leaks" });
    await s.does(id, "parts", {
      description: "Seal",
      quantity: "1",
      unitPrice: "10",
    });
    await s.does(id, "complete", { resolution: "New seal" });
    const pdf = await s.request(
      s.viewer,
      "GET",
      `/workspace/${s.workspaceId}/records/service_job/${id}/pdf/report`,
    );
    expect(pdf.status, pdf.text.slice(0, 200)).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    await s.hideProject();
    expect(
      (
        await s.request(
          s.viewer,
          "GET",
          `/workspace/${s.workspaceId}/records/service_job/${id}/pdf/report`,
        )
      ).status,
    ).toBe(404);
  });
});

describe("the dispatch board", () => {
  it("plans, warns, moves and takes away visits", async () => {
    const s = await jobScene();
    const today = await workspaceToday(s.workspaceId);
    const [one, two] = [await s.job(), await s.job({ title: "Motor hums" })];
    const board = () => s.ok(s.owner, "GET", `${s.base}/dispatch?days=7`);
    expect((await board()).waitingTotal).toBe(2);
    const visits = `${s.base}/dispatch/visits`;
    const plan = (jobId: string, hours: string, as = s.owner) =>
      s.request(as, "POST", visits, {
        jobId,
        userId: s.member.id,
        day: today,
        hours,
      });
    expect((await plan(one.id, "2", s.viewer)).status).toBe(403);
    const first = await plan(one.id, "5");
    expect(first.status, first.text).toBe(200);
    expect(first.json.warnings).toEqual([]);
    expect((await plan(one.id, "1")).status).toBe(409);
    const second = await plan(two.id, "6");
    expect(second.json.warnings).toMatchObject([
      { code: "double_booked", day: today },
    ]);
    const planned = await board();
    expect(planned.visits).toHaveLength(2);
    expect(planned.waitingTotal).toBe(0);
    expect((await s.get(one.id)).nextVisit).toMatchObject({
      day: today,
      user: { id: s.member.id },
    });
    const moved = await s.request(
      s.owner,
      "PATCH",
      `${visits}/${second.json.id}`,
      { hours: "1", note: "Bring the ladder" },
    );
    expect(moved.json.warnings).toEqual([]);
    expect(
      (await s.request(s.owner, "DELETE", `${visits}/${second.json.id}`))
        .status,
    ).toBe(200);
    expect((await board()).waitingTotal).toBe(1);
    expect(
      (
        await s.request(s.owner, "POST", visits, {
          jobId: one.id,
          userId: s.stranger.id,
          day: today,
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    const mine = await s.ok(s.member, "GET", `${s.jobs}?personId=me`);
    expect(mine.jobs.map((job: Json) => job.id)).toEqual([one.id]);
  });
});

describe("the settings", () => {
  it("keeps what wasn't sent and hides the rate", async () => {
    const s = await jobScene();
    const path = `${s.base}/settings`;
    const saved = await s.ok(s.owner, "PATCH", path, {
      defaultBillRate: "85",
      estimateTerms: "Pay on time",
    });
    expect(saved).toMatchObject({
      jobProject: { id: s.projectId },
      defaultBillRate: "85",
      estimateTerms: "Pay on time",
      labourWarrantyMonths: 12,
    });
    const reader = await s.role("reader", {
      workspace: ["read"],
      service_job: ["read"],
    });
    expect(await s.ok(reader, "GET", path)).toMatchObject({
      defaultBillRate: null,
      pricesHidden: true,
    });
    expect(
      (await s.request(s.owner, "PATCH", path, { jobProjectId: "nope" }))
        .status,
    ).toBe(404);
    const { id } = await s.job();
    expect((await s.get(id)).billRate).toBe("85");
    const [row] = await db
      .select()
      .from(serviceJobTable)
      .where(eq(serviceJobTable.id, id));
    expect(row?.billRate).toBe("85.000000");
  });
});
