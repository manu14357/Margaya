import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { loadCustomer, postalAddresses } from "../customer/service";
import db from "../database";
import {
  customerContactTable,
  customerTable,
  itemTable,
  projectTable,
  type ServiceCoverage,
  type ServiceEstimateStatus,
  type ServiceJobStatus,
  type ServiceWorkSite,
  serviceAssignmentTable,
  serviceJobTable,
  serviceUnitTable,
  siteTable,
  taskAssigneeTable,
  taskRegisterItemTable,
  taskTable,
  unitTable,
  userTable,
} from "../database/schema";
import { isInventoryAppOn } from "../inventory/platform";
import { notHiddenProject } from "../project/visibility";
import { salesLineAmount, salesTotals } from "../sales/money";
import { postalLines } from "../sales-invoice/snapshot";
import { escapeLikePattern } from "../search/like-pattern";
import { SERVICE_JOB_RECORD_TYPE } from "../service/types";
import { jobContractView } from "../service-contract/jobs";
import { loadUnitSummaries } from "../service-unit/queries";
import { listShareLinks } from "../share-link/service";
import { formatTaskKey } from "../task-activity/task-snapshot";
import {
  getWorkspaceTimezone,
  startOfLocalDayUtc,
  todayInTimezone,
} from "../utils/timezone";
import { localDateString } from "../utils/zoned-date";
import { estimateOf } from "./estimate";
import { type JobLineRow, loadJobLines } from "./lines";
import { loadServiceJob, suggestedCoverage } from "./service";
import { signatureView } from "./signature";
import { isOpenJob, jobActions } from "./status";
import { type StockOnJob, stockOnJob } from "./used";
import { isTouched, standingInvoice, workedTime } from "./work";

// Reads of service jobs. Jobs of projects the caller can't see are left out;
// prices are null for whoever may not see sales prices, and no answer here
// names a cost.

export type JobReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
};

export type JobSort = "created" | "number" | "customer" | "due" | "priority";

export type JobFilter = {
  q?: string;
  /** Statuses, "active" (not finished yet) or "overdue". */
  status?: readonly (ServiceJobStatus | "active" | "overdue")[];
  coverage?: ServiceCoverage;
  estimate?: ServiceEstimateStatus;
  workSite?: ServiceWorkSite;
  customerId?: string;
  unitId?: string;
  projectId?: string;
  /** Assigned to the job's task, or sent there from today on. */
  personId?: string;
};

const jobs = serviceJobTable;
const visits = serviceAssignmentTable;
const ACTIVE: ServiceJobStatus[] = ["open", "in_progress", "on_hold"];

type Clock = { today: string; timeZone: string };
export async function clockOf(workspaceId: string): Promise<Clock> {
  const timeZone = await getWorkspaceTimezone(workspaceId);
  return { timeZone, today: todayInTimezone(timeZone) };
}

/** The job's task and its project are not in the trash. */
export const isLiveJob = and(
  isNull(taskTable.deletedAt),
  isNull(projectTable.deletedAt),
);

const isOverdue = (clock: Clock) =>
  and(
    inArray(jobs.status, ACTIVE),
    sql`${taskTable.dueDate} < ${startOfLocalDayUtc(clock.today, clock.timeZone).toISOString()}`,
  );

/** Jobs a person is on: the task is theirs, or they are sent there. */
export const isOnJob = (userId: string, today: string) =>
  or(
    eq(taskTable.userId, userId),
    exists(
      db
        .select({ one: sql`1` })
        .from(taskAssigneeTable)
        .where(
          and(
            eq(taskAssigneeTable.taskId, jobs.taskId),
            eq(taskAssigneeTable.userId, userId),
          ),
        ),
    ),
    exists(
      db
        .select({ one: sql`1` })
        .from(visits)
        .where(
          and(
            eq(visits.jobId, jobs.id),
            eq(visits.userId, userId),
            sql`${visits.day} >= ${today}`,
          ),
        ),
    ),
  );

export function jobMatches(text: string): SQL | undefined {
  const pattern = `%${escapeLikePattern(text)}%`;
  return or(
    ilike(jobs.number, pattern),
    ilike(jobs.customerReference, pattern),
    ilike(taskTable.title, pattern),
    ilike(customerTable.name, pattern),
    ilike(serviceUnitTable.serialNumber, pattern),
    ilike(serviceUnitTable.name, pattern),
  );
}

function jobConditions(
  reader: JobReader,
  filter: JobFilter,
  clock: Clock,
): SQL | undefined {
  const wanted = filter.status ?? [];
  const statuses = wanted.filter(
    (status): status is ServiceJobStatus =>
      status !== "active" && status !== "overdue",
  );
  return and(
    eq(jobs.workspaceId, reader.workspaceId),
    isLiveJob,
    notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
    wanted.length > 0
      ? or(
          statuses.length > 0 ? inArray(jobs.status, statuses) : undefined,
          wanted.includes("active") ? inArray(jobs.status, ACTIVE) : undefined,
          wanted.includes("overdue") ? isOverdue(clock) : undefined,
        )
      : undefined,
    filter.coverage ? eq(jobs.coverage, filter.coverage) : undefined,
    filter.estimate ? eq(jobs.estimateStatus, filter.estimate) : undefined,
    filter.workSite ? eq(jobs.workSite, filter.workSite) : undefined,
    filter.customerId ? eq(jobs.customerId, filter.customerId) : undefined,
    filter.unitId ? eq(jobs.unitId, filter.unitId) : undefined,
    filter.projectId ? eq(taskTable.projectId, filter.projectId) : undefined,
    filter.personId ? isOnJob(filter.personId, clock.today) : undefined,
    filter.q ? jobMatches(filter.q) : undefined,
  );
}

const SORTS: Record<JobSort, SQL> = {
  created: sql`${jobs.createdAt}`,
  number: sql`${jobs.number}`,
  customer: sql`lower(${customerTable.name})`,
  due: sql`${taskTable.dueDate}`,
  priority: sql`case ${taskTable.priority} when 'urgent' then 4 when 'high' then 3 when 'medium' then 2 when 'low' then 1 else 0 end`,
};

const summaryRows = () =>
  db
    .select({
      job: jobs,
      customer: {
        id: customerTable.id,
        number: customerTable.number,
        name: customerTable.name,
      },
      unit: {
        id: serviceUnitTable.id,
        name: serviceUnitTable.name,
        serialNumber: serviceUnitTable.serialNumber,
      },
      title: taskTable.title,
      dueDate: taskTable.dueDate,
      priority: taskTable.priority,
      project: { id: projectTable.id, name: projectTable.name },
    })
    .from(jobs)
    .innerJoin(customerTable, eq(customerTable.id, jobs.customerId))
    .innerJoin(taskTable, eq(taskTable.id, jobs.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(serviceUnitTable, eq(serviceUnitTable.id, jobs.unitId));
type SummaryRow = Awaited<ReturnType<typeof summaryRows>>[number];

export type Person = { id: string; name: string; image: string | null };
export type Visit = {
  id: string;
  day: string;
  hours: string;
  note: string | null;
  user: Person;
};

/** The people on each task. */
async function assigneesOf(taskIds: readonly string[]) {
  const found = new Map<string, Person[]>();
  if (taskIds.length === 0) return found;
  const rows = await db
    .select({
      taskId: taskAssigneeTable.taskId,
      id: userTable.id,
      name: userTable.name,
      image: userTable.image,
    })
    .from(taskAssigneeTable)
    .innerJoin(userTable, eq(userTable.id, taskAssigneeTable.userId))
    .where(inArray(taskAssigneeTable.taskId, [...taskIds]))
    .orderBy(asc(userTable.name));
  for (const { taskId, ...person } of rows) {
    found.set(taskId, [...(found.get(taskId) ?? []), person]);
  }
  return found;
}

/** Who goes there on which day, in order. */
export async function visitsOf(
  jobIds: readonly string[],
  from?: string,
): Promise<Map<string, Visit[]>> {
  const found = new Map<string, Visit[]>();
  if (jobIds.length === 0) return found;
  const rows = await db
    .select({
      jobId: visits.jobId,
      id: visits.id,
      day: visits.day,
      hours: visits.hours,
      note: visits.note,
      user: {
        id: userTable.id,
        name: userTable.name,
        image: userTable.image,
      },
    })
    .from(visits)
    .innerJoin(userTable, eq(userTable.id, visits.userId))
    .where(
      and(
        inArray(visits.jobId, [...jobIds]),
        from ? sql`${visits.day} >= ${from}` : undefined,
      ),
    )
    .orderBy(asc(visits.day), asc(visits.position), asc(visits.createdAt));
  for (const { jobId, ...visit } of rows) {
    found.set(jobId, [
      ...(found.get(jobId) ?? []),
      { ...visit, hours: roundDecimal(visit.hours, 2) },
    ]);
  }
  return found;
}

async function jobSummaries(rows: readonly SummaryRow[], clock: Clock) {
  const [people, next] = await Promise.all([
    assigneesOf(rows.map((row) => row.job.taskId)),
    visitsOf(
      rows.map((row) => row.job.id),
      clock.today,
    ),
  ]);
  return rows.map(({ job, ...row }) => {
    const dueDate = row.dueDate
      ? localDateString(row.dueDate, clock.timeZone)
      : null;
    return {
      id: job.id,
      number: job.number,
      title: row.title,
      status: job.status,
      holdReason: job.holdReason,
      coverage: job.coverage,
      workSite: job.workSite,
      estimateStatus: job.estimateStatus,
      customer: row.customer,
      unit: row.unit,
      customerReference: job.customerReference,
      priority: row.priority,
      dueDate,
      overdue:
        isOpenJob(job.status) && dueDate !== null && dueDate < clock.today,
      project: row.project,
      taskId: job.taskId,
      assignees: people.get(job.taskId) ?? [],
      nextVisit: next.get(job.id)?.[0] ?? null,
      createdAt: job.createdAt,
    };
  });
}

export async function listJobs(
  reader: JobReader,
  filter: JobFilter,
  page: { sort: JobSort; desc: boolean; limit: number; offset: number },
) {
  const clock = await clockOf(reader.workspaceId);
  const where = jobConditions(reader, filter, clock);
  const by = SORTS[page.sort];
  const [rows, [total]] = await Promise.all([
    summaryRows()
      .where(where)
      .orderBy(
        page.desc ? sql`${by} desc nulls last` : sql`${by} asc nulls last`,
        desc(jobs.createdAt),
        desc(jobs.id),
      )
      .limit(page.limit)
      .offset(page.offset),
    db
      .select({ value: count() })
      .from(jobs)
      .innerJoin(customerTable, eq(customerTable.id, jobs.customerId))
      .innerJoin(taskTable, eq(taskTable.id, jobs.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(serviceUnitTable, eq(serviceUnitTable.id, jobs.unitId))
      .where(where),
  ]);
  return {
    jobs: await jobSummaries(rows, clock),
    total: total?.value ?? 0,
  };
}

/** Short forms of jobs the reader sees, in the order asked for. */
export async function jobsByIds(reader: JobReader, jobIds: readonly string[]) {
  if (jobIds.length === 0) return [];
  const clock = await clockOf(reader.workspaceId);
  const rows = await summaryRows().where(
    and(jobConditions(reader, {}, clock), inArray(jobs.id, [...jobIds])),
  );
  const byId = new Map(
    (await jobSummaries(rows, clock)).map((job) => [job.id, job]),
  );
  return jobIds.flatMap((id) => byId.get(id) ?? []);
}

/** The task's job, or null; for the panel on the task page. */
export async function jobOfTask(reader: JobReader, taskId: string) {
  const clock = await clockOf(reader.workspaceId);
  const rows = await summaryRows()
    .where(and(jobConditions(reader, {}, clock), eq(jobs.taskId, taskId)))
    .limit(1);
  return (await jobSummaries(rows, clock))[0] ?? null;
}

/**
 * The customer's unit a task was reported on: a request from the unit's
 * "report a problem" label links its task to the unit's asset. A job made
 * from the task starts with it.
 */
export async function reportedUnitOfTask(workspaceId: string, taskId: string) {
  const [unit] = await db
    .select({
      id: serviceUnitTable.id,
      customerId: serviceUnitTable.customerId,
    })
    .from(taskRegisterItemTable)
    .innerJoin(
      serviceUnitTable,
      eq(serviceUnitTable.registerItemId, taskRegisterItemTable.registerItemId),
    )
    .where(
      and(
        eq(taskRegisterItemTable.taskId, taskId),
        eq(serviceUnitTable.workspaceId, workspaceId),
        ne(serviceUnitTable.status, "retired"),
      ),
    )
    .orderBy(asc(serviceUnitTable.id))
    .limit(1);
  return unit ?? null;
}

/** Summaries in the list's own order, for the CSV. */
export async function exportJobs(
  reader: JobReader,
  filter: JobFilter,
  limit: number,
) {
  const clock = await clockOf(reader.workspaceId);
  const rows = await summaryRows()
    .where(jobConditions(reader, filter, clock))
    .orderBy(desc(jobs.createdAt), desc(jobs.id))
    .limit(limit);
  return jobSummaries(rows, clock);
}

async function peopleByIds(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await db
        .select({
          id: userTable.id,
          name: userTable.name,
          image: userTable.image,
        })
        .from(userTable)
        .where(inArray(userTable.id, wanted))
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string | null) => (id ? (byId.get(id) ?? null) : null);
}

async function itemsOf(lines: readonly JobLineRow[]) {
  const ids = [...new Set(lines.flatMap((line) => line.itemId ?? []))];
  if (ids.length === 0) return new Map<string, never>();
  const rows = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      tracking: itemTable.tracking,
      unit: unitTable.code,
      decimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(inArray(itemTable.id, ids));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Prices and what only bookkeepers need are null without the right. */
/** Batches and serial numbers on a line, each once. */
function lotsOf(held: readonly StockOnJob[]) {
  const lots = new Map<
    string,
    { id: string; number: string; quantity: string }
  >();
  for (const { lotId, lotNumber, quantity } of held) {
    if (!lotId) continue;
    lots.set(lotId, {
      id: lotId,
      number: lotNumber ?? "",
      quantity: roundDecimal(
        addDecimal(lots.get(lotId)?.quantity ?? "0", quantity),
      ),
    });
  }
  return [...lots.values()];
}

export async function jobDetail(
  reader: JobReader & {
    userId: string;
    can: (permission: Record<string, string[]>) => boolean;
  },
  jobId: string,
) {
  const { workspaceId, can } = reader;
  const job = await loadServiceJob(db, workspaceId, jobId);
  const clock = await clockOf(workspaceId);
  const prices = can({ sales_price: ["read"] });
  const rows = await summaryRows().where(eq(jobs.id, job.id));
  const [
    [summary],
    customer,
    lines,
    time,
    touched,
    invoice,
    inventoryOn,
    held,
    units,
    visitsHere,
    [contact],
    [task],
    links,
    person,
    sites,
    address,
  ] = await Promise.all([
    jobSummaries(rows, clock),
    loadCustomer(db, workspaceId, job.customerId),
    loadJobLines(db, job.id),
    workedTime(db, job.taskId),
    isTouched(db, job),
    standingInvoice(db, job),
    isInventoryAppOn(workspaceId),
    stockOnJob(db, workspaceId, job.id),
    job.unitId ? loadUnitSummaries(db, workspaceId, [job.unitId]) : null,
    visitsOf([job.id]),
    job.contactId
      ? db
          .select({
            id: customerContactTable.id,
            name: customerContactTable.name,
            email: customerContactTable.email,
            phone: customerContactTable.phone,
          })
          .from(customerContactTable)
          .where(eq(customerContactTable.id, job.contactId))
      : [],
    db
      .select({
        number: taskTable.number,
        status: taskTable.status,
        slug: projectTable.slug,
        timeTracking: projectTable.timeTrackingEnabled,
      })
      .from(taskTable)
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(eq(taskTable.id, job.taskId)),
    listShareLinks({
      workspaceId,
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: job.id,
    }),
    peopleByIds([job.createdBy, job.completedBy, job.estimateRecordedBy]),
    db
      .select({ id: siteTable.id, name: siteTable.name })
      .from(siteTable)
      .where(
        and(
          eq(siteTable.workspaceId, workspaceId),
          isNull(siteTable.archivedAt),
        ),
      )
      .orderBy(asc(siteTable.name)),
    job.customerSiteId
      ? postalAddresses(db, workspaceId, [job.customerSiteId])
      : null,
  ]);
  if (!summary || !task) throw new Error("The job's task is missing");
  const [contract, signature] = await Promise.all([
    jobContractView(db, job),
    signatureView(db, job),
  ]);
  const items = await itemsOf(lines);
  const unit = job.unitId ? (units?.get(job.unitId) ?? null) : null;
  const showLine = (line: JobLineRow) => ({
    id: line.id,
    kind: line.kind,
    item: line.itemId ? (items.get(line.itemId) ?? null) : null,
    description: line.description,
    quantity: roundDecimal(line.quantity),
    unitPrice: prices ? roundDecimal(line.unitPrice) : null,
    amount: prices ? salesLineAmount(line, job.currency) : null,
    fromStock: line.stockPending || held.some((row) => row.lineId === line.id),
    /** Leaves stock when the job is finished. */
    stockPending: line.stockPending,
    lots: lotsOf(held.filter((row) => row.lineId === line.id)),
  });
  const place = job.customerSiteId
    ? address?.get(job.customerSiteId)
    : undefined;
  const estimateLines = lines.filter((line) => line.stage === "estimate");
  const sent = estimateOf(job);
  const taxPercent = sent?.taxPercent ?? customer.taxPercent;
  return {
    ...summary,
    contact: contact ?? null,
    address: place
      ? {
          id: job.customerSiteId ?? "",
          name: place.name,
          lines: postalLines({ ...place, name: null }),
        }
      : null,
    unitDetail: unit,
    suggestedCoverage: suggestedCoverage(unit, clock.today),
    task: {
      id: job.taskId,
      key: formatTaskKey(task.slug, task.number),
      status: task.status,
      projectId: job.projectId,
    },
    billing: job.billing,
    currency: job.currency,
    pricesShown: prices,
    billRate:
      prices && job.billRate !== null ? roundDecimal(job.billRate) : null,
    fixedPrice:
      prices && job.fixedPrice !== null ? roundDecimal(job.fixedPrice) : null,
    problem: job.problem,
    findings: job.findings,
    resolution: job.resolution,
    customerMessage: job.customerMessage,
    signedByName: job.signedByName,
    contract,
    signature,
    estimate: {
      status: job.estimateStatus,
      lines: estimateLines.map(showLine),
      taxPercent: roundDecimal(taxPercent, 3),
      totals: prices
        ? salesTotals(estimateLines, taxPercent, job.currency)
        : null,
      sentAt: job.estimateSentAt,
      answeredAt: job.estimateAnsweredAt,
      answeredByName: job.estimateAnsweredByName,
      answeredByEmail: job.estimateAnsweredByEmail,
      answerNote: job.estimateAnswerNote,
      /** Null when the customer answered by link. */
      recordedBy: person(job.estimateRecordedBy),
    },
    used: lines
      .filter(
        (line) =>
          line.stage === "used" && compareDecimal(line.quantity, "0") > 0,
      )
      .map(showLine),
    time: {
      enabled: task.timeTracking,
      seconds: time.seconds,
      billableSeconds: time.billableSeconds,
      running: time.running.length,
      /** The caller's own timer. */
      ownRunningSince:
        time.running.find((entry) => entry.userId === reader.userId)
          ?.startTime ?? null,
    },
    visits: visitsHere.get(job.id) ?? [],
    invoice: can({ sales_invoice: ["read"] }) ? invoice : null,
    invoiced: invoice !== null,
    inventoryOn,
    sites,
    statusLinks: links.filter(
      (link) =>
        link.kind === "service_status" &&
        !link.revokedAt &&
        link.expiresAt > new Date(),
    ).length,
    allowedActions: jobActions(
      {
        status: job.status,
        estimateStatus: job.estimateStatus,
        coverage: job.coverage,
        contractBills: contract?.billing === "contract_rate",
        estimateLines: estimateLines.length,
        invoiced: invoice !== null,
        touched,
      },
      can,
    ),
    createdBy: person(job.createdBy),
    updatedAt: job.updatedAt,
    startedAt: job.startedAt,
    completedBy: person(job.completedBy),
    completedAt: job.completedAt,
    cancelledAt: job.cancelledAt,
  };
}
