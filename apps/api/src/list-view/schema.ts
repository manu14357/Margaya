import { z } from "../openapi";
import { MAX_BULK_ROWS } from "./bulk";
import { LIST_KEYS } from "./lists";

const list = z.enum(LIST_KEYS).openapi({ description: "Which app list." });
// The list's own address keys (q, status, sort, supplierId, ...).
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,31}$/);

export const workspaceParam = z.object({ workspaceId: z.string().min(1) });
export const viewParam = workspaceParam.extend({
  viewId: z.string().min(1).max(64),
});

export const listQuery = z.object({ list });

const filters = z
  .record(key, z.string().max(200))
  .refine((value) => Object.keys(value).length <= 30, {
    message: "at most 30 filters",
  })
  .openapi({
    description:
      "The list's address values (filters, search and sort), applied as they are when the view is chosen.",
    example: { status: "open", sort: "due" },
  });
const hiddenColumns = z.array(key).max(40).nullable().openapi({
  description: "Columns the view hides; null keeps the viewer's own choice.",
});
const name = z.string().trim().min(1).max(80);
const shared = z.boolean().openapi({
  description:
    "Shown to everyone who can read the list. Sharing, and changing a shared view, needs workspace:manage_settings.",
});

export const createViewBody = z
  .object({
    list,
    name,
    filters: filters.default({}),
    hiddenColumns: hiddenColumns.optional(),
    shared: shared.optional(),
  })
  .openapi("CreateListViewInput");

export const updateViewBody = z
  .object({
    name: name.optional(),
    filters: filters.optional(),
    hiddenColumns: hiddenColumns.optional(),
    shared: shared.optional(),
  })
  .openapi("UpdateListViewInput");

export const bulkUpdateBody = z
  .object({
    list,
    field: key.openapi({
      description:
        "One of the list's bulk fields: purchase-orders buyerId, requiredDate; sales-orders ownerId, promisedDate; work-orders priority, startDate, dueDate; sales-quotes ownerId, expiresOn; sales-invoices dueDate; customers status, ownerId; controlled-documents ownerId, kind.",
    }),
    value: z.string().max(64).nullable().openapi({
      description:
        "A member id, a day (YYYY-MM-DD) or one of the field's choices; null clears a field that may be empty.",
    }),
    // Record ids only: a dot segment would change the route a row goes to.
    ids: z
      .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
      .min(1)
      .max(MAX_BULK_ROWS),
  })
  .openapi("BulkUpdateListRowsInput");
