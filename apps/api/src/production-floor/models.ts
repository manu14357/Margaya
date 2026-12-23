import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess, assertRecordTypeOn } from "../app-record/access";
import { getAppRecordType } from "../app-record/registry";
import db from "../database";
import {
  projectTable,
  taskTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { isProductionAppOn } from "../production/platform";
import {
  notHiddenProject,
  requestHiddenProjectIds,
} from "../project/visibility";
import { storedFileFilter } from "../record-file/access";
import {
  canReadFile,
  listRecordFileRows,
  memberRole,
  type RecordFileRow,
  toRecordFile,
} from "../record-file/service";
import { isModelFileName } from "../storage/s3";
import { normalizeApiServerUrl } from "../utils/openapi-spec";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";

// The 3D model of what an operation makes: the model files of the order's
// item, read at the operation. A shared device reads no items, so this is
// how it sees the part; it opens only models of items that an order on the
// floor makes, never the item's other files.

const ON_FLOOR = ["released", "in_progress", "paused"] as const;
const ITEM = "item";

const isModel = (row: Pick<RecordFileRow, "fileName" | "kind">) =>
  row.kind === "file" && isModelFileName(row.fileName);

const onDevice = (c: Context) => Boolean(c.get("apiKey")?.sharedDevice);

/**
 * work_order:read within the order's project, the way the floor routes ask
 * it: a restricted project's role can take it away.
 */
async function readsOrdersIn(c: Context, projectId: string) {
  const before = c.get("projectId");
  c.set("projectId", projectId);
  try {
    return await hasWorkspacePermission(c, { work_order: ["read"] });
  } finally {
    c.set("projectId", before);
  }
}

/** Items and Production both on: a device sees no part of a switched-off app. */
async function appsOn(workspaceId: string) {
  const item = getAppRecordType(ITEM);
  if (!item || !(await isProductionAppOn(workspaceId))) return false;
  try {
    await assertRecordTypeOn(workspaceId, item);
    return true;
  } catch {
    return false;
  }
}

/** Whether the desk caller reads the item, as its own files list asks. */
async function readsItem(c: Context, workspaceId: string, itemId: string) {
  try {
    await assertRecordAccess(c, {
      workspaceId,
      recordType: ITEM,
      recordId: itemId,
      need: "read",
    });
    return true;
  } catch (error) {
    if (error instanceof HTTPException && [403, 404].includes(error.status)) {
      return false;
    }
    throw error;
  }
}

/** The models of the item the operation's order makes, as the caller may read them. */
export async function operationModels(
  c: Context,
  workspaceId: string,
  operationId: string,
) {
  const [order] = await db
    .select({ itemId: workOrderTable.itemId, status: workOrderTable.status })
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
  if (!order?.itemId) return [];
  if (onDevice(c)) {
    // The same rule as opening one: an order on the floor, the apps on.
    const floor = (ON_FLOOR as readonly string[]).includes(order.status);
    if (!floor || !(await appsOn(workspaceId))) return [];
  } else if (!(await readsItem(c, workspaceId, order.itemId))) {
    // Off a device the item's own rights apply, as everywhere else.
    return [];
  }
  const [rows, role, stored] = await Promise.all([
    listRecordFileRows({
      workspaceId,
      recordType: ITEM,
      recordId: order.itemId,
    }),
    memberRole(c.get("userId"), workspaceId),
    storedFileFilter(c, [ITEM]),
  ]);
  const base = normalizeApiServerUrl(
    process.env.MARGAYA_API_URL || new URL(c.req.url).origin,
  );
  return rows
    .filter((row) => isModel(row) && canReadFile(row, role) && stored(row))
    .map((row) => toRecordFile(row, base, false));
}

/**
 * On a shared device: whether this file is a model of an item that an order
 * on the floor makes, in a project the device may see and whose orders the
 * person may read. Such a file opens without item:read, which a device never
 * holds.
 */
export async function floorItemModel(
  c: Context,
  row: Pick<
    RecordFileRow,
    "workspaceId" | "recordType" | "recordId" | "fileName" | "kind"
  >,
): Promise<boolean> {
  if (!onDevice(c)) return false;
  if (row.recordType !== ITEM || !isModel(row)) return false;
  // The hidden projects are read for the request's workspace: only that one.
  if (c.get("workspaceId") !== row.workspaceId) return false;
  if (!(await appsOn(row.workspaceId))) return false;
  const hidden = await requestHiddenProjectIds(c);
  const orders = await db
    .selectDistinct({ projectId: taskTable.projectId })
    .from(workOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(workOrderTable.workspaceId, row.workspaceId),
        eq(workOrderTable.itemId, row.recordId),
        inArray(workOrderTable.status, [...ON_FLOOR]),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(taskTable.projectId, hidden),
      ),
    );
  for (const { projectId } of orders) {
    if (await readsOrdersIn(c, projectId)) return true;
  }
  return false;
}
