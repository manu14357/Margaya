import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting/preflight";
import {
  INSPECTION_FOLLOW_UP_MODES,
  INSPECTION_ITEM_KINDS,
  INSPECTION_OUTCOMES,
  INSPECTION_RESULTS,
  INSPECTION_RUN_STATUSES,
} from "./types";

export const MAX_SECTIONS = 30;
export const MAX_ITEMS = 200;
export const MAX_PHOTOS_PER_ITEM = 10;
export const NAME_MAX = 200;
export const LABEL_MAX = 300;
export const HELP_MAX = 1000;
export const TEXT_MAX = 5000;
export const COMMENT_MAX = 2000;
export const STATEMENT_MAX = 500;
export const REASON_MAX = 1000;
export const LOCATION_MAX = 200;
export const LIST_LIMIT_MAX = 100;

const id = (description: string) => z.string().min(1).openapi({ description });

export const projectIdParam = z.object({
  projectId: id("The project's id."),
});
export const taskIdParam = z.object({ taskId: id("The task's id.") });
export const checklistIdParam = z.object({
  checklistId: id("The checklist's id."),
});
export const runIdParam = z.object({ runId: id("The inspection run's id.") });
export const runItemParam = z.object({
  runId: id("The inspection run's id."),
  itemId: id("The item's id in the run's checklist version."),
});

const itemId = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/)
  .openapi({
    description:
      "Stable item id (letters, digits, - and _). Omit for a new item; keep it when editing so results stay comparable across versions.",
  });

const limit = z.number().finite().min(-1e12).max(1e12).nullable().optional();

export const inspectionItemInput = z
  .object({
    id: itemId.optional(),
    kind: z.enum(INSPECTION_ITEM_KINDS).openapi({
      description:
        "pass_fail (pass, fail or N/A), number (a measured value checked against min and max), text, or photo.",
    }),
    label: z.string().trim().min(1).max(LABEL_MAX),
    help: z.string().trim().max(HELP_MAX).nullable().optional().openapi({
      description: "Guidance shown under the item.",
    }),
    required: z.boolean().optional().openapi({
      description: "Must be answered before the inspection can be completed.",
    }),
    photoOnFail: z.boolean().optional().openapi({
      description:
        "pass_fail and number only: a failed answer needs a photo before completion.",
    }),
    critical: z.boolean().optional().openapi({
      description:
        "pass_fail and number only: failing this item fails the whole inspection.",
    }),
    weight: z.number().int().min(0).max(100).optional().openapi({
      description:
        "pass_fail and number only: the item's share of the score (default 1; 0 keeps it out of the score).",
    }),
    min: limit.openapi({
      description: "number only: lowest accepted value (inclusive).",
    }),
    max: limit.openapi({
      description: "number only: highest accepted value (inclusive).",
    }),
    unit: z.string().trim().max(20).nullable().optional(),
    nominal: limit.openapi({
      description:
        "number only (Quality app): the nominal value. With tolPlus and tolMinus it sets the accepted range (nominal - tolMinus to nominal + tolPlus); leave min and max out then.",
    }),
    tolPlus: z.number().finite().min(0).nullable().optional().openapi({
      description: "number only: the plus tolerance (zero or more).",
    }),
    tolMinus: z.number().finite().min(0).nullable().optional().openapi({
      description:
        "number only: the minus tolerance, as a zero or positive size.",
    }),
  })
  .openapi("InspectionItemInput");

export const inspectionSectionInput = z
  .object({
    id: itemId.optional(),
    title: z.string().trim().max(NAME_MAX).optional(),
    items: z.array(inspectionItemInput).max(MAX_ITEMS),
  })
  .openapi("InspectionSectionInput");

const sections = z
  .array(inspectionSectionInput)
  .min(1)
  .max(MAX_SECTIONS)
  .openapi({
    description: `The checklist's sections and items, at most ${MAX_SECTIONS} sections and ${MAX_ITEMS} items in all. Saving changed items creates a new version; runs keep the version they started with.`,
  });

const settings = {
  description: z.string().trim().max(TEXT_MAX).nullable().optional(),
  passScore: z.number().int().min(0).max(100).optional().openapi({
    description:
      "Pass mark, 0 to 100 (default 100: any failed item fails the inspection). A failed critical item fails it whatever the score.",
  }),
  followUpMode: z.enum(INSPECTION_FOLLOW_UP_MODES).optional().openapi({
    description:
      "off: no follow-up tasks. manual (default): each failed item offers a one-tap follow-up. auto: completing opens one for every failed item.",
  }),
  followUpProjectId: z.string().min(1).nullable().optional().openapi({
    description:
      "Project for follow-up tasks, in the same workspace; null means this project.",
  }),
  followUpAssigneeId: z.string().min(1).nullable().optional().openapi({
    description:
      "Default assignee of follow-up tasks; dropped when they cannot be assigned in the target project.",
  }),
  followUpDueDays: z
    .number()
    .int()
    .min(0)
    .max(365)
    .nullable()
    .optional()
    .openapi({
      description: "Follow-ups are due this many days after they open.",
    }),
};

export const createChecklistBody = z
  .object({
    name: z.string().trim().min(1).max(NAME_MAX),
    sections,
    ...settings,
  })
  .openapi("CreateInspectionChecklist");

export const updateChecklistBody = z
  .object({
    name: z.string().trim().min(1).max(NAME_MAX).optional(),
    sections: sections.optional(),
    archived: z.boolean().optional().openapi({
      description:
        "Archive (true) or restore (false). Archived checklists cannot start new runs; past runs stay.",
    }),
    ...settings,
  })
  .openapi("UpdateInspectionChecklist");

export const listChecklistsQuery = z.object({
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .openapi({ description: "Also list archived checklists." }),
});

const location = z
  .string()
  .trim()
  .max(LOCATION_MAX)
  .nullable()
  .optional()
  .openapi({
    description: "Free-text asset or location, such as Truck 7 or Dock 3.",
  });

const assetId = z.string().min(1).max(64).nullable().optional().openapi({
  description:
    "An asset or location from the workspace register (asset-register routes). It must be offered in the task's project; setting, changing or clearing it needs asset:update, except setting one the task already links.",
});

export const createRunBody = z
  .object({
    checklistId: z.string().min(1),
    start: z.boolean().optional().openapi({
      description:
        "Start at once, with the caller as performer. Otherwise the run waits as pending.",
    }),
    location,
    assetId,
    operationId: z.string().min(1).optional().openapi({
      description:
        "The work-order operation it checks; the task is then its order's.",
    }),
  })
  .openapi("CreateInspectionRun");

export const startRunBody = z
  .object({ location, assetId })
  .openapi("StartInspectionRun");

const answerFields = {
  result: z.enum(INSPECTION_RESULTS).nullable().optional().openapi({
    description:
      "pass_fail items: pass, fail or na. number items: na only (a value decides pass or fail). null clears it.",
  }),
  numberValue: z.number().finite().min(-1e12).max(1e12).nullable().optional(),
  textValue: z.string().max(TEXT_MAX).nullable().optional(),
  photoIds: z
    .array(z.string().min(1))
    .max(MAX_PHOTOS_PER_ITEM)
    .optional()
    .openapi({
      description:
        "Attachment ids of photos on the inspection's task (upload them through the task attachment routes first).",
    }),
  comment: z.string().max(COMMENT_MAX).nullable().optional(),
};

// Quality app: the gauge that measured a number answer. Its calibration is
// checked when it is set; see quality/gauge-use.ts.
const gaugeFields = {
  gaugeId: z.string().min(1).max(64).nullable().optional().openapi({
    description:
      "number items, Quality app: the register item (a gauge) that measured the value; null clears it. An out-of-calibration gauge is refused (422), or with the workspace's gate set to warn answers 409 until its warning code is acknowledged.",
  }),
  acknowledgedWarnings: acknowledgedWarningsField,
};

export const answerBody = z
  .object({ ...answerFields, ...gaugeFields })
  .openapi("InspectionAnswerInput");

export const completeRunBody = z
  .object({
    statement: z.string().trim().min(1).max(STATEMENT_MAX).openapi({
      description:
        'The performer\'s sign-off, for example "I performed this inspection." Recorded with who and when.',
    }),
  })
  .openapi("CompleteInspectionRun");

export const amendBody = z
  .object({
    itemId: z.string().min(1),
    ...answerFields,
    reason: z.string().trim().min(1).max(REASON_MAX).openapi({
      description: "Why the recorded answer is corrected; kept in the history.",
    }),
  })
  .openapi("AmendInspectionRun");

export const followUpBody = z
  .object({
    projectId: z.string().min(1).optional().openapi({
      description:
        "Project for the task, in the same workspace; defaults to the checklist's follow-up project, else the inspection's project. Needs task:create there.",
    }),
  })
  .openapi("CreateInspectionFollowUp");

export const recordRunBody = z
  .object({
    checklistId: z.string().min(1),
    location,
    assetId,
    answers: z
      .array(
        z.object({
          itemId: z.string().min(1),
          ...answerFields,
          gaugeId: gaugeFields.gaugeId,
        }),
      )
      .max(MAX_ITEMS),
    acknowledgedWarnings: gaugeFields.acknowledgedWarnings,
    statement: completeRunBody.shape.statement,
  })
  .openapi("RecordInspection");

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .optional();

export const listRunsQuery = z.object({
  from: isoDate.openapi({
    description: "Runs created on or after this day (YYYY-MM-DD, UTC).",
  }),
  to: isoDate.openapi({
    description: "Runs created on or before this day (YYYY-MM-DD, UTC).",
  }),
  checklistId: z.string().min(1).optional(),
  outcome: z.enum(INSPECTION_OUTCOMES).optional(),
  status: z.enum(INSPECTION_RUN_STATUSES).optional(),
  performerId: z.string().min(1).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(LIST_LIMIT_MAX)
    .optional()
    .openapi({
      description: `Page size, 1 to ${LIST_LIMIT_MAX} (default 50).`,
    }),
  cursor: z.string().min(1).optional().openapi({
    description: "The `nextCursor` of the previous page.",
  }),
});

export const exportRunsQuery = listRunsQuery.omit({
  limit: true,
  cursor: true,
});
