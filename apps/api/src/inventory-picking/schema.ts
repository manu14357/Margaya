import { isDecimalString } from "@margaya/apps";
import { INVENTORY_DOCUMENT_STATUSES } from "../database/schema";
import { lineLotsField } from "../lot/fields";
import { responseTimestamp, z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";
import { LIST_STATES, PICK_STATES } from "./service";

const id = z.string().min(1).max(64);
const quantity = z
  .string()
  .max(20)
  .refine((value) => isDecimalString(value) && !value.startsWith("-"), {
    message: "Enter a number, zero or more",
  })
  .openapi({ description: "Decimal text in the item's own unit." });
const idempotencyKey = z.string().min(8).max(200).optional().openapi({
  description:
    "A key of your own per submission: sending the same one again returns the first result and writes nothing.",
});

export const listParam = z.object({ workspaceId: z.string() });
export const pickingParam = z.object({
  workspaceId: z.string(),
  documentId: z.string(),
});
export const pickingLineParam = pickingParam.extend({ lineId: z.string() });

export const listPickingQuery = z.object({
  state: z.enum(["open", "done"]).default("open").openapi({
    description:
      "open: to pick and being picked. done: finished or voided in the last 14 days.",
  }),
  assignee: z.string().max(64).optional().openapi({
    description: "A member's id, or me.",
  }),
  siteId: id.optional(),
});

export const createPickingBody = z
  .object({
    taskId: id.openapi({
      description:
        "A work order's task picks what the order still needs; any other task picks its items with a quantity.",
    }),
    toBinId: id.nullable().optional().openapi({
      description:
        "Where it goes. A work order uses its work centers' line bins when left out; a task needs one.",
    }),
    operationId: id.nullable().optional().openapi({
      description: "Work orders only: just this operation's material.",
    }),
    assigneeId: id.nullable().optional(),
    idempotencyKey,
  })
  .openapi("CreatePickingListRequest");

export const assignPickingBody = z
  .object({ assigneeId: id.nullable() })
  .openapi("AssignPickingListRequest");

export const pickLineBody = z
  .object({
    result: z.enum(["picked", "short", "no_stock", "to_pick"]).openapi({
      description:
        "picked: all of the line moved. short: `quantity` moved and the rest was not found. no_stock: none was found. to_pick: take a mark away.",
    }),
    quantity: quantity.optional().openapi({
      description: "short only: what was found, less than the line asks for.",
    }),
    fromBinId: id.nullable().optional().openapi({
      description: "picked or short: the place it was really taken from.",
    }),
    lots: lineLotsField,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .refine((body) => body.result !== "short" || body.quantity !== undefined, {
    message: "quantity: say how much was found",
    path: ["quantity"],
  })
  .openapi("SetPickingLineRequest");

const person = z.object({ id: z.string(), name: z.string() }).nullable();

export const pickingListSchema = z
  .object({
    lists: z.array(
      z
        .object({
          id: z.string(),
          number: z.string(),
          status: z.enum(INVENTORY_DOCUMENT_STATUSES),
          state: z.enum(LIST_STATES),
          site: z.object({
            id: z.string(),
            code: z.string(),
            name: z.string(),
          }),
          assignee: person,
          task: z
            .object({ id: z.string(), key: z.string(), title: z.string() })
            .nullable(),
          workOrder: z
            .object({ id: z.string(), number: z.string() })
            .nullable(),
          lines: z.number().int(),
          toPick: z.number().int(),
          picked: z.number().int(),
          short: z.number().int(),
          noStock: z.number().int(),
          createdAt: responseTimestamp,
          updatedAt: responseTimestamp,
        })
        .openapi("PickingListSummary"),
    ),
    more: z.boolean().openapi({ description: "More than 200 lists matched." }),
  })
  .openapi("PickingListList");

export const pickingCreatedSchema = z
  .object({
    documentId: z.string(),
    number: z.string(),
    short: z.array(z.object({ item: z.string() })).openapi({
      description:
        "Items there wasn't enough of; the list holds what there is.",
    }),
  })
  .openapi("PickingListCreated");

export const pickStateSchema = z.enum(PICK_STATES);
