import {
  PLANNED_ORDER_KINDS,
  PLANNED_ORDER_STATUSES,
  PLANNING_ACTION_KINDS,
  PLANNING_ACTION_STATUSES,
  PLANNING_POLICIES,
} from "../database/schema";
import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { MAX_BULK, MAX_FORECAST_BYTES, MAX_GRID_WEEKS } from "./types";

// What the Planning routes accept.

const id = z.string().min(1).max(64);
const day = z.iso.date().refine(isInputDay, INPUT_DAY_MESSAGE);
const quantity = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "a number like 12 or 12.5")
  .openapi({ example: "40" });
const optionalQuantity = quantity.nullable();
const optionalAboveZero = quantity
  .refine((value) => Number(value) > 0, "a number above zero, or leave it out")
  .nullable();

export const workspaceParam = z.object({ workspaceId: z.string() });
export const plannedParam = workspaceParam.extend({
  plannedOrderId: z.string(),
});
export const itemParam = workspaceParam.extend({ itemId: z.string() });
export const itemSiteParam = itemParam.extend({ siteId: z.string() });

const siteId = id
  .optional()
  .openapi({ description: "A site; left out: every site." });
const search = z.string().max(100).optional().openapi({
  description: "Part of an item number or name.",
});

const anyOf = <T extends z.ZodRawShape>(shape: T) =>
  z
    .object(shape)
    .partial()
    .refine((body) => Object.keys(body).length > 0, {
      message: "nothing to change",
    });

export const updateSettingsBody = anyOf({
  horizonWeeks: z.number().int().min(4).max(104),
  defaultLeadTimeDays: z.number().int().min(0).max(365),
  timeFenceDays: z.number().int().min(0).max(365),
  toleranceDays: z.number().int().min(0).max(60),
  nightlyRun: z.boolean(),
});

export const updateItemPlanningBody = anyOf({
  policy: z.enum(PLANNING_POLICIES),
  safetyStock: optionalQuantity,
  minOrderQuantity: optionalAboveZero,
  orderMultiple: optionalAboveZero,
  periodWeeks: z.number().int().min(1).max(52).nullable(),
  timeFenceDays: z.number().int().min(0).max(365).nullable(),
});

export const actionsQuery = z.object({
  status: z.enum([...PLANNING_ACTION_STATUSES, "all"]).optional(),
  kind: z.enum(PLANNING_ACTION_KINDS).optional(),
  siteId,
  itemId: id.optional(),
  q: search,
});

const ids = z.array(id).min(1).max(MAX_BULK);

export const applyActionsBody = z.object({ ids });
export const decideActionsBody = z.object({
  ids,
  decision: z.enum(["dismissed", "reopened"]),
});

export const plannedQuery = z.object({
  status: z.enum([...PLANNED_ORDER_STATUSES, "open"]).optional(),
  kind: z.enum(PLANNED_ORDER_KINDS).optional(),
  siteId,
  q: search,
});

export const updatePlannedBody = anyOf({
  firm: z
    .boolean()
    .openapi({ description: "False hands it back to the next run." }),
  quantity,
  dueDate: day,
  supplierId: id.nullable(),
});

export const convertBody = z.object({ ids });

export const gridQuery = z.object({
  kind: z.enum(PLANNED_ORDER_KINDS),
  siteId,
  weeks: z.coerce.number().int().min(1).max(MAX_GRID_WEEKS).default(12),
  q: search,
  attention: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true")
    .openapi({ description: "Only rows short or with a suggestion." }),
});

export const cellQuery = z.object({
  itemId: id,
  siteId: id,
  week: day.openapi({ description: "Any day of the week." }),
});

export const forecastQuery = z.object({
  siteId,
  from: day.optional().openapi({
    description: "Any day of the first week; this week by default.",
  }),
  weeks: z.coerce.number().int().min(1).max(MAX_GRID_WEEKS).default(12),
  q: search,
});

export const saveForecastBody = z.object({
  cells: z
    .array(
      z.object({
        week: day.openapi({ description: "Any day of the week." }),
        quantity: quantity.openapi({ description: "0 removes the week." }),
      }),
    )
    .min(1)
    .max(MAX_GRID_WEEKS * 2),
});

export const importForecastBody = z.object({
  csv: z.string().min(1).max(MAX_FORECAST_BYTES).openapi({
    description: "Columns item, week, quantity and, optionally, site.",
  }),
});

export const buildQuery = z.object({
  siteId,
  quantity: quantity
    .optional()
    .openapi({ description: "How many to build, for the build order." }),
  due: day.optional(),
});

export const deliveryQuery = z.object({
  itemId: id,
  siteId,
  quantity,
  date: day
    .optional()
    .openapi({ description: "The day the customer asks for." }),
  salesOrderId: id.optional().openapi({
    description:
      "The order being checked: its own lines are not counted as demand twice.",
  }),
});

export const outboundQuery = z.object({
  days: z.coerce.number().int().min(1).max(90).default(14),
  siteId,
});
