import {
  addDecimal,
  compareDecimal,
  decimalPlaces,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { loadCompanyProfile } from "../company-profile/service";
import { isKnownCurrency } from "../costing/money";
import {
  assertCustomerParts,
  type CustomerRow,
  customerProblems,
  loadCustomer,
} from "../customer/service";
import db from "../database";
import {
  columnTable,
  customerContactTable,
  customerTable,
  intakeFormTable,
  intakeItemTable,
  type OpportunityOutcome,
  projectTable,
  salesOpportunityTable,
  salesQuoteTable,
  salesReasonTable,
  salesSettingsTable,
  taskRelationTable,
  taskTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { effectiveStatusSql } from "../intake/queries";
import {
  INTAKE_SOURCES,
  type IntakeSource,
  OPEN_INTAKE_STATUSES,
} from "../intake/status";
import type { Executor } from "../inventory/catalog";
import { escapeLikePattern } from "../search/like-pattern";
import { bad, cleanNotes, requiredLine } from "../supplier/clean";
import { liveProject } from "../supplier/settings";
import {
  insertTaskInTransaction,
  prepareTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import updateTaskStatus from "../task/controllers/update-task-status";
import { landingColumns, openToNewTasks } from "../task/landing";
import {
  entryColumn,
  inTriageColumnSql,
  PLANNED_STATUS,
  type TaskGroup,
  taskColumnJoin,
  taskGroupSql,
} from "../task/scope";
import { formatTaskKey } from "../task-activity/task-snapshot";
import {
  assertPreflight,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { assertProjectPermission } from "../utils/project-permission-probe";
import { publishSalesChange } from "./platform";
import { assertSalesReason } from "./reasons";
import { salesSettings } from "./settings";
import {
  OPPORTUNITY_EVENT,
  type OpportunityEvent,
  SALES_OPPORTUNITY_RECORD_TYPE,
} from "./types";

// The pipeline: every task of the pipeline project (Sales, Settings) is an
// opportunity. Its column is the stage, the task holds the title, the owner,
// comments and files; a sales_opportunity row adds the customer, the value
// and the expected close, from the first time someone fills them in. Moving
// the task to a done column wins the deal, to a cancelled one loses it.

export const OPPORTUNITY_NOT_FOUND = "Opportunity not found";
export const NO_PIPELINE =
  "Choose the pipeline project in the Sales settings first";
/** More than a person works with at once; the total tells when it is cut. */
const MAX_OPPORTUNITIES = 500;

type Reader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** Values need sales_price:read. */
  seesPrices: boolean;
};

const outcomeOf = (group: TaskGroup): OpportunityOutcome =>
  group === "completed" ? "won" : group === "cancelled" ? "lost" : "open";

/** The column decides; a project without such a column, what was recorded. */
const outcomeSql = sql<OpportunityOutcome>`case ${taskGroupSql}
  when 'completed' then 'won' when 'cancelled' then 'lost'
  else coalesce(${salesOpportunityTable.outcome}, 'open') end`;

/** The pipeline project when it is set, live and visible to the caller. */
export async function pipelineProject(
  workspaceId: string,
  hidden: readonly string[],
) {
  const { pipelineProjectId } = await salesSettings(db, workspaceId);
  const project = await liveProject(db, workspaceId, pipelineProjectId);
  return {
    project: project && !hidden.includes(project.id) ? project : null,
    hidden: project !== null && hidden.includes(project.id),
  };
}

/** The pipeline project, where the caller also holds `permissions`. */
export async function writablePipeline(
  c: Context,
  workspaceId: string,
  hidden: readonly string[],
  permissions: Record<string, string[]>,
) {
  const { project } = await pipelineProject(workspaceId, hidden);
  if (!project) throw new HTTPException(409, { message: NO_PIPELINE });
  await assertProjectPermission(c, project.id, permissions, {
    notFound: NO_PIPELINE,
    forbidden: "You can't change tasks in the pipeline project",
  });
  return project;
}

const isOpportunity = (projectId: string) =>
  and(
    eq(taskTable.projectId, projectId),
    isNull(taskTable.deletedAt),
    isNull(taskTable.archivedAt),
    // Requests nobody accepted yet are listed apart.
    sql`not ${inTriageColumnSql}`,
    // A subtask is work on a deal, not a deal, unless someone made it one.
    or(
      sql`${salesOpportunityTable.taskId} is not null`,
      sql`not exists (select 1 from ${taskRelationTable} where ${taskRelationTable.targetTaskId} = ${taskTable.id} and ${taskRelationTable.relationType} = 'subtask')`,
    ),
  );

const selection = {
  taskId: taskTable.id,
  title: taskTable.title,
  number: taskTable.number,
  projectId: taskTable.projectId,
  slug: projectTable.slug,
  position: taskTable.position,
  createdAt: taskTable.createdAt,
  stage: taskTable.status,
  stageName: columnTable.name,
  outcome: outcomeSql,
  value: salesOpportunityTable.value,
  currency: salesOpportunityTable.currency,
  expectedCloseOn: salesOpportunityTable.expectedCloseOn,
  closedAt: salesOpportunityTable.closedAt,
  lostNote: salesOpportunityTable.lostNote,
  customerId: customerTable.id,
  customerNumber: customerTable.number,
  customerName: customerTable.name,
  contactId: customerContactTable.id,
  contactName: customerContactTable.name,
  reasonId: salesReasonTable.id,
  reasonName: salesReasonTable.name,
  ownerId: userTable.id,
  ownerName: userTable.name,
  ownerImage: userTable.image,
};

const opportunities = () =>
  db
    .select(selection)
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, taskColumnJoin)
    .leftJoin(
      salesOpportunityTable,
      eq(salesOpportunityTable.taskId, taskTable.id),
    )
    .leftJoin(
      customerTable,
      eq(customerTable.id, salesOpportunityTable.customerId),
    )
    .leftJoin(
      customerContactTable,
      eq(customerContactTable.id, salesOpportunityTable.contactId),
    )
    .leftJoin(
      salesReasonTable,
      eq(salesReasonTable.id, salesOpportunityTable.lostReasonId),
    )
    .leftJoin(userTable, eq(userTable.id, taskTable.userId))
    .$dynamic();
type Row = Awaited<ReturnType<typeof opportunities>>[number];

/** Quotes made for these deals, the newest first, without replaced ones. */
async function quotesOf(taskIds: readonly string[]) {
  const byTask = new Map<
    string,
    { id: string; number: string; revision: number; status: string }[]
  >();
  if (taskIds.length === 0) return byTask;
  const rows = await db
    .select({
      taskId: salesQuoteTable.opportunityTaskId,
      id: salesQuoteTable.id,
      number: salesQuoteTable.number,
      revision: salesQuoteTable.revision,
      status: salesQuoteTable.status,
    })
    .from(salesQuoteTable)
    .where(
      and(
        inArray(salesQuoteTable.opportunityTaskId, [...taskIds]),
        sql`${salesQuoteTable.status} <> 'replaced'`,
      ),
    )
    .orderBy(desc(salesQuoteTable.createdAt), desc(salesQuoteTable.id));
  for (const { taskId, ...quote } of rows) {
    if (!taskId) continue;
    byTask.set(taskId, [...(byTask.get(taskId) ?? []), quote]);
  }
  return byTask;
}

const person = (row: Row) =>
  row.ownerId
    ? { id: row.ownerId, name: row.ownerName ?? "", image: row.ownerImage }
    : null;

async function shape(rows: readonly Row[], seesPrices: boolean) {
  const quotes = await quotesOf(rows.map((row) => row.taskId));
  return rows.map((row) => ({
    taskId: row.taskId,
    key: formatTaskKey(row.slug, row.number),
    title: row.title,
    projectId: row.projectId,
    stage: row.stage,
    stageName: row.stageName,
    outcome: row.outcome,
    customer: row.customerId
      ? {
          id: row.customerId,
          number: row.customerNumber ?? "",
          name: row.customerName ?? "",
        }
      : null,
    contact: row.contactId
      ? { id: row.contactId, name: row.contactName ?? "" }
      : null,
    value: seesPrices && row.value !== null ? roundDecimal(row.value) : null,
    valueHidden: !seesPrices,
    currency: row.currency,
    expectedCloseOn: row.expectedCloseOn,
    closedAt: row.outcome === "open" ? null : row.closedAt,
    lostReason:
      row.outcome === "lost" && row.reasonId
        ? { id: row.reasonId, name: row.reasonName ?? "" }
        : null,
    lostNote: row.outcome === "lost" ? row.lostNote : null,
    owner: person(row),
    quotes: quotes.get(row.taskId) ?? [],
    createdAt: row.createdAt,
  }));
}

type Opportunity = Awaited<ReturnType<typeof shape>>[number];

/** Value per currency: amounts in different ones are never added up. */
function totalsOf(rows: readonly Opportunity[]) {
  const totals = new Map<string, string>();
  for (const { value, currency } of rows) {
    if (value === null || !currency) continue;
    totals.set(currency, addDecimal(totals.get(currency) ?? "0", value));
  }
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, value]) => ({ currency, value }));
}

export type PipelineQuery = {
  q?: string;
  outcome?: OpportunityOutcome | "all";
  customerId?: string;
};

/** The stages with their deals, or why there is nothing to show. */
export async function pipelineBoard(reader: Reader, query: PipelineQuery) {
  const { workspaceId, seesPrices } = reader;
  const { project, hidden } = await pipelineProject(
    workspaceId,
    reader.hiddenProjectIds,
  );
  if (!project) {
    return {
      project: null,
      projectHidden: hidden,
      stages: [],
      opportunities: [],
      total: 0,
    };
  }
  const text = query.q?.trim();
  const pattern = text ? `%${escapeLikePattern(text)}%` : null;
  const outcome = query.outcome ?? "open";
  const where = and(
    isOpportunity(project.id),
    outcome === "all" ? undefined : sql`${outcomeSql} = ${outcome}`,
    query.customerId
      ? eq(salesOpportunityTable.customerId, query.customerId)
      : undefined,
    pattern
      ? sql`(${taskTable.title} ilike ${pattern} or ${customerTable.name} ilike ${pattern} or (${projectTable.slug} || '-' || ${taskTable.number}) ilike ${pattern})`
      : undefined,
  );
  const [rows, [total], columns] = await Promise.all([
    opportunities()
      .where(where)
      .orderBy(asc(taskTable.position), desc(taskTable.createdAt))
      .limit(MAX_OPPORTUNITIES),
    db
      .select({ value: count() })
      .from(taskTable)
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(columnTable, taskColumnJoin)
      .leftJoin(
        salesOpportunityTable,
        eq(salesOpportunityTable.taskId, taskTable.id),
      )
      .leftJoin(
        customerTable,
        eq(customerTable.id, salesOpportunityTable.customerId),
      )
      .where(where),
    db
      .select({
        slug: columnTable.slug,
        name: columnTable.name,
        group: columnTable.group,
      })
      .from(columnTable)
      .where(
        and(
          eq(columnTable.projectId, project.id),
          sql`${columnTable.group} <> 'triage'`,
        ),
      )
      .orderBy(asc(columnTable.position)),
  ]);
  const shaped = await shape(rows, seesPrices);
  return {
    project,
    projectHidden: false,
    stages: columns.map((column) => {
      const own = shaped.filter((row) => row.stage === column.slug);
      return {
        ...column,
        outcome: outcomeOf(column.group),
        count: own.length,
        totals: seesPrices ? totalsOf(own) : null,
      };
    }),
    opportunities: shaped,
    total: total?.value ?? 0,
  };
}

/** One deal, while it is in the pipeline project or was filled in as one. */
export async function opportunityDetail(reader: Reader, taskId: string) {
  const { workspaceId, hiddenProjectIds } = reader;
  const { pipelineProjectId } = await salesSettings(db, workspaceId);
  const [row] = await opportunities()
    .where(
      and(
        eq(taskTable.id, taskId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
        isNull(taskTable.deletedAt),
        sql`not ${inTriageColumnSql}`,
        pipelineProjectId
          ? or(
              eq(taskTable.projectId, pipelineProjectId),
              sql`${salesOpportunityTable.taskId} is not null`,
            )
          : sql`${salesOpportunityTable.taskId} is not null`,
      ),
    )
    .limit(1);
  if (!row || hiddenProjectIds.includes(row.projectId)) {
    throw new HTTPException(404, { message: OPPORTUNITY_NOT_FOUND });
  }
  const [shaped] = await shape([row], reader.seesPrices);
  if (!shaped) throw new HTTPException(404, { message: OPPORTUNITY_NOT_FOUND });
  return shaped;
}

export type OpportunityInput = {
  customerId?: string | null;
  contactId?: string | null;
  value?: string | null;
  currency?: string;
  /** YYYY-MM-DD. */
  expectedCloseOn?: string | null;
};

function cleanValue(raw: string | null): string | null {
  const text = raw?.trim();
  if (!text) return null;
  if (
    !isDecimalString(text) ||
    decimalPlaces(text) > 6 ||
    compareDecimal(text, "0") < 0 ||
    compareDecimal(text, "1000000000000") >= 0
  ) {
    bad("value: a number, 0 or more");
  }
  return roundDecimal(text);
}

function cleanCurrency(raw: string | undefined): string | undefined {
  const code = raw?.trim().toUpperCase();
  if (!code) return undefined;
  if (!isKnownCurrency(code)) bad("currency: not a currency code");
  return code;
}

/** Writes what is known about the deal; the first time makes the row. */
export async function writeOpportunity(
  tx: Transaction,
  input: {
    workspaceId: string;
    taskId: string;
    userId: string;
    facts: OpportunityInput;
    /** The state of a row made now; a known one keeps its own. */
    outcome?: OpportunityOutcome;
  },
) {
  const { workspaceId, taskId, userId, facts } = input;
  const [known] = await tx
    .select()
    .from(salesOpportunityTable)
    .where(eq(salesOpportunityTable.taskId, taskId))
    .for("update");
  const customerId =
    facts.customerId === undefined
      ? (known?.customerId ?? null)
      : facts.customerId;
  let customer: CustomerRow | null = null;
  if (customerId) {
    customer = await loadCustomer(tx, workspaceId, customerId);
    if (customerId !== known?.customerId) {
      assertPreflight(
        customerProblems(customer, "draft").filter(
          (problem) => problem.severity === "block",
        ),
      );
    }
  }
  const changedCustomer = customerId !== (known?.customerId ?? null);
  const contactId =
    facts.contactId === undefined
      ? // Another customer: the old contact has nothing to do with it.
        changedCustomer
        ? null
        : (known?.contactId ?? null)
      : facts.contactId;
  if (contactId) {
    if (!customer) bad("contactId: choose the customer first");
    await assertCustomerParts(tx, customer, { contactId });
  }
  const values = {
    customerId,
    contactId,
    currency:
      cleanCurrency(facts.currency) ??
      known?.currency ??
      customer?.currency ??
      (await loadCompanyProfile(tx, workspaceId)).currency,
    ...(facts.value === undefined ? {} : { value: cleanValue(facts.value) }),
    ...(facts.expectedCloseOn === undefined
      ? {}
      : { expectedCloseOn: facts.expectedCloseOn }),
  };
  const outcome = input.outcome ?? "open";
  await tx
    .insert(salesOpportunityTable)
    .values({
      ...values,
      taskId,
      workspaceId,
      outcome,
      closedAt: outcome === "open" ? null : new Date(),
      createdBy: userId,
    })
    .onConflictDoUpdate({
      target: salesOpportunityTable.taskId,
      set: { ...values, updatedAt: new Date() },
    });
}

const changed = (workspaceId: string, taskId: string, projectId: string) =>
  publishSalesChange({
    workspaceId,
    recordType: SALES_OPPORTUNITY_RECORD_TYPE,
    recordId: taskId,
    projectId,
  });

export type NewOpportunity = OpportunityInput & {
  title: string;
  description?: string | null;
  /** The column's slug; the first one when left out. */
  stage?: string;
  ownerId?: string | null;
  idempotencyKey?: string | null;
};

/** A deal from the Pipeline tab: a task in the first stage, with its facts. */
export async function createOpportunity(
  c: Context,
  input: { workspaceId: string; userId: string; hidden: readonly string[] },
  body: NewOpportunity,
): Promise<string> {
  const { workspaceId, userId } = input;
  const project = await writablePipeline(c, workspaceId, input.hidden, {
    task: ["create"],
  });
  const columns = await landingColumns(db, project.id);
  const stage = body.stage
    ? columns.find((column) => column.slug === body.stage)
    : entryColumn(columns.filter(openToNewTasks));
  if (body.stage && !stage) bad("stage: not a column of the pipeline project");
  if (stage && !openToNewTasks(stage)) {
    bad("stage: a deal gets there through an approval");
  }
  const prepared = await prepareTaskCreate({
    projectId: project.id,
    currentUserId: userId,
    assigneeIds: body.ownerId ? [body.ownerId] : [],
    title: requiredLine(body.title, "title", 500),
    description: cleanNotes(body.description, "description", 20_000) ?? "",
    status: stage?.slug ?? PLANNED_STATUS,
  });
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "sales.opportunity_create",
      recordType: "task",
      // There is no task to lock yet; the key makes a retry safe.
      recordId: "new",
      idempotencyKey: body.idempotencyKey,
      lock: async () => true,
    },
    async (_, context) => {
      const task = await insertTaskInTransaction(context.tx, prepared);
      await writeOpportunity(context.tx, {
        workspaceId,
        taskId: task.id,
        userId,
        facts: body,
        outcome: stage ? outcomeOf(stage.group) : "open",
      });
      context.afterCommit(() =>
        publishTaskCreated(task, prepared, { source: "sales_opportunity" }),
      );
      context.afterCommit(() => changed(workspaceId, task.id, project.id));
      return { id: task.id };
    },
  );
  return result.id;
}

/** Changes the customer, value or expected close of a deal. */
export async function saveOpportunity(
  c: Context,
  reader: Reader & { userId: string },
  taskId: string,
  facts: OpportunityInput,
) {
  const { workspaceId, userId } = reader;
  const deal = await opportunityDetail(reader, taskId);
  await assertProjectPermission(
    c,
    deal.projectId,
    { task: ["update"] },
    {
      notFound: OPPORTUNITY_NOT_FOUND,
      forbidden: "You can't change tasks in this project",
    },
  );
  await db.transaction((tx) =>
    writeOpportunity(tx, {
      workspaceId,
      taskId,
      userId,
      facts,
      outcome: deal.outcome,
    }),
  );
  await changed(workspaceId, taskId, deal.projectId);
}

/**
 * Wins, loses or reopens a deal: its task moves to the first column of that
 * kind (when there is one), and a lost one keeps the reason.
 */
export async function decideOpportunity(
  c: Context,
  reader: Reader & { userId: string },
  taskId: string,
  input: {
    outcome: OpportunityOutcome;
    lostReasonId?: string | null;
    lostNote?: string | null;
  },
) {
  const { workspaceId, userId } = reader;
  const { outcome } = input;
  const deal = await opportunityDetail(reader, taskId);
  await assertProjectPermission(
    c,
    deal.projectId,
    { task: ["update"] },
    {
      notFound: OPPORTUNITY_NOT_FOUND,
      forbidden: "You can't change tasks in this project",
    },
  );
  const lost = outcome === "lost";
  if (!lost && (input.lostReasonId || input.lostNote)) {
    bad("lostReasonId: only for a lost opportunity");
  }
  if (input.lostReasonId) {
    await assertSalesReason(db, workspaceId, "lost", input.lostReasonId);
  }
  const note = lost ? cleanNotes(input.lostNote, "lostNote", 2_000) : null;
  if (deal.outcome !== outcome) {
    const columns = await landingColumns(db, deal.projectId);
    const fitting = columns.filter(
      (column) => outcomeOf(column.group) === outcome,
    );
    const target = outcome === "open" ? entryColumn(fitting) : fitting[0];
    // Columns that ask for an approval refuse here, before anything is kept.
    if (target) {
      await updateTaskStatus({
        id: taskId,
        status: target.slug,
        currentUserId: userId,
      });
    }
  }
  const event = await db.transaction(async (tx) => {
    await writeOpportunity(tx, {
      workspaceId,
      taskId,
      userId,
      facts: {},
      outcome: deal.outcome,
    });
    const moved = await setOutcome(tx, taskId, outcome);
    await tx
      .update(salesOpportunityTable)
      .set({
        lostReasonId: lost ? (input.lostReasonId ?? null) : null,
        lostNote: note,
      })
      .where(eq(salesOpportunityTable.taskId, taskId));
    return moved;
  });
  if (event) {
    await publishOutcome({ ...event, projectId: deal.projectId, userId });
  }
  await changed(workspaceId, taskId, deal.projectId);
}

/** Records the outcome; null when it was that already. */
async function setOutcome(
  tx: Transaction,
  taskId: string,
  to: OpportunityOutcome,
): Promise<Pick<
  OpportunityEvent,
  "workspaceId" | "taskId" | "from" | "to" | "customerId"
> | null> {
  const [known] = await tx
    .select()
    .from(salesOpportunityTable)
    .where(eq(salesOpportunityTable.taskId, taskId))
    .for("update");
  if (!known || known.outcome === to) return null;
  await tx
    .update(salesOpportunityTable)
    .set({
      outcome: to,
      closedAt: to === "open" ? null : new Date(),
      ...(to === "lost" ? {} : { lostReasonId: null, lostNote: null }),
      updatedAt: new Date(),
    })
    .where(eq(salesOpportunityTable.taskId, taskId));
  return {
    workspaceId: known.workspaceId,
    taskId,
    from: known.outcome,
    to,
    customerId: known.customerId,
  };
}

const publishOutcome = (event: OpportunityEvent) =>
  publishEvent(OPPORTUNITY_EVENT, event);

/**
 * A task of the pipeline moved: the board, the API, MCP and automations all
 * win or lose a deal that way. Every other task costs one indexed lookup.
 */
export async function syncOpportunities(
  taskIds: readonly string[],
  userId: string | null,
) {
  if (taskIds.length === 0) return;
  const rows = await db
    .select({
      taskId: taskTable.id,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
      group: taskGroupSql,
      known: salesOpportunityTable.outcome,
      triage: inTriageColumnSql,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(
      salesSettingsTable,
      eq(salesSettingsTable.pipelineProjectId, taskTable.projectId),
    )
    .leftJoin(columnTable, taskColumnJoin)
    .leftJoin(
      salesOpportunityTable,
      eq(salesOpportunityTable.taskId, taskTable.id),
    )
    .where(inArray(taskTable.id, [...taskIds]));
  for (const row of rows) {
    if (row.triage) continue;
    const to = outcomeOf(row.group);
    if ((row.known ?? "open") !== to) {
      const event = await db.transaction(async (tx) => {
        if (row.known === null) {
          await tx
            .insert(salesOpportunityTable)
            .values({
              taskId: row.taskId,
              workspaceId: row.workspaceId,
              currency: (await loadCompanyProfile(tx, row.workspaceId))
                .currency,
              createdBy: userId,
            })
            .onConflictDoNothing();
        }
        return setOutcome(tx, row.taskId, to);
      });
      if (event) {
        await publishOutcome({ ...event, projectId: row.projectId, userId });
      }
    }
    await changed(row.workspaceId, row.taskId, row.projectId);
  }
}

// --- requests ----------------------------------------------------------------

/** The customer whose own or contact's address is this one. */
export async function customerByEmail(
  executor: Executor,
  workspaceId: string,
  email: string | null | undefined,
) {
  const address = email?.trim().toLowerCase();
  if (!address) return null;
  const [contact] = await executor
    .select({
      id: customerTable.id,
      number: customerTable.number,
      name: customerTable.name,
      contactId: customerContactTable.id,
    })
    .from(customerContactTable)
    .innerJoin(
      customerTable,
      eq(customerTable.id, customerContactTable.customerId),
    )
    .where(
      and(
        eq(customerContactTable.workspaceId, workspaceId),
        sql`lower(${customerContactTable.email}) = ${address}`,
      ),
    )
    .orderBy(sql`${customerTable.status} = 'inactive'`, customerTable.createdAt)
    .limit(1);
  if (contact) return contact;
  const [customer] = await executor
    .select({
      id: customerTable.id,
      number: customerTable.number,
      name: customerTable.name,
    })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.workspaceId, workspaceId),
        sql`lower(${customerTable.email}) = ${address}`,
      ),
    )
    .orderBy(sql`${customerTable.status} = 'inactive'`, customerTable.createdAt)
    .limit(1);
  return customer ? { ...customer, contactId: null } : null;
}

const MAX_REQUESTS = 100;

/** Requests waiting in the pipeline project's Intake, oldest first. */
export async function pipelineRequests(reader: Reader) {
  const { workspaceId } = reader;
  const { project } = await pipelineProject(
    workspaceId,
    reader.hiddenProjectIds,
  );
  if (!project) return { requests: [], formPath: null };
  const rows = await db
    .select({
      itemId: intakeItemTable.id,
      taskId: taskTable.id,
      number: taskTable.number,
      title: taskTable.title,
      source: intakeItemTable.source,
      createdAt: intakeItemTable.createdAt,
      // Only people who wrote from outside: a colleague who typed the
      // request in is not the customer.
      email: sql<
        string | null
      >`coalesce(${intakeItemTable.submitterEmail}, ${intakeItemTable.reporterEmail})`,
      name: intakeItemTable.submitterName,
    })
    .from(intakeItemTable)
    .innerJoin(taskTable, eq(taskTable.id, intakeItemTable.taskId))
    .where(
      and(
        eq(intakeItemTable.projectId, project.id),
        isNull(taskTable.deletedAt),
        inArray(effectiveStatusSql, [...OPEN_INTAKE_STATUSES]),
      ),
    )
    .orderBy(asc(intakeItemTable.createdAt))
    .limit(MAX_REQUESTS);
  const requests = [];
  for (const row of rows) {
    const match = await customerByEmail(db, workspaceId, row.email);
    requests.push({
      taskId: row.taskId,
      key: formatTaskKey(project.slug, row.number),
      title: row.title,
      projectId: project.id,
      source: (INTAKE_SOURCES as readonly string[]).includes(row.source)
        ? (row.source as IntakeSource)
        : "in_app",
      createdAt: row.createdAt,
      from: { name: row.name, email: row.email },
      customer: match
        ? { id: match.id, number: match.number, name: match.name }
        : null,
    });
  }
  const [form] = await db
    .select({ token: intakeFormTable.token })
    .from(intakeFormTable)
    .innerJoin(projectTable, eq(projectTable.id, intakeFormTable.projectId))
    .where(
      and(
        eq(intakeFormTable.projectId, project.id),
        eq(intakeFormTable.enabled, true),
        eq(projectTable.intakeEnabled, true),
      ),
    )
    .limit(1);
  return {
    requests,
    formPath: form ? `/request-form/${form.token}` : null,
  };
}
