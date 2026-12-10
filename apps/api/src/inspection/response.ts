import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import {
  INSPECTION_FOLLOW_UP_MODES,
  INSPECTION_ITEM_KINDS,
  INSPECTION_OUTCOMES,
  INSPECTION_RESULTS,
  INSPECTION_RUN_STATUSES,
} from "./types";

const person = z
  .object({ id: z.string(), name: z.string(), image: z.string().nullable() })
  .nullable()
  .openapi("InspectionPerson", {
    description: "A person; null when the user was deleted.",
  });

export const inspectionItemSchema = z
  .object({
    id: z.string(),
    kind: z.enum(INSPECTION_ITEM_KINDS),
    label: z.string(),
    help: z.string().nullable(),
    required: z.boolean(),
    photoOnFail: z.boolean(),
    critical: z.boolean(),
    weight: z.number(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    unit: z.string().nullable(),
    nominal: z.number().nullable().optional().openapi({
      description:
        "number items with a nominal ± tolerance: min and max are derived from these.",
    }),
    tolPlus: z.number().nullable().optional(),
    tolMinus: z.number().nullable().optional(),
  })
  .openapi("InspectionItem");

export const inspectionSectionSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    items: z.array(inspectionItemSchema),
  })
  .openapi("InspectionSection");

export const inspectionChecklistSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    currentVersion: z.number().openapi({
      description: "Raised each time the items change.",
    }),
    passScore: z.number(),
    followUpMode: z.enum(INSPECTION_FOLLOW_UP_MODES),
    followUpProjectId: z.string().nullable(),
    followUpAssigneeId: z.string().nullable(),
    followUpDueDays: z.number().nullable(),
    archivedAt: nullableResponseTimestamp,
    sections: z.array(inspectionSectionSchema).openapi({
      description: "The items of the current version.",
    }),
    itemCount: z.number(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("InspectionChecklist");

export const inspectionChecklistListSchema = z
  .object({ checklists: z.array(inspectionChecklistSchema) })
  .openapi("InspectionChecklistList");

const taskRef = z
  .object({
    id: z.string(),
    key: z.string(),
    title: z.string(),
    projectId: z.string(),
  })
  .openapi("InspectionTaskRef");

export const inspectionRunSummarySchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    taskId: z.string(),
    task: taskRef,
    checklistId: z.string(),
    checklistName: z.string(),
    version: z.number().nullable().openapi({
      description: "The checklist version answered; null while pending.",
    }),
    status: z.enum(INSPECTION_RUN_STATUSES),
    location: z.string().nullable(),
    asset: z
      .object({
        id: z.string(),
        code: z.string(),
        name: z.string(),
        kind: z.enum(["asset", "location"]),
      })
      .nullable()
      .openapi({
        description:
          "The asset or location from the workspace register; null without asset:read.",
      }),
    performer: person,
    startedAt: nullableResponseTimestamp,
    completedAt: nullableResponseTimestamp,
    score: z.number().nullable().openapi({
      description:
        "0-100: the weight of passed items over passed and failed ones. null before completion or with nothing graded.",
    }),
    outcome: z.enum(INSPECTION_OUTCOMES).nullable(),
    criticalFailed: z.boolean(),
    failedCount: z.number(),
    amendedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
  })
  .openapi("InspectionRunSummary");

const answerValues = {
  result: z.enum(INSPECTION_RESULTS).nullable(),
  numberValue: z.number().nullable(),
  textValue: z.string().nullable(),
  photoIds: z.array(z.string()),
  comment: z.string().nullable(),
};

export const inspectionAnswerSchema = z
  .object({
    itemId: z.string(),
    ...answerValues,
    state: z.enum(["pass", "fail", "na", "answered", "unanswered"]).openapi({
      description:
        "What the answer means: pass or fail (graded items, number limits applied), na, answered (text and photo) or unanswered.",
    }),
    photos: z
      .array(z.object({ id: z.string(), url: z.string() }))
      .openapi({ description: "The photos that still exist." }),
    followUpTask: taskRef.nullable().openapi({
      description:
        "The follow-up task opened for this item; null when none or when it is in a project the caller can't see.",
    }),
    followUpHidden: z.boolean().openapi({
      description: "A follow-up exists in a project the caller can't see.",
    }),
    answeredBy: person,
    gaugeId: z.string().nullable().openapi({
      description:
        "Quality app: the gauge that measured the value, when one was picked.",
    }),
    gaugeStatus: z.string().nullable().openapi({
      description:
        "The gauge's calibration status when it was used (pending, in_calibration, due_soon, overdue or failed).",
    }),
    updatedAt: responseTimestamp,
  })
  .openapi("InspectionAnswer");

export const inspectionAmendmentSchema = z
  .object({
    id: z.string(),
    itemId: z.string(),
    before: z.object(answerValues),
    after: z.object(answerValues),
    reason: z.string(),
    scoreBefore: z.number().nullable(),
    scoreAfter: z.number().nullable(),
    outcomeBefore: z.enum(INSPECTION_OUTCOMES).nullable(),
    outcomeAfter: z.enum(INSPECTION_OUTCOMES).nullable(),
    user: person,
    createdAt: responseTimestamp,
  })
  .openapi("InspectionAmendment");

export const inspectionRunSchema = inspectionRunSummarySchema
  .extend({
    sections: z.array(inspectionSectionSchema).openapi({
      description:
        "The items answered: the run's version once started, else the checklist's current version.",
    }),
    passScore: z.number(),
    followUpMode: z.enum(INSPECTION_FOLLOW_UP_MODES),
    answers: z.array(inspectionAnswerSchema),
    amendments: z.array(inspectionAmendmentSchema).openapi({
      description: "Corrections after completion, oldest first.",
    }),
    signOff: z
      .object({ by: person, at: responseTimestamp, statement: z.string() })
      .nullable()
      .openapi({
        description:
          "The performer's completion sign-off: who, when and the statement they confirmed.",
      }),
    progress: z.object({ answered: z.number(), total: z.number() }),
    blockers: z
      .array(
        z.object({
          itemId: z.string(),
          reason: z.enum(["required", "photo_required"]),
        }),
      )
      .openapi({ description: "What still keeps the run from completing." }),
    canAnswer: z.boolean().openapi({
      description: "The caller is the performer of this in-progress run.",
    }),
    canAmend: z.boolean(),
    canDelete: z.boolean(),
  })
  .openapi("InspectionRun");

export const taskInspectionsSchema = z
  .object({
    runs: z.array(inspectionRunSummarySchema),
    followUpOf: z
      .object({
        runId: z.string(),
        itemId: z.string(),
        itemLabel: z.string(),
        checklistName: z.string(),
        task: taskRef,
      })
      .nullable()
      .openapi({
        description:
          "When this task is a follow-up of a failed item, the inspection it came from (if the caller can see it).",
      }),
  })
  .openapi("TaskInspections");

export const inspectionRunListSchema = z
  .object({
    runs: z.array(inspectionRunSummarySchema),
    summary: z.object({
      total: z.number().openapi({ description: "Runs matching the filters." }),
      completed: z.number(),
      passed: z.number(),
      failed: z.number(),
      failRate: z.number().nullable().openapi({
        description: "failed / completed, 0-1; null with nothing completed.",
      }),
    }),
    nextCursor: z.string().nullable(),
  })
  .openapi("InspectionRunList");

export const inspectionFollowUpSchema = z
  .object({ itemId: z.string(), task: taskRef })
  .openapi("InspectionFollowUp");

export const deletedSchema = z
  .object({ id: z.string() })
  .openapi("InspectionDeleted");
