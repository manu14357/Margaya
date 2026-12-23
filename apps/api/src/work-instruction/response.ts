import {
  ITEM_OPERATION_STEP_KINDS,
  WORK_INSTRUCTION_VERSION_STATUSES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { recordFileSchema } from "../record-file/response";
import { STEP_CHANGE_FIELDS } from "./compare";

const itemRef = z
  .object({ id: z.string(), number: z.string(), name: z.string() })
  .openapi("WorkInstructionItem");

const liveVersion = z.object({
  id: z.string(),
  version: z.number().int(),
  stepCount: z.number().int(),
  publishedAt: nullableResponseTimestamp,
  updatedAt: responseTimestamp,
});

const instruction = {
  id: z.string(),
  number: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  status: z.enum(["draft", "published", "archived"]),
  item: itemRef.nullable(),
  published: liveVersion.nullable(),
  draft: liveVersion.nullable(),
  archivedAt: nullableResponseTimestamp,
  createdBy: z.string().nullable(),
  createdAt: responseTimestamp,
  updatedAt: responseTimestamp,
};

export const instructionListSchema = z
  .object({
    instructions: z.array(
      z.object(instruction).openapi("WorkInstructionSummary"),
    ),
    total: z.number().int(),
    nextCursor: z.string().nullable(),
  })
  .openapi("WorkInstructionList");

const versionSummary = z
  .object({
    id: z.string(),
    version: z.number().int(),
    status: z.enum(WORK_INSTRUCTION_VERSION_STATUSES),
    note: z.string().nullable(),
    stepCount: z.number().int(),
    publishedAt: nullableResponseTimestamp,
    publishedBy: z.string().nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("WorkInstructionVersion");

export const instructionSchema = z
  .object({
    ...instruction,
    versions: z.array(versionSummary),
    deletable: z.boolean().openapi({
      description: "Never published, so it can be deleted.",
    }),
  })
  .openapi("WorkInstruction");

const vector = z.array(z.number()).length(3);
const stepModel = z
  .object({
    file: recordFileSchema.openapi({
      description: "The 3D file; its `model` holds the web model and poster.",
    }),
    still: recordFileSchema.nullable().openapi({
      description: "A picture of this view, for where 3D can't be drawn.",
    }),
    shown: z.array(z.string()).openapi({
      description: "Part ids of this step, drawn marked.",
    }),
    ghosted: z.array(z.string()),
    hidden: z.array(z.string()),
    camera: z.object({ position: vector, target: vector }).nullable(),
    move: z
      .object({
        partIds: z.array(z.string()),
        direction: vector.openapi({ description: "A unit vector." }),
        distanceMm: z.number(),
      })
      .nullable(),
  })
  .openapi("WorkInstructionStepModel");

const step = {
  id: z.string(),
  position: z.number().int(),
  title: z.string(),
  content: z.string(),
  videoUrl: z.string().nullable(),
  media: z.array(
    z.object({
      kind: z.enum(["image", "video", "file"]),
      caption: z.string().nullable(),
      file: recordFileSchema,
    }),
  ),
  checkKind: z.enum(ITEM_OPERATION_STEP_KINDS).nullable(),
  checkLabel: z.string().nullable(),
  required: z.boolean(),
  min: z.string().nullable(),
  max: z.string().nullable(),
  unit: z.string().nullable(),
  options: z.array(z.string()),
  model: stepModel.nullable().openapi({
    description:
      "The step on the 3D model; null when it has none or the reader may not open the file.",
  }),
};

export const versionSchema = z
  .object({
    id: z.string(),
    instructionId: z.string(),
    version: z.number().int(),
    status: z.enum(WORK_INSTRUCTION_VERSION_STATUSES),
    note: z.string().nullable(),
    publishedAt: nullableResponseTimestamp,
    steps: z.array(z.object(step).openapi("WorkInstructionStep")),
  })
  .openapi("WorkInstructionVersionDetail");

const stepPlace = z
  .object({ id: z.string(), place: z.number().int(), title: z.string() })
  .nullable();
const comparedVersion = z.object({
  id: z.string(),
  version: z.number().int(),
  status: z.enum(WORK_INSTRUCTION_VERSION_STATUSES),
});
export const comparisonSchema = z
  .object({
    from: comparedVersion,
    to: comparedVersion,
    changes: z.array(
      z.object({
        change: z.enum(["added", "removed", "changed", "moved", "same"]),
        from: stepPlace,
        to: stepPlace,
        fields: z.array(z.enum(STEP_CHANGE_FIELDS)),
      }),
    ),
  })
  .openapi("WorkInstructionComparison");

export const instructionUseSchema = z
  .object({
    operations: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        required: z.boolean(),
        methodVersion: z.number().int(),
        methodStatus: z.string(),
        item: itemRef,
      }),
    ),
    tasks: z.array(
      z.object({
        id: z.string(),
        key: z.string(),
        title: z.string(),
        projectId: z.string(),
        required: z.boolean(),
      }),
    ),
  })
  .openapi("WorkInstructionUse");

const instructionRef = z.object({
  id: z.string(),
  number: z.string(),
  name: z.string(),
});

export const runSummarySchema = z
  .object({
    id: z.string(),
    instruction: instructionRef,
    version: z.number().int(),
    task: z.object({
      id: z.string(),
      key: z.string(),
      title: z.string(),
      projectId: z.string(),
    }),
    operation: z
      .object({
        id: z.string(),
        name: z.string(),
        workOrder: z.object({ id: z.string(), number: z.string() }),
      })
      .nullable(),
    lot: z.object({ id: z.string(), number: z.string() }).nullable(),
    startedAt: responseTimestamp,
    startedBy: z.string().nullable(),
    finishedAt: nullableResponseTimestamp,
    finishedBy: z.string().nullable(),
    overrideReason: z.string().nullable(),
  })
  .openapi("WorkInstructionRunSummary");

export const runListSchema = z
  .object({ runs: z.array(runSummarySchema), more: z.boolean() })
  .openapi("WorkInstructionRunList");

export const runSchema = runSummarySchema
  .extend({
    versionId: z.string(),
    newerVersion: z.number().int().nullable().openapi({
      description:
        "The version published since; this run keeps the one it started with.",
    }),
    steps: z.array(
      z
        .object({
          ...step,
          record: z
            .object({
              value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
              photo: recordFileSchema.nullable(),
              passed: z.boolean().nullable(),
              note: z.string().nullable(),
              recordedBy: z.string().nullable(),
              recordedAt: responseTimestamp,
            })
            .nullable()
            .openapi({ description: "The newest answer, which counts." }),
        })
        .openapi("WorkInstructionRunStep"),
    ),
    canRun: z.boolean(),
    canOverride: z.boolean(),
    canDiscard: z.boolean(),
  })
  .openapi("WorkInstructionRun");

export const targetStateSchema = z
  .object({
    instruction: instructionRef.nullable(),
    version: z
      .object({ id: z.string(), version: z.number().int() })
      .nullable()
      .openapi({ description: "The version a new run starts with." }),
    required: z.boolean(),
    open: runSummarySchema.nullable(),
    finished: runSummarySchema.nullable(),
  })
  .openapi("AssignedWorkInstruction");

export const deletedSchema = z
  .object({ id: z.string() })
  .openapi("DeletedWorkInstructionPart");
