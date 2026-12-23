import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

// Responses of the make-method routes. Quantities and minutes are decimal
// strings. Only the cost roll-up responses carry money, and only to callers
// with cost:read.

const methodStatus = z.enum(["draft", "active", "archived"]);
const lineType = z.enum(["sub_assembly", "kit", "bought", "stock"]);
const operationType = z.enum(["process", "assembly", "inspection"]);
const stepKind = z.enum(["pass_fail", "number", "text", "photo", "list"]);

const namedRef = z
  .object({ id: z.string(), name: z.string() })
  .openapi("ItemMethodNamedRef");

export const itemMethodRefSchema = z
  .object({ id: z.string(), version: z.number().int(), status: z.string() })
  .openapi("ItemMethodRef");

const changeRef = z
  .object({ id: z.string(), number: z.string(), stage: z.string() })
  .openapi("ItemMethodChangeRef");

export const itemMethodSummarySchema = z
  .object({
    id: z.string(),
    version: z.number().int(),
    status: methodStatus,
    note: z.string().nullable(),
    changeRequest: changeRef.nullable(),
    lineCount: z.number().int(),
    operationCount: z.number().int(),
    activatedAt: nullableResponseTimestamp,
    activatedBy: z.string().nullable(),
    archivedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("ItemMethodSummary");

export const itemMethodListSchema = z
  .object({ itemId: z.string(), methods: z.array(itemMethodSummarySchema) })
  .openapi("ItemMethodList");

const itemRef = z
  .object({
    id: z.string(),
    number: z.string(),
    revision: z.string(),
    name: z.string(),
  })
  .openapi("ItemMethodItemRef");

export const itemMethodLineSchema = z
  .object({
    id: z.string(),
    position: z.number().int(),
    component: itemRef.extend({
      kind: z.string(),
      supply: z.string(),
      unitId: z.string(),
      unitCode: z.string().nullable(),
      active: z.boolean(),
      revisionStatus: z.string(),
      outdated: z.boolean().openapi({
        description: "Another revision of this number is the current one.",
      }),
      picture: z
        .object({
          fileId: z.string(),
          source: z.enum(["thumbnail", "model"]),
        })
        .nullable()
        .optional()
        .openapi({
          description:
            "The item's picture: the record file itself for a chosen thumbnail, else its /poster.",
        }),
    }),
    componentMethod: itemMethodRefSchema.nullable(),
    quantity: z.string(),
    unitId: z.string(),
    unitCode: z.string().nullable(),
    conversionFactor: z.string().nullable().openapi({
      description: "Component units per line unit, when the units differ",
    }),
    scrapPercent: z.string(),
    lineType,
    operationId: z.string().nullable(),
    note: z.string().nullable(),
    consume: z.enum(["manual", "backflush"]).openapi({
      description:
        "How a work order takes it: by hand, or by itself as pieces are done.",
    }),
  })
  .openapi("ItemMethodLine");

export const itemOperationStepSchema = z
  .object({
    id: z.string(),
    position: z.number().int(),
    kind: stepKind,
    label: z.string(),
    help: z.string().nullable(),
    required: z.boolean(),
    min: z.string().nullable(),
    max: z.string().nullable(),
    unit: z.string().nullable(),
    options: z.array(z.string()),
  })
  .openapi("ItemOperationStep");

export const itemOperationToolSchema = z
  .object({
    id: z.string(),
    position: z.number().int(),
    quantity: z.string(),
    note: z.string().nullable(),
    tool: itemRef,
  })
  .openapi("ItemOperationTool");

export const itemOperationParameterSchema = z
  .object({
    id: z.string(),
    position: z.number().int(),
    key: z.string(),
    value: z.string(),
    unit: z.string().nullable(),
  })
  .openapi("ItemOperationParameter");

export const itemMethodOperationSchema = z
  .object({
    id: z.string(),
    position: z.number().int(),
    name: z.string(),
    type: operationType,
    process: namedRef.nullable(),
    workCenter: namedRef.nullable(),
    workCenterText: z.string().nullable(),
    setupMinutes: z.string(),
    runMinutes: z.string(),
    parallel: z.boolean(),
    instruction: z.string().nullable(),
    // name is null when the checklist's project is hidden from the caller.
    inspectionChecklist: z
      .object({ id: z.string(), name: z.string().nullable() })
      .nullable(),
    workInstruction: z
      .object({
        id: z.string(),
        number: z.string(),
        name: z.string(),
        archived: z.boolean(),
      })
      .nullable(),
    workInstructionRequired: z.boolean(),
    skill: namedRef.nullable(),
    steps: z.array(itemOperationStepSchema),
    tools: z.array(itemOperationToolSchema),
    parameters: z.array(itemOperationParameterSchema),
  })
  .openapi("ItemMethodOperation");

export const itemMethodDetailSchema = z
  .object({
    method: z.object({
      id: z.string(),
      itemId: z.string(),
      version: z.number().int(),
      status: methodStatus,
      note: z.string().nullable(),
      activatedAt: nullableResponseTimestamp,
      activatedBy: z.string().nullable(),
      archivedAt: nullableResponseTimestamp,
      createdAt: responseTimestamp,
      updatedAt: responseTimestamp,
    }),
    item: itemRef.extend({
      kind: z.string(),
      supply: z.string(),
      revisionStatus: z.string(),
    }),
    changeRequest: changeRef.extend({ taskId: z.string() }).nullable(),
    lock: z
      .object({
        editable: z.boolean(),
        reason: z
          .enum([
            "not_draft",
            "change_frozen",
            "release_enforced",
            "change_owned",
          ])
          .nullable(),
        needsAcknowledgement: z.boolean().openapi({
          description:
            "Writes answer 409 with a warning to acknowledge (release control warn on a released revision)",
        }),
      })
      .openapi("ItemMethodLock"),
    lines: z.array(itemMethodLineSchema),
    operations: z.array(itemMethodOperationSchema),
  })
  .openapi("ItemMethodDetail");

export const itemMethodDeletedSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("ItemMethodDeleted");

export const itemMethodActivationSchema = z
  .object({
    method: itemMethodRefSchema,
    archivedMethodId: z.string().nullable(),
    repointedLineCount: z.number().int().openapi({
      description:
        "Parent BOM lines moved from another version of this item to the one just activated",
    }),
    repointedMethodIds: z.array(z.string()),
  })
  .openapi("ItemMethodActivation");

export const bomNodeSchema = z
  .object({
    key: z.string(),
    parentKey: z.string().nullable(),
    level: z.number().int(),
    lineId: z.string(),
    itemId: z.string(),
    number: z.string(),
    revision: z.string(),
    name: z.string(),
    kind: z.string(),
    supply: z.string(),
    lineType: z.string(),
    quantityPer: z.string(),
    extendedQuantity: z.string(),
    extendedWithScrap: z.string(),
    scrapPercent: z.string(),
    unitCode: z.string().nullable(),
    operationName: z.string().nullable(),
    method: itemMethodRefSchema.nullable(),
    hasChildren: z.boolean(),
    cycle: z.boolean(),
  })
  .openapi("ItemBomNode");

export const bomSchema = z
  .object({
    itemId: z.string(),
    method: itemMethodRefSchema.nullable(),
    nodes: z.array(bomNodeSchema),
    truncated: z.boolean(),
    depth: z.number().int(),
    maxNodes: z.number().int(),
  })
  .openapi("ItemBom");

export const whereUsedSchema = z
  .object({
    itemId: z.string(),
    parents: z.array(
      z.object({
        lineId: z.string(),
        quantity: z.string(),
        lineType: z.string(),
        method: itemMethodRefSchema,
        item: itemRef.extend({ revisionStatus: z.string() }),
        changeRequest: changeRef.nullable(),
      }),
    ),
    tools: z.array(
      z.object({
        operationId: z.string(),
        operationName: z.string(),
        method: itemMethodRefSchema,
        item: itemRef,
      }),
    ),
    tasks: z.array(
      z.object({
        taskId: z.string(),
        key: z.string(),
        title: z.string(),
        status: z.string(),
        statusName: z.string().nullable(),
        group: z.string().nullable(),
        archived: z.boolean(),
        projectId: z.string(),
        projectName: z.string(),
        role: z.string().nullable(),
      }),
    ),
    projects: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        taskCount: z.number().int(),
      }),
    ),
    inspectionChecklists: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        projectId: z.string(),
        archived: z.boolean(),
      }),
    ),
    changeRequests: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        stage: z.string(),
        taskId: z.string(),
        projectId: z.string().nullable(),
      }),
    ),
    truncated: z.boolean(),
  })
  .openapi("ItemWhereUsed");

export const itemMethodOptionsSchema = z
  .object({
    workCenters: z.array(namedRef),
    processes: z.array(namedRef.extend({ type: z.string() })),
    inspectionChecklists: z.array(namedRef),
  })
  .openapi("ItemMethodOptions");

const minor = z.number().nullable();

export const itemCostRollupSummarySchema = z
  .object({
    id: z.string(),
    itemId: z.string(),
    methodId: z.string().nullable(),
    methodVersion: z.number().int().nullable(),
    lotSize: z.number(),
    currency: z.string(),
    rateDate: z.string(),
    materialMinor: minor,
    labourMinor: minor,
    machineMinor: minor,
    overheadMinor: minor,
    totalMinor: minor,
    amountsHidden: z.boolean().openapi({
      description: "True when the caller lacks cost:read; amounts are null",
    }),
    ranBy: z.string().nullable(),
    ranAt: responseTimestamp,
  })
  .openapi("ItemCostRollupSummary");

export const itemCostRollupSchema = itemCostRollupSummarySchema
  .extend({
    detail: z
      .object({
        nodes: z.array(z.unknown()),
        operations: z.array(z.unknown()),
        missingCosts: z.array(z.unknown()),
        missingRates: z.array(z.unknown()),
        assumedCosts: z.array(z.unknown()),
        truncated: z.boolean(),
      })
      .nullable(),
  })
  .openapi("ItemCostRollup");

export const itemCostRollupListSchema = z
  .object({ rollups: z.array(itemCostRollupSummarySchema) })
  .openapi("ItemCostRollupList");
