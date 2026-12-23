import { LOT_RECALL_STATUSES } from "../database/schema";
import { idempotencyKey, reason, workspaceParam } from "../lot/schema";
import { z } from "../openapi";
import { TRACE_LIMITS } from "./trace";

const id = z.string().min(1).max(64);
const MAX_ROOTS = 100;

const rootIds = z.array(id).min(1).max(MAX_ROOTS).openapi({
  description: "The suspect lots; everything made from them is found.",
});

export { workspaceParam };
export const traceParam = workspaceParam.extend({ lotId: z.string() });
export const recallParam = workspaceParam.extend({ recallId: z.string() });

export const traceQuery = z.object({
  direction: z.enum(["up", "down", "both"]).default("both").openapi({
    description: "up: what it was made from; down: what it went into.",
  }),
  depth: z.coerce
    .number()
    .int()
    .min(1)
    .max(TRACE_LIMITS.depth)
    .optional()
    .openapi({ description: "Steps from lot to lot." }),
});

export const previewBody = z.object({ lotIds: rootIds });

export const openRecallBody = z.object({
  lotIds: rootIds,
  title: z.string().trim().min(1).max(200),
  reason,
  hold: z.boolean().default(true).openapi({
    description: "Put every lot found on hold.",
  }),
  projectId: id.nullish().openapi({
    description:
      "Where its task is created. Left out: the project in the Lots settings, if there is one; null: no task.",
  }),
  idempotencyKey,
});

export const updateRecallBody = z
  .object({ title: z.string().trim().min(1).max(200), reason })
  .partial();

export const closeRecallBody = z.object({
  release: z.boolean().openapi({
    description:
      "Release the holds of this recall. Without it the lots stay on hold and are released one by one.",
  }),
  note: z.string().trim().max(1_000).nullish(),
});

export const listRecallsQuery = z.object({
  q: z.string().max(200).optional(),
  status: z.enum(LOT_RECALL_STATUSES).optional(),
  cursor: z.string().max(600).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
