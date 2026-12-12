import { and, asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  memberSkillTable,
  processTable,
  skillRequirementTable,
  skillTable,
  workCenterTable,
  workOrderOperationTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { addDays } from "../lot/rules";
import {
  publishPeopleChange,
  recordEvent,
  removeRecordData,
} from "../people/platform";
import { loadPeopleSettings } from "../people/settings";
import {
  MAX_NAME,
  PEOPLE_RECORD_EVENTS,
  SKILL_RECORD_TYPE,
} from "../people/types";
import { diffFields } from "../record-event";
import { cleanNotes, isUniqueViolation, requiredLine } from "../supplier/clean";
import type { Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import type { SkillPolicy } from "./rules";
import { WORKS_ALONE } from "./rules";

// Skills, and what asks for them. A skill may belong to a process: the
// process then asks for any of its skills once it says it needs one. A work
// center or an item asks for a skill with a level, whatever the operation.
// A routing operation names its own skill (item-method).

export const SKILL_NOT_FOUND = "Skill not found in this workspace";
export const REQUIREMENT_NOT_FOUND = "Nothing like that asks for this skill";
const NAME_TAKEN = "Another skill already has this name";
const MAX_SKILLS = 1_000;
const MAX_DESCRIPTION = 2_000;

export type Caller = { workspaceId: string; userId: string };
export type SkillRow = typeof skillTable.$inferSelect;
export type SkillInput = {
  name: string;
  description?: string | null;
  processId?: string | null;
  validDays?: number | null;
  active?: boolean;
};

export async function loadSkill(
  executor: Executor,
  workspaceId: string,
  skillId: string,
): Promise<SkillRow> {
  const [row] = await executor
    .select()
    .from(skillTable)
    .where(
      and(eq(skillTable.id, skillId), eq(skillTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: SKILL_NOT_FOUND });
  return row;
}

/** SQL: the holder is still in the workspace. */
const holderHereSql = sql`exists (
  select 1 from ${workspaceUserTable}
  where ${workspaceUserTable.workspaceId} = ${memberSkillTable.workspaceId}
    and ${workspaceUserTable.userId} = ${memberSkillTable.userId}
)`;

const processColumns = {
  processId: processTable.id,
  processName: processTable.name,
  processRequires: processTable.requiresSkill,
  processPolicy: processTable.skillPolicy,
};

const shapeProcess = (row: {
  processId: string | null;
  processName: string | null;
  processRequires: boolean | null;
  processPolicy: SkillPolicy | null;
}) =>
  row.processId
    ? {
        id: row.processId,
        name: row.processName ?? "",
        requiresSkill: row.processRequires ?? false,
        policy: row.processPolicy ?? ("block" as const),
      }
    : null;

/** Days before its last day in which a skill counts as running out. */
export async function expiryWindow(workspaceId: string) {
  const [today, { skillNoticeDays }] = await Promise.all([
    workspaceToday(workspaceId),
    loadPeopleSettings(db, workspaceId),
  ]);
  return { today, soon: addDays(today, skillNoticeDays) };
}

export type SkillState = "valid" | "expiring" | "expired";

export function skillState(
  expiresOn: string | null,
  window: { today: string; soon: string },
): SkillState {
  if (!expiresOn || expiresOn > window.soon) return "valid";
  return expiresOn < window.today ? "expired" : "expiring";
}

export async function listSkills(workspaceId: string) {
  const window = await expiryWindow(workspaceId);
  const rows = await db
    .select({
      id: skillTable.id,
      name: skillTable.name,
      description: skillTable.description,
      validDays: skillTable.validDays,
      active: skillTable.active,
      ...processColumns,
      people: sql<number>`count(${memberSkillTable.id}) filter (where ${memberSkillTable.level} >= ${WORKS_ALONE} and (${memberSkillTable.expiresOn} is null or ${memberSkillTable.expiresOn} >= ${window.today}))::int`,
      expiring: sql<number>`count(${memberSkillTable.id}) filter (where ${memberSkillTable.expiresOn} between ${window.today} and ${window.soon})::int`,
      expired: sql<number>`count(${memberSkillTable.id}) filter (where ${memberSkillTable.expiresOn} < ${window.today})::int`,
    })
    .from(skillTable)
    .leftJoin(processTable, eq(processTable.id, skillTable.processId))
    .leftJoin(
      memberSkillTable,
      and(eq(memberSkillTable.skillId, skillTable.id), holderHereSql),
    )
    .where(eq(skillTable.workspaceId, workspaceId))
    .groupBy(skillTable.id, processTable.id)
    .orderBy(asc(sql`lower(${skillTable.name})`), asc(skillTable.id));
  const waiting = await db
    .select({ id: processTable.id, name: processTable.name })
    .from(processTable)
    .where(
      and(
        eq(processTable.workspaceId, workspaceId),
        eq(processTable.requiresSkill, true),
        eq(processTable.active, true),
        sql`not exists (
          select 1 from "skill" as "tied"
          where "tied"."process_id" = "process"."id" and "tied"."active"
        )`,
      ),
    )
    .orderBy(asc(processTable.name));
  return {
    skills: rows.map(
      ({
        processId,
        processName,
        processRequires,
        processPolicy,
        ...skill
      }) => ({
        ...skill,
        process: shapeProcess({
          processId,
          processName,
          processRequires,
          processPolicy,
        }),
      }),
    ),
    /** Processes that ask for a skill while none is tied to them. */
    processesWithoutSkill: waiting,
  };
}

export async function skillDetail(workspaceId: string, skillId: string) {
  const skill = await loadSkill(db, workspaceId, skillId);
  const [[process], requirements, [routing]] = await Promise.all([
    skill.processId
      ? db
          .select(processColumns)
          .from(processTable)
          .where(eq(processTable.id, skill.processId))
      : [],
    db
      .select({
        id: skillRequirementTable.id,
        minLevel: skillRequirementTable.minLevel,
        policy: skillRequirementTable.policy,
        workCenterId: workCenterTable.id,
        workCenterName: workCenterTable.name,
        itemId: itemTable.id,
        itemNumber: itemTable.number,
        itemName: itemTable.name,
      })
      .from(skillRequirementTable)
      .leftJoin(
        workCenterTable,
        eq(workCenterTable.id, skillRequirementTable.workCenterId),
      )
      .leftJoin(itemTable, eq(itemTable.id, skillRequirementTable.itemId))
      .where(eq(skillRequirementTable.skillId, skillId))
      .orderBy(asc(workCenterTable.name), asc(itemTable.number)),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(itemMethodOperationTable)
      .innerJoin(
        itemMethodTable,
        eq(itemMethodTable.id, itemMethodOperationTable.methodId),
      )
      .where(
        and(
          eq(itemMethodOperationTable.skillId, skillId),
          eq(itemMethodTable.status, "active"),
        ),
      ),
  ]);
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    validDays: skill.validDays,
    active: skill.active,
    process: process ? shapeProcess(process) : null,
    requirements: requirements.map((row) => ({
      id: row.id,
      minLevel: row.minLevel,
      policy: row.policy,
      workCenter: row.workCenterId
        ? { id: row.workCenterId, name: row.workCenterName ?? "" }
        : null,
      item: row.itemId
        ? {
            id: row.itemId,
            number: row.itemNumber ?? "",
            name: row.itemName ?? "",
          }
        : null,
    })),
    routingOperations: routing?.count ?? 0,
  };
}

async function skillValues(
  tx: Transaction,
  workspaceId: string,
  input: Partial<SkillInput>,
) {
  const values: Partial<typeof skillTable.$inferInsert> = {};
  if (input.name !== undefined) {
    values.name = requiredLine(input.name, "name", MAX_NAME);
  }
  if (input.description !== undefined) {
    values.description = cleanNotes(
      input.description,
      "description",
      MAX_DESCRIPTION,
    );
  }
  if (input.validDays !== undefined) values.validDays = input.validDays;
  if (input.active !== undefined) values.active = input.active;
  if (input.processId !== undefined) {
    if (input.processId) {
      const [process] = await tx
        .select({ id: processTable.id })
        .from(processTable)
        .where(
          and(
            eq(processTable.id, input.processId),
            eq(processTable.workspaceId, workspaceId),
          ),
        )
        .limit(1);
      if (!process) {
        throw new HTTPException(404, { message: "Process not found" });
      }
    }
    values.processId = input.processId;
  }
  return values;
}

function rethrow(error: unknown): never {
  if (isUniqueViolation(error, "skill_workspace_name_unique")) {
    throw new HTTPException(409, { message: NAME_TAKEN });
  }
  throw error;
}

export async function announceSkill(
  caller: Caller,
  skill: { id: string; name: string },
  change: "created" | "updated" | "deleted" | "requirements",
) {
  await publishPeopleChange({
    workspaceId: caller.workspaceId,
    recordType: "skill",
    recordId: skill.id,
  });
  await publishEvent(PEOPLE_RECORD_EVENTS.skillChanged, {
    ...caller,
    skillId: skill.id,
    name: skill.name,
    change,
  });
}

export async function createSkill(caller: Caller, input: SkillInput) {
  const { workspaceId, userId } = caller;
  const row = await db
    .transaction(async (tx) => {
      const [{ count } = { count: 0 }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(skillTable)
        .where(eq(skillTable.workspaceId, workspaceId));
      if (count >= MAX_SKILLS) {
        throw new HTTPException(422, {
          message: `A workspace has at most ${MAX_SKILLS} skills`,
        });
      }
      const values = await skillValues(tx, workspaceId, input);
      const [created] = await tx
        .insert(skillTable)
        .values({
          ...values,
          name: values.name ?? "",
          workspaceId,
          createdBy: userId,
        })
        .returning();
      if (!created) throw new Error("The skill was not saved");
      await recordEvent(tx, {
        workspaceId,
        recordType: SKILL_RECORD_TYPE,
        recordId: created.id,
        action: "created",
        actorId: userId,
        changes: { name: created.name },
      });
      return created;
    })
    .catch(rethrow);
  await announceSkill(caller, row, "created");
  return row.id;
}

export async function updateSkill(
  caller: Caller,
  skillId: string,
  input: Partial<SkillInput>,
) {
  const { workspaceId, userId } = caller;
  const row = await db
    .transaction(async (tx) => {
      const current = await loadSkill(tx, workspaceId, skillId);
      const values = await skillValues(tx, workspaceId, input);
      if (Object.keys(values).length === 0) return current;
      const [updated] = await tx
        .update(skillTable)
        .set(values)
        .where(eq(skillTable.id, skillId))
        .returning();
      if (!updated) return current;
      const { processId: before, ...was } = current;
      const { processId: after, ...is } = updated;
      const nameOf = async (id: string | null) =>
        id
          ? ((
              await tx
                .select({ name: processTable.name })
                .from(processTable)
                .where(eq(processTable.id, id))
            )[0]?.name ?? null)
          : null;
      await recordEvent(tx, {
        workspaceId,
        recordType: SKILL_RECORD_TYPE,
        recordId: skillId,
        action: "updated",
        actorId: userId,
        changes: diffFields(
          { ...was, process: await nameOf(before) },
          { ...is, process: await nameOf(after) },
          ["name", "description", "validDays", "active", "process"],
        ),
      });
      return updated;
    })
    .catch(rethrow);
  await announceSkill(caller, row, "updated");
}

/** Only a skill nobody has and nothing asks for; others are turned off. */
export async function deleteSkill(caller: Caller, skillId: string) {
  const { workspaceId } = caller;
  const row = await db.transaction(async (tx) => {
    const current = await loadSkill(tx, workspaceId, skillId);
    const {
      rows: [used],
    } = await tx.execute<{ used: boolean }>(sql`select
      exists (select 1 from ${memberSkillTable} where ${memberSkillTable.skillId} = ${skillId})
      or exists (select 1 from ${skillRequirementTable} where ${skillRequirementTable.skillId} = ${skillId})
      or exists (select 1 from ${itemMethodOperationTable} where ${itemMethodOperationTable.skillId} = ${skillId})
      or exists (select 1 from ${workOrderOperationTable} where ${workOrderOperationTable.skillId} = ${skillId})
      as used`);
    if (used?.used) {
      throw new HTTPException(409, {
        message:
          "People have this skill, or work asks for it. Turn it off instead.",
      });
    }
    await removeRecordData(tx, {
      workspaceId,
      recordType: SKILL_RECORD_TYPE,
      recordId: skillId,
    });
    await tx.delete(skillTable).where(eq(skillTable.id, skillId));
    return current;
  });
  await announceSkill(caller, row, "deleted");
}

// --- what asks for it ---------------------------------------------------------

export type RequirementInput = {
  workCenterId?: string | null;
  itemId?: string | null;
  minLevel: number;
  policy: SkillPolicy;
};

/** Adds what asks for the skill; the same place again is changed instead. */
export async function setRequirement(
  caller: Caller,
  skillId: string,
  input: RequirementInput,
) {
  const { workspaceId, userId } = caller;
  const skill = await db.transaction(async (tx) => {
    const found = await loadSkill(tx, workspaceId, skillId);
    // Two people naming the same place at once change one row.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`skill_requirement:${skillId}`}))`,
    );
    const [target] = input.workCenterId
      ? await tx
          .select({ name: workCenterTable.name })
          .from(workCenterTable)
          .where(
            and(
              eq(workCenterTable.id, input.workCenterId),
              eq(workCenterTable.workspaceId, workspaceId),
            ),
          )
      : await tx
          .select({ name: itemTable.number })
          .from(itemTable)
          .where(
            and(
              eq(itemTable.id, input.itemId ?? ""),
              eq(itemTable.workspaceId, workspaceId),
            ),
          );
    if (!target) {
      throw new HTTPException(404, {
        message: input.workCenterId
          ? "Work center not found"
          : "Item not found",
      });
    }
    const place = and(
      eq(skillRequirementTable.skillId, skillId),
      input.workCenterId
        ? eq(skillRequirementTable.workCenterId, input.workCenterId)
        : eq(skillRequirementTable.itemId, input.itemId ?? ""),
    );
    const { minLevel, policy } = input;
    const changed = await tx
      .update(skillRequirementTable)
      .set({ minLevel, policy })
      .where(place)
      .returning({ id: skillRequirementTable.id });
    if (changed.length === 0) {
      await tx.insert(skillRequirementTable).values({
        workspaceId,
        skillId,
        workCenterId: input.workCenterId ?? null,
        itemId: input.workCenterId ? null : input.itemId,
        minLevel,
        policy,
        createdBy: userId,
      });
    }
    await recordEvent(tx, {
      workspaceId,
      recordType: SKILL_RECORD_TYPE,
      recordId: skillId,
      action: "requirement_set",
      actorId: userId,
      changes: {
        [input.workCenterId ? "workCenter" : "item"]: target.name,
        level: input.minLevel,
        policy: input.policy,
      },
    });
    return found;
  });
  await announceSkill(caller, skill, "requirements");
}

export async function removeRequirement(
  caller: Caller,
  skillId: string,
  requirementId: string,
) {
  const { workspaceId, userId } = caller;
  const skill = await db.transaction(async (tx) => {
    const found = await loadSkill(tx, workspaceId, skillId);
    const [gone] = await tx
      .delete(skillRequirementTable)
      .where(
        and(
          eq(skillRequirementTable.id, requirementId),
          eq(skillRequirementTable.skillId, skillId),
        ),
      )
      .returning();
    if (!gone) throw new HTTPException(404, { message: REQUIREMENT_NOT_FOUND });
    const [center] = gone.workCenterId
      ? await tx
          .select({ name: workCenterTable.name })
          .from(workCenterTable)
          .where(eq(workCenterTable.id, gone.workCenterId))
      : [];
    const [item] = gone.itemId
      ? await tx
          .select({ name: itemTable.number })
          .from(itemTable)
          .where(eq(itemTable.id, gone.itemId))
      : [];
    await recordEvent(tx, {
      workspaceId,
      recordType: SKILL_RECORD_TYPE,
      recordId: skillId,
      action: "requirement_removed",
      actorId: userId,
      changes: center
        ? { workCenter: center.name }
        : { item: item?.name ?? null },
    });
    return found;
  });
  await announceSkill(caller, skill, "requirements");
}

/** Skills by lower-case name, for imports and pickers. */
export async function skillNames(executor: Executor, workspaceId: string) {
  const rows = await executor
    .select({
      id: skillTable.id,
      name: skillTable.name,
      validDays: skillTable.validDays,
    })
    .from(skillTable)
    .where(eq(skillTable.workspaceId, workspaceId));
  return new Map(rows.map((row) => [row.name.toLowerCase(), row]));
}
