import { and, eq, isNotNull } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryLocationTable,
  itemTable,
  lotTable,
  printJobTable,
  projectMemberTable,
  projectTable,
  registerItemTable,
  siteTable,
  taskTable,
  unitTable,
  workOrderTable,
  workOrderUnitTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { publishEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { printTransport } from "../../apps/api/src/printing/transport";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";
import {
  floorScene,
  type Json,
  ok,
  type User,
} from "./helpers/production-floor";

// Printing from production: the labels of every unit of an order as one
// print at the work center's printer, the same labels as one file, and who
// may do it. Printing by itself: a printer's "print on" choices print a
// released order's traveler label, a posted receipt's batch labels, a
// shipment's label and a new handling unit's, each exactly once.

beforeEach(async () => {
  await resetTestDatabase();
  vi.restoreAllMocks();
});

const printer = (name: string, extra: Json = {}) => ({
  name,
  host: "10.0.0.25",
  port: 9100,
  dpi: 203,
  siteId: null,
  workCenterId: null,
  labelKinds: [],
  active: true,
  ...extra,
});

async function printScene() {
  const s = await floorScene({ serial: true, quantity: "3" });
  const pr = (as: User, method: string, path: string, body?: Json) =>
    s.request(as, method, `/printing/workspace/${s.workspaceId}${path}`, body);
  await ok(
    await pr(s.owner, "PUT", "/settings", { allowedHosts: ["10.0.0.25"] }),
  );
  const units = await db
    .select({ lotId: workOrderUnitTable.lotId })
    .from(workOrderUnitTable)
    .where(eq(workOrderUnitTable.workOrderId, s.first.id))
    .orderBy(workOrderUnitTable.position);
  return { ...s, pr, lotIds: units.map((unit) => unit.lotId) };
}

describe("printing every unit label of an order", () => {
  it("sends one job to the work center's printer, in the order given", async () => {
    const s = await printScene();
    expect(s.lotIds).toHaveLength(3);
    await ok(await s.pr(s.owner, "POST", "/printers", printer("Office")));
    const atSaw = await ok(
      await s.pr(
        s.owner,
        "POST",
        "/printers",
        printer("Saw printer", { workCenterId: s.saw }),
      ),
    );
    const send = vi.spyOn(printTransport, "send").mockResolvedValue(undefined);
    const job = await ok(
      await s.pr(s.owner, "POST", "/print-many", {
        kind: "serial",
        recordIds: s.lotIds,
        workCenterId: s.saw,
      }),
    );
    expect(job).toMatchObject({
      status: "printed",
      printerId: atSaw.id,
      labelKind: "serial",
      recordId: s.lotIds[0],
    });
    expect(job.recordLabel).toMatch(/ \+2$/);
    expect(send).toHaveBeenCalledTimes(1);
    const [row] = await db
      .select({ payload: printJobTable.payload })
      .from(printJobTable)
      .where(eq(printJobTable.id, job.id));
    expect(row?.payload.match(/\^XA/g)).toHaveLength(3);

    // Without a work center: the printer for the whole workspace.
    const office = await ok(
      await s.pr(s.owner, "POST", "/print-many", {
        kind: "serial",
        recordIds: s.lotIds.slice(0, 2),
      }),
    );
    expect(office.printerName).toBe("Office");
  });

  it("downloads the same labels as one PDF or one ZPL file", async () => {
    const s = await printScene();
    const pdf = await s.pr(s.owner, "POST", "/labels/serial", {
      recordIds: s.lotIds,
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    const bytes = Buffer.from(await pdf.arrayBuffer()).toString("latin1");
    expect(bytes.startsWith("%PDF-")).toBe(true);
    expect(bytes.match(/\/Type \/Page\b/g)).toHaveLength(3);

    const zpl = await s.pr(s.owner, "POST", "/labels/serial", {
      recordIds: s.lotIds,
      format: "zpl",
      copies: 2,
    });
    const text = await zpl.text();
    expect(text.match(/\^XA/g)).toHaveLength(3);
    expect(text.match(/\^PQ2/g)).toHaveLength(3);
  });

  it("refuses too many labels, unknown records and people without printing", async () => {
    const s = await printScene();
    await ok(await s.pr(s.owner, "POST", "/printers", printer("Office")));
    const tooMany = await s.pr(s.owner, "POST", "/print-many", {
      kind: "serial",
      recordIds: s.lotIds,
      copies: 400,
    });
    expect(tooMany.status).toBe(422);
    expect((await tooMany.json()).code).toBe("TOO_MANY_LABELS");

    const unknown = await s.pr(s.owner, "POST", "/labels/serial", {
      recordIds: [...s.lotIds, "no-such-lot"],
    });
    expect(unknown.status).toBe(404);

    // Operators report work; printing was never given to their role.
    const operator = (await addWorkspaceMember(
      s.workspaceId,
      "operator",
    )) as User;
    const refused = await s.pr(operator, "POST", "/print-many", {
      kind: "serial",
      recordIds: s.lotIds,
    });
    expect(refused.status).toBe(403);
    expect(await db.select().from(printJobTable)).toHaveLength(0);
  });
});

describe("the print queue", () => {
  it("leaves out jobs of records in projects the person can't see", async () => {
    const s = await printScene();
    await ok(await s.pr(s.owner, "POST", "/printers", printer("Office")));
    vi.spyOn(printTransport, "send").mockRejectedValue(new Error("off"));
    const print = async (kind: string, recordId: string) =>
      (
        await ok(
          await s.pr(s.owner, "POST", "/print", { kind, recordId, copies: 1 }),
        )
      ).id as string;
    const orderJob = await print("work_order", s.first.id);
    const operationJob = await print("operation", s.first.cut);
    const itemJob = await print("item", s.itemId);
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "print manager",
      permission: JSON.stringify({
        workspace: ["read"],
        project: ["read"],
        item: ["read"],
        work_order: ["read"],
        printing: ["read", "manage"],
      }),
    });
    const manager = (await addWorkspaceMember(
      s.workspaceId,
      "print manager",
    )) as User;
    const queue = async (as: User) => {
      const { jobs } = await ok(await s.pr(as, "GET", "/jobs"));
      return (jobs as Json[]).map((job) => job.id).sort();
    };
    const all = [orderJob, operationJob, itemJob].sort();
    expect(await queue(manager)).toEqual(all);

    const [task] = await db
      .select({ projectId: taskTable.projectId })
      .from(taskTable)
      .where(eq(taskTable.id, s.first.taskId));
    const projectId = task?.projectId ?? "";
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, projectId));
    expect(await queue(manager)).toEqual([itemJob]);
    expect(await queue(s.owner)).toEqual(all);
    const retry = (id: string) => s.pr(manager, "POST", `/jobs/${id}/retry`);
    expect((await retry(orderJob)).status).toBe(404);
    expect((await retry(itemJob)).status).toBe(200);

    // Without the right to read orders, none of their jobs, wherever they are.
    const clerkRole = {
      workspace: ["read"],
      project: ["read"],
      item: ["read"],
      printing: ["read", "manage"],
    };
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "print clerk",
      permission: JSON.stringify(clerkRole),
    });
    const clerk = (await addWorkspaceMember(
      s.workspaceId,
      "print clerk",
    )) as User;
    await db
      .update(projectTable)
      .set({ visibility: "open" })
      .where(eq(projectTable.id, projectId));
    expect(await queue(clerk)).toEqual([itemJob]);
    expect(
      (await s.pr(clerk, "POST", `/jobs/${operationJob}/retry`)).status,
    ).toBe(404);
    expect(await queue(manager)).toEqual(all);
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, projectId));

    // In the project again, they see its jobs again.
    await db
      .insert(projectMemberTable)
      .values({ projectId, userId: manager.id, role: "print manager" });
    expect(await queue(manager)).toEqual(all);
    await db.delete(projectMemberTable);

    // A deleted order no longer says where it was.
    await db.delete(workOrderTable).where(eq(workOrderTable.id, s.first.id));
    expect(await queue(manager)).toEqual([itemJob]);
    expect(await queue(s.owner)).toEqual(all);
  });
});

async function eventually<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 8_000,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  let value = await read();
  while (!done(value) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    value = await read();
  }
  return value;
}

const autoJobs = (workspaceId: string) =>
  db
    .select()
    .from(printJobTable)
    .where(
      and(
        eq(printJobTable.workspaceId, workspaceId),
        isNotNull(printJobTable.autoKey),
      ),
    );

describe("printing by itself", () => {
  it("prints a released order's traveler label at its first work center, once", async () => {
    const s = await printScene();
    const send = vi.spyOn(printTransport, "send").mockResolvedValue(undefined);
    // Prints only what it is sent: never by itself.
    await ok(
      await s.pr(
        s.owner,
        "POST",
        "/printers",
        printer("Office", { printOn: [] }),
      ),
    );
    const saw = await ok(
      await s.pr(
        s.owner,
        "POST",
        "/printers",
        printer("Saw", {
          workCenterId: s.saw,
          printOn: ["work_order_released"],
        }),
      ),
    );
    expect(saw.printOn).toEqual(["work_order_released"]);
    const order = await s.order();
    // The job is queued first and sent right after.
    const [job] = await eventually(
      () => autoJobs(s.workspaceId),
      (rows) => rows.some((row) => row.status === "printed"),
    );
    expect(job).toMatchObject({
      printerId: saw.id,
      labelKind: "work_order",
      recordId: order.id,
      status: "printed",
      createdBy: s.owner.id,
    });
    expect(job?.payload).toContain(order.number);

    // The same event heard again prints nothing more.
    await publishEvent(
      "work_order.released",
      {
        workspaceId: s.workspaceId,
        userId: s.owner.id,
        workOrder: { id: order.id, number: order.number, status: "released" },
      },
      { waitForHandlers: true },
    );
    expect(await autoJobs(s.workspaceId)).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);

    // The queue says the server printed it.
    const { jobs } = await ok(await s.pr(s.owner, "GET", "/jobs"));
    expect(jobs[0]).toMatchObject({ automatic: true });
  });

  it("prints a posted receipt's batch labels, a shipment's and a new unit's", async () => {
    const { user: owner, workspace } = await createWorkspaceMember({
      role: "owner",
    });
    const workspaceId = workspace.id;
    for (const appKey of ["items", "inventory", "lots"]) {
      await db
        .insert(workspaceAppTable)
        .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
    }
    const [each] = await db
      .insert(unitTable)
      .values({ workspaceId, code: "EA", name: "EA", dimension: "count" })
      .returning();
    const [item] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number: "P-BATCH",
        kind: "part",
        name: "Batch part",
        unitId: each?.id ?? "",
        tracking: "batch",
      })
      .returning();
    const [site] = await db
      .insert(siteTable)
      .values({ workspaceId, code: "MAIN", name: "Main" })
      .returning();
    const siteId = site?.id ?? "";
    const [binRow] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: "A-1", code: "A-1" })
      .returning();
    const binId = binRow?.id ?? "";
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: binId, workspaceId, siteId, nettable: true });
    const { app } = createApp();
    const at = async (method: string, path: string, body?: unknown) => {
      mockAuthenticatedSession(owner);
      return app.request(`/api${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    };
    vi.spyOn(printTransport, "send").mockResolvedValue(undefined);
    const pr = (method: string, path: string, body?: unknown) =>
      at(method, `/printing/workspace/${workspaceId}${path}`, body);
    await ok(await pr("PUT", "/settings", { allowedHosts: ["10.0.0.25"] }));
    const dock = await ok(
      await pr(
        "POST",
        "/printers",
        printer("Dock", {
          siteId,
          printOn: [
            "receipt_posted",
            "shipment_posted",
            "handling_unit_created",
          ],
        }),
      ),
    );

    const stock = (path: string, body: unknown) =>
      at("POST", `/inventory/${workspaceId}${path}`, body);
    const receipt = await ok(
      await stock("/documents", {
        kind: "receipt",
        siteId,
        lines: [
          {
            itemId: item?.id,
            quantity: "8",
            toBinId: binId,
            lots: [
              { number: "B-1", quantity: "5" },
              { number: "B-2", quantity: "3" },
            ],
          },
        ],
      }),
    );
    await ok(await stock(`/documents/${receipt.id}/post`, {}));
    const lotJobs = await eventually(
      () => autoJobs(workspaceId),
      (rows) => rows.length > 0,
    );
    expect(lotJobs).toHaveLength(1);
    expect(lotJobs[0]).toMatchObject({ labelKind: "lot", printerId: dock.id });
    expect(lotJobs[0]?.payload.match(/\^XA/g)).toHaveLength(2);
    expect(lotJobs[0]?.payload).toContain("B-2");

    const unit = await ok(
      await stock("/units", { kind: "box", siteId, binId }),
    );
    const unitJobs = await eventually(
      () => autoJobs(workspaceId),
      (rows) => rows.length > 1,
    );
    expect(
      unitJobs.find((row) => row.labelKind === "handling_unit")?.recordId,
    ).toBe(unit.id);

    const shipment = await ok(
      await stock("/documents", {
        kind: "shipment",
        siteId,
        partnerName: "Northwind",
        lines: [
          {
            itemId: item?.id,
            quantity: "2",
            fromBinId: binId,
            lots: [
              {
                lotId: (await lotIdOf(workspaceId, "B-1")) ?? "",
                quantity: "2",
              },
            ],
          },
        ],
      }),
    );
    await ok(await stock(`/documents/${shipment.id}/post`, {}));
    const all = await eventually(
      () => autoJobs(workspaceId),
      (rows) => rows.length > 2,
    );
    const shipping = all.find((row) => row.labelKind === "shipping");
    expect(shipping?.recordId).toBe(shipment.id);
    expect(shipping?.payload).toContain("Northwind");
    expect(all).toHaveLength(3);
  });
});

async function lotIdOf(workspaceId: string, number: string) {
  const [row] = await db
    .select({ id: lotTable.id })
    .from(lotTable)
    .where(
      and(eq(lotTable.workspaceId, workspaceId), eq(lotTable.number, number)),
    );
  return row?.id;
}
