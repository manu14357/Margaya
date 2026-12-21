import {
  COMPLIANCE_REGULATIONS,
  COMPLIANCE_STATUSES,
  CONFIGURATOR_PARAMETER_TYPES,
  CONFIGURATOR_RULE_KINDS,
  ENGINEERING_BOM_ACTIONS,
  MATERIAL_PROPERTY_KINDS,
  PROCESS_OUTPUT_KINDS,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

// Response schemas of the configurator and engineering routes. Money
// (price adjustments and price lines) is null without sales_price:read.

const when = responseTimestamp;
const money = z.string().nullable().openapi({
  description: "Null without sales_price:read.",
});
const answerValue = z.union([z.string(), z.number(), z.boolean()]);

export const okSchema = z
  .object({ ok: z.literal(true) })
  .openapi("ConfiguratorOk");

export const familyListSchema = z
  .array(
    z.object({
      itemId: z.string(),
      number: z.string(),
      revision: z.string(),
      name: z.string(),
      revisionNumber: z.number().int(),
      parameterCount: z.number().int(),
      ruleCount: z.number().int(),
      updatedAt: when,
    }),
  )
  .openapi("ConfiguratorFamilyList");

const groupSchema = z.object({
  id: z.string(),
  name: z.string(),
  position: z.number().int(),
});

const parameterSchema = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string(),
  type: z.enum(CONFIGURATOR_PARAMETER_TYPES),
  groupId: z.string().nullable(),
  options: z.array(z.string()),
  unit: z.string().nullable(),
  min: z.string().nullable(),
  max: z.string().nullable(),
  defaultValue: z.string().nullable(),
  required: z.boolean(),
  help: z.string().nullable(),
  position: z.number().int(),
});

const ruleSchema = z.object({
  id: z.string(),
  kind: z.enum(CONFIGURATOR_RULE_KINDS),
  label: z.string().nullable(),
  componentItemId: z.string().nullable(),
  componentNumber: z.string().nullable(),
  componentName: z.string().nullable(),
  operationName: z.string().nullable(),
  parameterId: z.string().nullable(),
  hidden: z.boolean().openapi({
    description:
      "True for a price rule when the caller can't see sales prices: its name, expressions and message are left out.",
  }),
  expressions: z.record(z.string(), z.string()).openapi({
    description:
      "The typed text of each expression, by name (when, quantity, amount, setup, run, min, max).",
  }),
  options: z.array(z.string()),
  message: z.string().nullable(),
  position: z.number().int(),
});

export const familySchema = z
  .object({
    configurable: z.boolean(),
    revision: z.number().int().nullable(),
    currency: z.string().nullable(),
    method: z.object({ id: z.string(), version: z.number().int() }).nullable(),
    groups: z.array(groupSchema),
    parameters: z.array(parameterSchema),
    rules: z.array(ruleSchema),
    lines: z.array(
      z.object({
        id: z.string(),
        componentItemId: z.string(),
        number: z.string(),
        name: z.string(),
        quantity: z.string(),
        unitCode: z.string().nullable(),
        lineType: z.string(),
        operationName: z.string().nullable(),
      }),
    ),
    operations: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        setupMinutes: z.string(),
        runMinutes: z.string(),
      }),
    ),
  })
  .openapi("ConfiguratorFamily");

const bomLineSchema = z.object({
  componentItemId: z.string(),
  number: z.string(),
  name: z.string(),
  quantity: z.string(),
  unitCode: z.string().nullable(),
  lineType: z.string(),
  operationName: z.string().nullable(),
});
const operationSchema = z.object({
  methodOperationId: z.string(),
  name: z.string(),
  setupMinutes: z.string(),
  runMinutes: z.string(),
});
const priceLineSchema = z.object({ label: z.string(), amount: z.string() });

export const previewSchema = z
  .object({
    answers: z.record(z.string(), answerValue),
    problems: z.array(
      z.object({
        key: z.string().nullable(),
        ruleId: z.string().nullable(),
        message: z.string(),
      }),
    ),
    allowed: z.array(
      z.object({
        key: z.string(),
        min: z.number().nullable(),
        max: z.number().nullable(),
        options: z.array(z.string()).nullable(),
      }),
    ),
    bom: z.array(bomLineSchema.extend({ ruleId: z.string().nullable() })),
    leftOut: z.array(
      z.object({
        componentItemId: z.string(),
        number: z.string(),
        name: z.string(),
      }),
    ),
    routing: z.array(operationSchema.extend({ ruleId: z.string().nullable() })),
    operationsLeftOut: z.array(z.string()),
    priceLines: z
      .array(priceLineSchema)
      .nullable()
      .openapi({ description: "Null without sales_price:read." }),
    priceAdjustment: money,
    currency: z.string(),
    summary: z.string(),
    unmatchedRules: z.array(z.string()),
    method: z.object({ id: z.string(), version: z.number().int() }).nullable(),
  })
  .openapi("ConfiguratorPreview");

export const configurationSchema = z
  .object({
    id: z.string(),
    itemId: z.string(),
    methodId: z.string().nullable(),
    methodVersion: z.number().int().nullable(),
    familyRevision: z.number().int(),
    answers: z.record(z.string(), answerValue),
    summary: z.string(),
    bom: z.array(bomLineSchema),
    routing: z.array(operationSchema),
    priceAdjustment: money,
    priceLines: z.array(priceLineSchema).nullable(),
    currency: z.string(),
    createdAt: when,
  })
  .openapi("ItemConfiguration");

export const maybeConfigurationSchema = configurationSchema
  .nullable()
  .openapi("ItemConfigurationOrNone");

export const quoteConfigureSchema = z
  .object({
    configuration: configurationSchema,
    priced: z.boolean().openapi({
      description:
        "Whether the line's prices were set: false when the quote is in another currency, the item has no list price or the caller can't see sales prices.",
    }),
  })
  .openapi("QuoteLineConfigured");

export const lineConfigurationsSchema = z
  .record(z.string(), configurationSchema)
  .openapi("LineConfigurations", {
    description: "By quote or sales order line id.",
  });

export const materialPropertyListSchema = z
  .array(
    z.object({
      id: z.string(),
      kind: z.enum(MATERIAL_PROPERTY_KINDS),
      code: z.string(),
      name: z.string(),
      parentId: z.string().nullable(),
      position: z.number().int(),
      archivedAt: nullableResponseTimestamp,
    }),
  )
  .openapi("MaterialPropertyList");

export const engineeringSettingsSchema = z
  .object({ materialNumberPattern: z.string().nullable() })
  .openapi("EngineeringSettings");

export const itemMaterialSchema = z
  .object({
    substanceId: z.string().nullable(),
    formId: z.string().nullable(),
    gradeId: z.string().nullable(),
    finishId: z.string().nullable(),
    dimensionId: z.string().nullable(),
    name: z.string(),
    suggestedNumber: z.string().nullable(),
  })
  .nullable()
  .openapi("ItemMaterial");

export const createdItemSchema = z
  .object({ id: z.string(), number: z.string(), name: z.string() })
  .openapi("ConfiguratorCreatedItem");

export const ebomSchema = z
  .object({
    exists: z.boolean(),
    changedAt: nullableResponseTimestamp,
    reviewNeeded: z.boolean(),
    reviewedAt: nullableResponseTimestamp,
    mbomBuiltAt: nullableResponseTimestamp,
    mbomBuilt: z
      .object({ version: z.number().int(), status: z.string() })
      .nullable(),
    mbomMethod: z
      .object({ version: z.number().int(), status: z.string() })
      .nullable(),
    lines: z.array(
      z.object({
        id: z.string(),
        componentItemId: z.string(),
        number: z.string(),
        revision: z.string(),
        name: z.string(),
        supply: z.string(),
        unitCode: z.string(),
        quantity: z.string(),
        reference: z.string().nullable(),
        note: z.string().nullable(),
        mbomAction: z.enum(ENGINEERING_BOM_ACTIONS),
        lineType: z.string().nullable(),
        position: z.number().int(),
      }),
    ),
    compare: z.array(
      z.object({
        componentItemId: z.string(),
        number: z.string(),
        name: z.string(),
        unitCode: z.string().nullable(),
        ebomQuantity: z.string().nullable(),
        mbomQuantity: z.string().nullable(),
        status: z.enum(["same", "quantity", "only_ebom", "only_mbom"]),
      }),
    ),
    warnings: z.array(z.string()),
  })
  .openapi("EngineeringBom");

export const builtMbomSchema = z
  .object({ methodId: z.string(), version: z.number().int() })
  .openapi("BuiltManufacturingBom");

export const ebomReviewListSchema = z
  .array(z.object({ itemId: z.string(), number: z.string(), name: z.string() }))
  .openapi("EngineeringBomReviewList");

export const substanceListSchema = z
  .array(
    z.object({
      id: z.string(),
      regulation: z.enum(COMPLIANCE_REGULATIONS),
      name: z.string(),
      casNumber: z.string().nullable(),
      note: z.string().nullable(),
      archivedAt: nullableResponseTimestamp,
    }),
  )
  .openapi("ComplianceSubstanceList");

const declarationSchema = z.object({
  id: z.string(),
  regulation: z.enum(COMPLIANCE_REGULATIONS),
  itemId: z.string().nullable(),
  supplierId: z.string().nullable(),
  supplierName: z.string().nullable(),
  status: z.enum(COMPLIANCE_STATUSES),
  exemption: z.string().nullable(),
  validUntil: z.string().nullable(),
  documentUrl: z.string().nullable(),
  note: z.string().nullable(),
  updatedAt: when,
  substances: z.array(
    z.object({
      substanceId: z.string(),
      name: z.string(),
      casNumber: z.string().nullable(),
      ppm: z.string().nullable(),
    }),
  ),
});

export const declarationListSchema = z
  .array(
    declarationSchema.extend({
      itemNumber: z.string().nullable().optional(),
      itemName: z.string().nullable().optional(),
    }),
  )
  .openapi("ComplianceDeclarationList");

export const savedDeclarationSchema = z
  .object({ id: z.string() })
  .openapi("ComplianceDeclarationSaved");

export const complianceReportSchema = z
  .object({
    itemId: z.string(),
    today: z.string(),
    truncated: z.boolean(),
    regulations: z.array(
      z.object({
        regulation: z.enum(COMPLIANCE_REGULATIONS),
        status: z.enum(COMPLIANCE_STATUSES),
        counts: z.object({
          compliant: z.number().int(),
          exempt: z.number().int(),
          notCompliant: z.number().int(),
          unknown: z.number().int(),
        }),
        nodes: z.array(
          z.object({
            key: z.string(),
            parentKey: z.string().nullable(),
            level: z.number().int(),
            itemId: z.string(),
            number: z.string(),
            revision: z.string(),
            name: z.string(),
            hasChildren: z.boolean(),
            status: z.enum(COMPLIANCE_STATUSES),
            source: z.enum([
              "item",
              "supplier_item",
              "supplier",
              "components",
              "none",
            ]),
            substances: z.array(z.string()),
          }),
        ),
      }),
    ),
  })
  .openapi("ComplianceReport");

export const formulaSchema = z
  .object({
    formula: z
      .object({
        batchSize: z.string(),
        quantity: z.string(),
        batches: z.string(),
        methodVersion: z.number().int().nullable(),
        ingredients: z.array(
          z.object({
            itemId: z.string(),
            number: z.string(),
            name: z.string(),
            unitCode: z.string().nullable(),
            perBatch: z.string(),
            quantity: z.string(),
          }),
        ),
        outputs: z.array(
          z.object({
            id: z.string(),
            itemId: z.string(),
            number: z.string(),
            name: z.string(),
            unitCode: z.string(),
            kind: z.enum(PROCESS_OUTPUT_KINDS),
            perBatch: z.string(),
            quantity: z.string(),
          }),
        ),
      })
      .nullable(),
  })
  .openapi("ItemFormula");

export const orderOutputListSchema = z
  .array(
    z.object({
      id: z.string(),
      itemId: z.string(),
      number: z.string(),
      name: z.string(),
      unitCode: z.string(),
      kind: z.enum(PROCESS_OUTPUT_KINDS),
      quantityPer: z.string(),
      plannedQuantity: z.string(),
      expectedQuantity: z.string(),
      receivedQuantity: z.string(),
    }),
  )
  .openapi("WorkOrderOutputList");

export const importResultSchema = z
  .object({
    summary: z.object({
      created: z.number().int(),
      updated: z.number().int(),
      boms: z.number().int(),
      files: z.number().int(),
      unchanged: z.number().int(),
      failed: z.number().int(),
    }),
    outcomes: z.array(
      z.object({
        section: z.enum(["item", "bom", "file"]),
        key: z.string(),
        action: z.enum(["created", "updated", "unchanged", "failed"]),
        message: z.string().optional(),
      }),
    ),
  })
  .openapi("EngineeringImportResult");
