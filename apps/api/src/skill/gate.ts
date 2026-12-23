import { and, eq, gte, inArray, lte } from "drizzle-orm";
import {
  itemTable,
  memberSkillTable,
  processTable,
  skillPassTable,
  skillRequirementTable,
  skillTable,
  timeEntryTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { PEOPLE_APP_KEY } from "../people/types";
import type { PostingProblem } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  type HeldSkill,
  type MissingSkill,
  missingSkills,
  type SkillNeed,
  type SkillRules,
  WORKS_ALONE,
} from "./rules";

/**
 * Everything that decides who may do which work, for these people or for
 * everyone. The schedule reads it once for a whole plan; `missingSkills`
 * then answers without asking the database.
 */
export async function loadSkillRules(
  executor: Executor,
  workspaceId: string,
  userIds?: readonly string[],
): Promise<SkillRules> {
  const skills = await executor
    .select({
      id: skillTable.id,
      name: skillTable.name,
      processId: skillTable.processId,
    })
    .from(skillTable)
    .where(
      and(eq(skillTable.workspaceId, workspaceId), eq(skillTable.active, true)),
    );
  const processes = await executor
    .select({
      id: processTable.id,
      name: processTable.name,
      policy: processTable.skillPolicy,
    })
    .from(processTable)
    .where(
      and(
        eq(processTable.workspaceId, workspaceId),
        eq(processTable.requiresSkill, true),
      ),
    );
  const requirements = await executor
    .select({
      skillId: skillRequirementTable.skillId,
      workCenterId: skillRequirementTable.workCenterId,
      workCenter: workCenterTable.name,
      itemId: skillRequirementTable.itemId,
      item: itemTable.number,
      minLevel: skillRequirementTable.minLevel,
      policy: skillRequirementTable.policy,
    })
    .from(skillRequirementTable)
    .innerJoin(skillTable, eq(skillTable.id, skillRequirementTable.skillId))
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, skillRequirementTable.workCenterId),
    )
    .leftJoin(itemTable, eq(itemTable.id, skillRequirementTable.itemId))
    .where(
      and(
        eq(skillRequirementTable.workspaceId, workspaceId),
        eq(skillTable.active, true),
      ),
    );
  const heldRows =
    userIds?.length === 0
      ? []
      : await executor
          .select({
            userId: memberSkillTable.userId,
            skillId: memberSkillTable.skillId,
            level: memberSkillTable.level,
            trainedOn: memberSkillTable.trainedOn,
            heldSince: memberSkillTable.heldSince,
            expiresOn: memberSkillTable.expiresOn,
          })
          .from(memberSkillTable)
          .where(
            and(
              eq(memberSkillTable.workspaceId, workspaceId),
              userIds
                ? inArray(memberSkillTable.userId, [...userIds])
                : undefined,
            ),
          );

  const byWorkCenter = new Map<string, SkillNeed[]>();
  const byItem = new Map<string, SkillNeed[]>();
  for (const row of requirements) {
    const [place, target, from, fromName] = row.workCenterId
      ? [byWorkCenter, row.workCenterId, "work_center" as const, row.workCenter]
      : [byItem, row.itemId, "item" as const, row.item];
    if (!target) continue;
    place.set(target, [
      ...(place.get(target) ?? []),
      {
        skillIds: [row.skillId],
        minLevel: row.minLevel,
        policy: row.policy,
        from,
        fromName,
      },
    ]);
  }
  const held = new Map<string, Map<string, HeldSkill>>();
  for (const row of heldRows) {
    const mine = held.get(row.userId) ?? new Map<string, HeldSkill>();
    mine.set(row.skillId, {
      level: row.level,
      heldSince: row.heldSince ?? row.trainedOn,
      expiresOn: row.expiresOn,
    });
    held.set(row.userId, mine);
  }
  return {
    skillNames: new Map(skills.map((skill) => [skill.id, skill.name])),
    byProcess: new Map(
      processes.map((process) => [
        process.id,
        {
          skillIds: skills
            .filter((skill) => skill.processId === process.id)
            .map((skill) => skill.id),
          minLevel: WORKS_ALONE,
          policy: process.policy,
          from: "process" as const,
          fromName: process.name,
          processId: process.id,
        },
      ]),
    ),
    byWorkCenter,
    byItem,
    held,
  };
}

function problemOf(rules: SkillRules, missing: MissingSkill): PostingProblem {
  const { need, why, expiredOn } = missing;
  const skill = need.skillIds
    .map((id) => rules.skillNames.get(id) ?? "")
    .filter(Boolean)
    .join(" / ");
  const severity = need.policy;
  if (why === "not_set_up") {
    return {
      code: "skill_not_set_up",
      severity,
      message: `The process "${need.fromName}" needs a skill, but no skill is tied to it yet. Add one in People, under Skills.`,
      values: { process: need.fromName },
      target: need.processId ? { type: "process", id: need.processId } : null,
    };
  }
  const target = { type: "skill", id: need.skillIds[0] ?? "" };
  if (why === "expired") {
    return {
      code: "skill_expired",
      severity,
      message: `The skill "${skill}" ran out on ${expiredOn}. It has to be renewed first.`,
      values: { skill, expiredOn },
      target,
    };
  }
  if (why === "level") {
    return {
      code: "skill_level",
      severity,
      message: `This work needs a higher level of the skill "${skill}".`,
      values: { skill, level: need.minLevel },
      target,
    };
  }
  return {
    code: "skill_missing",
    severity,
    message: `This work needs the skill "${skill}".`,
    values: { skill },
    target,
  };
}

/**
 * What a person lacks to work on this now: a required skill they don't have,
 * one whose certificate has run out, or a level they haven't reached. Blocks
 * or warns as the process or requirement says; nothing while the People app
 * is off, or once a supervisor let this person work on this operation. Every
 * way to start work runs it: the floor, the web, API keys and offline
 * replays (judged on the day the work was done).
 */
export async function skillProblems(
  executor: Executor,
  input: {
    workspaceId: string;
    userId: string;
    workCenterId: string | null;
    itemId?: string | null;
    operationId?: string | null;
    /** YYYY-MM-DD. */
    onDate: string;
  },
): Promise<PostingProblem[]> {
  const { workspaceId, userId, operationId } = input;
  if (!(await isWorkspaceAppEnabled(workspaceId, PEOPLE_APP_KEY))) return [];
  const [operation] = operationId
    ? await executor
        .select({
          processId: workOrderOperationTable.processId,
          skillId: workOrderOperationTable.skillId,
          itemId: workOrderTable.itemId,
          passId: skillPassTable.id,
        })
        .from(workOrderOperationTable)
        .innerJoin(
          workOrderTable,
          eq(workOrderTable.id, workOrderOperationTable.workOrderId),
        )
        .leftJoin(
          skillPassTable,
          and(
            eq(skillPassTable.operationId, workOrderOperationTable.id),
            eq(skillPassTable.userId, userId),
          ),
        )
        .where(
          and(
            eq(workOrderOperationTable.id, operationId),
            eq(workOrderTable.workspaceId, workspaceId),
          ),
        )
        .limit(1)
    : [];
  if (operation?.passId) return [];
  const rules = await loadSkillRules(executor, workspaceId, [userId]);
  return missingSkills(
    rules,
    userId,
    {
      processId: operation?.processId,
      skillId: operation?.skillId,
      workCenterId: input.workCenterId,
      itemId: input.itemId ?? operation?.itemId,
    },
    input.onDate,
  ).map((missing) => problemOf(rules, missing));
}

/**
 * The skill check for an operation, on the day of `at` in the workspace.
 * Starting, reporting pieces and answering steps run it; the floor screen
 * shows the same list before anyone presses a button.
 */
export async function operationSkillProblems(
  executor: Executor,
  {
    order,
    operation,
    userId,
    at = new Date(),
  }: {
    order: { workspaceId: string; itemId: string };
    operation: { id: string; workCenterId: string | null };
    userId: string;
    /** When the work was done; earlier than now for an offline replay. */
    at?: Date;
  },
): Promise<PostingProblem[]> {
  return skillProblems(executor, {
    workspaceId: order.workspaceId,
    userId,
    workCenterId: operation.workCenterId,
    itemId: order.itemId,
    operationId: operation.id,
    onDate: await workspaceToday(order.workspaceId, executor, at),
  });
}

/** Long enough for any shift, over midnight too. */
const ACCEPTED_FOR_MS = 16 * 60 * 60 * 1000;

/**
 * The skill check for an action at an operation. A warning is accepted once:
 * somebody who worked on this operation in the same shift said yes to it
 * already, so the next pieces and timers don't ask again. What blocks
 * always does.
 */
export async function skillProblemsToAccept(
  executor: Executor,
  input: Parameters<typeof operationSkillProblems>[1],
): Promise<PostingProblem[]> {
  const problems = await operationSkillProblems(executor, input);
  if (!problems.some(({ severity }) => severity === "warn")) return problems;
  const { operation, userId, at = new Date() } = input;
  const from = new Date(at.getTime() - ACCEPTED_FOR_MS);
  const [[timed], [reported]] = await Promise.all([
    executor
      .select({ id: timeEntryTable.id })
      .from(timeEntryTable)
      .where(
        and(
          eq(timeEntryTable.operationId, operation.id),
          eq(timeEntryTable.userId, userId),
          gte(timeEntryTable.startTime, from),
          lte(timeEntryTable.startTime, at),
        ),
      )
      .limit(1),
    executor
      .select({ id: workOrderQuantityTable.id })
      .from(workOrderQuantityTable)
      .where(
        and(
          eq(workOrderQuantityTable.operationId, operation.id),
          eq(workOrderQuantityTable.recordedBy, userId),
          gte(workOrderQuantityTable.recordedAt, from),
          lte(workOrderQuantityTable.recordedAt, at),
        ),
      )
      .limit(1),
  ]);
  return timed || reported
    ? problems.filter(({ severity }) => severity === "block")
    : problems;
}
