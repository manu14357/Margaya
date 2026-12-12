import { and, desc, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import db from "../database";
import {
  scheduleOperationTable,
  scheduleOrderTable,
  scheduleRunTable,
  siteTable,
  staffingAssignmentTable,
  workCenterTable,
} from "../database/schema";
import {
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  responseTimestamp,
  z,
} from "../openapi";
import {
  type FloorReader,
  floorQueue,
  floorWorkCenters,
} from "../production-floor/cards";
import { floorCardSchema } from "../production-floor/response";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { getWorkspaceTimezone, todayInTimezone } from "../utils/timezone";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireScheduleApp } from "./platform";

// The schedule as the floor reads it: what runs at each work center and when
// the next operations should start. Nothing is steered here; people plan in
// the office. Shared devices and walls read the same answer.

const MAX_NEXT = 20;

const plannedCardSchema = floorCardSchema
  .extend({
    plannedStart: nullableResponseTimestamp.openapi({
      description: "When the plan starts it; null: not planned.",
    }),
    plannedEnd: nullableResponseTimestamp,
    plannedLate: z.boolean().openapi({
      description: "Its order is projected to finish after its due date.",
    }),
  })
  .openapi("FloorPlannedCard");

export const floorScheduleSchema = z
  .object({
    now: responseTimestamp,
    plannedAt: nullableResponseTimestamp.openapi({
      description: "When the plan was made; null: there is none yet.",
    }),
    stationId: z.string().nullable().openapi({
      description: "The work center the caller is put on today, if any.",
    }),
    workCenters: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        site: z.object({ id: z.string(), name: z.string() }).nullable(),
        timeZone: z.string(),
        down: z.boolean(),
        maintained: z.boolean(),
        running: z.array(plannedCardSchema),
        next: z.array(plannedCardSchema).openapi({
          description: `The next ${MAX_NEXT} at most, in the order of the plan.`,
        }),
        waitingCount: z.number().int(),
      }),
    ),
  })
  .openapi("FloorSchedule");

type Card = Awaited<ReturnType<typeof floorQueue>>["cards"][number];
type PlannedCard = Card & {
  plannedStart: Date | null;
  plannedEnd: Date | null;
  plannedLate: boolean;
};

/** Planned work by its start, then the rest in the order of the queue. */
const byStart = (a: PlannedCard, b: PlannedCard) =>
  (a.plannedStart?.getTime() ?? Number.POSITIVE_INFINITY) -
    (b.plannedStart?.getTime() ?? Number.POSITIVE_INFINITY) || 0;

async function plannedTimes(operationIds: readonly string[]) {
  if (operationIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: scheduleOperationTable.operationId,
      workCenterId: scheduleOperationTable.workCenterId,
      start: scheduleOperationTable.projectedStartAt,
      end: scheduleOperationTable.projectedEndAt,
      lateSince: scheduleOrderTable.lateSince,
    })
    .from(scheduleOperationTable)
    .leftJoin(
      scheduleOrderTable,
      eq(scheduleOrderTable.workOrderId, scheduleOperationTable.workOrderId),
    )
    .where(inArray(scheduleOperationTable.operationId, [...operationIds]));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Where the person is put today, the first place when there are several. */
async function stationToday(reader: FloorReader, today: string) {
  const [row] = await db
    .select({ id: staffingAssignmentTable.workCenterId })
    .from(staffingAssignmentTable)
    .where(
      and(
        eq(staffingAssignmentTable.workspaceId, reader.workspaceId),
        eq(staffingAssignmentTable.userId, reader.userId),
        eq(staffingAssignmentTable.day, today),
      ),
    )
    .orderBy(staffingAssignmentTable.createdAt, staffingAssignmentTable.id)
    .limit(1);
  return row?.id ?? null;
}

export async function floorSchedule(reader: FloorReader, now = new Date()) {
  const workspaceZone = await getWorkspaceTimezone(reader.workspaceId);
  const [{ cards }, { workCenters }, zones, stationId, [run]] =
    await Promise.all([
      floorQueue(reader, {}),
      floorWorkCenters(reader),
      db
        .select({ id: workCenterTable.id, timeZone: siteTable.timezone })
        .from(workCenterTable)
        .innerJoin(siteTable, eq(siteTable.id, workCenterTable.siteId))
        .where(eq(workCenterTable.workspaceId, reader.workspaceId)),
      stationToday(reader, todayInTimezone(workspaceZone, now)),
      db
        .select({ finishedAt: scheduleRunTable.finishedAt })
        .from(scheduleRunTable)
        .where(
          and(
            eq(scheduleRunTable.workspaceId, reader.workspaceId),
            eq(scheduleRunTable.outcome, "done"),
          ),
        )
        .orderBy(desc(scheduleRunTable.finishedAt))
        .limit(1),
    ]);
  const times = await plannedTimes(cards.map(({ id }) => id));
  const zoneOf = new Map(zones.map((row) => [row.id, row.timeZone]));
  const at = new Map<string, PlannedCard[]>();
  for (const card of cards) {
    const plan = times.get(card.id);
    // The plan names a work center for work that has none of its own.
    const centerId = card.workCenter?.id ?? plan?.workCenterId;
    if (!centerId) continue;
    const list = at.get(centerId) ?? [];
    list.push({
      ...card,
      plannedStart: plan?.start ?? null,
      plannedEnd: plan?.end ?? null,
      plannedLate: Boolean(plan?.lateSince),
    });
    at.set(centerId, list);
  }
  return {
    now,
    plannedAt: run?.finishedAt ?? null,
    stationId,
    workCenters: workCenters.map(({ id, name, site, down, maintained }) => {
      const here = at.get(id) ?? [];
      const next = here.filter(({ status }) => status !== "in_progress");
      return {
        id,
        name,
        site,
        timeZone: zoneOf.get(id) ?? workspaceZone,
        down,
        maintained,
        running: here.filter(({ status }) => status === "in_progress"),
        next: next.sort(byStart).slice(0, MAX_NEXT),
        waitingCount: next.length,
      };
    }),
  };
}

export const floorRoute = createRoute({
  method: "get",
  operationId: "getFloorSchedule",
  path: "/{workspaceId}/floor",
  tags: ["Scheduling"],
  summary: "Get the floor's schedule",
  description:
    "What runs at each active work center now and what the plan starts next, for screens on the floor. Read only. Orders in projects the caller can't see are left out. Needs schedule:read and work_order:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ schedule: ["read"], work_order: ["read"] }),
    requireScheduleApp(),
  ],
  request: { params: z.object({ workspaceId: z.string() }) },
  responses: {
    200: jsonResponse("The schedule of each work center", floorScheduleSchema),
    403: errorResponse(
      "Missing schedule:read or work_order:read, or the Scheduling app is off in this workspace",
    ),
  },
});

export async function readFloor(c: Context) {
  return c.json(
    await floorSchedule({
      workspaceId: c.req.param("workspaceId") as string,
      userId: c.get("userId") as string,
      hiddenProjectIds: await requestHiddenProjectIds(c),
    }),
    200,
  );
}
