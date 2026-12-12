import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemTable,
  type MachineTimeStatus,
  machineTimeTable,
  projectTable,
  taskTable,
  timeEntryTable,
  userTable,
  type WorkOrderStatus,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { isProductionAppOn } from "../production/platform";
import { visibleOrder } from "../production-floor/cards";
import {
  recordMachineRun,
  removeMachineRun,
} from "../production-floor/machine-run";
import { escapeLikePattern } from "../search/like-pattern";
import { type PostingContext, withSafePosting } from "../utils/posting";
import { OPERATION_NOT_FOUND } from "../work-order/service";
import { appDisabledError } from "../workspace-app/gate";
import { MACHINE_EVENTS, type MachineTimeEvent } from "./types";

// Running time no operation could take. Someone gives it to one, which
// records it like any machine time, or says why it was no work.

const MAX_ROWS = 200;
const MAX_OPERATIONS = 20;
const TIME_NOT_FOUND = "Running time not found in this workspace";
const ALREADY_DECIDED =
  "Someone already decided about this running time. Reload the list.";

type Reader = { workspaceId: string; hiddenProjectIds: readonly string[] };
type MachineTimeRow = typeof machineTimeTable.$inferSelect;

/** Orders that still take time; machine-run.ts refuses the others. */
const TAKES_TIME: WorkOrderStatus[] = [
  "released",
  "in_progress",
  "paused",
  "completed",
];

export async function countOpenTime(workspaceId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(machineTimeTable)
    .where(
      and(
        eq(machineTimeTable.workspaceId, workspaceId),
        eq(machineTimeTable.status, "open"),
      ),
    );
  return row?.value ?? 0;
}

export async function listMachineTime(
  reader: Reader,
  filter: { status: "open" | "decided"; workCenterId?: string },
) {
  const where = and(
    eq(machineTimeTable.workspaceId, reader.workspaceId),
    filter.status === "open"
      ? eq(machineTimeTable.status, "open")
      : ne(machineTimeTable.status, "open"),
    filter.workCenterId
      ? eq(machineTimeTable.workCenterId, filter.workCenterId)
      : undefined,
  );
  const [rows, [total]] = await Promise.all([
    db
      .select({
        time: machineTimeTable,
        workCenter: { id: workCenterTable.id, name: workCenterTable.name },
        operation: {
          id: workOrderOperationTable.id,
          name: workOrderOperationTable.name,
        },
        order: { id: workOrderTable.id, number: workOrderTable.number },
        projectId: taskTable.projectId,
        decidedBy: { id: userTable.id, name: userTable.name },
      })
      .from(machineTimeTable)
      .innerJoin(
        workCenterTable,
        eq(workCenterTable.id, machineTimeTable.workCenterId),
      )
      .leftJoin(
        workOrderOperationTable,
        eq(workOrderOperationTable.id, machineTimeTable.operationId),
      )
      .leftJoin(
        workOrderTable,
        eq(workOrderTable.id, workOrderOperationTable.workOrderId),
      )
      .leftJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .leftJoin(userTable, eq(userTable.id, machineTimeTable.decidedBy))
      .where(where)
      .orderBy(
        filter.status === "open"
          ? desc(machineTimeTable.startedAt)
          : sql`${machineTimeTable.decidedAt} desc nulls last`,
        asc(machineTimeTable.id),
      )
      .limit(MAX_ROWS),
    db.select({ value: count() }).from(machineTimeTable).where(where),
  ]);
  return {
    items: rows.map(({ time, workCenter, operation, order, ...row }) => {
      const visible =
        !!row.projectId && !reader.hiddenProjectIds.includes(row.projectId);
      return {
        id: time.id,
        workCenter,
        startedAt: time.startedAt,
        endedAt: time.endedAt,
        status: time.status,
        operation:
          visible && operation && order ? { ...operation, order } : null,
        note: time.note,
        decidedBy: row.decidedBy,
        decidedAt: time.decidedAt,
      };
    }),
    total: total?.value ?? 0,
  };
}

async function readTime(workspaceId: string, id: string) {
  const [row] = await db
    .select()
    .from(machineTimeTable)
    .where(
      and(
        eq(machineTimeTable.id, id),
        eq(machineTimeTable.workspaceId, workspaceId),
      ),
    );
  if (!row) throw new HTTPException(404, { message: TIME_NOT_FOUND });
  return row;
}

/**
 * The operations running time may belong to: first those someone worked on
 * just then, then the others of the work center. A search looks at every
 * order that still takes time.
 */
export async function operationsForTime(
  reader: Reader,
  id: string,
  q: string | undefined,
) {
  const time = await readTime(reader.workspaceId, id);
  if (!(await isProductionAppOn(reader.workspaceId))) return { operations: [] };
  const workedThen = exists(
    db
      .select({ one: sql`1` })
      .from(timeEntryTable)
      .where(
        and(
          eq(timeEntryTable.operationId, workOrderOperationTable.id),
          lte(timeEntryTable.startTime, time.endedAt),
          or(
            isNull(timeEntryTable.endTime),
            gte(timeEntryTable.endTime, time.startedAt),
          ),
        ),
      ),
  );
  const here = eq(workOrderOperationTable.workCenterId, time.workCenterId);
  const pattern = q?.trim() ? `%${escapeLikePattern(q.trim())}%` : null;
  const rows = await db
    .select({
      id: workOrderOperationTable.id,
      name: workOrderOperationTable.name,
      status: workOrderOperationTable.status,
      order: { id: workOrderTable.id, number: workOrderTable.number },
      item: { number: itemTable.number, name: itemTable.name },
      workCenterName: workCenterTable.name,
      workedThen: sql<boolean>`${workedThen}`,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, workOrderOperationTable.workCenterId),
    )
    .where(
      and(
        visibleOrder(reader),
        inArray(workOrderTable.status, TAKES_TIME),
        ne(workOrderOperationTable.status, "cancelled"),
        pattern
          ? or(
              ilike(workOrderTable.number, pattern),
              ilike(workOrderOperationTable.name, pattern),
              ilike(itemTable.number, pattern),
              ilike(itemTable.name, pattern),
            )
          : here,
      ),
    )
    .orderBy(
      sql`${here} desc nulls last`,
      sql`${workedThen} desc`,
      sql`case ${workOrderOperationTable.status} when 'in_progress' then 0 when 'paused' then 1 when 'ready' then 2 when 'done' then 3 else 4 end`,
      desc(workOrderTable.createdAt),
      asc(workOrderOperationTable.position),
    )
    .limit(MAX_OPERATIONS);
  return { operations: rows };
}

type Call = { workspaceId: string; userId: string };

async function decide<Result>(
  call: Call,
  scope: string,
  id: string,
  run: (time: MachineTimeRow, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      ...call,
      scope: `machine_time.${scope}`,
      recordType: "machine_time",
      recordId: id,
      lock: async (tx) => {
        const [time] = await tx
          .select()
          .from(machineTimeTable)
          .where(
            and(
              eq(machineTimeTable.id, id),
              eq(machineTimeTable.workspaceId, call.workspaceId),
            ),
          )
          .for("update");
        return time;
      },
      notFoundMessage: TIME_NOT_FOUND,
    },
    run,
  );
  return result;
}

async function write(
  context: PostingContext,
  time: MachineTimeRow,
  userId: string,
  status: MachineTimeStatus,
  values: Partial<
    Pick<MachineTimeRow, "operationId" | "timeEntryId" | "note">
  > = {},
) {
  await context.tx
    .update(machineTimeTable)
    .set({
      status,
      operationId: null,
      timeEntryId: null,
      note: null,
      ...values,
      decidedBy: status === "open" ? null : userId,
      decidedAt: status === "open" ? null : new Date(),
    })
    .where(eq(machineTimeTable.id, time.id));
  const event: MachineTimeEvent = {
    workspaceId: time.workspaceId,
    machineTimeId: time.id,
    workCenterId: time.workCenterId,
    status,
    userId,
  };
  context.afterCommit(() => publishEvent(MACHINE_EVENTS.timeDecided, event));
}

function assertOpen({ status }: MachineTimeRow) {
  if (status !== "open") {
    throw new HTTPException(409, { message: ALREADY_DECIDED });
  }
}

/** Books the running time on an operation the caller can see. */
export async function assignMachineTime(
  call: Call & Reader,
  id: string,
  operationId: string,
) {
  if (!(await isProductionAppOn(call.workspaceId))) {
    throw appDisabledError("production");
  }
  const [seen] = await db
    .select({ id: workOrderOperationTable.id })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(eq(workOrderOperationTable.id, operationId), visibleOrder(call)),
    );
  if (!seen) throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  const { workspaceId, userId } = call;
  await decide({ workspaceId, userId }, "assign", id, async (time, context) => {
    assertOpen(time);
    const { timeEntryId } = await recordMachineRun(context, {
      workspaceId,
      operationId,
      workCenterId: time.workCenterId,
      from: time.startedAt,
      to: time.endedAt,
      userId,
    });
    await write(context, time, userId, "assigned", {
      operationId,
      timeEntryId,
    });
  });
}

/** Running time that was no work, with the reason: a warm-up, a test. */
export async function dismissMachineTime(
  call: Call,
  id: string,
  reason: string,
) {
  await decide(call, "dismiss", id, async (time, context) => {
    assertOpen(time);
    await write(context, time, call.userId, "dismissed", { note: reason });
  });
}

/** Takes a decision back; time that was booked leaves its operation. */
export async function reopenMachineTime(call: Call & Reader, id: string) {
  const { workspaceId, userId } = call;
  await decide({ workspaceId, userId }, "reopen", id, async (time, context) => {
    if (time.status !== "assigned" && time.status !== "dismissed") {
      throw new HTTPException(409, { message: ALREADY_DECIDED });
    }
    if (time.operationId) {
      const [place] = await context.tx
        .select({ projectId: taskTable.projectId })
        .from(workOrderOperationTable)
        .innerJoin(
          workOrderTable,
          eq(workOrderTable.id, workOrderOperationTable.workOrderId),
        )
        .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
        .where(eq(workOrderOperationTable.id, time.operationId));
      if (place && call.hiddenProjectIds.includes(place.projectId)) {
        throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
      }
    }
    if (time.timeEntryId) {
      await removeMachineRun(context, {
        workspaceId,
        timeEntryId: time.timeEntryId,
        userId,
      });
    }
    await write(context, time, userId, "open");
  });
}
