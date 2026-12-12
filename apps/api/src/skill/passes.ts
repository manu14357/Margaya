import { and, asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  skillPassTable,
  userTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { type PeopleReader, seesSkillProof } from "../people/access";
import { assertPerson } from "../people/members";
import { publishPeopleChange, recordEvent } from "../people/platform";
import { PEOPLE_RECORD_EVENTS } from "../people/types";
import { publishProductionChange } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { cleanNotes } from "../supplier/clean";
import { workspaceToday } from "../utils/timezone";
import { loadSkillRules } from "./gate";
import { missingSkills, skillNeeds } from "./rules";

// A supervisor lets one person work on one operation although a skill is
// missing, with a reason. It is stored, so the next start, report and step
// pass as well, and a replay of offline work finds it. The history of the
// order says who let whom; the reason stays with the person, their managers
// and skill:update.

export const OPERATION_NOT_FOUND = "Operation not found";
export const PASS_NOT_FOUND = "This person has no pass for this operation";
const MAX_REASON = 500;

async function loadOperation(
  executor: Executor,
  workspaceId: string,
  operationId: string,
) {
  const [row] = await executor
    .select({
      id: workOrderOperationTable.id,
      name: workOrderOperationTable.name,
      position: workOrderOperationTable.position,
      status: workOrderOperationTable.status,
      processId: workOrderOperationTable.processId,
      workCenterId: workOrderOperationTable.workCenterId,
      skillId: workOrderOperationTable.skillId,
      orderId: workOrderTable.id,
      itemId: workOrderTable.itemId,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .where(
      and(
        eq(workOrderOperationTable.id, operationId),
        eq(workOrderTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  return row;
}

/** What the operation asks for, who was let through, and who can do it now. */
export async function operationSkills(
  reader: PeopleReader,
  operationId: string,
) {
  const { workspaceId } = reader;
  const operation = await loadOperation(db, workspaceId, operationId);
  const today = await workspaceToday(workspaceId);
  const [rules, passes] = await Promise.all([
    loadSkillRules(db, workspaceId),
    db
      .select({
        id: skillPassTable.id,
        userId: skillPassTable.userId,
        reason: skillPassTable.reason,
        createdAt: skillPassTable.createdAt,
        grantedBy: skillPassTable.grantedBy,
        name: userTable.name,
        image: userTable.image,
      })
      .from(skillPassTable)
      .innerJoin(userTable, eq(userTable.id, skillPassTable.userId))
      .where(eq(skillPassTable.operationId, operationId))
      .orderBy(asc(skillPassTable.createdAt)),
  ]);
  const work = {
    processId: operation.processId,
    workCenterId: operation.workCenterId,
    itemId: operation.itemId,
    skillId: operation.skillId,
  };
  const needs = skillNeeds(rules, work);
  return {
    needs: needs.map((need) => ({
      skills: need.skillIds.map((id) => ({
        id,
        name: rules.skillNames.get(id) ?? "",
      })),
      minLevel: need.minLevel,
      policy: need.policy,
      from: need.from,
      fromName: need.fromName,
    })),
    qualifiedUserIds:
      needs.length === 0
        ? null
        : [...rules.held.keys()].filter(
            (userId) => missingSkills(rules, userId, work, today).length === 0,
          ),
    passes: passes.map((pass) => ({
      id: pass.id,
      person: { id: pass.userId, name: pass.name, image: pass.image },
      reason: seesSkillProof(reader, pass.userId) ? pass.reason : null,
      grantedBy: pass.grantedBy,
      createdAt: pass.createdAt,
    })),
  };
}

type Caller = { workspaceId: string; userId: string; projectId: string };

async function announce(
  caller: Caller,
  operation: { id: string; name: string; orderId: string },
  person: { id: string; name: string },
  change: "granted" | "removed",
) {
  await publishPeopleChange({
    workspaceId: caller.workspaceId,
    recordType: "skill",
    recordId: operation.id,
    projectId: caller.projectId,
  });
  // The tablet at the machine waits for this.
  await publishProductionChange({
    workspaceId: caller.workspaceId,
    recordType: WORK_ORDER_RECORD_TYPE,
    recordId: operation.orderId,
    projectId: caller.projectId,
  });
  await publishEvent(PEOPLE_RECORD_EVENTS.skillPassGranted, {
    workspaceId: caller.workspaceId,
    userId: caller.userId,
    projectId: caller.projectId,
    operationId: operation.id,
    operationName: operation.name,
    workOrderId: operation.orderId,
    personId: person.id,
    personName: person.name,
    change,
  });
}

export async function grantPass(
  caller: Caller,
  operationId: string,
  input: { userId: string; reason: string },
) {
  const { workspaceId } = caller;
  const person = await assertPerson(db, workspaceId, input.userId);
  const reason = cleanNotes(input.reason, "reason", MAX_REASON);
  if (!reason) {
    throw new HTTPException(400, { message: "reason: required" });
  }
  const operation = await db.transaction(async (tx) => {
    const found = await loadOperation(tx, workspaceId, operationId);
    if (found.status === "done") {
      throw new HTTPException(422, {
        message: "This operation is finished already",
      });
    }
    await tx
      .insert(skillPassTable)
      .values({
        workspaceId,
        operationId,
        userId: person.id,
        reason,
        grantedBy: caller.userId,
      })
      .onConflictDoUpdate({
        target: [skillPassTable.operationId, skillPassTable.userId],
        set: { reason, grantedBy: caller.userId, createdAt: new Date() },
      });
    await recordEvent(tx, {
      workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: found.orderId,
      action: "skill_pass_granted",
      actorId: caller.userId,
      changes: { operation: found.name, person: person.name },
    });
    return found;
  });
  await announce(caller, operation, person, "granted");
}

export async function removePass(
  caller: Caller,
  operationId: string,
  personId: string,
) {
  const { workspaceId } = caller;
  const { operation, person } = await db.transaction(async (tx) => {
    const found = await loadOperation(tx, workspaceId, operationId);
    const [gone] = await tx
      .delete(skillPassTable)
      .where(
        and(
          eq(skillPassTable.operationId, operationId),
          eq(skillPassTable.userId, personId),
        ),
      )
      .returning({ userId: skillPassTable.userId });
    if (!gone) throw new HTTPException(404, { message: PASS_NOT_FOUND });
    const [who] = await tx
      .select({ id: userTable.id, name: userTable.name })
      .from(userTable)
      .where(eq(userTable.id, personId));
    const name = who?.name ?? "";
    await recordEvent(tx, {
      workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: found.orderId,
      action: "skill_pass_removed",
      actorId: caller.userId,
      changes: { operation: found.name, person: name },
    });
    return { operation: found, person: { id: personId, name } };
  });
  await announce(caller, operation, person, "removed");
}
