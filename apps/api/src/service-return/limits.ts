import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, max, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  customerTable,
  inventoryDocumentTable,
  itemTable,
  serviceReturnLimitTable,
  serviceUnitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  responseTimestamp,
  z,
} from "../openapi";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { requireServiceApp } from "../service/platform";
import { SERVICE_SETTINGS_EVENT } from "../service/types";
import type { PostingProblem } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import type { ReturnLineRow, ReturnRow } from "./core";

// How long after shipment, and how many at once, a customer may send back.
// A limit names a customer, an item, both, or neither (the workspace's own);
// the one that names the most wins. None at all: no limit. Checked when a
// return is authorized; someone with service_return:delete may accept going
// past one, everyone else is refused.

export type ReturnLimitRow = typeof serviceReturnLimitTable.$inferSelect;

type Limit = Pick<
  ReturnLimitRow,
  "customerId" | "itemId" | "days" | "maxQuantity"
>;

/** The limit for a customer and an item: the most specific there is. */
export function limitFor(
  limits: readonly Limit[],
  customerId: string,
  itemId: string | null,
): Limit | null {
  const score = (limit: Limit) =>
    (limit.customerId ? 2 : 0) + (limit.itemId ? 1 : 0);
  const fits = limits.filter(
    (limit) =>
      (limit.customerId === null || limit.customerId === customerId) &&
      (limit.itemId === null || (itemId !== null && limit.itemId === itemId)),
  );
  return fits.sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** Whole days from one day (YYYY-MM-DD) to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

export async function returnLimitProblems(
  executor: Executor,
  row: ReturnRow,
  lines: readonly ReturnLineRow[],
  input: { today: string; mayOverride: boolean },
): Promise<PostingProblem[]> {
  const limits = await executor
    .select({
      customerId: serviceReturnLimitTable.customerId,
      itemId: serviceReturnLimitTable.itemId,
      days: serviceReturnLimitTable.days,
      maxQuantity: serviceReturnLimitTable.maxQuantity,
    })
    .from(serviceReturnLimitTable)
    .where(eq(serviceReturnLimitTable.workspaceId, row.workspaceId));
  if (limits.length === 0) return [];
  const severity = input.mayOverride ? "warn" : "block";
  const unitIds = lines.flatMap((line) => (line.unitId ? [line.unitId] : []));
  const units = unitIds.length
    ? await executor
        .select({
          id: serviceUnitTable.id,
          shippedOn: serviceUnitTable.shippedOn,
        })
        .from(serviceUnitTable)
        .where(inArray(serviceUnitTable.id, unitIds))
    : [];
  const [orderShipped] = row.orderId
    ? await executor
        .select({ day: max(inventoryDocumentTable.postingDate) })
        .from(inventoryDocumentTable)
        .where(
          and(
            eq(inventoryDocumentTable.workspaceId, row.workspaceId),
            eq(inventoryDocumentTable.sourceType, SALES_ORDER_RECORD_TYPE),
            eq(inventoryDocumentTable.sourceId, row.orderId),
            eq(inventoryDocumentTable.kind, "shipment"),
          ),
        )
    : [];
  const problems: PostingProblem[] = [];
  // Quantities per item across the return's lines; a line that names no item
  // stands alone.
  const perItem = new Map<
    string,
    {
      itemId: string | null;
      quantity: string;
      label: string;
      target: PostingProblem["target"];
    }
  >();
  for (const line of lines) {
    const limit = limitFor(limits, row.customerId, line.itemId);
    if (!limit) continue;
    const shippedOn =
      units.find((unit) => unit.id === line.unitId)?.shippedOn ??
      orderShipped?.day ??
      null;
    if (limit.days !== null && shippedOn) {
      const days = daysBetween(shippedOn, input.today);
      if (days > limit.days) {
        problems.push({
          code: "return_too_late",
          severity,
          message: `${line.description}: shipped ${days} days ago; returns are taken for ${limit.days} days.`,
          values: { line: line.description, days, limit: limit.days },
          target: { type: "service_return_line", id: line.id },
        });
      }
    }
    if (limit.maxQuantity !== null) {
      const key = line.itemId ?? line.id;
      const had = perItem.get(key);
      perItem.set(key, {
        itemId: line.itemId,
        quantity: addDecimal(had?.quantity ?? "0", line.quantity),
        label: line.description,
        target: line.itemId
          ? { type: "item", id: line.itemId }
          : { type: "service_return_line", id: line.id },
      });
    }
  }
  for (const asked of perItem.values()) {
    const limit = limitFor(limits, row.customerId, asked.itemId);
    if (!limit?.maxQuantity) continue;
    if (compareDecimal(asked.quantity, limit.maxQuantity) > 0) {
      const most = roundDecimal(limit.maxQuantity);
      problems.push({
        code: "return_too_many",
        severity,
        message: `${asked.label}: ${roundDecimal(asked.quantity)} asked; one return takes at most ${most}.`,
        values: {
          item: asked.label,
          asked: roundDecimal(asked.quantity),
          limit: most,
        },
        target: asked.target,
      });
    }
  }
  return problems;
}

// ---- Routes: the limits, kept in the Service settings ----

const TAGS = ["Service"];
const SETTINGS = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ workspace: ["manage_settings"] }),
  requireServiceApp(),
] as const;
const READ = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ service_return: ["read"] }),
  requireServiceApp(),
] as const;

const workspaceParam = z.object({ workspaceId: z.string() });
const limitParam = workspaceParam.extend({ limitId: z.string() });

const limitBody = z
  .object({
    customerId: z.string().max(64).nullable().optional(),
    itemId: z.string().max(64).nullable().optional(),
    days: z.number().int().min(0).max(3650).nullable().optional(),
    maxQuantity: z
      .string()
      .regex(/^\d{1,12}(\.\d{1,4})?$/, "maxQuantity: a number")
      .nullable()
      .optional(),
  })
  .refine((body) => body.days != null || body.maxQuantity != null, {
    message: "Set days, a most quantity, or both",
    path: ["days"],
  })
  .openapi("ServiceReturnLimitInput");

const limitSchema = z
  .object({
    id: z.string(),
    customer: z.object({ id: z.string(), name: z.string() }).nullable(),
    item: z.object({ id: z.string(), name: z.string() }).nullable(),
    days: z.number().int().nullable(),
    maxQuantity: z.string().nullable(),
    updatedAt: responseTimestamp,
  })
  .openapi("ServiceReturnLimit");
const limitListSchema = z
  .object({ limits: z.array(limitSchema) })
  .openapi("ServiceReturnLimitList");

async function listLimits(workspaceId: string) {
  const rows = await db
    .select({
      id: serviceReturnLimitTable.id,
      customerId: customerTable.id,
      customerName: customerTable.name,
      itemId: itemTable.id,
      itemName: itemTable.name,
      days: serviceReturnLimitTable.days,
      maxQuantity: serviceReturnLimitTable.maxQuantity,
      updatedAt: serviceReturnLimitTable.updatedAt,
    })
    .from(serviceReturnLimitTable)
    .leftJoin(
      customerTable,
      eq(customerTable.id, serviceReturnLimitTable.customerId),
    )
    .leftJoin(itemTable, eq(itemTable.id, serviceReturnLimitTable.itemId))
    .where(eq(serviceReturnLimitTable.workspaceId, workspaceId))
    .orderBy(
      sql`${serviceReturnLimitTable.customerId} is not null`,
      asc(customerTable.name),
      asc(itemTable.name),
    );
  return {
    limits: rows.map((row) => ({
      id: row.id,
      customer:
        row.customerId && row.customerName
          ? { id: row.customerId, name: row.customerName }
          : null,
      item:
        row.itemId && row.itemName
          ? { id: row.itemId, name: row.itemName }
          : null,
      days: row.days,
      maxQuantity:
        row.maxQuantity === null ? null : roundDecimal(row.maxQuantity),
      updatedAt: row.updatedAt,
    })),
  };
}

async function checkParts(
  workspaceId: string,
  input: { customerId?: string | null; itemId?: string | null },
) {
  if (input.customerId) {
    const [found] = await db
      .select({ id: customerTable.id })
      .from(customerTable)
      .where(
        and(
          eq(customerTable.id, input.customerId),
          eq(customerTable.workspaceId, workspaceId),
        ),
      );
    if (!found) throw new HTTPException(404, { message: "Customer not found" });
  }
  if (input.itemId) {
    const [found] = await db
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.id, input.itemId),
          eq(itemTable.workspaceId, workspaceId),
        ),
      );
    if (!found) throw new HTTPException(404, { message: "Item not found" });
  }
}

const told = (workspaceId: string, userId: string) =>
  publishEvent(SERVICE_SETTINGS_EVENT, {
    workspaceId,
    userId,
    changed: ["returnLimits"],
  });

const listRoute = createRoute({
  method: "get",
  operationId: "listServiceReturnLimits",
  path: "/{workspaceId}/return-limits",
  tags: TAGS,
  summary: "List return limits",
  description:
    "How long after shipment and how many at once customers may send back, by customer, item, both or for everyone. Needs service_return:read.",
  middleware: [...READ] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The limits", limitListSchema),
    403: errorResponse("Missing service_return:read, or the app is off"),
  },
});

const createLimitRoute = createRoute({
  method: "post",
  operationId: "createServiceReturnLimit",
  path: "/{workspaceId}/return-limits",
  tags: TAGS,
  summary: "Add a return limit",
  description:
    "One limit per customer and item pair; leave both out for the workspace's own. Needs workspace:manage_settings.",
  middleware: [...SETTINGS] as const,
  request: {
    params: workspaceParam,
    body: {
      required: true,
      content: { "application/json": { schema: limitBody } },
    },
  },
  responses: {
    200: jsonResponse("The limits", limitListSchema),
    400: errorResponse("An invalid field"),
    403: errorResponse("Missing workspace:manage_settings, or the app is off"),
    404: errorResponse("Unknown customer or item"),
    409: errorResponse("A limit for this customer and item exists"),
  },
});

const updateLimitRoute = createRoute({
  method: "patch",
  operationId: "updateServiceReturnLimit",
  path: "/{workspaceId}/return-limits/{limitId}",
  tags: TAGS,
  summary: "Change a return limit",
  description: "Needs workspace:manage_settings.",
  middleware: [...SETTINGS] as const,
  request: {
    params: limitParam,
    body: {
      required: true,
      content: { "application/json": { schema: limitBody } },
    },
  },
  responses: {
    200: jsonResponse("The limits", limitListSchema),
    400: errorResponse("An invalid field"),
    403: errorResponse("Missing workspace:manage_settings, or the app is off"),
    404: errorResponse("Unknown limit, customer or item"),
    409: errorResponse("A limit for this customer and item exists"),
  },
});

const deleteLimitRoute = createRoute({
  method: "delete",
  operationId: "deleteServiceReturnLimit",
  path: "/{workspaceId}/return-limits/{limitId}",
  tags: TAGS,
  summary: "Remove a return limit",
  description: "Needs workspace:manage_settings.",
  middleware: [...SETTINGS] as const,
  request: { params: limitParam },
  responses: {
    200: jsonResponse("The limits", limitListSchema),
    403: errorResponse("Missing workspace:manage_settings, or the app is off"),
    404: errorResponse("Unknown limit"),
  },
});

const isUniqueViolation = (error: unknown) => {
  const raised = (error as { code?: string; cause?: { code?: string } }) ?? {};
  return (raised.cause?.code ?? raised.code) === "23505";
};
const taken = () =>
  new HTTPException(409, {
    message: "A limit for this customer and item exists. Change that one.",
  });

const callOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

export const serviceReturnLimits = apiRouter<
  BaseVariables & { workspaceId: string }
>()
  .openapi(listRoute, async (c) =>
    c.json(await listLimits(c.get("workspaceId")), 200),
  )
  .openapi(createLimitRoute, async (c) => {
    const { workspaceId, userId } = callOf(c);
    const input = c.req.valid("json");
    await checkParts(workspaceId, input);
    try {
      await db.insert(serviceReturnLimitTable).values({
        workspaceId,
        customerId: input.customerId ?? null,
        itemId: input.itemId ?? null,
        days: input.days ?? null,
        maxQuantity: input.maxQuantity ?? null,
        createdBy: userId,
        updatedBy: userId,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw taken();
      throw error;
    }
    void told(workspaceId, userId);
    return c.json(await listLimits(workspaceId), 200);
  })
  .openapi(updateLimitRoute, async (c) => {
    const { workspaceId, userId } = callOf(c);
    const { limitId } = c.req.valid("param");
    const input = c.req.valid("json");
    await checkParts(workspaceId, input);
    let updated: { id: string }[];
    try {
      updated = await db
        .update(serviceReturnLimitTable)
        .set({
          ...(input.customerId === undefined
            ? {}
            : { customerId: input.customerId }),
          ...(input.itemId === undefined ? {} : { itemId: input.itemId }),
          days: input.days ?? null,
          maxQuantity: input.maxQuantity ?? null,
          updatedBy: userId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(serviceReturnLimitTable.id, limitId),
            eq(serviceReturnLimitTable.workspaceId, workspaceId),
          ),
        )
        .returning({ id: serviceReturnLimitTable.id });
    } catch (error) {
      if (isUniqueViolation(error)) throw taken();
      throw error;
    }
    if (updated.length === 0) {
      throw new HTTPException(404, { message: "Return limit not found" });
    }
    void told(workspaceId, userId);
    return c.json(await listLimits(workspaceId), 200);
  })
  .openapi(deleteLimitRoute, async (c) => {
    const { workspaceId, userId } = callOf(c);
    const { limitId } = c.req.valid("param");
    const removed = await db
      .delete(serviceReturnLimitTable)
      .where(
        and(
          eq(serviceReturnLimitTable.id, limitId),
          eq(serviceReturnLimitTable.workspaceId, workspaceId),
        ),
      )
      .returning({ id: serviceReturnLimitTable.id });
    if (removed.length === 0) {
      throw new HTTPException(404, { message: "Return limit not found" });
    }
    void told(workspaceId, userId);
    return c.json(await listLimits(workspaceId), 200);
  });
