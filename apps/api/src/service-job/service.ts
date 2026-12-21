import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  assertCustomerParts,
  customerProblems,
  loadCustomer,
} from "../customer/service";
import {
  columnTable,
  customerContactTable,
  customerTable,
  projectTable,
  type ServiceBillingMethod,
  type ServiceCoverage,
  type ServiceJobStatus,
  type ServiceWorkSite,
  serviceJobTable,
  serviceReturnTable,
  taskTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import {
  publishServiceChange,
  publishServiceEvent,
  recordEvent,
  takeNextNumber,
} from "../service/platform";
import { loadServiceSettings } from "../service/settings";
import {
  SERVICE_EVENTS,
  SERVICE_JOB_RECORD_TYPE,
  type ServiceEventName,
} from "../service/types";
import { contractRateOf, coverageForJob } from "../service-contract/jobs";
import { loadServiceUnit, warrantyOn } from "../service-unit/service";
import {
  insertTaskInTransaction,
  type PreparedTaskCreate,
  prepareTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import { PLANNED_STATUS } from "../task/scope";
import { assertTaskUnlocked } from "../task-approval/guards";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingContext,
  STATUS_CONFLICT_CODE,
} from "../utils/posting";
import {
  getWorkspaceTimezone,
  startOfLocalDayUtc,
  workspaceToday,
} from "../utils/timezone";
import { type ServiceJobAction, serviceJobMachine } from "./status";
import { jobColumn, moveJobCard } from "./task-card";

// Service jobs as the other folders use them. A job is a task: the task keeps
// the title, people, dates, comments, files and time. This folder is the
// only writer of service_job.
//
// Lock order, so two postings never deadlock: the job, then its lines, then
// stock.

export type ServiceJobRow = typeof serviceJobTable.$inferSelect & {
  /** Its task's project now: who may see the job. */
  projectId: string;
};

export const SERVICE_JOB_NOT_FOUND = "Service job not found";

/** 404 outside the workspace, or while its task is in the trash. */
export async function loadServiceJob(
  executor: Executor,
  workspaceId: string,
  jobId: string,
): Promise<ServiceJobRow> {
  const [row] = await executor
    .select({ job: serviceJobTable, projectId: taskTable.projectId })
    .from(serviceJobTable)
    .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(serviceJobTable.id, jobId),
        eq(serviceJobTable.workspaceId, workspaceId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: SERVICE_JOB_NOT_FOUND });
  return { ...row.job, projectId: row.projectId };
}

/** As loadServiceJob, holding the row until the commit. Take it first. */
export async function lockServiceJob(
  { tx }: Pick<PostingContext, "tx">,
  workspaceId: string,
  jobId: string,
): Promise<ServiceJobRow> {
  await tx
    .select({ id: serviceJobTable.id })
    .from(serviceJobTable)
    .where(
      and(
        eq(serviceJobTable.id, jobId),
        eq(serviceJobTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  // Read after the lock, so it is what the last writer left.
  return loadServiceJob(tx, workspaceId, jobId);
}

/** Warranty while the labour or the parts of the unit are still covered. */
export function suggestedCoverage(
  unit: Parameters<typeof warrantyOn>[0] | null,
  today: string,
): ServiceCoverage {
  if (!unit) return "billable";
  const { labour, parts } = warrantyOn(unit, today);
  return labour || parts ? "warranty" : "billable";
}

/** The job's unit, checked: it is at the job's customer. */
export async function loadJobUnit(
  executor: Executor,
  workspaceId: string,
  customerId: string,
  unitId: string,
) {
  const unit = await loadServiceUnit(executor, workspaceId, unitId);
  if (unit.customerId !== customerId) {
    throw new HTTPException(400, {
      message: "This unit belongs to another customer",
    });
  }
  if (unit.status === "retired") {
    throw new HTTPException(422, { message: "This unit is retired" });
  }
  return unit;
}

/**
 * Checks the job's card before the transaction that writes it: routes call
 * it first, so that a posting never waits for a second connection.
 */
export async function prepareJobTask(
  executor: Executor,
  input: { projectId: string; userId: string; assigneeIds?: string[] },
): Promise<PreparedTaskCreate> {
  const landing = await jobColumn(executor, input.projectId, "open");
  return prepareTaskCreate({
    projectId: input.projectId,
    currentUserId: input.userId,
    assigneeIds: input.assigneeIds ?? [],
    title: "",
    status: landing?.slug ?? PLANNED_STATUS,
  });
}

/** The project a new job goes to: the one named, else the settings'. */
export async function newJobProject(
  executor: Executor,
  workspaceId: string,
  projectId: string | undefined,
): Promise<string> {
  const id =
    projectId ??
    (await loadServiceSettings(executor, workspaceId)).jobProjectId;
  if (!id) {
    throw new HTTPException(422, {
      message:
        "Choose the project for this job, or a project for new jobs in the Service settings",
    });
  }
  const [project] = await executor
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, id),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  if (!project) throw new HTTPException(404, { message: "Project not found" });
  return project.id;
}

/** A task that becomes the card of a new job. */
async function adoptTask(
  { tx }: PostingContext,
  workspaceId: string,
  taskId: string,
): Promise<{ id: string; projectId: string }> {
  const [task] = await tx
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
      group: columnTable.group,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(
      and(
        eq(taskTable.id, taskId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .for("update", { of: taskTable });
  if (!task || task.workspaceId !== workspaceId) {
    throw new HTTPException(404, { message: "Task not found" });
  }
  if (task.group === "triage") {
    throw new HTTPException(409, {
      message: "Accept this request first, then make it a service job",
    });
  }
  await assertTaskUnlocked(taskId, tx);
  const [taken] = await tx
    .select({ number: serviceJobTable.number })
    .from(serviceJobTable)
    .where(eq(serviceJobTable.taskId, taskId))
    .limit(1);
  if (taken) {
    throw new HTTPException(409, {
      message: `This task already is service job ${taken.number}`,
    });
  }
  return task;
}

/** The task's due date for a local day. */
export async function dueDateOf(
  executor: Executor,
  workspaceId: string,
  day: string | null,
): Promise<Date | null> {
  if (!day) return null;
  return startOfLocalDayUtc(
    day,
    await getWorkspaceTimezone(workspaceId, executor),
  );
}

/** Creates the job and its task. */
export async function createServiceJob(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    title: string;
    /** What is wrong, in the customer's words; it becomes the problem. */
    description?: string | null;
    customerId: string;
    contactId?: string | null;
    customerSiteId?: string | null;
    unitId?: string | null;
    returnId?: string | null;
    projectId?: string;
    dueDate?: string | null;
    /** Left out: worked out from the unit's warranty today. */
    coverage?: ServiceCoverage;
    workSite?: ServiceWorkSite;
    billing?: ServiceBillingMethod;
    customerReference?: string | null;
    priority?: string;
    assigneeIds?: string[];
    /** An existing task that becomes the job's card; its project counts. */
    taskId?: string | null;
    /** What prepareJobTask answered for this project. */
    prepared?: PreparedTaskCreate;
    /** A customer on hold is a warning. */
    acknowledgedWarnings?: string[];
  },
): Promise<{ id: string; number: string; taskId: string }> {
  const { tx, afterCommit } = context;
  const { workspaceId, userId } = input;
  const customer = await loadCustomer(tx, workspaceId, input.customerId);
  const { acknowledged } = assertPreflight(
    customerProblems(customer, "draft"),
    input.acknowledgedWarnings,
  );
  await assertCustomerParts(tx, customer, {
    contactId: input.contactId,
    shipToId: input.customerSiteId,
  });
  // Left out: the customer's main contact, who gets the emails. Null: nobody.
  const contactId =
    input.contactId === undefined
      ? ((
          await tx
            .select({ id: customerContactTable.id })
            .from(customerContactTable)
            .where(
              and(
                eq(customerContactTable.customerId, customer.id),
                eq(customerContactTable.isPrimary, true),
              ),
            )
            .limit(1)
        )[0]?.id ?? null)
      : input.contactId;
  const unit = input.unitId
    ? await loadJobUnit(tx, workspaceId, customer.id, input.unitId)
    : null;
  let returnNumber: string | null = null;
  if (input.returnId) {
    const [found] = await tx
      .select({
        number: serviceReturnTable.number,
        customerId: serviceReturnTable.customerId,
      })
      .from(serviceReturnTable)
      .where(
        and(
          eq(serviceReturnTable.id, input.returnId),
          eq(serviceReturnTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!found || found.customerId !== customer.id) {
      throw new HTTPException(404, { message: "Return not found" });
    }
    returnNumber = found.number;
  }
  const settings = await loadServiceSettings(tx, workspaceId);
  const today = await workspaceToday(workspaceId, tx);
  // A unit or address under an active contract starts covered by it.
  const { coverage, contract } = await coverageForJob(tx, {
    workspaceId,
    customerId: customer.id,
    unit,
    customerSiteId: input.customerSiteId,
    today,
    asked: input.coverage,
    inWarranty: suggestedCoverage(unit, today) === "warranty",
  });
  const dueDate = await dueDateOf(tx, workspaceId, input.dueDate ?? null);

  let taskId: string;
  let projectId: string;
  if (input.taskId) {
    const adopted = await adoptTask(context, workspaceId, input.taskId);
    taskId = adopted.id;
    projectId = adopted.projectId;
    if (dueDate) {
      await tx
        .update(taskTable)
        .set({ dueDate })
        .where(eq(taskTable.id, taskId));
    }
    afterCommit(() =>
      publishEvent("task-relation.refresh", { projectId, userId }),
    );
  } else {
    projectId = await newJobProject(tx, workspaceId, input.projectId);
    const prepared = {
      ...(input.prepared?.projectId === projectId
        ? input.prepared
        : await prepareJobTask(tx, {
            projectId,
            userId,
            assigneeIds: input.assigneeIds,
          })),
      title: input.title.trim(),
      dueDate,
      ...(input.priority ? { priority: input.priority } : {}),
    };
    const task = await insertTaskInTransaction(tx, prepared);
    taskId = task.id;
    afterCommit(() =>
      publishTaskCreated(task, prepared, { source: "service_job" }),
    );
  }

  const number = await takeNextNumber(tx, {
    workspaceId,
    sequenceKey: SERVICE_JOB_RECORD_TYPE,
    siteCode: null,
  });
  const [job] = await tx
    .insert(serviceJobTable)
    .values({
      workspaceId,
      number,
      taskId,
      customerId: customer.id,
      contactId,
      customerSiteId: input.customerSiteId ?? null,
      unitId: unit?.id ?? null,
      coverage,
      contractId: contract?.id ?? null,
      workSite: input.workSite ?? "depot",
      billing: input.billing ?? "time_materials",
      currency: customer.currency,
      billRate: contractRateOf(contract) ?? settings.defaultBillRate,
      customerReference: input.customerReference?.trim() || null,
      problem: input.description?.trim() || null,
      createdBy: userId,
    })
    .returning();
  if (!job) throw new Error("The service job was not written");
  await recordEvent(tx, {
    workspaceId,
    recordType: SERVICE_JOB_RECORD_TYPE,
    recordId: job.id,
    action: "created",
    actorId: userId,
    changes: {
      number,
      customer: customer.name,
      coverage,
      ...(contract ? { contract: contract.number } : {}),
      ...(unit
        ? { unit: [unit.name, unit.serialNumber].filter(Boolean).join(" · ") }
        : {}),
      ...(returnNumber ? { return: returnNumber } : {}),
    },
  });
  if (acknowledged.length > 0) {
    await recordEvent(tx, {
      workspaceId,
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: job.id,
      action: "warnings_acknowledged",
      actorId: userId,
      changes: acknowledgementChanges(acknowledged),
    });
  }
  await announceJob(
    context,
    { ...job, projectId },
    SERVICE_EVENTS.jobCreated,
    userId,
  );
  return { id: job.id, number, taskId };
}

/** After the commit: the event, then the hint to open screens. */
export async function announceJob(
  { tx, afterCommit }: PostingContext,
  job: ServiceJobRow,
  event: ServiceEventName | null,
  userId: string | null,
  changes?: Record<string, { old: string | null; new: string | null }>,
): Promise<void> {
  if (event) {
    const [customer] = await tx
      .select({
        id: customerTable.id,
        number: customerTable.number,
        name: customerTable.name,
      })
      .from(customerTable)
      .where(eq(customerTable.id, job.customerId))
      .limit(1);
    afterCommit(() =>
      publishServiceEvent(event, {
        workspaceId: job.workspaceId,
        projectId: job.projectId,
        taskId: job.taskId,
        userId,
        record: {
          type: SERVICE_JOB_RECORD_TYPE,
          id: job.id,
          number: job.number,
          status: job.status,
        },
        customer: customer ?? null,
        ...(changes ? { changes } : {}),
      }),
    );
  }
  afterCommit(() =>
    publishServiceChange({
      workspaceId: job.workspaceId,
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: job.id,
      projectId: job.projectId,
    }),
  );
}

/** 409 (STATUS_CONFLICT) with what the job's status does allow. */
export function jobConflict(
  job: Pick<ServiceJobRow, "status">,
  action: string,
  message = `The job is ${job.status.replaceAll("_", " ")}, so this isn't possible now.`,
): HTTPException {
  return new HTTPException(409, {
    message,
    res: new Response(
      JSON.stringify({
        code: STATUS_CONFLICT_CODE,
        message,
        status: job.status,
        action,
        allowedActions: serviceJobMachine.actionNames.filter((name) =>
          (serviceJobMachine.actions[name].from as readonly string[]).includes(
            job.status,
          ),
        ),
      }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    ),
  });
}

/**
 * Moves a locked job when the machine allows it (409 otherwise), moves its
 * task to a column of the matching kind and tells everyone after the commit.
 * The caller has run its own checks.
 */
export async function moveServiceJob(
  context: PostingContext,
  input: {
    job: ServiceJobRow;
    action: ServiceJobAction;
    userId: string | null;
    reason?: string | null;
  },
): Promise<ServiceJobRow> {
  const { tx } = context;
  const { job, action, userId } = input;
  const { from, to } = serviceJobMachine.actions[action];
  if (!(from as readonly ServiceJobStatus[]).includes(job.status)) {
    throw jobConflict(job, action);
  }
  const now = new Date();
  const reason = input.reason?.trim() || null;
  const stamps: Partial<typeof serviceJobTable.$inferInsert> =
    action === "start" || action === "resume"
      ? { startedAt: job.startedAt ?? now }
      : action === "complete"
        ? {
            startedAt: job.startedAt ?? now,
            completedAt: now,
            completedBy: userId,
          }
        : action === "reopen"
          ? { completedAt: null, completedBy: null }
          : action === "cancel"
            ? { cancelledAt: now }
            : {};
  const [row] = await tx
    .update(serviceJobTable)
    .set({
      ...stamps,
      status: to,
      holdReason: action === "hold" ? reason : null,
      updatedBy: userId,
    })
    .where(eq(serviceJobTable.id, job.id))
    .returning();
  if (!row) throw new HTTPException(404, { message: SERVICE_JOB_NOT_FOUND });
  const next = { ...row, projectId: job.projectId };
  await moveJobCard(context, {
    taskId: job.taskId,
    projectId: job.projectId,
    status: to,
    userId,
  });
  await recordEvent(tx, {
    workspaceId: job.workspaceId,
    recordType: SERVICE_JOB_RECORD_TYPE,
    recordId: job.id,
    action: "status_changed",
    actorId: userId,
    changes: {
      status: { from: job.status, to },
      ...(reason ? { reason } : {}),
    },
  });
  await announceJob(context, next, SERVICE_EVENTS.jobStatusChanged, userId, {
    status: { old: job.status, new: to },
  });
  return next;
}
