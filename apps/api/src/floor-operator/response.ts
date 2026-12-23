import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const floorOperatorSchema = z
  .object({
    id: z.string().openapi({ description: "The operator's user id" }),
    name: z.string(),
    role: z.string(),
    active: z.boolean().openapi({
      description:
        "Whether the operator can unlock the workspace's shared devices",
    }),
    hasPin: z.boolean(),
    hasBadge: z.boolean(),
    createdAt: responseTimestamp,
    deactivatedAt: nullableResponseTimestamp,
    pinUpdatedAt: nullableResponseTimestamp,
  })
  .openapi("FloorOperator");

export const floorOperatorListSchema = z
  .object({ operators: z.array(floorOperatorSchema) })
  .openapi("FloorOperatorList");

export const floorOperatorWithPinSchema = z
  .object({
    operator: floorOperatorSchema,
    pin: z.string().openapi({
      description:
        "The operator's new PIN (6 digits). Shown only now; only a hash is stored. It works only on the workspace's enrolled shared devices.",
    }),
  })
  .openapi("FloorOperatorWithPin");

export const floorOperatorRemovedSchema = z
  .object({ id: z.string() })
  .openapi("FloorOperatorRemoved");
