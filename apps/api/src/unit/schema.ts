import {
  fitsQuantityColumn,
  isDecimalString,
  UNIT_CODE_MAX_LENGTH,
  UNIT_DIMENSIONS,
  UNIT_MAX_DECIMALS,
  UNIT_NAME_MAX_LENGTH,
  UNIT_SYSTEMS,
} from "@margaya/apps";
import { z } from "../openapi";

export const workspaceIdParam = z.object({ workspaceId: z.string() });
export const unitIdParam = z.object({ unitId: z.string() });
export const conversionIdParam = z.object({ conversionId: z.string() });

export const unitDimensionSchema = z.enum(UNIT_DIMENSIONS).openapi({
  description: "What the unit measures. Fixed once the unit exists.",
});

export const unitSystemSchema = z.enum(UNIT_SYSTEMS);

/**
 * An app quantity: a decimal string (never a float) that fits
 * `numeric(18, 6)`. Other apps reuse this for every quantity field.
 */
export const quantitySchema = z
  .string()
  .refine(isDecimalString, "Use a decimal number such as 12.5")
  .refine(fitsQuantityColumn, "The quantity is too large")
  .openapi({
    description:
      "A decimal number as a string, at most 6 decimal places are kept (rounded half away from zero).",
    example: "12.5",
  });

export const listUnitsQuery = z.object({
  includeInactive: z
    .enum(["true", "false"])
    .optional()
    .openapi({ description: "Also list inactive units (default true)." }),
});

const code = z
  .string()
  .trim()
  .min(1)
  .max(UNIT_CODE_MAX_LENGTH)
  .regex(/^\S+$/, "A unit code has no spaces")
  .openapi({
    description:
      "Short code, case kept (kg, mm). Two codes may not differ only by case.",
  });
const name = z.string().trim().min(1).max(UNIT_NAME_MAX_LENGTH);
const decimals = z.number().int().min(0).max(UNIT_MAX_DECIMALS).openapi({
  description: "Decimal places a quantity in this unit may carry (0 to 6).",
});

export const createUnitBody = z.object({
  code,
  name,
  dimension: unitDimensionSchema,
  decimals: decimals.optional(),
});

export const updateUnitBody = z.object({
  code: code.optional(),
  name: name.optional(),
  decimals: decimals.optional(),
  active: z.boolean().optional().openapi({
    description:
      "false hides the unit from pickers; records that use it keep it. Each can't be turned off.",
  }),
});

export const setUnitSystemBody = z.object({
  system: unitSystemSchema.openapi({
    description:
      "Turns on the standard units of this system and turns off the standard units of the other one. Counts and time stay on; custom units are untouched.",
  }),
});

const factor = z
  .string()
  .refine(isDecimalString, "Use a decimal number such as 0.0254")
  .refine(
    (value) => !value.startsWith("-") && /[1-9]/.test(value),
    "The factor must be more than zero",
  )
  .refine((value) => {
    const [whole = "", fraction = ""] = value.split(".");
    return whole.replace(/^0+/, "").length <= 12 && fraction.length <= 12;
  }, "Use at most 12 digits before and 12 after the point")
  .openapi({
    description: "How many target units one source unit equals.",
    example: "0.0254",
  });

export const createConversionBody = z.object({
  fromUnitId: z.string(),
  toUnitId: z.string(),
  factor,
});

export const updateConversionBody = z.object({ factor });
