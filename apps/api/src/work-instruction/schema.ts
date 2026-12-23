import { ITEM_OPERATION_STEP_KINDS } from "../database/schema";
import { z } from "../openapi";
import { signatureBodySchema } from "../signature/schema";
import {
  DEFAULT_PAGE,
  MAX_CONTENT,
  MAX_DESCRIPTION,
  MAX_MEDIA_PER_STEP,
  MAX_NAME,
  MAX_NOTE,
  MAX_OPTIONS,
  MAX_PAGE,
  MAX_PART_ID,
  MAX_REASON,
  MAX_STEP_PARTS,
  MAX_STEPS,
  MAX_TEXT_ANSWER,
  MAX_TITLE,
} from "./types";

const id = z.string().min(1).max(64);

export const workspaceParam = z.object({ workspaceId: z.string() });
export const instructionParam = workspaceParam.extend({
  instructionId: z.string(),
});
export const versionParam = instructionParam.extend({ versionId: z.string() });
export const stepParam = versionParam.extend({ stepId: z.string() });
export const operationParam = workspaceParam.extend({
  operationId: z.string(),
});
export const taskParam = workspaceParam.extend({ taskId: z.string() });
export const runParam = workspaceParam.extend({ runId: z.string() });
export const runStepParam = runParam.extend({ stepId: z.string() });

const limit = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_PAGE)
  .default(DEFAULT_PAGE);

export const listInstructionsQuery = z.object({
  q: z.string().max(200).optional().openapi({
    description: "Text in the number, the name or the item.",
  }),
  status: z.enum(["draft", "published", "archived"]).optional().openapi({
    description:
      "draft: has a version being written. published: has a version in use. archived: put away; left out unless you ask for it.",
  }),
  itemId: id.optional(),
  cursor: z.string().max(100).optional(),
  limit,
});

export const listRunsQuery = z.object({ limit });
export const compareQuery = z.object({ from: id, to: id });

const name = z.string().trim().min(1).max(MAX_NAME);
const description = z.string().trim().max(MAX_DESCRIPTION).nullable();

export const createInstructionBody = z
  .object({
    name,
    description: description.optional(),
    itemId: id.nullable().optional(),
  })
  .openapi("CreateWorkInstructionRequest");

export const updateInstructionBody = z
  .object({
    name: name.optional(),
    description: description.optional(),
    itemId: id.nullable().optional(),
  })
  .openapi("UpdateWorkInstructionRequest");

export const duplicateInstructionBody = z
  .object({ name: name.optional() })
  .openapi("DuplicateWorkInstructionRequest");

export const createVersionBody = z
  .object({
    fromVersionId: id.optional().openapi({
      description: "The version to start from; the published one if left out.",
    }),
  })
  .openapi("CreateWorkInstructionVersionRequest");

export const publishVersionBody = z
  .object({
    note: z.string().trim().max(MAX_NOTE).nullable().optional().openapi({
      description: "What changed, for the people who use it.",
    }),
    signature: signatureBodySchema.optional().openapi({
      description:
        "Needed when the workspace asks for electronic signatures on work instructions; meaning approved or released.",
    }),
  })
  .openapi("PublishWorkInstructionRequest");

const decimal = z.string().trim().min(1).max(20).nullable();
const partIds = z.array(z.string().min(1).max(MAX_PART_ID)).max(MAX_STEP_PARTS);
const coordinate = z.number().finite().min(-1e9).max(1e9);
const vector = z.tuple([coordinate, coordinate, coordinate]);

export const stepModelBody = z
  .object({
    fileId: id.openapi({
      description:
        "A 3D file of this work instruction (record type work_instruction).",
    }),
    stillFileId: id.nullable().optional().openapi({
      description:
        "A picture of this view, a file of the instruction, shown where 3D can't be drawn.",
    }),
    shown: partIds.optional().openapi({
      description: "Part ids of this step, drawn marked.",
    }),
    ghosted: partIds.optional().openapi({ description: "Drawn see-through." }),
    hidden: partIds.optional(),
    camera: z
      .object({ position: vector, target: vector })
      .nullable()
      .optional()
      .openapi({
        description: "Where the view is seen from; null: the usual side.",
      }),
    move: z
      .object({
        partIds: partIds.min(1),
        direction: vector.openapi({
          description: "Where the parts start from, seen from their place.",
        }),
        distanceMm: z.number().finite().positive().max(100_000),
      })
      .nullable()
      .optional()
      .openapi({
        description:
          "The parts start this far away and move into place in a straight line.",
      }),
  })
  .openapi("WorkInstructionStepModelRequest");

const step = {
  title: z.string().trim().min(1).max(MAX_TITLE),
  content: z.string().max(MAX_CONTENT).optional().openapi({
    description: "Markdown. Tags and addresses the editor doesn't know go.",
  }),
  media: z
    .array(
      z.object({
        fileId: id,
        caption: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .max(MAX_MEDIA_PER_STEP)
    .optional()
    .openapi({
      description:
        "Files of this work instruction, uploaded through its record files (record type work_instruction), in the order shown.",
    }),
  videoUrl: z.string().trim().max(2_000).nullable().optional(),
  checkKind: z.enum(ITEM_OPERATION_STEP_KINDS).nullable().optional().openapi({
    description: "What the person answers; null when there is nothing to.",
  }),
  checkLabel: z.string().trim().max(MAX_TITLE).nullable().optional(),
  required: z.boolean().optional().openapi({
    description:
      "The run can't be finished before this step is answered, or confirmed when it has no check.",
  }),
  min: decimal.optional(),
  max: decimal.optional(),
  unit: z.string().trim().max(40).nullable().optional(),
  options: z
    .array(z.string().trim().max(MAX_TITLE))
    .max(MAX_OPTIONS)
    .optional(),
  model: stepModelBody.nullable().optional().openapi({
    description:
      "The step on the 3D model; null removes it. Part ids are those of the model's parts tree, lengths millimetres.",
  }),
};

export const createStepBody = z
  .object(step)
  .openapi("CreateWorkInstructionStepRequest");
export const updateStepBody = z
  .object({ ...step, title: step.title.optional() })
  .openapi("UpdateWorkInstructionStepRequest");

export const itemModelBody = z
  .object({
    fileId: id.openapi({ description: "A 3D file of the instruction's item." }),
  })
  .openapi("UseItemModelRequest");

export const orderStepsBody = z
  .object({ stepIds: z.array(id).max(MAX_STEPS) })
  .openapi("OrderWorkInstructionStepsRequest");

export const linkTaskBody = z
  .object({
    instructionId: id,
    required: z.boolean().default(false).openapi({
      description:
        "The task can't be completed before someone finished the instruction.",
    }),
  })
  .openapi("LinkTaskWorkInstructionRequest");

export const startOperationRunBody = z
  .object({
    lotId: id.nullable().optional().openapi({
      description: "The batch or serial number the run is for.",
    }),
  })
  .openapi("StartOperationInstructionRequest");

const occurredAt = z.iso.datetime({ offset: true }).optional().openapi({
  description:
    "When it was done, for work sent later than it was done (a device without a connection). Never later than now or before the run started.",
});

export const answerStepBody = z
  .object({
    value: z
      .union([z.string().max(MAX_TEXT_ANSWER), z.number(), z.boolean()])
      .nullable()
      .optional()
      .openapi({
        description:
          "true or false for pass_fail, a number (as text, to keep it exact) for number, the text, or the chosen option. Left out when the step has no check: recording it says it was read.",
      }),
    fileId: id.nullable().optional().openapi({
      description:
        "For a photo: a file of this run, uploaded through its record files (record type work_instruction_run).",
    }),
    note: z.string().trim().max(MAX_NOTE).nullable().optional(),
    idempotencyKey: z.string().min(8).max(200).optional().openapi({
      description:
        "A key of your own per answer: sending the same one again writes nothing.",
    }),
    occurredAt,
  })
  .openapi("AnswerWorkInstructionStepRequest");

export const finishRunBody = z
  .object({
    overrideReason: z
      .string()
      .trim()
      .max(MAX_REASON)
      .nullable()
      .optional()
      .openapi({
        description:
          "Why it is finished with required steps open; needs work_order:supervise.",
      }),
    occurredAt,
  })
  .openapi("FinishWorkInstructionRunRequest");
