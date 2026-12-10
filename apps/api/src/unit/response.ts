import { responseTimestamp, z } from "../openapi";
import { unitDimensionSchema } from "./schema";

export const unitSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    code: z.string(),
    name: z.string(),
    dimension: unitDimensionSchema,
    decimals: z.number().int(),
    active: z.boolean(),
    standardCode: z.string().nullable().openapi({
      description:
        "The standard list's code for seeded units (the web shows a translated name), null for custom units.",
    }),
    protected: z.boolean().openapi({
      description: "Each: can't be renamed, turned off or deleted.",
    }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("Unit");

export const unitConversionSchema = z
  .object({
    id: z.string(),
    fromUnitId: z.string(),
    toUnitId: z.string(),
    factor: z.string(),
  })
  .openapi("UnitConversion");

export const unitListSchema = z
  .object({
    units: z.array(unitSchema),
    conversions: z.array(unitConversionSchema),
  })
  .openapi("UnitList");

export const deletedSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedUnitRecord");
