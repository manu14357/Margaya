import { APP_DEFINITIONS, type AppKey, isAppKey } from "@margaya/apps";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import db from "../database";
import { inventoryItemSettingsTable, itemTable } from "../database/schema";
import { listActions } from "../planning/actions";
import { requestHiddenProjectIds } from "../project/visibility";
import { listOrders as listPurchaseOrders } from "../purchase-order/queries";
import { listOrders as listSalesOrders } from "../sales-order/queries";
import { myApprovals } from "../task-approval/queries";
import {
  projectsCappedAgainst,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import { listOrders as listWorkOrders } from "../work-order/queries";
import { enabledWorkspaceApps } from "../workspace-app/gate";

// The part of My brief for people who run a plant: what is late, what runs
// short and what waits for their approval. Each section belongs to an app
// and appears only while the app is on and the reader may read it, so a
// buyer, a planner and a shop floor lead each get their own. The same rows
// as the lists they open; no price, cost or stock figure.

/** Shown per section: up to six of them share one note. */
export const PLANT_BRIEF_LIST_LIMIT = 5;

export const PLANT_BRIEF_KINDS = [
  "late_work_orders",
  "late_sales_orders",
  "late_deliveries",
  "order_now",
  "below_minimum",
  "approvals",
] as const;
export type PlantBriefKind = (typeof PLANT_BRIEF_KINDS)[number];

export const PLANT_BRIEF_RECORDS = [
  "work_order",
  "sales_order",
  "purchase_order",
  "planning_action",
  "item",
  "task",
] as const;

export type PlantBriefItem = {
  type: (typeof PLANT_BRIEF_RECORDS)[number];
  id: string;
  number: string;
  title: string;
  /** The day it was due, should be ordered or fell short. */
  date: string | null;
  projectId: string | null;
};

export type PlantBriefSection = {
  kind: PlantBriefKind;
  total: number;
  items: PlantBriefItem[];
};

export type PlantBriefReader = {
  workspaceId: string;
  userId: string;
  hiddenProjectIds: readonly string[];
  /** Projects whose work orders the reader's role there can't read. */
  noWorkOrderProjectIds: readonly string[];
  can: (permissions: Record<string, string[]>) => boolean;
  /** Leave out this app's records (AI is off for it). */
  leaveOut?: (app: AppKey) => boolean;
};

export async function plantBriefReader(c: Context): Promise<PlantBriefReader> {
  const [hiddenProjectIds, noWorkOrderProjectIds, can] = await Promise.all([
    requestHiddenProjectIds(c),
    projectsCappedAgainst(c, { work_order: ["read"] }),
    workspacePermissionChecker(c),
  ]);
  return {
    workspaceId: c.get("workspaceId") as string,
    userId: c.get("userId") as string,
    hiddenProjectIds,
    noWorkOrderProjectIds,
    can,
  };
}

const LATE_FIRST = {
  sort: "due" as const,
  desc: false,
  limit: PLANT_BRIEF_LIST_LIMIT,
  offset: 0,
};

async function belowMinimum(workspaceId: string) {
  const below = and(
    eq(inventoryItemSettingsTable.workspaceId, workspaceId),
    isNotNull(inventoryItemSettingsTable.belowMinimumSince),
  );
  const since = sql<string>`min(${inventoryItemSettingsTable.belowMinimumSince})::date::text`;
  const rows = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      since,
      total: sql<number>`(count(*) over ())::int`,
    })
    .from(inventoryItemSettingsTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryItemSettingsTable.itemId))
    .where(below)
    .groupBy(itemTable.id)
    .orderBy(asc(since), asc(itemTable.number))
    .limit(PLANT_BRIEF_LIST_LIMIT);
  return {
    total: rows[0]?.total ?? 0,
    items: rows.map((row) => ({
      type: "item" as const,
      id: row.id,
      number: row.revision ? `${row.number} ${row.revision}` : row.number,
      title: row.name,
      date: row.since,
      projectId: null,
    })),
  };
}

/** Suggestions to buy or make whose last day to act is today or over. */
async function orderNow(reader: PlantBriefReader, today: string) {
  const { actions } = await listActions(
    {
      workspaceId: reader.workspaceId,
      hiddenProjectIds: reader.hiddenProjectIds,
      noWorkOrderProjectIds: reader.noWorkOrderProjectIds,
      salesOrders: false,
      purchaseOrders: false,
    },
    { status: "open" },
  );
  const due = actions
    .filter(
      (action) =>
        action.latestOrderDate !== null && action.latestOrderDate <= today,
    )
    .sort((a, b) =>
      String(a.latestOrderDate).localeCompare(String(b.latestOrderDate)),
    );
  return {
    total: due.length,
    items: due.slice(0, PLANT_BRIEF_LIST_LIMIT).map((action) => ({
      type: "planning_action" as const,
      id: action.id,
      number: action.item.revision
        ? `${action.item.number} ${action.item.revision}`
        : action.item.number,
      title: action.item.name,
      date: action.latestOrderDate,
      projectId: null,
    })),
  };
}

export async function plantBrief(
  reader: PlantBriefReader,
): Promise<PlantBriefSection[]> {
  const { workspaceId, userId, hiddenProjectIds, can } = reader;
  const [apps, today] = await Promise.all([
    enabledWorkspaceApps(workspaceId),
    workspaceToday(workspaceId),
  ]);
  const on = new Set(
    apps.filter(isAppKey).filter((app) => {
      const right = APP_DEFINITIONS[app].readPermission;
      return (
        !reader.leaveOut?.(app) &&
        (!right || can({ [right.resource]: [right.action] }))
      );
    }),
  );
  // Only the plant's people get these: a workspace without its apps has none.
  if (on.size === 0) return [];
  const read = async (
    kind: PlantBriefKind,
    app: AppKey | null,
    rows: () => Promise<{ total: number; items: PlantBriefItem[] }>,
  ) => (app === null || on.has(app) ? { kind, ...(await rows()) } : null);
  const sections = await Promise.all([
    read("late_work_orders", "production", async () => {
      const { orders, total } = await listWorkOrders(
        {
          workspaceId,
          hiddenProjectIds: [
            ...new Set([...hiddenProjectIds, ...reader.noWorkOrderProjectIds]),
          ],
        },
        { status: ["late"] },
        LATE_FIRST,
      );
      return {
        total,
        items: orders.map((order) => ({
          type: "work_order" as const,
          id: order.id,
          number: order.number,
          title: order.item.name,
          date: order.dueDate,
          projectId: order.project.id,
        })),
      };
    }),
    read("late_sales_orders", "sales", async () => {
      const { orders, total } = await listSalesOrders(
        { workspaceId, hiddenProjectIds, prices: false },
        { status: ["late"] },
        LATE_FIRST,
      );
      return {
        total,
        items: orders.map((order) => ({
          type: "sales_order" as const,
          id: order.id,
          number: order.number,
          title: order.customer.name,
          date: order.dueDate,
          projectId: null,
        })),
      };
    }),
    read("late_deliveries", "purchasing", async () => {
      const { orders, total } = await listPurchaseOrders(
        { workspaceId, hiddenProjectIds, prices: false },
        { status: ["late"] },
        LATE_FIRST,
      );
      return {
        total,
        items: orders.map((order) => ({
          type: "purchase_order" as const,
          id: order.id,
          number: order.number,
          title: order.supplier.name,
          date: order.dueDate,
          projectId: order.project?.id ?? null,
        })),
      };
    }),
    read("order_now", "planning", () => orderNow(reader, today)),
    read("below_minimum", "inventory", () => belowMinimum(workspaceId)),
    read("approvals", null, async () => {
      const waiting = await myApprovals({
        userId,
        workspaceId,
        filter: "awaiting",
        hiddenProjectIds,
      });
      return {
        total: waiting.length,
        items: waiting.slice(0, PLANT_BRIEF_LIST_LIMIT).map((row) => ({
          type: "task" as const,
          id: row.taskId,
          number: row.taskKey,
          title: row.taskTitle,
          date: null,
          projectId: row.projectId,
        })),
      };
    }),
  ]);
  return sections.filter(
    (section): section is PlantBriefSection =>
      section !== null && section.total > 0,
  );
}
