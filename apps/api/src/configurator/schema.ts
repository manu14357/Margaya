import {
  COMPLIANCE_REGULATIONS,
  COMPLIANCE_STATUSES,
  CONFIGURATOR_PARAMETER_TYPES,
  CONFIGURATOR_RULE_KINDS,
  ENGINEERING_BOM_ACTIONS,
  MATERIAL_PROPERTY_KINDS,
  PROCESS_OUTPUT_KINDS,
} from "../database/schema";
import { z } from "../openapi";
import { FILE_ROLES } from "../record-file/schema";
import { isValidDateString } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  MAX_IMPORT_FILES,
  MAX_IMPORT_ITEMS,
  MAX_IMPORT_LINES,
  MAX_LABEL,
  MAX_OPTIONS,
  MAX_TEXT,
} from "./types";

// Request schemas of the configurator and engineering routes.

const id = z.string().min(1).max(64);
const label = z.string().max(MAX_LABEL);
const longText = z.string().max(MAX_TEXT);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,12})?$/, {
    message: "A decimal number as text, zero or above",
  })
  .openapi({ description: "A decimal number as text, for example 12.5." });
const signed = z
  .string()
  .trim()
  .regex(/^-?\d{1,12}(\.\d{1,6})?$/, { message: "A number as text" });
const day = z
  .string()
  .refine(isValidDateString, { message: "Not a calendar date (YYYY-MM-DD)" });
const expression = z.string().max(500).nullable().optional().openapi({
  description:
    "A rule expression: question keys, numbers, quoted text, yes/no, + - * /, = != < <= > >=, and/or/not, if(test, a, b), min, max, round, ceil, floor. Empty clears it.",
});

export const workspaceParam = z.object({ workspaceId: id });
export const itemParam = z.object({ itemId: id });
export const groupParam = itemParam.extend({ groupId: id });
export const parameterParam = itemParam.extend({ parameterId: id });
export const ruleParam = itemParam.extend({ ruleId: id });
export const ebomLineParam = itemParam.extend({ lineId: id });
export const formulaOutputParam = itemParam.extend({ outputId: id });
export const configurationParam = workspaceParam.extend({
  configurationId: id,
});
export const propertyParam = workspaceParam.extend({ propertyId: id });
export const substanceParam = workspaceParam.extend({ substanceId: id });
export const declarationParam = workspaceParam.extend({ declarationId: id });
export const supplierParam = workspaceParam.extend({ supplierId: id });
export const orderParam = workspaceParam.extend({ orderId: id });
export const orderOutputParam = orderParam.extend({ outputId: id });
export const quoteParam = workspaceParam.extend({ quoteId: id });
export const quoteLineParam = quoteParam.extend({ lineId: id });

const answers = z
  .record(
    z.string().max(40),
    z.union([z.string().max(MAX_LABEL), z.number(), z.boolean(), z.null()]),
  )
  .refine((value) => Object.keys(value).length <= 100, {
    message: "At most 100 answers",
  })
  .openapi({
    description:
      "Answers by question key: a number for a number question, one of its choices for a choice, true or false for yes/no.",
  });

export const answersBody = z.object({ answers });

export const quoteConfigureBody = z.object({
  answers,
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const groupBody = z.object({
  groupId: id.optional().openapi({ description: "Left out: a new group." }),
  name: label,
  position: z.number().int().min(0).max(1000).optional(),
});

export const parameterBody = z.object({
  parameterId: id
    .optional()
    .openapi({ description: "Left out: a new question." }),
  key: z.string().max(40).openapi({
    description:
      "What rules call it: a lower case letter, then letters, digits or _.",
  }),
  label,
  type: z.enum(CONFIGURATOR_PARAMETER_TYPES),
  groupId: id.nullable().optional(),
  options: z.array(label).max(MAX_OPTIONS).optional(),
  unit: z.string().max(20).nullable().optional(),
  min: signed.nullable().optional(),
  max: signed.nullable().optional(),
  defaultValue: z.string().max(MAX_LABEL).nullable().optional(),
  required: z.boolean().optional(),
  help: z.string().max(500).nullable().optional(),
  position: z.number().int().min(0).max(1000).optional(),
});

export const ruleBody = z.object({
  ruleId: id.optional().openapi({ description: "Left out: a new rule." }),
  kind: z.enum(CONFIGURATOR_RULE_KINDS),
  label: label.nullable().optional(),
  componentItemId: id.nullable().optional().openapi({
    description:
      "line rules: the component of a BOM line of the active method.",
  }),
  operationName: label.nullable().optional().openapi({
    description: "operation rules: the name of a step of the active method.",
  }),
  parameterId: id.nullable().optional().openapi({
    description: "allowed rules: the question it narrows.",
  }),
  expressions: z
    .object({
      when: expression,
      quantity: expression,
      amount: expression,
      setup: expression,
      run: expression,
      min: expression,
      max: expression,
    })
    .partial()
    .optional(),
  options: z.array(label).max(MAX_OPTIONS).optional(),
  message: z.string().max(500).nullable().optional(),
  position: z.number().int().min(0).max(10000).optional(),
});

export const propertyBody = z.object({
  propertyId: id.optional(),
  kind: z.enum(MATERIAL_PROPERTY_KINDS),
  code: z.string().max(10),
  name: label,
  parentId: id.nullable().optional(),
  position: z.number().int().min(0).max(10000).optional(),
  archived: z.boolean().optional(),
});

export const engineeringSettingsBody = z.object({
  materialNumberPattern: z.string().max(80).nullable().openapi({
    description:
      "Tokens {substance} {form} {grade} {finish} {dimension} and plain text, for example {substance}-{form}-{dimension}. Null: material items take the item sequence.",
  }),
});

const materialChoice = {
  substanceId: id.nullable().optional(),
  formId: id.nullable().optional(),
  gradeId: id.nullable().optional(),
  finishId: id.nullable().optional(),
  dimensionId: id.nullable().optional(),
};
export const itemMaterialBody = z.object(materialChoice);
export const materialItemBody = z.object({
  ...materialChoice,
  name: label.nullable().optional(),
  unitId: id.nullable().optional(),
});

const ebomLineFields = {
  quantity: decimal,
  reference: z.string().max(MAX_TEXT).nullable().optional(),
  note: longText.nullable().optional(),
  mbomAction: z.enum(ENGINEERING_BOM_ACTIONS).optional().openapi({
    description:
      "keep: a line as it is; phantom: its own EBOM lines instead; leave_out: not in the manufacturing BOM.",
  }),
  lineType: z
    .enum(["sub_assembly", "kit", "bought", "stock"])
    .nullable()
    .optional(),
};
export const ebomLineBody = z.object({
  componentItemId: id,
  ...ebomLineFields,
});
export const ebomLinePatch = z.object(ebomLineFields).partial();
export const buildMbomBody = z.object({
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const substanceBody = z.object({
  substanceId: id.optional(),
  regulation: z.enum(COMPLIANCE_REGULATIONS),
  name: label,
  casNumber: z.string().max(20).nullable().optional(),
  note: longText.nullable().optional(),
  archived: z.boolean().optional(),
});

export const declarationBody = z.object({
  regulation: z.enum(COMPLIANCE_REGULATIONS),
  itemId: id.nullable().optional(),
  supplierId: id.nullable().optional(),
  status: z.enum(COMPLIANCE_STATUSES),
  exemption: label.nullable().optional(),
  validUntil: day.nullable().optional(),
  documentUrl: z.string().max(2000).nullable().optional(),
  note: longText.nullable().optional(),
  substances: z
    .array(
      z.object({
        substanceId: id,
        ppm: z.string().max(14).nullable().optional(),
      }),
    )
    .max(200)
    .optional(),
});

export const formulaQuery = z.object({
  quantity: decimal
    .optional()
    .openapi({ description: "Scale to this many units. Left out: one batch." }),
});
export const formulaBody = z.object({ batchSize: decimal });
export const formulaOutputBody = z.object({
  outputItemId: id,
  kind: z.enum(PROCESS_OUTPUT_KINDS),
  quantity: decimal.openapi({
    description: "Per batch, in the output item's unit.",
  }),
});

export const receiveOutputBody = z.object({
  quantity: decimal,
  binId: id.nullable().optional(),
  postingDate: day.optional(),
  acknowledgedWarnings: acknowledgedWarningsField,
});

const key = z.string().trim().min(1).max(200);
export const importBody = z.object({
  items: z
    .array(
      z.object({
        key: key.openapi({
          description:
            "The item's key in the other system; kept as its external reference.",
        }),
        number: z.string().max(60).nullable().optional(),
        name: label,
        kind: z
          .enum(["part", "material", "tool", "consumable", "service"])
          .optional(),
        unit: z
          .string()
          .max(20)
          .nullable()
          .optional()
          .openapi({ description: "A unit code of this workspace." }),
        supply: z.enum(["make", "buy", "stock"]).optional(),
        description: longText.nullable().optional(),
        externalUrl: z.string().max(2000).nullable().optional(),
      }),
    )
    .max(MAX_IMPORT_ITEMS)
    .default([]),
  bomLines: z
    .array(
      z.object({
        parentKey: key,
        componentKey: key,
        quantity: decimal,
        lineType: z
          .enum(["sub_assembly", "kit", "bought", "stock"])
          .nullable()
          .optional(),
      }),
    )
    .max(MAX_IMPORT_LINES)
    .default([]),
  files: z
    .array(
      z.object({
        itemKey: key,
        fileName: z.string().trim().min(1).max(255),
        mimeType: z.string().trim().min(1).max(200),
        contentBase64: z.string().min(1),
        role: z.enum(FILE_ROLES).optional(),
        revisionLabel: z.string().max(40).nullable().optional(),
      }),
    )
    .max(MAX_IMPORT_FILES)
    .default([]),
});
