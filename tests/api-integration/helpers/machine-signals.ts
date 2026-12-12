import { and, asc, eq } from "drizzle-orm";
import db from "../../../apps/api/src/database";
import {
  machineSourceTable,
  machineStateLogTable,
  machineTimeTable,
  timeEntryTable,
  workspaceAppTable,
} from "../../../apps/api/src/database/schema";
import { floorScene, type Json, ok, type User } from "./production-floor";

const MINUTE = 60_000;
export const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);
export const iso = (minutes: number) => ago(minutes).toISOString();

/** A shop floor with one machine at the saw, set up two days ago. */
export async function machineScene(settings: Json = {}) {
  const s = await floorScene();
  await switchMaintenance(s.workspaceId, true);
  const base = `/machine-signals/${s.workspaceId}`;
  const call = (as: User, method: string, path: string, body?: Json) =>
    s.request(as, method, `${base}${path}`, body);
  const add = async (workCenterId: string, body: Json = {}) => {
    const made = await ok(
      await call(s.owner, "POST", "/sources", {
        workCenterId,
        name: "Sensor",
        ...body,
      }),
    );
    await db
      .update(machineSourceTable)
      .set({ createdAt: ago(2880), timeSettledAt: ago(2880) })
      .where(eq(machineSourceTable.id, made.source.id));
    return { id: made.source.id as string, key: made.key as string };
  };
  const push = (
    key: string | null,
    body: Json,
    headers: Record<string, string> = {},
  ) =>
    s.request(s.owner, "POST", "/machine-push", body, {
      ...(key === null ? {} : { Authorization: `Bearer ${key}` }),
      ...headers,
    });
  let count = 0;
  const machine = await add(s.saw, settings);
  /** Sends [state, minutes ago] pairs of the saw. */
  const send = async (...signals: [string, number][]) =>
    ok(
      await push(machine.key, {
        signals: signals.map(([state, minutes]) => ({
          id: `n${count++}`,
          state,
          at: iso(minutes),
        })),
      }),
    );
  return { ...s, call, add, push, machine, send };
}
export type MachineScene = Awaited<ReturnType<typeof machineScene>>;

export async function sourceRow(id: string) {
  const [row] = await db
    .select()
    .from(machineSourceTable)
    .where(eq(machineSourceTable.id, id));
  if (!row) throw new Error("machine source");
  return row;
}

export const stateLog = (sourceId: string) =>
  db
    .select()
    .from(machineStateLogTable)
    .where(eq(machineStateLogTable.sourceId, sourceId))
    .orderBy(asc(machineStateLogTable.startedAt));

export const machineEntries = () =>
  db
    .select()
    .from(timeEntryTable)
    .where(eq(timeEntryTable.workKind, "machine"))
    .orderBy(asc(timeEntryTable.startTime));

export const reviews = () =>
  db.select().from(machineTimeTable).orderBy(asc(machineTimeTable.startedAt));

export const minutesOf = (span: {
  startTime?: Date;
  startedAt?: Date;
  endTime?: Date | null;
  endedAt?: Date | null;
}) =>
  Math.round(
    ((span.endTime ?? span.endedAt ?? new Date()).getTime() -
      (span.startTime ?? span.startedAt ?? new Date()).getTime()) /
      MINUTE,
  );

/** Half an hour of running that no operation could take. */
export async function unclaimed(s: MachineScene) {
  await s.send(["running", 60], ["down", 30]);
  const [row] = await reviews();
  if (!row) throw new Error("no running time to review");
  return row;
}

export const switchMaintenance = (workspaceId: string, enabled: boolean) =>
  db
    .insert(workspaceAppTable)
    .values({ workspaceId, appKey: "maintenance", enabled })
    .onConflictDoUpdate({
      target: [workspaceAppTable.workspaceId, workspaceAppTable.appKey],
      set: { enabled },
    });

/** Timers of an operation began this long ago. */
export const backdate = (operationId: string, minutes: number) =>
  db
    .update(timeEntryTable)
    .set({ startTime: ago(minutes) })
    .where(and(eq(timeEntryTable.operationId, operationId)));
