import { and, asc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  contractorSkillTable,
  contractorTable,
  contractorTaskTable,
  maintenanceOrderTable,
  projectTable,
  serviceJobTable,
  siteTable,
  skillTable,
  taskTable,
  toolCheckoutTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { publishPeopleChange } from "../people/platform";
import { assertSite } from "../people/shifts";
import { escapeLikePattern } from "../search/like-pattern";
import { expiryWindow, loadSkill, skillState } from "../skill/skills";
import {
  bad,
  cleanEmail,
  cleanLine,
  cleanNotes,
  requiredLine,
} from "../supplier/clean";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { workspaceToday } from "../utils/timezone";
import {
  CONTRACTOR_EVENTS,
  CONTRACTOR_NOT_FOUND,
  type ContractorKind,
  type ContractorWarning,
  MAX_CONTRACTOR_SKILLS,
  MAX_CONTRACTORS,
  MAX_NAME,
  MAX_NOTES,
  MAX_TASK_CONTRACTORS,
} from "./types";

// Contractors and partners: who they are, which skills they hold until when,
// when they may be on site, and the maintenance orders and service jobs they
// work on. A contractor someone still works with is never deleted, only
// made inactive, so the history keeps its name.

type Caller = { workspaceId: string; userId: string };
type Access = { accessFrom: string | null; accessUntil: string | null };

/** Pure: whether the access dates let the contractor in on `day`. */
export function accessCovers(access: Access, day: string): boolean {
  if (access.accessFrom && day < access.accessFrom) return false;
  if (access.accessUntil && day > access.accessUntil) return false;
  return true;
}

/** Pure: active and let in today, in the workspace's time zone. */
export function onSiteToday(
  contractor: Access & { active: boolean },
  today: string,
): boolean {
  return contractor.active && accessCovers(contractor, today);
}

/**
 * Pure: what to look at twice when a contractor is on a task: inactive, not
 * let in today, or not let in on the day the work is planned.
 */
export function contractorWarnings(
  contractor: Access & { active: boolean },
  today: string,
  plannedOn: string | null,
): ContractorWarning[] {
  const warnings: ContractorWarning[] = [];
  if (!contractor.active) warnings.push("inactive");
  if (!accessCovers(contractor, today)) warnings.push("no_access_today");
  if (
    plannedOn &&
    plannedOn !== today &&
    !accessCovers(contractor, plannedOn)
  ) {
    warnings.push("no_access_planned");
  }
  return warnings;
}

export type ContractorInput = {
  name: string;
  company?: string | null;
  kind?: ContractorKind;
  email?: string | null;
  phone?: string | null;
  siteId?: string | null;
  accessFrom?: string | null;
  accessUntil?: string | null;
  notes?: string | null;
  active?: boolean;
};

async function cleaned(
  executor: Executor,
  workspaceId: string,
  input: Partial<ContractorInput>,
  current: Access | null,
) {
  const values: Partial<typeof contractorTable.$inferInsert> = {};
  if (input.name !== undefined) {
    values.name = requiredLine(input.name, "name", MAX_NAME);
  }
  if (input.company !== undefined) {
    values.company = cleanLine(input.company, "company", MAX_NAME);
  }
  if (input.kind !== undefined) values.kind = input.kind;
  if (input.email !== undefined)
    values.email = cleanEmail(input.email, "email");
  if (input.phone !== undefined) {
    values.phone = cleanLine(input.phone, "phone", 60);
  }
  if (input.siteId !== undefined) {
    if (input.siteId) await assertSite(executor, workspaceId, input.siteId);
    values.siteId = input.siteId;
  }
  if (input.accessFrom !== undefined) values.accessFrom = input.accessFrom;
  if (input.accessUntil !== undefined) values.accessUntil = input.accessUntil;
  if (input.notes !== undefined) {
    values.notes = cleanNotes(input.notes, "notes", MAX_NOTES);
  }
  if (input.active !== undefined) values.active = input.active;
  const from =
    values.accessFrom !== undefined
      ? values.accessFrom
      : (current?.accessFrom ?? null);
  const until =
    values.accessUntil !== undefined
      ? values.accessUntil
      : (current?.accessUntil ?? null);
  if (from && until && until < from) {
    throw new HTTPException(422, {
      message: "Access ends before it starts",
    });
  }
  return values;
}

export async function loadContractor(
  executor: Executor,
  workspaceId: string,
  contractorId: string,
) {
  const [row] = await executor
    .select()
    .from(contractorTable)
    .where(
      and(
        eq(contractorTable.id, contractorId),
        eq(contractorTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: CONTRACTOR_NOT_FOUND });
  return row;
}

async function announce(
  caller: Caller,
  event: (typeof CONTRACTOR_EVENTS)[keyof typeof CONTRACTOR_EVENTS],
  contractor: { id: string; name: string },
  extra: Record<string, unknown> = {},
) {
  await publishPeopleChange({
    workspaceId: caller.workspaceId,
    recordType: "contractor",
    recordId: contractor.id,
  });
  await publishEvent(event, {
    ...caller,
    contractorId: contractor.id,
    name: contractor.name,
    ...extra,
  });
}

/** Skills each contractor holds, with the state of its last day. */
async function skillsOf(workspaceId: string, contractorIds: string[]) {
  const out = new Map<
    string,
    {
      id: string;
      skillId: string;
      name: string;
      expiresOn: string | null;
      state: "valid" | "expiring" | "expired";
      note: string | null;
    }[]
  >();
  if (contractorIds.length === 0) return out;
  const window = await expiryWindow(workspaceId);
  const rows = await db
    .select({
      id: contractorSkillTable.id,
      contractorId: contractorSkillTable.contractorId,
      skillId: skillTable.id,
      name: skillTable.name,
      expiresOn: contractorSkillTable.expiresOn,
      note: contractorSkillTable.note,
    })
    .from(contractorSkillTable)
    .innerJoin(skillTable, eq(skillTable.id, contractorSkillTable.skillId))
    .where(inArray(contractorSkillTable.contractorId, contractorIds))
    .orderBy(asc(sql`lower(${skillTable.name})`));
  for (const { contractorId, ...row } of rows) {
    out.set(contractorId, [
      ...(out.get(contractorId) ?? []),
      { ...row, state: skillState(row.expiresOn, window) },
    ]);
  }
  return out;
}

const listColumns = {
  id: contractorTable.id,
  name: contractorTable.name,
  company: contractorTable.company,
  kind: contractorTable.kind,
  email: contractorTable.email,
  phone: contractorTable.phone,
  siteId: contractorTable.siteId,
  siteName: siteTable.name,
  accessFrom: contractorTable.accessFrom,
  accessUntil: contractorTable.accessUntil,
  active: contractorTable.active,
  notes: contractorTable.notes,
  createdAt: contractorTable.createdAt,
  updatedAt: contractorTable.updatedAt,
};
const selectContractors = () =>
  db
    .select(listColumns)
    .from(contractorTable)
    .leftJoin(siteTable, eq(siteTable.id, contractorTable.siteId));
type ListRow = Awaited<ReturnType<typeof selectContractors>>[number];

function shape(
  row: ListRow,
  today: string,
  details: boolean,
  skills: Awaited<ReturnType<typeof skillsOf>>,
) {
  const access = { accessFrom: row.accessFrom, accessUntil: row.accessUntil };
  return {
    id: row.id,
    name: row.name,
    company: row.company,
    kind: row.kind,
    // Contact details are for people who keep people data.
    email: details ? row.email : null,
    phone: details ? row.phone : null,
    site: row.siteId ? { id: row.siteId, name: row.siteName ?? "" } : null,
    ...access,
    active: row.active,
    onSiteToday: onSiteToday({ ...access, active: row.active }, today),
    skills: skills.get(row.id) ?? [],
  };
}

export async function listContractors(
  workspaceId: string,
  query: { q?: string; onSite?: boolean; inactive?: boolean },
  details: boolean,
) {
  const today = await workspaceToday(workspaceId);
  const pattern = query.q ? `%${escapeLikePattern(query.q)}%` : null;
  const rows = await selectContractors()
    .where(
      and(
        eq(contractorTable.workspaceId, workspaceId),
        query.inactive || query.onSite
          ? undefined
          : eq(contractorTable.active, true),
        pattern
          ? or(
              ilike(contractorTable.name, pattern),
              ilike(contractorTable.company, pattern),
            )
          : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${contractorTable.name})`), asc(contractorTable.id))
    .limit(MAX_CONTRACTORS);
  const skills = await skillsOf(
    workspaceId,
    rows.map((row) => row.id),
  );
  const shaped = rows.map((row) => shape(row, today, details, skills));
  return {
    today,
    contractors: query.onSite
      ? shaped.filter((one) => one.onSiteToday)
      : shaped,
  };
}

/** Tasks the contractor is on that the caller may see. */
async function tasksOf(
  workspaceId: string,
  contractorIds: string[],
  hidden: readonly string[],
) {
  if (contractorIds.length === 0) return [];
  return db
    .select({
      contractorId: contractorTaskTable.contractorId,
      taskId: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      projectId: projectTable.id,
      slug: projectTable.slug,
      orderId: maintenanceOrderTable.id,
      jobId: serviceJobTable.id,
      jobNumber: serviceJobTable.number,
    })
    .from(contractorTaskTable)
    .innerJoin(taskTable, eq(taskTable.id, contractorTaskTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      maintenanceOrderTable,
      eq(maintenanceOrderTable.taskId, taskTable.id),
    )
    .leftJoin(serviceJobTable, eq(serviceJobTable.taskId, taskTable.id))
    .where(
      and(
        eq(contractorTaskTable.workspaceId, workspaceId),
        inArray(contractorTaskTable.contractorId, contractorIds),
        isNull(taskTable.deletedAt),
        hidden.length > 0
          ? sql`${taskTable.projectId} not in (${sql.join(
              hidden.map((id) => sql`${id}`),
              sql`, `,
            )})`
          : undefined,
      ),
    )
    .orderBy(asc(contractorTaskTable.createdAt));
}

export async function contractorDetail(
  workspaceId: string,
  contractorId: string,
  details: boolean,
  hidden: readonly string[],
) {
  const today = await workspaceToday(workspaceId);
  const [row] = await selectContractors()
    .where(
      and(
        eq(contractorTable.id, contractorId),
        eq(contractorTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: CONTRACTOR_NOT_FOUND });
  const [skills, tasks] = await Promise.all([
    skillsOf(workspaceId, [contractorId]),
    tasksOf(workspaceId, [contractorId], hidden),
  ]);
  return {
    ...shape(row, today, details, skills),
    notes: details ? row.notes : null,
    tasks: tasks.map((task) => ({
      id: task.taskId,
      title: task.title,
      key: formatTaskKey(task.slug, task.number),
      projectId: task.projectId,
      kind: task.orderId
        ? ("maintenance_order" as const)
        : ("service_job" as const),
      recordId: (task.orderId ?? task.jobId) as string | null,
    })),
  };
}

export async function createContractor(caller: Caller, input: ContractorInput) {
  const { workspaceId } = caller;
  const row = await db.transaction(async (tx) => {
    const [{ count } = { count: 0 }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(contractorTable)
      .where(eq(contractorTable.workspaceId, workspaceId));
    if (count >= MAX_CONTRACTORS) {
      throw new HTTPException(422, {
        message: `A workspace has at most ${MAX_CONTRACTORS} contractors`,
      });
    }
    const values = await cleaned(tx, workspaceId, input, null);
    const [created] = await tx
      .insert(contractorTable)
      .values({
        ...values,
        name: values.name ?? "",
        workspaceId,
        createdBy: caller.userId,
      })
      .returning();
    if (!created) throw new Error("The contractor was not saved");
    return created;
  });
  await announce(caller, CONTRACTOR_EVENTS.created, row);
  return row.id;
}

export async function updateContractor(
  caller: Caller,
  contractorId: string,
  input: Partial<ContractorInput>,
) {
  const { workspaceId } = caller;
  const { row, changed } = await db.transaction(async (tx) => {
    const current = await loadContractor(tx, workspaceId, contractorId);
    const values = await cleaned(tx, workspaceId, input, current);
    const changed = (Object.keys(values) as (keyof typeof values)[]).filter(
      (key) => values[key] !== current[key as keyof typeof current],
    );
    if (changed.length === 0) return { row: current, changed };
    const [updated] = await tx
      .update(contractorTable)
      .set(values)
      .where(eq(contractorTable.id, contractorId))
      .returning();
    return { row: updated ?? current, changed };
  });
  if (changed.length > 0) {
    // Which fields, never their values: an email or phone stays here.
    await announce(caller, CONTRACTOR_EVENTS.updated, row, { changed });
  }
}

export async function deleteContractor(caller: Caller, contractorId: string) {
  const { workspaceId } = caller;
  const row = await db.transaction(async (tx) => {
    const current = await loadContractor(tx, workspaceId, contractorId);
    const {
      rows: [used],
    } = await tx.execute<{ tasks: number; tools: number }>(sql`select
      (select count(*)::int from ${contractorTaskTable}
        where ${contractorTaskTable.contractorId} = ${contractorId}) as tasks,
      (select count(*)::int from ${toolCheckoutTable}
        where ${toolCheckoutTable.contractorId} = ${contractorId}) as tools`);
    if (used?.tasks || used?.tools) {
      throw new HTTPException(409, {
        message:
          "This contractor worked on orders or jobs, or had tools. Make them inactive instead.",
      });
    }
    await tx
      .delete(contractorTable)
      .where(eq(contractorTable.id, contractorId));
    return current;
  });
  await announce(caller, CONTRACTOR_EVENTS.deleted, row);
}

/** Gives a skill, or changes its last day and note. */
export async function setContractorSkill(
  caller: Caller,
  contractorId: string,
  input: { skillId: string; expiresOn?: string | null; note?: string | null },
) {
  const { workspaceId } = caller;
  const { contractor, skill } = await db.transaction(async (tx) => {
    const contractor = await loadContractor(tx, workspaceId, contractorId);
    const skill = await loadSkill(tx, workspaceId, input.skillId);
    const [{ count } = { count: 0 }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(contractorSkillTable)
      .where(eq(contractorSkillTable.contractorId, contractorId));
    const values = {
      expiresOn: input.expiresOn ?? null,
      note: cleanNotes(input.note, "note", 1_000),
    };
    const [existing] = await tx
      .select({ id: contractorSkillTable.id })
      .from(contractorSkillTable)
      .where(
        and(
          eq(contractorSkillTable.contractorId, contractorId),
          eq(contractorSkillTable.skillId, skill.id),
        ),
      )
      .limit(1);
    if (existing) {
      await tx
        .update(contractorSkillTable)
        .set(values)
        .where(eq(contractorSkillTable.id, existing.id));
    } else {
      if (count >= MAX_CONTRACTOR_SKILLS) {
        bad(`A contractor holds at most ${MAX_CONTRACTOR_SKILLS} skills`);
      }
      await tx.insert(contractorSkillTable).values({
        workspaceId,
        contractorId,
        skillId: skill.id,
        ...values,
      });
    }
    return { contractor, skill };
  });
  await announce(caller, CONTRACTOR_EVENTS.skillChanged, contractor, {
    skillId: skill.id,
    skillName: skill.name,
    change: "set",
  });
}

export async function removeContractorSkill(
  caller: Caller,
  contractorId: string,
  skillId: string,
) {
  const { workspaceId } = caller;
  const contractor = await loadContractor(db, workspaceId, contractorId);
  const removed = await db
    .delete(contractorSkillTable)
    .where(
      and(
        eq(contractorSkillTable.contractorId, contractorId),
        eq(contractorSkillTable.skillId, skillId),
      ),
    )
    .returning({ id: contractorSkillTable.id });
  if (removed.length === 0) {
    throw new HTTPException(404, {
      message: "This contractor doesn't hold this skill",
    });
  }
  await announce(caller, CONTRACTOR_EVENTS.skillChanged, contractor, {
    skillId,
    change: "removed",
  });
}

// --- on tasks: maintenance orders and service jobs -------------------------

export type TaskKind = "maintenance_order" | "service_job";

/**
 * The task's project and what it is, or 404: missing, trashed, another
 * workspace's, or neither a maintenance order nor a service job.
 */
export async function taskForContractors(workspaceId: string, taskId: string) {
  const [row] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      projectWorkspaceId: projectTable.workspaceId,
      deletedAt: taskTable.deletedAt,
      startDate: taskTable.startDate,
      dueDate: taskTable.dueDate,
      orderId: maintenanceOrderTable.id,
      plannedStart: maintenanceOrderTable.plannedStart,
      jobId: serviceJobTable.id,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      maintenanceOrderTable,
      eq(maintenanceOrderTable.taskId, taskTable.id),
    )
    .leftJoin(serviceJobTable, eq(serviceJobTable.taskId, taskTable.id))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!row || row.projectWorkspaceId !== workspaceId || row.deletedAt) {
    throw new HTTPException(404, { message: "Task not found" });
  }
  if (!row.orderId && !row.jobId) {
    throw new HTTPException(422, {
      message: "Contractors go on maintenance orders and service jobs only",
    });
  }
  const kind: TaskKind = row.orderId ? "maintenance_order" : "service_job";
  const planned = row.orderId
    ? row.plannedStart
    : (row.startDate ?? row.dueDate);
  return { id: row.id, projectId: row.projectId, kind, planned };
}

/** The planned day in the workspace's calendar, as YYYY-MM-DD. */
function plannedDay(planned: Date | null, timezone: string) {
  if (!planned) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(planned);
}

export async function listTaskContractors(
  workspaceId: string,
  task: { id: string; planned: Date | null },
  timezone: string,
  details: boolean,
) {
  const today = await workspaceToday(workspaceId);
  const planned = plannedDay(task.planned, timezone);
  const rows = await db
    .select(listColumns)
    .from(contractorTaskTable)
    .innerJoin(
      contractorTable,
      eq(contractorTable.id, contractorTaskTable.contractorId),
    )
    .leftJoin(siteTable, eq(siteTable.id, contractorTable.siteId))
    .where(
      and(
        eq(contractorTaskTable.workspaceId, workspaceId),
        eq(contractorTaskTable.taskId, task.id),
      ),
    )
    .orderBy(asc(contractorTaskTable.createdAt));
  const skills = await skillsOf(
    workspaceId,
    rows.map((row) => row.id),
  );
  return {
    plannedOn: planned,
    contractors: rows.map((row) => {
      const shaped = shape(row, today, details, skills);
      return {
        ...shaped,
        warnings: contractorWarnings(shaped, today, planned),
      };
    }),
  };
}

export async function linkTaskContractor(
  caller: Caller,
  task: { id: string; kind: TaskKind },
  contractorId: string,
) {
  const { workspaceId } = caller;
  const contractor = await db.transaction(async (tx) => {
    const contractor = await loadContractor(tx, workspaceId, contractorId);
    if (!contractor.active) {
      throw new HTTPException(422, {
        message: "This contractor is inactive. Make them active first.",
      });
    }
    const [{ count } = { count: 0 }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(contractorTaskTable)
      .where(eq(contractorTaskTable.taskId, task.id));
    if (count >= MAX_TASK_CONTRACTORS) {
      bad(`A task has at most ${MAX_TASK_CONTRACTORS} contractors`);
    }
    const added = await tx
      .insert(contractorTaskTable)
      .values({
        workspaceId,
        contractorId,
        taskId: task.id,
        addedBy: caller.userId,
      })
      .onConflictDoNothing()
      .returning({ taskId: contractorTaskTable.taskId });
    return added.length > 0 ? contractor : null;
  });
  if (contractor) {
    await announce(caller, CONTRACTOR_EVENTS.taskLinked, contractor, {
      taskId: task.id,
      taskKind: task.kind,
    });
  }
}

export async function unlinkTaskContractor(
  caller: Caller,
  task: { id: string; kind: TaskKind },
  contractorId: string,
) {
  const contractor = await loadContractor(db, caller.workspaceId, contractorId);
  const removed = await db
    .delete(contractorTaskTable)
    .where(
      and(
        eq(contractorTaskTable.contractorId, contractorId),
        eq(contractorTaskTable.taskId, task.id),
      ),
    )
    .returning({ taskId: contractorTaskTable.taskId });
  if (removed.length === 0) {
    throw new HTTPException(404, {
      message: "This contractor is not on this task",
    });
  }
  await announce(caller, CONTRACTOR_EVENTS.taskUnlinked, contractor, {
    taskId: task.id,
    taskKind: task.kind,
  });
}
