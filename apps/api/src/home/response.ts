import { nullableResponseTimestamp, z } from "../openapi";
import { homeWidgetSchema } from "./schema";

export const homePreferencesSchema = z
  .object({
    workspaceId: z.string(),
    widgets: z.array(homeWidgetSchema).openapi({
      description:
        "Every Home widget in display order. Widgets added after the caller last saved are appended, enabled.",
    }),
    updatedAt: nullableResponseTimestamp.openapi({
      description: "Null while the caller has never saved (the defaults).",
    }),
  })
  .openapi("HomePreferences");

const dueCounts = z.object({
  dueToday: z.number().int().openapi({ description: "Due today." }),
  late: z.number().int().openapi({ description: "Due before today." }),
});
const oneCount = z.object({ count: z.number().int() });

export const plantSummarySchema = z
  .object({
    today: z.string().openapi({
      description: "Today in the workspace's time zone, YYYY-MM-DD.",
      example: "2026-12-12",
    }),
    workOrders: dueCounts.nullable().openapi({
      description:
        "Open work orders due today and late. Null while Production is off or without work_order:read.",
    }),
    machinesDown: oneCount.nullable().openapi({
      description:
        "Active work centers down now: held by an open down maintenance order or a machine signal. Null while Maintenance is off or without maintenance:read.",
    }),
    stockBelow: oneCount.nullable().openapi({
      description:
        "Items below their minimum at some site. Null while Inventory is off or without stock:read.",
    }),
    openNcrs: oneCount.nullable().openapi({
      description:
        "Open NCRs. Null while Quality is off or without quality_issue:read.",
    }),
    salesToShip: dueCounts.nullable().openapi({
      description:
        "Sales orders with goods still to send, by their first promised day. Null while Sales is off or without sales_order:read.",
    }),
    deliveriesDue: dueCounts.nullable().openapi({
      description:
        "Purchase orders with goods still to come, by their first due day. Null while Purchasing is off or without purchase_order:read.",
    }),
  })
  .openapi("PlantSummary");
