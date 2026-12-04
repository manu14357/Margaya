import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import db from "../database";
import {
  columnTable,
  labelTable,
  taskTable,
  type wallboardTileTable,
} from "../database/schema";
import { visibleTaskCondition } from "../task/scope";
import { startOfZonedDay, zonedDay } from "../task-query/dates";
import type { WallboardGoodWhen, WallboardTileStatus } from "./types";

// Number tiles: their colour from the thresholds (pure), and the counts the
// computed kinds show, for one project.

type Thresholds = {
  goodWhen: WallboardGoodWhen;
  warnAt: number | null;
  alertAt: number | null;
};

/**
 * good, warn or alert from the thresholds; neutral without a value or
 * without thresholds. With goodWhen "above", a value at or below alertAt is
 * an alert and at or below warnAt a warning; "below" mirrors it.
 */
export function tileStatus(
  value: number | null,
  { goodWhen, warnAt, alertAt }: Thresholds,
): WallboardTileStatus {
  if (value === null || !Number.isFinite(value)) return "neutral";
  if (warnAt === null && alertAt === null) return "neutral";
  const bad = (threshold: number | null) =>
    threshold !== null &&
    (goodWhen === "above" ? value <= threshold : value >= threshold);
  if (bad(alertAt)) return "alert";
  if (bad(warnAt)) return "warn";
  return "good";
}

type TileRow = typeof wallboardTileTable.$inferSelect;

const openTask = sql`not exists (
  select 1 from ${columnTable}
  where ${columnTable.projectId} = ${taskTable.projectId}
    and ${columnTable.slug} = ${taskTable.status}
    and ${columnTable.group} in ('completed', 'cancelled')
)`;

async function countTasks(where: ReturnType<typeof and>) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(taskTable)
    .where(where);
  return row?.count ?? 0;
}

/**
 * The value each tile shows: manual tiles their stored value, the others a
 * count of the project's visible tasks (not trashed, archived or in triage).
 */
export async function tileValues(
  projectId: string,
  tiles: readonly TileRow[],
  timeZone: string,
  now = new Date(),
): Promise<Map<string, number | null>> {
  const values = new Map<string, number | null>();
  const base = and(eq(taskTable.projectId, projectId), visibleTaskCondition);
  const columnIds = tiles
    .filter((tile) => tile.kind === "column" && tile.columnId)
    .map((tile) => tile.columnId as string);
  const columns = new Map(
    columnIds.length === 0
      ? []
      : (
          await db
            .select({ id: columnTable.id, slug: columnTable.slug })
            .from(columnTable)
            .where(
              and(
                inArray(columnTable.id, columnIds),
                eq(columnTable.projectId, projectId),
              ),
            )
        ).map((column) => [column.id, column.slug]),
  );
  const startOfToday = startOfZonedDay(zonedDay(now, timeZone), timeZone);

  await Promise.all(
    tiles.map(async (tile) => {
      switch (tile.kind) {
        case "manual":
          values.set(tile.id, tile.value);
          return;
        case "column": {
          const slug = tile.columnId ? columns.get(tile.columnId) : undefined;
          values.set(
            tile.id,
            slug === undefined
              ? null
              : await countTasks(and(base, eq(taskTable.status, slug))),
          );
          return;
        }
        case "overdue":
          values.set(
            tile.id,
            await countTasks(
              and(base, openTask, lt(taskTable.dueDate, startOfToday)),
            ),
          );
          return;
        case "label": {
          if (!tile.labelName) {
            values.set(tile.id, null);
            return;
          }
          const labelled = sql`exists (
            select 1 from ${labelTable}
            where ${labelTable.taskId} = ${taskTable.id}
              and ${labelTable.name} = ${tile.labelName}
              and ${isNull(labelTable.deletionStartedAt)}
          )`;
          values.set(tile.id, await countTasks(and(base, openTask, labelled)));
          return;
        }
      }
    }),
  );
  return values;
}
