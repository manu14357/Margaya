import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting/preflight";

// Request schemas of the make-method routes. Quantities and minutes are
// decimal strings (the shared precision rule), never floats.

const id = z.string().min(1).max(64);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,12})?$/, "A decimal number such as 2 or 0.25");
const shortText = (max: number) => z.string().trim().max(max);

export const itemIdParam = z.object({
  itemId: id.openapi({ param: { name: "itemId", in: "path" } }),
});
export const methodIdParam = z.object({
  methodId: id.openapi({ param: { name: "methodId", in: "path" } }),
});
export const lineIdParam = z.object({
  lineId: id.openapi({ param: { name: "lineId", in: "path" } }),
});
export const operationIdParam = z.object({
  operationId: id.openapi({ param: { name: "operationId", in: "path" } }),
});
export const stepIdParam = z.object({
  stepId: id.openapi({ param: { name: "stepId", in: "path" } }),
});
export const toolIdParam = z.object({
  toolId: id.openapi({ param: { name: "toolId", in: "path" } }),
});
export const parameterIdParam = z.object({
  parameterId: id.openapi({ param: { name: "parameterId", in: "path" } }),
});
export const rollupIdParam = z.object({
  rollupId: id.openapi({ param: { name: "rollupId", in: "path" } }),
});
export const workspaceIdParam = z.object({
  workspaceId: id.openapi({ param: { name: "workspaceId", in: "path" } }),
});

/** Every write may carry acknowledged warnings (release control "warn"). */
export const acknowledgeBody = z.object({
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const createMethodBody = z.object({
  fromMethodId: id.nullish().openapi({
    description:
      "Copy this version (of this or another item) into the new draft; empty starts blank",
  }),
  note: shortText(2000).nullish(),
});

export const updateMethodBody = z.object({
  note: shortText(2000).nullable(),
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const copyMethodBody = z.object({
  toItemId: id,
  status: z.enum(["draft", "active"]).default("draft"),
  acknowledgedWarnings: acknowledgedWarningsField,
});

const lineType = z.enum(["sub_assembly", "kit", "bought", "stock"]);
const consumeField = z.enum(["manual", "backflush"]).optional().openapi({
  description:
    "How a work order takes it: manual is issued by hand, backflush leaves stock by itself as pieces are finished.",
});

export const createLineBody = z.object({
  componentItemId: id,
  quantity: decimal,
  unitId: id.nullish().openapi({
    description: "The line's unit; the component's own unit when left out",
  }),
  conversionFactor: decimal.nullish().openapi({
    description:
      "Component units per line unit; required when the unit is not the component's",
  }),
  scrapPercent: decimal.nullish(),
  lineType: lineType.nullish().openapi({
    description:
      "sub_assembly or kit for a made component; bought and stock follow the component's supply",
  }),
  componentMethodId: id.nullish(),
  operationId: id.nullish(),
  note: shortText(2000).nullish(),
  consume: consumeField,
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const updateLineBody = z.object({
  componentItemId: id.optional(),
  quantity: decimal.optional(),
  unitId: id.nullish(),
  conversionFactor: decimal.nullish(),
  scrapPercent: decimal.nullish(),
  lineType: lineType.optional(),
  componentMethodId: id.nullish(),
  operationId: id.nullish(),
  note: shortText(2000).nullish(),
  consume: consumeField,
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const reorderBody = z.object({
  ids: z.array(id).max(2000),
  acknowledgedWarnings: acknowledgedWarningsField,
});

const operationFields = {
  name: shortText(200).min(1),
  type: z.enum(["process", "assembly", "inspection"]),
  processId: id.nullish(),
  workCenterId: id.nullish(),
  workCenterText: shortText(200).nullish(),
  setupMinutes: decimal.openapi({ description: "Once per lot" }),
  runMinutes: decimal.openapi({ description: "Per unit" }),
  parallel: z.boolean().openapi({
    description: "Runs alongside the previous operation",
  }),
  instruction: shortText(20000).nullish(),
  inspectionChecklistId: id.nullish(),
  workInstructionId: id.nullish().openapi({
    description:
      "The work instruction to follow. A work order keeps the version that is published when it is released.",
  }),
  workInstructionRequired: z.boolean().optional().openapi({
    description: "The operation can't finish until the instruction is done.",
  }),
  skillId: id.nullish().openapi({
    description:
      "The skill everyone who works on it needs, besides what its process, work center and item ask for (People app).",
  }),
};

export const createOperationBody = z.object({
  ...operationFields,
  type: operationFields.type.default("process"),
  setupMinutes: operationFields.setupMinutes.optional(),
  runMinutes: operationFields.runMinutes.optional(),
  parallel: operationFields.parallel.optional(),
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const updateOperationBody = z.object({
  name: operationFields.name.optional(),
  type: operationFields.type.optional(),
  processId: operationFields.processId,
  workCenterId: operationFields.workCenterId,
  workCenterText: operationFields.workCenterText,
  setupMinutes: operationFields.setupMinutes.optional(),
  runMinutes: operationFields.runMinutes.optional(),
  parallel: operationFields.parallel.optional(),
  instruction: operationFields.instruction,
  inspectionChecklistId: operationFields.inspectionChecklistId,
  workInstructionId: operationFields.workInstructionId,
  workInstructionRequired: operationFields.workInstructionRequired,
  skillId: operationFields.skillId,
  acknowledgedWarnings: acknowledgedWarningsField,
});

const signedDecimal = z
  .string()
  .trim()
  .regex(/^-?\d{1,12}(\.\d{1,6})?$/, "A decimal number");

const stepFields = {
  kind: z.enum(["pass_fail", "number", "text", "photo", "list"]),
  label: shortText(200).min(1),
  help: shortText(2000).nullish(),
  required: z.boolean().optional(),
  min: signedDecimal.nullish(),
  max: signedDecimal.nullish(),
  unit: shortText(20).nullish(),
  options: z.array(shortText(100)).max(50).optional(),
};

export const createStepBody = z.object({
  ...stepFields,
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const updateStepBody = z.object({
  kind: stepFields.kind.optional(),
  label: stepFields.label.optional(),
  help: stepFields.help,
  required: stepFields.required,
  min: stepFields.min,
  max: stepFields.max,
  unit: stepFields.unit,
  options: stepFields.options,
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const createToolBody = z.object({
  toolItemId: id,
  quantity: decimal.optional(),
  note: shortText(500).nullish(),
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const updateToolBody = z.object({
  quantity: decimal.optional(),
  note: shortText(500).nullish(),
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const createParameterBody = z.object({
  key: shortText(100).min(1),
  value: shortText(500),
  unit: shortText(20).nullish(),
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const updateParameterBody = z.object({
  key: shortText(100).min(1).optional(),
  value: shortText(500).optional(),
  unit: shortText(20).nullish(),
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const deleteQuery = z.object({
  acknowledgedWarnings: z.string().max(2000).optional().openapi({
    description: "Comma-separated warning codes the caller accepts",
  }),
});

export const bomQuery = z.object({
  depth: z.coerce.number().int().min(1).max(50).optional(),
  maxNodes: z.coerce.number().int().min(1).max(10000).optional(),
  methodId: id.optional().openapi({
    description: "Explode this version instead of the active one",
  }),
});

export const runRollupBody = z.object({
  methodId: id.nullish(),
  lotSize: z.number().positive().max(1e9).optional(),
  assumedCosts: z
    .array(
      z.object({
        itemId: id,
        unitCostMinor: z.number().min(0).max(1e13),
      }),
    )
    .max(1000)
    .nullish()
    .openapi({
      description:
        "What a bought or stocked component is assumed to cost per unit, in minor units, for this run only. Left out, the last run's assumptions are reused.",
    }),
});
