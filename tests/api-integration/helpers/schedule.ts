import { eq, inArray } from "drizzle-orm";
import db from "../../../apps/api/src/database";
import {
  processTable,
  processWorkCenterTable,
  scheduleOperationTable,
  scheduleOrderTable,
  siteTable,
  workCenterTable,
  workOrderOperationTable,
  workspaceAppTable,
} from "../../../apps/api/src/database/schema";
import { runPlan } from "../../../apps/api/src/schedule/run";
import { addPerson } from "./assignees";
import { createProjectFixture } from "./fixtures";
import { floorScene, type Json, ok, type User } from "./production-floor";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** The day `days` from now, YYYY-MM-DD in UTC. */
export const dayFromNow = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

/**
 * The floor scene with Scheduling on: saw, laser and a booth always open, so
 * a plan doesn't depend on when the test runs. Cut is done on the saw, Weld
 * on the laser and Paint in the booth. `first` is released, for 10 pieces:
 * 5 minutes to set up, then 20 minutes of welding.
 */
export async function scheduleScene(options: { apps?: string[] } = {}) {
  const s = await floorScene({ quantity: "10" });
  const { workspaceId } = s;
  await db.insert(workspaceAppTable).values(
    ["scheduling", ...(options.apps ?? [])].map((appKey) => ({
      workspaceId,
      appKey: appKey as "scheduling",
      enabled: true,
      enabledBy: s.owner.id,
    })),
  );
  const [booth] = await db
    .insert(workCenterTable)
    .values({ workspaceId, name: "Booth", siteId: s.siteId })
    .returning();
  if (!booth) throw new Error("booth");
  await db
    .update(workCenterTable)
    .set({ alwaysOn: true })
    .where(inArray(workCenterTable.id, [s.saw, s.laser, booth.id]));
  await db
    .update(siteTable)
    .set({ timezone: "Europe/Berlin" })
    .where(eq(siteTable.id, s.siteId));
  /** Gives an order's operations their places. */
  const place = async (order: { weld: string; paint: string }) => {
    for (const [id, workCenterId] of [
      [order.weld, s.laser],
      [order.paint, booth.id],
    ] as const) {
      await db
        .update(workOrderOperationTable)
        .set({ workCenterId })
        .where(eq(workOrderOperationTable.id, id));
    }
  };
  await place(s.first);
  const scheduling = `/scheduling/${workspaceId}`;
  const api = async (
    method: string,
    path: string,
    body?: Json,
    as: User = s.owner,
  ) => s.request(as, method, `${scheduling}${path}`, body);
  /** Makes a plan the way the nightly job does. */
  const run = () => runPlan({ workspaceId, trigger: "nightly", userId: null });
  const read = async (as: User = s.owner, days = 60): Promise<Json> => {
    const from = new Date(Date.now() - DAY).toISOString();
    const to = new Date(Date.now() + days * DAY).toISOString();
    return ok(await api("GET", `/plan?from=${from}&to=${to}`, undefined, as));
  };
  const operationOf = (plan: Json, id: string): Json => {
    const found = plan.operations.find((row: Json) => row.id === id);
    if (!found) throw new Error(`no operation ${id}`);
    return found;
  };
  const orderOf = (plan: Json, id: string): Json => {
    const found = plan.orders.find((row: Json) => row.id === id);
    if (!found) throw new Error(`no order ${id}`);
    return found;
  };
  return {
    ...s,
    booth: booth.id,
    place,
    api,
    run,
    read,
    operationOf,
    orderOf,
    person: (name: string, role = "member") =>
      addPerson(workspaceId, name, role),
  };
}

/** A process done at these work centers. */
export async function processAt(
  workspaceId: string,
  name: string,
  workCenterIds: readonly string[],
) {
  const [process] = await db
    .insert(processTable)
    .values({ workspaceId, name })
    .returning();
  if (!process) throw new Error("process");
  await db.insert(processWorkCenterTable).values(
    workCenterIds.map((workCenterId) => ({
      processId: process.id,
      workCenterId,
    })),
  );
  return process.id;
}

/** Another project in the workspace, only its members see it. */
export const privateProject = async (workspaceId: string) => {
  const { project } = await createProjectFixture({ workspaceId });
  return project;
};

export async function plannedOrder(id: string) {
  const [row] = await db
    .select()
    .from(scheduleOrderTable)
    .where(eq(scheduleOrderTable.workOrderId, id));
  return row;
}

export async function plannedOperation(id: string) {
  const [row] = await db
    .select()
    .from(scheduleOperationTable)
    .where(eq(scheduleOperationTable.operationId, id));
  return row;
}
