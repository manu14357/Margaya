import { deflateSync } from "node:zlib";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  salesInvoiceLineTable,
  salesInvoiceTable,
  serviceJobSignatureTable,
  serviceJobTable,
  servicePlanTable,
  serviceVanTable,
  siteTable,
  workspaceRoleTable,
  workspaceTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { buildReport } from "../../apps/api/src/service-job/report-pdf";
import { runServiceWatch } from "../../apps/api/src/service-plan/watch";
import { resetTestDatabase } from "./helpers/database";
import type { Json } from "./helpers/purchasing";
import { type JobScene, jobScene } from "./helpers/service-jobs";

// Service II through the HTTP API: contracts and what they cover, planned
// service on units, the customer's signature, parts that leave stock at the
// finish, return limits, and credit notes and replacement orders from
// returns. Each with who may do it, and taken back again.

beforeEach(async () => {
  await resetTestDatabase();
});

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const chunk = (type: string, data: Buffer) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([
    size,
    Buffer.from(type, "latin1"),
    data,
    Buffer.alloc(4),
  ]);
};
/** One see-through pixel, unpacked. */
const PIXEL = Buffer.alloc(5);
/** A see-through PNG as the pad draws it, or with a lie in its header. */
const png = (
  width: number,
  height: number,
  options: { pixels?: Buffer; depth?: number; interlaced?: boolean } = {},
) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = options.depth ?? 8;
  header[9] = 6;
  header[12] = options.interlaced ? 1 : 0;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk(
      "IDAT",
      options.pixels ?? deflateSync(Buffer.alloc(height * (1 + width * 4))),
    ),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

const contracts = (s: JobScene) => `${s.base}/contracts`;
const newContract = (s: JobScene, body: Json = {}) =>
  s.ok(s.owner, "POST", contracts(s), {
    customerId: s.acme,
    name: "Gold",
    startsOn: "2020-01-01",
    ...body,
  });

describe("contracts", () => {
  it("is managed by admins and read by everyone in the workspace", async () => {
    const s = await jobScene();
    const body = { customerId: s.acme, name: "Gold", startsOn: "2020-01-01" };
    expect((await s.request(s.member, "POST", contracts(s), body)).status).toBe(
      403,
    );
    expect((await s.request(s.viewer, "POST", contracts(s), body)).status).toBe(
      403,
    );
    expect(
      (await s.request(s.stranger, "GET", contracts(s))).status,
    ).toBeGreaterThanOrEqual(403);

    const made = await newContract(s, {
      includedVisits: 3,
      endsOn: "2098-12-31",
    });
    expect(made.number).toMatch(/\d/);
    const one = `${contracts(s)}/${made.id}`;
    const seen = await s.ok(s.viewer, "GET", one);
    expect(seen).toMatchObject({
      name: "Gold",
      state: "active",
      used: { visits: 0 },
      allowedActions: [],
    });
    expect(
      (await s.request(s.member, "PATCH", one, { name: "X" })).status,
    ).toBe(403);
    const list = await s.ok(s.member, "GET", contracts(s));
    expect(list.contracts.map((row: Json) => row.id)).toEqual([made.id]);

    await s.ok(s.owner, "PATCH", one, { name: "Platinum" });
    const cancelled = await s.ok(s.owner, "POST", `${one}/cancel`, {
      reason: "Lost",
    });
    expect(cancelled.state).toBe("cancelled");
    expect((await s.ok(s.owner, "POST", `${one}/restart`, {})).state).toBe(
      "active",
    );
    const renewed = await s.ok(s.owner, "POST", `${one}/renew`, {
      endsOn: "2099-12-31",
    });
    expect(renewed.endsOn).toBe("2099-12-31");
    expect(await s.history("service_contract", made.id)).toEqual(
      expect.arrayContaining(["created", "cancelled", "restarted", "renewed"]),
    );
    const gone = await s.request(s.owner, "DELETE", one);
    expect(gone.status).toBe(204);
    expect((await s.request(s.owner, "GET", one)).status).toBe(404);
  });

  it("counts a term's visits and hours on the workspace's days", async () => {
    const s = await jobScene();
    await db
      .update(workspaceTable)
      .set({ timezone: "Asia/Kolkata" })
      .where(eq(workspaceTable.id, s.workspaceId));
    const unit = await s.unit({ customerId: s.acme, name: "Pump" });
    const contract = await newContract(s, {
      startsOn: "2026-01-01",
      includedVisits: 3,
      unitIds: [unit.id],
    });
    // Half past one on 1 January there is 31 December in UTC; half an hour
    // before midnight on the 31st there is still the day before the contract.
    for (const [at, visits] of [
      ["2025-12-31T20:00:00Z", 1],
      ["2025-12-31T18:00:00Z", 0],
    ] as const) {
      const job = await s.job({ unitId: unit.id });
      await db
        .update(serviceJobTable)
        .set({ createdAt: new Date(at) })
        .where(eq(serviceJobTable.id, job.id));
      const { used } = await s.ok(
        s.owner,
        "GET",
        `${contracts(s)}/${contract.id}`,
      );
      expect(used.visits, at).toBe(visits);
      await db
        .update(serviceJobTable)
        .set({ status: "cancelled" })
        .where(eq(serviceJobTable.id, job.id));
    }
  });

  it("covers a unit's jobs and asks before billing past what it includes", async () => {
    const s = await jobScene();
    const unit = await s.unit({ customerId: s.acme, name: "Pump" });
    const other = await s.unit({ customerId: s.acme, name: "Fan" });
    const contract = await newContract(s, {
      includedVisits: 1,
      unitIds: [unit.id],
    });
    const covered = await s.job({ unitId: unit.id });
    const first = await s.get(covered.id);
    expect(first.coverage).toBe("contract");
    expect(first.contract).toMatchObject({
      id: contract.id,
      number: contract.number,
    });
    // Not listed on the contract: billable.
    const loose = await s.get((await s.job({ unitId: other.id })).id);
    expect(loose.coverage).toBe("billable");
    expect(loose.contract).toBeNull();
    await s.does(covered.id, "complete", { resolution: "Done" });

    // A covered job can't be deleted from the contract's sight: no delete.
    const one = `${contracts(s)}/${contract.id}`;
    expect((await s.ok(s.owner, "GET", one)).allowedActions).not.toContain(
      "delete",
    );

    // Someone who can't see the job's project doesn't see the job here.
    expect((await s.ok(s.member, "GET", one)).jobs).toHaveLength(1);
    await s.hideProject();
    const hidden = await s.ok(s.member, "GET", one);
    expect(hidden.jobs).toEqual([]);
    expect(hidden.used.visits).toBe(1);
    expect((await s.ok(s.owner, "GET", one)).jobs[0]).toMatchObject({
      number: covered.number,
      title: "Pump is leaking",
    });

    const second = await s.job({ unitId: unit.id });
    const asked = await s.act(second.id, "complete", { resolution: "Done" });
    expect(asked.status).toBe(409);
    expect(s.codes(asked)).toEqual(["past_contract"]);
    const done = await s.does(second.id, "complete", {
      resolution: "Done",
      acknowledgedWarnings: ["past_contract"],
    });
    expect(done).toMatchObject({ coverage: "billable", contract: null });
    expect(done.allowedActions).toContain("invoice");
  });
});

describe("a covered unit that moved to another customer", () => {
  it("is marked, and doesn't stop changes to the coverage", async () => {
    const s = await jobScene();
    const pump = await s.unit({ customerId: s.acme, name: "Pump" });
    const fan = await s.unit({ customerId: s.acme, name: "Fan" });
    const made = await newContract(s, { unitIds: [pump.id] });
    const one = `${contracts(s)}/${made.id}`;
    await s.ok(s.owner, "POST", `${s.units}/${pump.id}/move`, {
      customerId: s.bolt,
    });
    const both = [pump.id, fan.id];
    const changed = await s.ok(s.owner, "PATCH", one, { unitIds: both });
    expect(
      Object.fromEntries(
        changed.units.map((unit: Json) => [unit.name, unit.moved]),
      ),
    ).toEqual({ Pump: true, Fan: false });
    await s.ok(s.owner, "PATCH", one, { unitIds: [fan.id] });
    // New to the contract, it has to be the customer's.
    const refused = await s.request(s.owner, "PATCH", one, { unitIds: both });
    expect(refused.status).toBe(400);
  });
});

describe("renewing before the end", () => {
  it("goes on covering work, and counts the next term from zero", async () => {
    const s = await jobScene();
    const unit = await s.unit({ customerId: s.acme, name: "Pump" });
    const contract = await newContract(s, { endsOn: "2098-12-31" });
    const one = `${contracts(s)}/${contract.id}`;
    await s.job({ unitId: unit.id });
    const renewed = await s.ok(s.owner, "POST", `${one}/renew`, {
      endsOn: "2099-12-31",
    });
    expect(renewed).toMatchObject({
      state: "active",
      startsOn: "2020-01-01",
      endsOn: "2099-12-31",
      nextTermStartsOn: "2099-01-01",
      used: { visits: 1 },
    });
    const later = await s.get((await s.job({ unitId: unit.id })).id);
    expect(later.coverage).toBe("contract");
    // An end before the next term's start drops that term again.
    const shorter = await s.ok(s.owner, "PATCH", one, { endsOn: "2098-06-30" });
    expect(shorter.nextTermStartsOn).toBeNull();
  });
});

describe("service plans", () => {
  it("makes a job when asked, and never a second open one", async () => {
    const s = await jobScene();
    const unit = await s.unit({ customerId: s.acme, name: "Pump" });
    const plans = `${s.base}/plans`;
    const body = { unitId: unit.id, name: "Yearly", everyMonths: 12 };
    expect((await s.request(s.viewer, "POST", plans, body)).status).toBe(403);
    const plan = await s.ok(s.member, "POST", plans, body);
    expect(plan).toMatchObject({ name: "Yearly", active: true, lastJob: null });
    expect(plan.nextDueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    expect(
      (await s.request(s.viewer, "POST", `${plans}/${plan.id}/run`, {})).status,
    ).toBe(403);
    const run = await s.ok(s.member, "POST", `${plans}/${plan.id}/run`, {});
    expect(run.made).toBe(true);
    const job = await s.get(run.jobId);
    expect(job.unit.id).toBe(unit.id);
    const again = await s.request(
      s.member,
      "POST",
      `${plans}/${plan.id}/run`,
      {},
    );
    expect(again.status).toBe(409);
    expect(again.text).toContain(job.number);
    expect(await s.history("service_unit", unit.id)).toEqual(
      expect.arrayContaining(["plan_created", "plan_job_created"]),
    );

    const paused = await s.ok(s.member, "PATCH", `${plans}/${plan.id}`, {
      active: false,
    });
    expect(paused.active).toBe(false);
    expect(
      (await s.request(s.member, "DELETE", `${plans}/${plan.id}`)).status,
    ).toBe(204);
    expect((await s.ok(s.viewer, "GET", plans)).plans).toEqual([]);
    // The job it made stays.
    expect((await s.get(run.jobId)).id).toBe(run.jobId);
  });

  it("comes back to the 31st after a short month", async () => {
    const s = await jobScene();
    const unit = await s.unit({ customerId: s.acme, name: "Pump" });
    const plans = `${s.base}/plans`;
    const next = new Date().getUTCFullYear() + 2;
    const february = new Date(Date.UTC(next, 2, 0)).toISOString().slice(0, 10);
    const { id } = await s.ok(s.member, "POST", plans, {
      unitId: unit.id,
      name: "Monthly",
      everyMonths: 1,
      nextDueOn: `${next}-01-31`,
    });
    const read = async () => {
      const [row] = await db
        .select()
        .from(servicePlanTable)
        .where(eq(servicePlanTable.id, id));
      return [row?.nextDueOn, row?.dueDay];
    };
    // Each job is done before the next one is made.
    const run = async () => {
      const { jobId } = await s.ok(s.member, "POST", `${plans}/${id}/run`, {});
      await db
        .update(serviceJobTable)
        .set({ status: "completed" })
        .where(eq(serviceJobTable.id, jobId));
      return read();
    };
    const change = async (body: Json) => {
      await s.ok(s.member, "PATCH", `${plans}/${id}`, body);
      return read();
    };
    expect(await read()).toEqual([`${next}-01-31`, 31]);
    expect(await run()).toEqual([february, 31]);
    // The form sends the date back with every change: no new wish.
    expect(await change({ name: "Oil", nextDueOn: february })).toEqual([
      february,
      31,
    ]);
    expect(await run()).toEqual([`${next}-03-31`, 31]);
    expect(await run()).toEqual([`${next}-04-30`, 31]);
    expect(await change({ nextDueOn: `${next}-05-12` })).toEqual([
      `${next}-05-12`,
      12,
    ]);
    expect(await run()).toEqual([`${next}-06-12`, 12]);

    // A plan from before the wanted day was kept goes on as it did.
    await db
      .update(servicePlanTable)
      .set({ nextDueOn: february, dueDay: null })
      .where(eq(servicePlanTable.id, id));
    expect(await run()).toEqual([`${next}-03-${february.slice(8)}`, null]);
    // Late: the months start again from today, on today's day.
    await db
      .update(servicePlanTable)
      .set({ nextDueOn: "2020-01-31", dueDay: 31 })
      .where(eq(servicePlanTable.id, id));
    const [after, day] = await run();
    expect(after && after > "2020-12-31").toBe(true);
    expect(day).toBe(new Date().getUTCDate());
    expect(await change({ everyMonths: null, everyHours: 100 })).toEqual([
      null,
      null,
    ]);
  });

  it("makes jobs from running hours and refuses lower readings", async () => {
    const s = await jobScene();
    const unit = await s.unit({ customerId: s.acme, name: "Engine" });
    await s.ok(s.owner, "POST", `${s.base}/plans`, {
      unitId: unit.id,
      name: "Oil",
      everyHours: 250,
    });
    const hours = `${s.units}/${unit.id}/hours`;
    expect(
      (await s.request(s.viewer, "POST", hours, { hours: "10" })).status,
    ).toBe(403);
    const low = await s.ok(s.member, "POST", hours, { hours: "100" });
    expect(low.jobs).toEqual([]);
    const due = await s.ok(s.member, "POST", hours, { hours: "260.5" });
    expect(due.jobs).toHaveLength(1);
    expect(due.meterHours).toBe("260.5");
    expect(
      (await s.request(s.member, "POST", hours, { hours: "200" })).status,
    ).toBe(422);
    const unitNow = await s.ok(s.owner, "GET", `${s.units}/${unit.id}`);
    expect(unitNow.meterHours).toBe("260.5");

    // A reading of tomorrow, or a typing mistake that could never be undone.
    const ahead = { hours: "300", readOn: "2999-01-01" };
    expect((await s.request(s.member, "POST", hours, ahead)).status).toBe(400);
    await s.ok(s.member, "POST", hours, { hours: "90000" });
    const right = await s.ok(s.member, "POST", hours, {
      hours: "270",
      correction: true,
    });
    expect(right.meterHours).toBe("270");
    const { plans } = await s.ok(s.viewer, "GET", `${s.base}/plans`);
    expect(Number(plans[0].lastServiceHours)).toBeLessThanOrEqual(270);
  });

  it("leaves a plan of a project the reader can't see to the hourly check", async () => {
    const s = await jobScene();
    const unit = await s.unit({ customerId: s.acme, name: "Engine" });
    const plan = await s.ok(s.owner, "POST", `${s.base}/plans`, {
      unitId: unit.id,
      name: "Oil",
      everyHours: 250,
      projectId: s.projectId,
    });
    const hours = `${s.units}/${unit.id}/hours`;
    await s.ok(s.member, "POST", hours, { hours: "100" });
    await s.hideProject();
    const due = await s.ok(s.member, "POST", hours, { hours: "900" });
    expect(due).toMatchObject({ jobs: [] });
    const lastJob = async () => {
      const [row] = await db
        .select({ jobId: servicePlanTable.lastJobId })
        .from(servicePlanTable)
        .where(eq(servicePlanTable.id, plan.id));
      return row?.jobId ?? null;
    };
    expect(await lastJob()).toBeNull();
    await runServiceWatch();
    expect(await lastJob()).not.toBeNull();
  });
});

describe("customer signature", () => {
  it("is drawn on screen, shown, replaced and removed", async () => {
    const s = await jobScene();
    const { id } = await s.job();
    const sign = { name: "Bo Buyer", data: PNG };
    expect((await s.act(id, "PUT signature", sign, s.viewer)).status).toBe(403);
    expect((await s.act(id, "GET signature")).status).toBe(404);
    await s.does(id, "PUT signature", sign, s.member);
    const job = await s.get(id);
    expect(job.signature).toMatchObject({ name: "Bo Buyer", via: "screen" });
    expect(job.signedByName).toBe("Bo Buyer");
    expect((await s.act(id, "GET signature", {}, s.viewer)).status).toBe(200);
    expect(
      (await s.act(id, "PUT signature", { name: "X", data: "bm90IGEgcG5n" }))
        .status,
    ).toBe(400);
    expect((await s.act(id, "DELETE signature")).status).toBe(204);
    const unsigned = await s.get(id);
    expect(unsigned.signature).toBeNull();
    expect(unsigned.signedByName).toBeNull();
    const actions = (await s.events(id)).map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining(["signed", "signature_removed"]),
    );
  });

  it("is given once by the customer's link after the finish", async () => {
    const s = await jobScene();
    const { id } = await s.job();
    const link = await s.ok(
      s.owner,
      "POST",
      `/workspace/${s.workspaceId}/share-links`,
      {
        recordType: "service_job",
        recordId: id,
        kind: "service_status",
      },
    );
    const url = String(link.url);
    const early = await s.open(url, "service-job/signature", "POST", {
      name: "Bo",
      data: PNG,
    });
    expect(early.status).toBe(409);
    await s.does(id, "complete", { resolution: "Done" });
    const status = await s.open(url, "service-job");
    expect(status.json.canSign).toBe(true);
    const signed = await s.open(url, "service-job/signature", "POST", {
      name: "Bo",
      data: PNG,
    });
    expect(signed.status, signed.text).toBe(200);
    expect(signed.json).toMatchObject({ canSign: false, signedBy: "Bo" });
    const twice = await s.open(url, "service-job/signature", "POST", {
      name: "Bo",
      data: PNG,
    });
    expect(twice.status).toBe(409);
    expect((await s.get(id)).signature.via).toBe("link");

    // Their own signature: nobody here replaces it, removes it or renames it.
    const sign = { name: "Somebody else", data: PNG };
    expect((await s.act(id, "PUT signature", sign)).status).toBe(409);
    expect((await s.act(id, "DELETE signature")).status).toBe(409);
    expect((await s.act(id, "PATCH ", { signedByName: "X" })).status).toBe(409);
    expect((await s.get(id)).signature).toMatchObject({
      name: "Bo",
      via: "link",
    });
    // Reopening the job is the way to a new one.
    await s.does(id, "reopen");
    const reopened = await s.get(id);
    expect(reopened.signature).toBeNull();
    expect(reopened.signedByName).toBeNull();
    await s.does(id, "PUT signature", sign);
    const actions = (await s.events(id)).map((event) => event.action);
    expect(actions.filter((action) => action.startsWith("sign"))).toEqual([
      "signed",
      "signature_removed",
      "signed",
    ]);
  });

  it("refuses a picture the report could not draw", async () => {
    const s = await jobScene();
    const { id } = await s.job();
    const sign = (image: Buffer) =>
      s.act(id, "PUT signature", {
        name: "Bo",
        data: image.toString("base64"),
      });
    // A phone with a sharp screen, and a wide one.
    for (const [width, height] of [
      [716, 320],
      [2000, 320],
    ] as const) {
      const drawn = await sign(png(width, height));
      expect(drawn.status, drawn.text).toBe(200);
    }
    const bad: Record<string, Buffer> = {
      "a huge header": png(60_000, 60_000, { pixels: deflateSync(PIXEL) }),
      "more pixels than the header names": png(1, 1, {
        pixels: deflateSync(Buffer.alloc(5_000_000)),
      }),
      "fewer pixels": png(300, 100, { pixels: deflateSync(PIXEL) }),
      "pixels that don't unpack": png(1, 1, { pixels: Buffer.from("nope") }),
      "an unknown row filter": png(1, 1, {
        pixels: deflateSync(Buffer.from([9, 0, 0, 0, 0])),
      }),
      "16 bits": png(1, 1, { depth: 16 }),
      interlaced: png(1, 1, { interlaced: true }),
      "cut off": png(300, 100).subarray(0, 60),
    };
    for (const [what, image] of Object.entries(bad)) {
      expect((await sign(image)).status, what).toBe(400);
    }

    // One stored before the check: the report prints without it.
    await db
      .update(serviceJobSignatureTable)
      .set({ image: bad["a huge header"] })
      .where(eq(serviceJobSignatureTable.jobId, id));
    const report = await s.request(
      s.owner,
      "GET",
      `/workspace/${s.workspaceId}/records/service_job/${id}/pdf/report`,
    );
    expect(report.status).toBe(200);
    expect(report.headers.get("content-type")).toBe("application/pdf");
  });

  it("keeps the signed name and says when the work changed after it", async () => {
    const s = await jobScene();
    const { id } = await s.job();
    await s.does(id, "PATCH ", { findings: "Seal worn", resolution: "New" });
    await s.does(id, "PUT signature", { name: "Bo Buyer", data: PNG });
    expect((await s.get(id)).signature.outOfDate).toBe(false);
    const report = async () =>
      JSON.stringify(
        (
          await buildReport(
            {
              userId: s.owner.id,
              workspaceId: s.workspaceId,
              hiddenProjectIds: new Set(),
            },
            id,
          )
        ).blocks.filter((block) => block.type !== "image"),
      );
    const late = "service:jobs.report.signatureOutOfDate";
    expect(await report()).not.toContain(late);

    expect((await s.act(id, "PATCH ", { signedByName: "X" })).status).toBe(409);
    expect((await s.act(id, "PATCH ", { signedByName: null })).status).toBe(
      409,
    );
    expect((await s.act(id, "complete", { signedByName: "X" })).status).toBe(
      409,
    );
    // Finishing with an empty name, as an older client does, keeps it.
    await s.does(id, "complete", { resolution: "New", signedByName: null });
    expect(await s.get(id)).toMatchObject({
      signedByName: "Bo Buyer",
      signature: { name: "Bo Buyer", outOfDate: false },
    });

    const other = await s.job();
    await s.does(other.id, "PUT signature", { name: "Bo Buyer", data: PNG });
    await s.does(other.id, "parts", { description: "Seal", quantity: "1" });
    expect((await s.get(other.id)).signature.outOfDate).toBe(true);
    await s.does(id, "reopen");
    await s.does(id, "PUT signature", { name: "Bo Buyer", data: PNG });
    await s.does(id, "complete", { resolution: "Something else" });
    expect((await s.get(id)).signature.outOfDate).toBe(true);
    const printed = await report();
    expect(printed).toContain(late);
    expect(printed).toContain("Bo Buyer");
  });
});

describe("time logged on a job", () => {
  it("needs the right to change tasks, as any time entry does", async () => {
    const s = await jobScene();
    const { id } = await s.job();
    await s.does(id, "time", { minutes: 25 }, s.member);
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "jobs-only",
      permission: JSON.stringify({
        project: ["read"],
        task: ["read"],
        customer: ["read"],
        service_job: ["read", "update"],
      }),
    });
    await db
      .update(workspaceUserTable)
      .set({ role: "jobs-only" })
      .where(
        and(
          eq(workspaceUserTable.workspaceId, s.workspaceId),
          eq(workspaceUserTable.userId, s.member.id),
        ),
      );
    await s.does(id, "PUT work", { findings: "Seen" }, s.member);
    expect((await s.act(id, "time", { minutes: 5 }, s.member)).status).toBe(
      403,
    );
    expect((await s.get(id)).time.seconds).toBe(25 * 60);
  });
});

describe("parts that leave stock at the finish", () => {
  it("issues them in one step and brings them back on reopening", async () => {
    const s = await jobScene({ stock: true });
    await s.ok(s.owner, "PATCH", `${s.base}/settings`, {
      issuePartsOn: "complete",
    });
    const seal = await s.item("SEAL");
    await s.stockUp(seal, "10");
    const { id } = await s.job();
    const used = await s.does(id, "parts", { itemId: seal, quantity: "3" });
    expect(used.used[0]).toMatchObject({ stockPending: true, fromStock: true });
    expect(await s.inBin(seal, s.shelf)).toBe(10);
    // Some comes back before the finish: nothing moves.
    await s.does(id, `parts/${used.used[0].id}/return`, { quantity: "1" });
    expect(await s.inBin(seal, s.shelf)).toBe(10);

    const done = await s.does(id, "complete", { resolution: "Done" });
    expect(done.used[0].stockPending).toBe(false);
    expect(await s.inBin(seal, s.shelf)).toBe(8);
    const reopened = await s.does(id, "reopen", {});
    expect(reopened.used[0].stockPending).toBe(true);
    expect(await s.inBin(seal, s.shelf)).toBe(10);
    const actions = (await s.events(id)).map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining(["parts_issued", "parts_returned"]),
    );
  });

  it("takes them from the van of the person who did the work", async () => {
    const s = await jobScene({ stock: true });
    await s.ok(s.owner, "PATCH", `${s.base}/settings`, {
      issuePartsOn: "complete",
    });
    const vans = `/service/${s.workspaceId}/vans`;
    const memberVan = `/service/${s.workspaceId}/vans/${s.member.id}`;
    const [van] = await db
      .insert(siteTable)
      .values({ workspaceId: s.workspaceId, code: "VAN", name: "Van 1" })
      .returning();
    const siteId = van?.id ?? "";
    const seal = await s.item("SEAL");
    await s.stockUp(seal, "10");

    // Set by whoever manages the workspace, and read by everyone in it.
    const give = (body: Json, as = s.owner, path = memberVan) =>
      s.request(as, "PUT", path, body);
    expect((await give({ siteId }, s.member)).status).toBe(403);
    expect((await give({ siteId }, s.stranger)).status).toBe(403);
    const given = await give({ siteId: s.siteId, binId: s.shelf });
    expect(given.json.vans).toEqual([
      {
        user: { id: s.member.id, name: s.member.name },
        site: { id: s.siteId, name: "Main" },
        bin: { id: s.shelf, name: "SHELF" },
      },
    ]);
    expect(await s.ok(s.viewer, "GET", vans)).toEqual(given.json);
    expect((await s.request(s.stranger, "GET", vans)).status).toBe(403);
    // A shelf of another site, someone else's site, and people who don't
    // work on jobs here.
    const [abroad] = await db
      .select({ id: workspaceUserTable.workspaceId })
      .from(workspaceUserTable)
      .where(eq(workspaceUserTable.userId, s.stranger.id));
    const [theirs] = await db
      .insert(siteTable)
      .values({ workspaceId: abroad?.id ?? "", code: "X", name: "Theirs" })
      .returning();
    for (const body of [{ siteId, binId: s.shelf }, { siteId: theirs?.id }]) {
      expect((await give(body)).status).toBe(400);
    }
    for (const person of [s.stranger, s.viewer]) {
      expect(
        (await give({ siteId }, s.owner, `${vans}/${person.id}`)).status,
      ).toBe(400);
    }

    const job = await s.job();
    await s.does(job.id, "parts", { itemId: seal, quantity: "3" }, s.member);
    await s.does(job.id, "complete", { resolution: "Done" }, s.member);
    expect(await s.inBin(seal, s.shelf)).toBe(7);

    // An empty van has nothing to give, whatever the shelf holds.
    expect((await give({ siteId })).json.vans).toMatchObject([
      { site: { id: siteId }, bin: null },
    ]);
    const next = await s.job();
    await s.does(next.id, "parts", { itemId: seal, quantity: "1" }, s.member);
    const short = await s.act(
      next.id,
      "complete",
      { resolution: "Done" },
      s.member,
    );
    expect(short.status, short.text).toBeGreaterThanOrEqual(400);
    expect(await s.inBin(seal, s.shelf)).toBe(7);

    expect((await s.request(s.member, "DELETE", memberVan)).status).toBe(403);
    expect((await s.request(s.stranger, "DELETE", memberVan)).status).toBe(403);
    expect(await s.ok(s.owner, "DELETE", memberVan)).toEqual({ vans: [] });
    expect(await db.select().from(serviceVanTable)).toEqual([]);
    await s.appOff("service");
    expect((await s.request(s.owner, "GET", vans)).status).toBe(403);
  });
});

describe("returns: limits, credit notes and replacement orders", () => {
  it("stops a late return for members and lets admins accept it", async () => {
    const s = await jobScene();
    const limits = `${s.base}/return-limits`;
    expect(
      (await s.request(s.member, "POST", limits, { maxQuantity: "1" })).status,
    ).toBe(403);
    await s.ok(s.owner, "POST", limits, { maxQuantity: "1" });
    const draft = await s.newReturn(
      { customerId: s.acme, lines: [{ description: "Seal", quantity: "3" }] },
      s.member,
    );
    const one = `${s.returns}/${draft.id}`;
    const member = await s.request(s.member, "POST", `${one}/authorize`, {});
    expect(member.status).toBe(422);
    expect(s.codes(member)).toEqual(["return_too_many"]);
    const owner = await s.request(s.owner, "POST", `${one}/authorize`, {});
    expect(owner.status).toBe(409);
    const accepted = await s.ok(s.owner, "POST", `${one}/authorize`, {
      acknowledgedWarnings: ["return_too_many"],
    });
    expect(accepted.status).toBe("authorized");
  });

  it("makes a credit note and a replacement order once, through Sales", async () => {
    const s = await jobScene();
    const draft = await s.newReturn({
      customerId: s.acme,
      lines: [
        { description: "Seal", quantity: "2" },
        { description: "Valve", quantity: "1" },
      ],
    });
    const one = `${s.returns}/${draft.id}`;
    const authorized = await s.ok(s.owner, "POST", `${one}/authorize`, {});
    const [seal, valve] = authorized.lines as Json[];
    await s.ok(s.owner, "POST", `${one}/receive`, {
      lines: [
        { lineId: seal?.id, quantity: "2" },
        { lineId: valve?.id, quantity: "1" },
      ],
    });
    await s.ok(s.owner, "POST", `${one}/lines/${seal?.id}/decide`, {
      disposition: "credit",
    });
    await s.ok(s.owner, "POST", `${one}/lines/${valve?.id}/decide`, {
      disposition: "replace",
    });
    const decided = await s.ok(s.owner, "GET", one);
    expect(decided.salesActions).toEqual(["credit_note", "replacement_order"]);
    expect(
      (await s.request(s.member, "POST", `${one}/credit-note`, {})).status,
    ).toBe(403);

    const note = await s.ok(s.owner, "POST", `${one}/credit-note`, {});
    const [invoice] = await db
      .select()
      .from(salesInvoiceTable)
      .where(eq(salesInvoiceTable.id, note.id));
    expect(invoice?.kind).toBe("credit_note");
    const lines = await db
      .select()
      .from(salesInvoiceLineTable)
      .where(eq(salesInvoiceLineTable.invoiceId, note.id));
    expect(lines.every((line) => Number(line.unitPrice) <= 0)).toBe(true);
    await db
      .update(salesInvoiceLineTable)
      .set({ unitPrice: "-5" })
      .where(eq(salesInvoiceLineTable.invoiceId, note.id));
    // Exported as numbers: behind a formula guard they would not add up.
    const csv = await s.request(
      s.owner,
      "GET",
      `/sales/${s.workspaceId}/invoices/export`,
    );
    expect(csv.text).toMatch(/"-\d/);
    expect(csv.text).not.toContain("\"'-");
    expect((await s.ok(s.owner, "POST", `${one}/credit-note`, {})).id).toBe(
      note.id,
    );
    const order = await s.ok(s.owner, "POST", `${one}/replacement-order`, {});
    expect(order.number).toMatch(/\d/);

    const after = await s.ok(s.owner, "GET", one);
    expect(after.salesActions).toEqual([]);
    expect(after.lines[0].creditNote).toMatchObject({ id: note.id });
    expect(after.lines[1].replacementOrder).toMatchObject({ id: order.id });
    // The decision stands while its credit note does.
    const undo = await s.request(
      s.owner,
      "POST",
      `${one}/lines/${seal?.id}/undo-decision`,
      {},
    );
    expect(undo.status).toBeGreaterThanOrEqual(400);
    expect(await s.history("service_return", draft.id)).toEqual(
      expect.arrayContaining(["credit_note_made", "replacement_order_made"]),
    );
  });
});
