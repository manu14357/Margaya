import { and, asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  processTable,
  processWorkCenterTable,
  workCenterTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { recordEvent } from "./platform";
import {
  assertWorkCenters,
  bad,
  cleanName,
  isForeignKeyViolation,
  isUniqueViolation,
} from "./refs";
import type { ProcessType, SkillPolicy, TimeUnit } from "./types";

// Processes: the kinds of work a workspace does. An inside process (process,
// assembly, inspection) runs on at least one work center while it is active;
// an outside process is done by a supplier and names none. Requiring a skill
// is stored now and enforced once skills arrive with People (Block by
// default, house rule 11).

export type ProcessRow = typeof processTable.$inferSelect;

export const PROCESS_NOT_FOUND =
  "Process not found, or not in a workspace you can reach";
export const PROCESS_IN_USE =
  "Routings still use this process; deactivate it instead";

export async function loadProcess(id: string) {
  const [row] = await db
    .select()
    .from(processTable)
    .where(eq(processTable.id, id))
    .limit(1);
  return row ?? null;
}

async function shapeProcesses(rows: readonly ProcessRow[]) {
  const links =
    rows.length === 0
      ? []
      : await db
          .select({
            processId: processWorkCenterTable.processId,
            id: workCenterTable.id,
            name: workCenterTable.name,
          })
          .from(processWorkCenterTable)
          .innerJoin(
            workCenterTable,
            eq(workCenterTable.id, processWorkCenterTable.workCenterId),
          )
          .where(
            inArray(
              processWorkCenterTable.processId,
              rows.map((row) => row.id),
            ),
          )
          .orderBy(asc(workCenterTable.name));
  return rows.map((row) => ({
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    type: row.type,
    defaultTimeUnit: row.defaultTimeUnit,
    requiresSkill: row.requiresSkill,
    skillPolicy: row.skillPolicy,
    active: row.active,
    workCenters: links
      .filter((link) => link.processId === row.id)
      .map(({ id, name }) => ({ id, name })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

async function shapeProcess(row: ProcessRow) {
  const [shaped] = await shapeProcesses([row]);
  return shaped as NonNullable<typeof shaped>;
}

export async function listProcesses(workspaceId: string) {
  const rows = await db
    .select()
    .from(processTable)
    .where(eq(processTable.workspaceId, workspaceId))
    .orderBy(asc(processTable.name));
  return { items: await shapeProcesses(rows) };
}

/** Pure: the work-center rule for a process of `type`. */
export function processWorkCenterProblem(
  type: ProcessType,
  active: boolean,
  workCenterCount: number,
): string | null {
  if (type === "outside") {
    return workCenterCount > 0
      ? "An outside process is done by a supplier and runs on no work center"
      : null;
  }
  if (active && workCenterCount === 0) {
    return "Pick at least one work center that runs this process";
  }
  return null;
}

type ProcessInput = {
  name?: string;
  type?: ProcessType;
  defaultTimeUnit?: TimeUnit;
  requiresSkill?: boolean;
  skillPolicy?: SkillPolicy;
  workCenterIds?: string[];
  active?: boolean;
};

function conflict(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new HTTPException(409, {
      message: "Another process already uses that name",
    });
  }
  throw error;
}

async function writeLinks(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  processId: string,
  workCenterIds: readonly string[],
) {
  await tx
    .delete(processWorkCenterTable)
    .where(eq(processWorkCenterTable.processId, processId));
  if (workCenterIds.length > 0) {
    await tx
      .insert(processWorkCenterTable)
      .values(
        workCenterIds.map((workCenterId) => ({ processId, workCenterId })),
      );
  }
}

async function currentLinks(processId: string) {
  const rows = await db
    .select({ id: processWorkCenterTable.workCenterId })
    .from(processWorkCenterTable)
    .where(eq(processWorkCenterTable.processId, processId));
  return rows.map((row) => row.id);
}

export async function createProcess(
  workspaceId: string,
  userId: string,
  input: ProcessInput & { name: string },
) {
  const name = cleanName(input.name);
  const type = input.type ?? "process";
  const workCenterIds = await assertWorkCenters(
    workspaceId,
    input.workCenterIds ?? [],
  );
  const problem = processWorkCenterProblem(type, true, workCenterIds.length);
  if (problem) bad(problem);
  const row = await db
    .transaction(async (tx) => {
      const [created] = await tx
        .insert(processTable)
        .values({
          workspaceId,
          name,
          type,
          defaultTimeUnit: input.defaultTimeUnit ?? "minutes",
          requiresSkill: input.requiresSkill ?? false,
          skillPolicy: input.skillPolicy ?? "block",
          createdBy: userId,
        })
        .returning();
      if (!created) throw new Error("process insert returned nothing");
      await writeLinks(tx, created.id, workCenterIds);
      await recordEvent(tx, {
        workspaceId,
        recordType: "process",
        recordId: created.id,
        action: "created",
        actorId: userId,
        changes: { name },
      });
      return created;
    })
    .catch(conflict);
  await publishEvent("maintenance.process_changed", {
    workspaceId,
    processId: row.id,
    userId,
  });
  return shapeProcess(row);
}

export async function updateProcess(
  current: ProcessRow,
  userId: string,
  input: ProcessInput,
) {
  const workCenterIds =
    input.workCenterIds !== undefined
      ? await assertWorkCenters(current.workspaceId, input.workCenterIds)
      : undefined;
  const type = input.type ?? current.type;
  const active = input.active ?? current.active;
  const linkCount = (workCenterIds ?? (await currentLinks(current.id))).length;
  const problem = processWorkCenterProblem(type, active, linkCount);
  if (problem) bad(problem);
  const set = {
    ...(input.name !== undefined ? { name: cleanName(input.name) } : {}),
    ...(input.type !== undefined ? { type: input.type } : {}),
    ...(input.defaultTimeUnit !== undefined
      ? { defaultTimeUnit: input.defaultTimeUnit }
      : {}),
    ...(input.requiresSkill !== undefined
      ? { requiresSkill: input.requiresSkill }
      : {}),
    ...(input.skillPolicy !== undefined
      ? { skillPolicy: input.skillPolicy }
      : {}),
    ...(input.active !== undefined ? { active: input.active } : {}),
  };
  const row = await db
    .transaction(async (tx) => {
      const [updated] =
        Object.keys(set).length > 0
          ? await tx
              .update(processTable)
              .set(set)
              .where(eq(processTable.id, current.id))
              .returning()
          : [current];
      if (!updated)
        throw new HTTPException(404, { message: PROCESS_NOT_FOUND });
      if (workCenterIds) await writeLinks(tx, current.id, workCenterIds);
      await recordEvent(tx, {
        workspaceId: current.workspaceId,
        recordType: "process",
        recordId: current.id,
        action: "updated",
        actorId: userId,
        changes: { ...set, ...(workCenterIds ? { workCenterIds } : {}) },
      });
      return updated;
    })
    .catch(conflict);
  await publishEvent("maintenance.process_changed", {
    workspaceId: current.workspaceId,
    processId: current.id,
    userId,
  });
  return shapeProcess(row);
}

/**
 * Deletes a process and its work-center links. A process a routing
 * operation uses is refused with 409 (the foreign key restricts); deactivate
 * it instead.
 */
export async function deleteProcess(row: ProcessRow, userId: string) {
  await db
    .transaction(async (tx) => {
      await tx
        .delete(processTable)
        .where(
          and(
            eq(processTable.id, row.id),
            eq(processTable.workspaceId, row.workspaceId),
          ),
        );
      await recordEvent(tx, {
        workspaceId: row.workspaceId,
        recordType: "process",
        recordId: row.id,
        action: "deleted",
        actorId: userId,
        changes: { name: row.name },
      });
    })
    .catch((error: unknown) => {
      if (isForeignKeyViolation(error)) {
        throw new HTTPException(409, { message: PROCESS_IN_USE });
      }
      throw error;
    });
  await publishEvent("maintenance.process_changed", {
    workspaceId: row.workspaceId,
    processId: row.id,
    userId,
  });
  return { id: row.id };
}
